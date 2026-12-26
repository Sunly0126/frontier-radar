import { createRequire } from 'node:module';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/runner.js';
import { loadRadarConfig } from '../src/config/loader.js';

const SNAPSHOT_FIXTURE = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const DIST_INDEX_PATH = resolve(process.cwd(), 'dist', 'index.js');

describe('无副作用库入口（createRequire 同步加载）与完整 CLI 子命令', () => {
  it('支持在 Node 22/24 中通过 createRequire 同步加载 dist/index.js 且无顶层副作用', () => {
    const req = createRequire(import.meta.url);
    const mod = req(DIST_INDEX_PATH) as Record<string, unknown>;

    expect(typeof mod.runCli).toBe('function');
    expect(typeof mod.runRadarPipeline).toBe('function');
    expect(typeof mod.clusterSignals).toBe('function');
    expect(typeof mod.scoreAndRankClusters).toBe('function');
    expect(typeof mod.renderHtmlReport).toBe('function');
    expect(typeof mod.dispatchWebhooks).toBe('function');
    expect(typeof mod.createFrontierRadarMcpServer).toBe('function');
  });

  it('完整跑通 init / run(html/markdown/json) / notify(--dry-run) / --version / --help', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-cli-'));
    try {
      // 1. --version & --help
      const outVer: string[] = [];
      expect(await runCli(['--version'], { stdout: (s) => outVer.push(s), stderr: () => {} })).toBe(0);
      expect(outVer[0]).toMatch(/^\d+\.\d+\.\d+/);

      const outHelp: string[] = [];
      expect(await runCli(['--help'], { stdout: (s) => outHelp.push(s), stderr: () => {} })).toBe(0);
      expect(outHelp.join('\n')).toContain('serve-mcp');

      // 2. init 生成可被 loadRadarConfig 校验通过的 5 赛道配置文件
      const configPath = join(dir, 'radar.config.yaml');
      expect(
        await runCli(['init', '--out', configPath], { stdout: () => {}, stderr: () => {} }),
      ).toBe(0);
      const loadedCfg = await loadRadarConfig(configPath);
      expect(loadedCfg.tracks).toHaveLength(5);

      // 3. run 生成单文件 HTML 看板与 JSON 快照
      const htmlPath = join(dir, 'board.html');
      const statePath = join(dir, 'state.json');
      const snapOutPath = join(dir, 'latest.json');
      expect(
        await runCli(
          [
            'run',
            '--config',
            configPath,
            '--fixture',
            SNAPSHOT_FIXTURE,
            '--format',
            'html',
            '--out',
            htmlPath,
            '--state',
            statePath,
            '--snapshot-out',
            snapOutPath,
            '--no-ai',
          ],
          { stdout: () => {}, stderr: () => {} },
        ),
      ).toBe(0);

      const htmlContent = await readFile(htmlPath, 'utf8');
      expect(htmlContent).toContain('Frontier Radar');
      expect(htmlContent).toContain('open-forge/mcp-world-pilot');

      // 4. notify --dry-run 脱敏预览
      const notifyOut: string[] = [];
      const notifyStatePath = join(dir, 'notify-state.json');
      const secretHook = 'https://open.feishu.cn/open-apis/bot/v2/hook/cli-secret-token-778899';
      expect(
        await runCli(
          [
            'notify',
            '--fixture',
            SNAPSHOT_FIXTURE,
            '--state',
            notifyStatePath,
            '--webhook',
            secretHook,
            '--min-score',
            '75',
            '--no-ai',
            '--dry-run',
          ],
          { stdout: (s) => notifyOut.push(s), stderr: () => {} },
        ),
      ).toBe(0);

      const dryPreviewText = notifyOut.join('\n');
      expect(dryPreviewText).not.toContain('cli-secret-token-778899');
      expect(dryPreviewText).toContain('"dryRun": true');
      expect(dryPreviewText).toContain('"platform": "feishu"');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('--fixture 未传 --state 时默认不写 .frontier-radar.state.json，--min-score -5 报范围错误且校验 --webhook 协议', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-cli-p2-'));
    const origCwd = process.cwd();
    try {
      process.chdir(dir);

      // 1. run --fixture 不传 --state -> 使用纯内存临时状态，工作区不生成 .frontier-radar.state.json
      const stdout1: string[] = [];
      const stderr1: string[] = [];
      const code1 = await runCli(
        ['run', '--fixture', SNAPSHOT_FIXTURE, '--format', 'json', '--no-ai'],
        {
          stdout: (s) => stdout1.push(s),
          stderr: (s) => stderr1.push(s),
        },
      );
      expect(code1).toBe(0);
      expect(stderr1).toEqual([]);
      await expect(access(join(dir, '.frontier-radar.state.json'))).rejects.toThrow();

      // 2. --min-score -5 应进入数值校验分支并报范围错误，而非"缺少取值"
      const stderr2: string[] = [];
      const code2 = await runCli(
        ['run', '--fixture', SNAPSHOT_FIXTURE, '--min-score', '-5', '--no-ai'],
        {
          stdout: () => {},
          stderr: (s) => stderr2.push(s),
        },
      );
      expect(code2).toBe(1);
      expect(stderr2.join('\n')).toContain('0 到 100');
      expect(stderr2.join('\n')).not.toContain('缺少取值');

      // 3. --webhook 非 http(s) 协议在进入执行前即报错
      const stderr3: string[] = [];
      const code3 = await runCli(
        ['notify', '--fixture', SNAPSHOT_FIXTURE, '--webhook', 'javascript:alert(1)', '--dry-run'],
        {
          stdout: () => {},
          stderr: (s) => stderr3.push(s),
        },
      );
      expect(code3).toBe(1);
      expect(stderr3.join('\n')).toContain('http/https');
    } finally {
      process.chdir(origCwd);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('当前目录存在 radar.config.yaml 时不传 --config 自动加载，且 --help 包含完整选项', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-autoload-'));
    const origCwd = process.cwd();
    try {
      process.chdir(dir);
      await writeFile(
        join(dir, 'radar.config.yaml'),
        [
          'version: 1',
          'tracks:',
          '  - id: custom-quantum-track',
          '    name: 自定义量子计算赛道',
          '    description: 测试自动发现当前目录 radar.config.yaml',
          '    enabled: true',
          '    weight: 1.25',
          '    keywords: ["quantum", "mcp"]',
          '    excludeKeywords: []',
          '    sources: ["github", "hackernews", "arxiv", "huggingface", "rss"]',
          'notify:',
          '  minScore: 50',
          '  maxItems: 5',
          '  onlyDelta: true',
          '  webhooks:',
          '    - name: 默认配置飞书群',
          '      url: https://open.feishu.cn/open-apis/bot/v2/hook/autoload-secret-123456',
          '      enabled: true',
        ].join('\n'),
        'utf8',
      );

      // tracks 不传 --config 自动发现当前目录 radar.config.yaml
      const tracksOut: string[] = [];
      expect(
        await runCli(['tracks'], { stdout: (s) => tracksOut.push(s), stderr: () => {} }),
      ).toBe(0);
      expect(tracksOut.join('\n')).toContain('custom-quantum-track');

      // notify 不传 --config 与 --webhook 时自动使用 radar.config.yaml 中的 webhooks
      const notifyOut: string[] = [];
      expect(
        await runCli(['notify', '--fixture', SNAPSHOT_FIXTURE, '--no-ai', '--dry-run'], {
          stdout: (s) => notifyOut.push(s),
          stderr: () => {},
        }),
      ).toBe(0);
      expect(notifyOut.join('\n')).toContain('默认配置飞书群');
      expect(notifyOut.join('\n')).not.toContain('autoload-secret-123456');

      // --help 包含 --json / --no-color / --from-snapshot / scan
      const helpOut: string[] = [];
      expect(await runCli(['--help'], { stdout: (s) => helpOut.push(s), stderr: () => {} })).toBe(0);
      const helpText = helpOut.join('\n');
      expect(helpText).toContain('--json');
      expect(helpText).toContain('--no-color');
      expect(helpText).toContain('--from-snapshot');
      expect(helpText).toContain('scan');
    } finally {
      process.chdir(origCwd);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('notify --from-snapshot 直接复用快照增量与 AI 研判，推送失败不落盘状态，Telegram 缺 chatId 前置报错，且 warnings 输出至 stderr', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-snap-notify-'));
    try {
      const statePath = join(dir, 'radar.state.json');
      const snapPath = join(dir, 'latest-snapshot.json');
      const htmlPath = join(dir, 'dashboard.html');

      // 1. 先通过 run 生成快照（写入状态库，首次为 NEW）
      expect(
        await runCli(
          [
            'run',
            '--fixture',
            SNAPSHOT_FIXTURE,
            '--format',
            'html',
            '--out',
            htmlPath,
            '--state',
            statePath,
            '--snapshot-out',
            snapPath,
            '--no-ai',
          ],
          { stdout: () => {}, stderr: () => {} },
        ),
      ).toBe(0);

      // 手动往快照中注入自定义 AI 研判与带控制符的 warning，验证 --from-snapshot 完整保留并输出告警至 stderr
      const snapObj = JSON.parse(await readFile(snapPath, 'utf8')) as {
        warnings: string[];
        items: Array<{
          status: string;
          insight?: { essence: string; source: string; provider: string; model: string };
        }>;
      };
      snapObj.warnings = ['模拟采集告警 \x1b[31mRED\x1b[0m'];
      if (snapObj.items[0]?.insight) {
        snapObj.items[0].insight.essence = 'AI 专属研判内容：跨源高置信机会';
        snapObj.items[0].insight.source = 'ai';
        snapObj.items[0].insight.provider = 'openai';
        snapObj.items[0].insight.model = 'gpt-4o-mini';
      }
      await writeFile(snapPath, JSON.stringify(snapObj), 'utf8');

      // 2. notify --from-snapshot --dry-run：即使 statePath 已记录 SEEN，仍推送快照中的 NEW 信号并保留 AI 研判
      const snapNotifyOut: string[] = [];
      const snapNotifyErr: string[] = [];
      expect(
        await runCli(
          [
            'notify',
            '--from-snapshot',
            snapPath,
            '--state',
            statePath,
            '--webhook',
            'https://open.feishu.cn/open-apis/bot/v2/hook/snap-secret-998877',
            '--dry-run',
          ],
          {
            stdout: (s) => snapNotifyOut.push(s),
            stderr: (s) => snapNotifyErr.push(s),
          },
        ),
      ).toBe(0);
      const dryText = snapNotifyOut.join('\n');
      expect(dryText).toContain('AI 专属研判内容：跨源高置信机会');
      expect(dryText).toContain('"candidateCount"');
      expect(snapNotifyErr.join('\n')).toContain('模拟采集告警 RED');
      expect(snapNotifyErr.join('\n')).not.toContain('\x1b');

      // 3. Telegram 缺少 --chat-id 时在抓取/发送前直接报错中止
      const tgErr: string[] = [];
      const tgCode = await runCli(
        [
          'notify',
          '--from-snapshot',
          snapPath,
          '--webhook',
          'https://api.telegram.org/bot123456:SecretBotToken/sendMessage',
          '--dry-run',
        ],
        { stdout: () => {}, stderr: (s) => tgErr.push(s) },
      );
      expect(tgCode).toBe(1);
      expect(tgErr.join('\n')).toContain('chat_id');

      // 4. notify 推送全部失败时不得落盘状态文件（使用内网地址触发 SSRF 拦截模拟全失败，100% 离线）
      const failStatePath = join(dir, 'should-not-exist.state.json');
      const failErr: string[] = [];
      const failCode = await runCli(
        [
          'notify',
          '--fixture',
          SNAPSHOT_FIXTURE,
          '--state',
          failStatePath,
          '--webhook',
          'http://127.0.0.1:9999/hook',
          '--no-ai',
        ],
        { stdout: () => {}, stderr: (s) => failErr.push(s) },
      );
      expect(failCode).toBe(1);
      expect(failErr.join('\n')).toContain('[FAIL]');
      await expect(access(failStatePath)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
