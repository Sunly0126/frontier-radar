import { createSafeFetcher, type SafeFetcher } from '../net/safe-fetch.js';
import type {
  NotifyConfig,
  TrackedSignal,
  WebhookPlatform,
  WebhookTargetConfig,
} from '../types.js';
import { detectWebhookPlatform, formatWebhookPayload } from './formatters.js';
import { redactSecrets, redactWebhookUrl } from './redact.js';

export interface WebhookDispatchOptions {
  items: readonly TrackedSignal[];
  generatedAt: string;
  notifyConfig: NotifyConfig;
  dryRun?: boolean;
  timeoutMs?: number;
  fetcher?: SafeFetcher;
}

export interface WebhookTargetResult {
  name: string;
  platform: WebhookPlatform;
  redactedUrl: string;
  sentCount: number;
  dryRun: boolean;
  ok: boolean;
  status?: number;
  error?: string;
  payloadPreview?: Record<string, unknown>;
}

export interface WebhookDispatchSummary {
  candidateCount: number;
  results: WebhookTargetResult[];
}

/**
 * 筛选需要推送的高分增量情报
 */
export function selectSignalsForNotification(
  items: readonly TrackedSignal[],
  notifyConfig: Pick<NotifyConfig, 'minScore' | 'maxItems' | 'onlyDelta'>,
): TrackedSignal[] {
  const filtered = items.filter((item) => {
    if (item.totalScore < notifyConfig.minScore) return false;
    if (notifyConfig.onlyDelta && item.status === 'SEEN') return false;
    return true;
  });
  return filtered.slice(0, Math.max(1, notifyConfig.maxItems));
}

/**
 * 通过 safe-fetch 将增量高分信号推送到配置的全部 Webhook 目标
 * - 复用 SSRF 防护与超时控制（严禁回环/私网目标）
 * - 支持 --dry-run 仅输出脱敏预览
 * - 日志与错误消息严格脱敏，绝不回显 Token/Secret
 */
export async function dispatchWebhooks(
  options: WebhookDispatchOptions,
): Promise<WebhookDispatchSummary> {
  const candidates = selectSignalsForNotification(options.items, options.notifyConfig);
  const targets = options.notifyConfig.webhooks.filter((w) => w.enabled !== false);

  const fetcher =
    options.fetcher ??
    createSafeFetcher({
      timeoutMs: options.timeoutMs ?? 15_000,
      maxConcurrency: 3,
      maxRetries: 1,
      allowLoopback: false,
    });

  const results: WebhookTargetResult[] = [];

  for (const target of targets) {
    const result = await sendSingleWebhook(
      target,
      candidates,
      options.generatedAt,
      Boolean(options.dryRun),
      options.timeoutMs ?? 15_000,
      fetcher,
    );
    results.push(result);
  }

  return {
    candidateCount: candidates.length,
    results,
  };
}

async function sendSingleWebhook(
  target: WebhookTargetConfig,
  candidates: readonly TrackedSignal[],
  generatedAt: string,
  dryRun: boolean,
  timeoutMs: number,
  fetcher: SafeFetcher,
): Promise<WebhookTargetResult> {
  const platform = target.platform ?? detectWebhookPlatform(target.url);
  const redactedUrl = redactWebhookUrl(target.url);

  if (platform === 'telegram' && !target.chatId?.trim()) {
    return {
      name: target.name,
      platform,
      redactedUrl,
      sentCount: 0,
      dryRun,
      ok: false,
      error: 'Telegram Webhook 缺少 chatId（请在配置中填写 chatId 或传入 --chat-id <id>）',
    };
  }

  if (candidates.length === 0) {
    return {
      name: target.name,
      platform,
      redactedUrl,
      sentCount: 0,
      dryRun,
      ok: true,
    };
  }

  const payload = formatWebhookPayload({
    platform,
    items: candidates,
    generatedAt,
    chatId: target.chatId,
  });

  if (dryRun) {
    return {
      name: target.name,
      platform,
      redactedUrl,
      sentCount: candidates.length,
      dryRun: true,
      ok: true,
      payloadPreview: payload,
    };
  }

  try {
    const res = await fetcher.fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      timeoutMs,
      allowLoopback: false,
    });

    const platformError = detectWebhookBodyError(res.text());
    if (platformError) {
      return {
        name: target.name,
        platform,
        redactedUrl,
        sentCount: candidates.length,
        dryRun: false,
        ok: false,
        status: res.status,
        error: redactSecrets(platformError, [target.url]),
      };
    }

    return {
      name: target.name,
      platform,
      redactedUrl,
      sentCount: candidates.length,
      dryRun: false,
      ok: true,
      status: res.status,
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const safeError = redactSecrets(rawMsg, [target.url]);
    return {
      name: target.name,
      platform,
      redactedUrl,
      sentCount: candidates.length,
      dryRun: false,
      ok: false,
      error: safeError,
    };
  }
}

/**
 * 识别飞书、钉钉、Telegram 等平台 HTTP 200 但响应体 JSON 含业务错误码的假阳性场景
 */
function detectWebhookBodyError(rawBody: string): string | null {
  const trimmed = rawBody.trim();
  if (!trimmed || !trimmed.startsWith('{')) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const body = parsed as Record<string, unknown>;
  const errcode = typeof body.errcode === 'number' ? body.errcode : null;
  const code = typeof body.code === 'number' ? body.code : null;
  const statusCode = typeof body.StatusCode === 'number' ? body.StatusCode : null;
  const okFlag = body.ok === false;

  const hasNonZeroCode =
    (errcode !== null && errcode !== 0) ||
    (code !== null && code !== 0) ||
    (statusCode !== null && statusCode !== 0);

  if (!hasNonZeroCode && !okFlag) {
    return null;
  }

  const codeLabel =
    errcode !== null && errcode !== 0
      ? `errcode=${errcode}`
      : code !== null && code !== 0
        ? `code=${code}`
        : statusCode !== null && statusCode !== 0
          ? `StatusCode=${statusCode}`
          : 'ok=false';

  const messageCandidate =
    readNonEmptyMessage(body.errmsg) ??
    readNonEmptyMessage(body.msg) ??
    readNonEmptyMessage(body.StatusMessage) ??
    readNonEmptyMessage(body.description) ??
    readNonEmptyMessage(body.error) ??
    '平台返回业务错误';

  return `Webhook 业务失败 (${codeLabel}): ${messageCandidate}`;
}

function readNonEmptyMessage(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}
