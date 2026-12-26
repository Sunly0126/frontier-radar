import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/config/presets.js';
import { runRadarPipeline } from '../src/engine/pipeline.js';
import { createSafeFetcher, type DnsLookupFn, type FetchImpl } from '../src/net/safe-fetch.js';
import { detectWebhookPlatform, formatWebhookPayload } from '../src/notify/formatters.js';
import { redactSecrets, redactWebhookUrl } from '../src/notify/redact.js';
import { dispatchWebhooks } from '../src/notify/webhook.js';
import type { RawSignal, WebhookPlatform } from '../src/types.js';

const SNAPSHOT_PATH = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const FIXED_NOW = new Date('2026-12-26T00:00:00.000Z');
const PUBLIC_DNS: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

async function getSampleReport() {
  const raw = await readFile(SNAPSHOT_PATH, 'utf8');
  const parsed = JSON.parse(raw) as { signals: RawSignal[] };
  return runRadarPipeline({
    config: createDefaultConfig(),
    signals: parsed.signals,
    now: FIXED_NOW,
    disableAi: true,
  });
}

describe('Webhook 增量推送、多平台载荷与脱敏防护', () => {
  it('自动识别 6 类 Webhook 平台并严格脱敏 URL 中的 Token 与查询参数', () => {
    const feishuUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/secret-feishu-token-9999';
    const dingUrl = 'https://oapi.dingtalk.com/robot/send?access_token=ding_secret_abc123456';
    const discordUrl = 'https://discord.com/api/webhooks/123456789/discord_secret_xyz987';
    const slackUrl = 'https://hooks.slack.com/services/T00000000/B00000000/slackSecretToken123';
    const tgUrl = 'https://api.telegram.org/bot123456789:AAH_SecretTelegramToken/sendMessage';
    const genericUrl = 'https://hooks.mycompany.example/v1/notify?token=my_generic_secret_000';

    expect(detectWebhookPlatform(feishuUrl)).toBe('feishu');
    expect(detectWebhookPlatform(dingUrl)).toBe('dingtalk');
    expect(detectWebhookPlatform(discordUrl)).toBe('discord');
    expect(detectWebhookPlatform(slackUrl)).toBe('slack');
    expect(detectWebhookPlatform(tgUrl)).toBe('telegram');
    expect(detectWebhookPlatform(genericUrl)).toBe('generic');

    expect(redactWebhookUrl(feishuUrl)).not.toContain('secret-feishu-token-9999');
    expect(redactWebhookUrl(dingUrl)).not.toContain('ding_secret_abc123456');
    expect(redactWebhookUrl(discordUrl)).not.toContain('discord_secret_xyz987');
    expect(redactWebhookUrl(slackUrl)).not.toContain('slackSecretToken123');
    expect(redactWebhookUrl(tgUrl)).not.toContain('AAH_SecretTelegramToken');
    expect(redactWebhookUrl(genericUrl)).not.toContain('my_generic_secret_000');

    const cleanedErr = redactSecrets(`POST failed: ${dingUrl}`, [dingUrl]);
    expect(cleanedErr).not.toContain('ding_secret_abc123456');
  });

  it('为 6 种平台生成结构合规的推送载荷', async () => {
    const report = await getSampleReport();
    const top2 = report.items.slice(0, 2);

    const platforms: WebhookPlatform[] = [
      'feishu',
      'dingtalk',
      'discord',
      'slack',
      'telegram',
      'generic',
    ];

    for (const platform of platforms) {
      const payload = formatWebhookPayload({
        platform,
        items: top2,
        generatedAt: report.generatedAt,
        chatId: '-1001234567890',
      });
      expect(payload).toBeTruthy();
      const jsonStr = JSON.stringify(payload);
      expect(jsonStr).toContain('MCP World Pilot');
    }

    const tgPayload = formatWebhookPayload({
      platform: 'telegram',
      items: top2,
      generatedAt: report.generatedAt,
      chatId: '-1001234567890',
    });
    expect(tgPayload.chat_id).toBe('-1001234567890');
    expect(tgPayload.parse_mode).toBe('HTML');
  });

  it('--dry-run 仅输出脱敏预览不发网络请求；正式发送拦截 SSRF 且错误信息绝不回显 Secret', async () => {
    const report = await getSampleReport();
    let fetchCount = 0;
    const mockFetch: FetchImpl = async () => {
      fetchCount += 1;
      return new Response('{"ok":true}', { status: 200 });
    };

    const fetcher = createSafeFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    const secretUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/top-secret-token-abcdef12345';

    // 1. dry-run 模式
    const drySummary = await dispatchWebhooks({
      items: report.items,
      generatedAt: report.generatedAt,
      dryRun: true,
      fetcher,
      notifyConfig: {
        minScore: 70,
        maxItems: 5,
        onlyDelta: true,
        webhooks: [{ name: '飞书研发群', url: secretUrl }],
      },
    });

    expect(fetchCount).toBe(0);
    expect(drySummary.candidateCount).toBe(5);
    expect(drySummary.results).toHaveLength(1);
    expect(drySummary.results[0]?.dryRun).toBe(true);
    expect(drySummary.results[0]?.redactedUrl).not.toContain('top-secret-token-abcdef12345');
    expect(drySummary.results[0]?.payloadPreview).toBeDefined();

    // 2. 正式发送：对内网地址走 safe-fetch SSRF 拦截，对公网地址正常 POST
    const liveSummary = await dispatchWebhooks({
      items: report.items,
      generatedAt: report.generatedAt,
      dryRun: false,
      fetcher,
      notifyConfig: {
        minScore: 75,
        maxItems: 3,
        onlyDelta: true,
        webhooks: [
          { name: '非法内网 Webhook', url: 'http://127.0.0.1:8080/hook?secret=local_secret_999' },
          { name: '合法飞书 Webhook', url: secretUrl },
        ],
      },
    });

    expect(fetchCount).toBe(1);
    expect(liveSummary.results[0]?.ok).toBe(false);
    expect(liveSummary.results[0]?.error).toContain('拦截');
    expect(liveSummary.results[0]?.error).not.toContain('local_secret_999');
    expect(liveSummary.results[1]?.ok).toBe(true);
    expect(liveSummary.results[1]?.status).toBe(200);
  });

  it('Webhook 载荷阻断 javascript:/data: 协议、编码特殊字符，且 redactSecrets 脱敏 6 位末尾短 Token', async () => {
    const shortTokenUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/abc123';
    expect(redactSecrets(`failed token abc123 in ${shortTokenUrl}`, [shortTokenUrl])).not.toContain(
      'abc123',
    );
    expect(redactWebhookUrl(shortTokenUrl)).not.toContain('abc123');

    const report = await getSampleReport();
    const sample = report.items[0]!;
    const evilJsItem = {
      ...sample,
      cluster: { ...sample.cluster, primaryUrl: 'javascript:alert(1)' },
    };
    const evilDataItem = {
      ...sample,
      cluster: { ...sample.cluster, primaryUrl: 'data:text/html;base64,SGVsbG8=' },
    };
    const trickyUrlItem = {
      ...sample,
      cluster: { ...sample.cluster, primaryUrl: 'https://example.com/path)x>y|z' },
    };

    const platforms: WebhookPlatform[] = [
      'feishu',
      'dingtalk',
      'discord',
      'slack',
      'telegram',
      'generic',
    ];

    for (const platform of platforms) {
      const payload = JSON.stringify(
        formatWebhookPayload({
          platform,
          items: [evilJsItem, evilDataItem, trickyUrlItem],
          generatedAt: report.generatedAt,
          chatId: '-1001234567890',
        }),
      );
      expect(payload, `${platform} 不得包含 javascript:`).not.toContain('javascript:');
      expect(payload, `${platform} 不得包含 data:`).not.toContain('data:text/html');
      expect(payload, `${platform} 应安全编码特殊字符`).toContain('https://example.com/path%29x%3Ey%7Cz');
    }
  });
});
