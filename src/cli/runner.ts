import { constants, readFileSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRadarConfig } from '../config/loader.js';
import { buildDefaultConfigTemplate } from '../config/template.js';
import { runRadarPipeline, type RadarPipelineReport } from '../engine/pipeline.js';
import { startFrontierRadarMcpServer } from '../mcp/server.js';
import { detectWebhookPlatform } from '../notify/formatters.js';
import { dispatchWebhooks } from '../notify/webhook.js';
import { renderReport } from '../reporters/index.js';
import { sanitizeTerminalText } from '../reporters/pretty.js';
import { RadarStateStore } from '../store/state.js';
import type { RawSignal, ReportFormat, TrackedSignal, WebhookPlatform } from '../types.js';

const DEFAULT_CONFIG_FILENAME = 'radar.config.yaml';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env?: Record<string, string | undefined>;
}

const DEFAULT_IO: CliIo = {
  stdout: (text: string) => {
    process.stdout.write(`${text}\n`);
  },
  stderr: (text: string) => {
    process.stderr.write(`${text}\n`);
  },
};

const VALID_FORMATS = new Set<ReportFormat>(['pretty', 'json', 'markdown', 'html']);
const VALID_PLATFORMS = new Set<WebhookPlatform>([
  'feishu',
  'dingtalk',
  'discord',
  'slack',
  'telegram',
  'generic',
]);

/**
 * 同步读取当前包版本号（无顶层 await，保证可被 createRequire 同步加载）
 */
export function getPackageVersion(): string {
  try {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const pkgPath = resolve(currentDir, '..', '..', 'package.json');
    const raw = readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === 'string' ? parsed.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function formatCliHelp(): string {
  return [
    `frontier-radar v${getPackageVersion()} — 前沿科技与商业机会跨源情报雷达`,
    '',
    '用法:',
    '  frontier-radar init [--out radar.config.yaml] [--force]',
    '  frontier-radar run [options]             (别名: scan)',
    '  frontier-radar notify [options]',
    '  frontier-radar serve-mcp [--state .frontier-radar.state.json] [--snapshot <file>]',
    '  frontier-radar tracks [--config radar.config.yaml]',
    '',
    '常用选项:',
    '  --config <path>          指定 radar.config.yaml 配置文件（默认自动加载当前目录 radar.config.yaml）',
    '  --fixture <path>         回放离线抓取快照 JSON（100% 离线运行，不发外网请求）',
    '  --from-snapshot <path>   notify 模式下直接复用 run --snapshot-out 生成的报告快照，不重复抓取',
    '  --format <type>          报告格式：pretty | json | markdown | html（默认 pretty）',
    '  --json                   等价于 --format json',
    '  --no-color               关闭 pretty 终端彩色输出',
    '  --out <file>             将报告输出写入指定文件（不传则输出到 stdout）',
    '  --state <file>           增量状态库路径（默认 .frontier-radar.state.json）',
    '  --snapshot-out <file>    额外保存最新完整 JSON 快照，供 serve-mcp 只读检索或 notify 复用',
    '  --no-ai                  关闭 AI 深度研判，纯离线确定性四栏摘要',
    '  --top <n>                仅输出评分前 N 条信号',
    '  --min-score <n>          仅输出综合分 >= N 的信号（0–100）',
    '  --track <id>             按赛道 ID 筛选输出',
    '  --timeout <ms>           覆盖网络抓取超时时间（毫秒）',
    '  --dry-run                notify 模式下仅打印脱敏载荷预览，不真正发请求',
    '  --webhook <url>          notify 模式下临时指定单个 Webhook URL',
    '  --platform <type>        指定 Webhook 平台：feishu|dingtalk|discord|slack|telegram|generic',
    '  --chat-id <id>           Telegram Webhook 目标 chat_id',
    '  -v, --version            显示版本号',
    '  -h, --help               显示帮助信息',
  ].join('\n');
}

interface ParsedCliOptions {
  command: string;
  configPath?: string;
  fixturePath?: string;
  fromSnapshotPath?: string;
  format: ReportFormat;
  outPath?: string;
  statePath: string;
  statePathExplicit: boolean;
  snapshotPath?: string;
  snapshotOutPath?: string;
  noAi: boolean;
  top?: number;
  minScore?: number;
  track?: string;
  timeoutMs?: number;
  dryRun: boolean;
  force: boolean;
  noColor: boolean;
  webhookUrl?: string;
  platform?: WebhookPlatform;
  chatId?: string;
  showHelp: boolean;
  showVersion: boolean;
}

function parseCliArgs(argv: readonly string[]): ParsedCliOptions {
  const opts: ParsedCliOptions = {
    command: '',
    format: 'pretty',
    statePath: '.frontier-radar.state.json',
    statePathExplicit: false,
    noAi: false,
    dryRun: false,
    force: false,
    noColor: false,
    showHelp: false,
    showVersion: false,
  };

  let idx = 0;
  if (argv.length === 0) {
    opts.showHelp = true;
    return opts;
  }

  const first = argv[0]!;
  if (first === '-h' || first === '--help') {
    opts.showHelp = true;
    return opts;
  }
  if (first === '-v' || first === '--version') {
    opts.showVersion = true;
    return opts;
  }

  if (!first.startsWith('-')) {
    opts.command = first;
    idx = 1;
  }

  while (idx < argv.length) {
    const token = argv[idx]!;
    switch (token) {
      case '-h':
      case '--help':
        opts.showHelp = true;
        break;
      case '-v':
      case '--version':
        opts.showVersion = true;
        break;
      case '--config':
        opts.configPath = requireArgValue(argv, ++idx, '--config');
        break;
      case '--fixture':
        opts.fixturePath = requireArgValue(argv, ++idx, '--fixture');
        break;
      case '--from-snapshot':
        opts.fromSnapshotPath = requireArgValue(argv, ++idx, '--from-snapshot');
        break;
      case '--format': {
        const val = requireArgValue(argv, ++idx, '--format').toLowerCase();
        if (!VALID_FORMATS.has(val as ReportFormat)) {
          throw new Error(`不支持的输出格式 "${val}"，仅支持 pretty | json | markdown | html`);
        }
        opts.format = val as ReportFormat;
        break;
      }
      case '--json':
        opts.format = 'json';
        break;
      case '--out':
        opts.outPath = requireArgValue(argv, ++idx, '--out');
        break;
      case '--state':
        opts.statePath = requireArgValue(argv, ++idx, '--state');
        opts.statePathExplicit = true;
        break;
      case '--snapshot':
        opts.snapshotPath = requireArgValue(argv, ++idx, '--snapshot');
        break;
      case '--snapshot-out':
        opts.snapshotOutPath = requireArgValue(argv, ++idx, '--snapshot-out');
        break;
      case '--no-ai':
        opts.noAi = true;
        break;
      case '--no-color':
        opts.noColor = true;
        break;
      case '--top': {
        const n = Number(requireArgValue(argv, ++idx, '--top'));
        if (!Number.isInteger(n) || n < 1) {
          throw new Error('--top 必须为正整数');
        }
        opts.top = n;
        break;
      }
      case '--min-score': {
        const n = Number(requireArgValue(argv, ++idx, '--min-score'));
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          throw new Error('--min-score 必须为 0 到 100 之间的数字');
        }
        opts.minScore = n;
        break;
      }
      case '--track':
        opts.track = requireArgValue(argv, ++idx, '--track');
        break;
      case '--timeout': {
        const ms = Number(requireArgValue(argv, ++idx, '--timeout'));
        if (!Number.isInteger(ms) || ms < 1000) {
          throw new Error('--timeout 必须为 >= 1000 的整数毫秒值');
        }
        opts.timeoutMs = ms;
        break;
      }
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--force':
        opts.force = true;
        break;
      case '--webhook': {
        const rawUrl = requireArgValue(argv, ++idx, '--webhook');
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          throw new Error(`--webhook 不是有效的 URL: ${rawUrl}`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`--webhook 仅支持 http/https 协议，收到: ${parsed.protocol}`);
        }
        opts.webhookUrl = rawUrl;
        break;
      }
      case '--platform': {
        const p = requireArgValue(argv, ++idx, '--platform').toLowerCase();
        if (!VALID_PLATFORMS.has(p as WebhookPlatform)) {
          throw new Error(
            `不支持的 Webhook 平台 "${p}"，可选值：feishu | dingtalk | discord | slack | telegram | generic`,
          );
        }
        opts.platform = p as WebhookPlatform;
        break;
      }
      case '--chat-id':
        opts.chatId = requireArgValue(argv, ++idx, '--chat-id');
        break;
      default:
        throw new Error(`未知参数: ${token}（使用 --help 查看帮助）`);
    }
    idx += 1;
  }

  return opts;
}

function requireArgValue(argv: readonly string[], index: number, flag: string): string {
  const val = argv[index];
  if (!val || (val.startsWith('-') && !isNegativeNumberLiteral(val))) {
    throw new Error(`参数 ${flag} 缺少取值`);
  }
  return val;
}

function isNegativeNumberLiteral(val: string): boolean {
  return /^-\d+(\.\d+)?$/.test(val);
}

async function resolveConfigPath(explicitPath?: string): Promise<string | undefined> {
  if (explicitPath !== undefined) {
    return explicitPath;
  }
  const defaultPath = resolve(process.cwd(), DEFAULT_CONFIG_FILENAME);
  try {
    await access(defaultPath, constants.R_OK);
    return defaultPath;
  } catch {
    return undefined;
  }
}

interface LoadedSnapshotReport {
  generatedAt: string;
  items: TrackedSignal[];
  warnings: string[];
}

function tryExtractPipelineReport(parsed: unknown): LoadedSnapshotReport | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Partial<RadarPipelineReport>;
  if (!Array.isArray(obj.items)) {
    return null;
  }
  return {
    generatedAt:
      typeof obj.generatedAt === 'string' && obj.generatedAt.trim()
        ? obj.generatedAt
        : new Date().toISOString(),
    items: obj.items,
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((w): w is string => typeof w === 'string')
      : [],
  };
}

async function loadSnapshotReport(snapshotPath: string): Promise<LoadedSnapshotReport> {
  const raw = await readFile(snapshotPath, 'utf8');
  const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const parsed = JSON.parse(cleaned) as unknown;
  const report = tryExtractPipelineReport(parsed);
  if (!report) {
    throw new Error(
      `快照文件 "${snapshotPath}" 不是有效的 RadarPipelineReport JSON（缺少 items 数组）`,
    );
  }
  return report;
}

async function loadFixtureSignals(fixturePath: string): Promise<{
  signals: RawSignal[];
  now?: Date;
}> {
  const raw = await readFile(fixturePath, 'utf8');
  const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const parsed = JSON.parse(cleaned) as
    | { signals?: RawSignal[]; capturedAt?: string; items?: unknown }
    | RawSignal[];

  if (Array.isArray(parsed)) {
    return { signals: parsed };
  }

  if (!Array.isArray(parsed.signals) && Array.isArray(parsed.items)) {
    throw new Error(
      `文件 "${fixturePath}" 是 RadarPipelineReport 报告快照而非原始抓取夹具；若需直接推送请使用 notify --from-snapshot <path>`,
    );
  }

  const now =
    typeof parsed.capturedAt === 'string' && !Number.isNaN(Date.parse(parsed.capturedAt))
      ? new Date(parsed.capturedAt)
      : undefined;
  return { signals: parsed.signals ?? [], now };
}

function emitWarningsToStderr(warnings: readonly string[], io: CliIo): void {
  if (warnings.length === 0) return;
  io.stderr(`⚠ 运行告警 (${warnings.length}):`);
  for (const warning of warnings) {
    io.stderr(`  - ${sanitizeTerminalText(warning)}`);
  }
}

/**
 * 纯 CLI 主调度函数（无顶层副作用，可直接单测调用）
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  let opts: ParsedCliOptions;
  try {
    opts = parseCliArgs(argv);
  } catch (error) {
    io.stderr(`参数错误: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  if (opts.showVersion) {
    io.stdout(getPackageVersion());
    return 0;
  }

  if (opts.showHelp || !opts.command || opts.command === 'help') {
    io.stdout(formatCliHelp());
    return 0;
  }

  try {
    switch (opts.command) {
      case 'init':
        return await handleInit(opts, io);
      case 'run':
      case 'scan':
        return await handleRun(opts, io);
      case 'notify':
        return await handleNotify(opts, io);
      case 'serve-mcp':
        return await handleServeMcp(opts);
      case 'tracks':
        return await handleTracks(opts, io);
      default:
        io.stderr(`未知子命令: ${opts.command}（使用 frontier-radar --help 查看可用命令）`);
        return 1;
    }
  } catch (error) {
    io.stderr(`执行失败: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

async function handleInit(opts: ParsedCliOptions, io: CliIo): Promise<number> {
  const outPath = opts.outPath ?? 'radar.config.yaml';
  if (!opts.force) {
    try {
      await access(outPath);
      io.stderr(`配置文件已存在: ${outPath}（如需覆盖请附加 --force）`);
      return 1;
    } catch {
      // 文件不存在，继续创建
    }
  }

  await mkdir(dirname(resolve(outPath)), { recursive: true });
  await writeFile(outPath, buildDefaultConfigTemplate(), 'utf8');
  io.stdout(`已生成开箱即用的配置文件（内置 5 大热点赛道）: ${outPath}`);
  return 0;
}

async function handleTracks(opts: ParsedCliOptions, io: CliIo): Promise<number> {
  const resolvedConfigPath = await resolveConfigPath(opts.configPath);
  const config = await loadRadarConfig(resolvedConfigPath);
  for (const track of config.tracks) {
    io.stdout(
      `[${track.enabled ? 'ON ' : 'OFF'}] ${track.id.padEnd(20)} weight=${track.weight.toFixed(2)}  ${track.name}`,
    );
  }
  return 0;
}

async function handleRun(opts: ParsedCliOptions, io: CliIo): Promise<number> {
  const resolvedConfigPath = await resolveConfigPath(opts.configPath);
  const config = await loadRadarConfig(resolvedConfigPath);
  if (opts.timeoutMs !== undefined) {
    config.network.timeoutMs = opts.timeoutMs;
  }

  let fixtureSignals: RawSignal[] | undefined;
  let fixtureNow: Date | undefined;
  if (opts.fixturePath) {
    const loaded = await loadFixtureSignals(opts.fixturePath);
    fixtureSignals = loaded.signals;
    fixtureNow = loaded.now;
  }

  // --fixture 离线演练且未显式传入 --state 时，默认使用纯内存临时状态，避免污染工作区状态库
  const useInMemoryState = Boolean(opts.fixturePath) && !opts.statePathExplicit;
  const stateStore = useInMemoryState
    ? new RadarStateStore()
    : await RadarStateStore.loadFromFile(opts.statePath);
  const report = await runRadarPipeline({
    config,
    signals: fixtureSignals,
    stateStore,
    now: fixtureNow,
    disableAi: opts.noAi,
    env: io.env ?? process.env,
    minScore: opts.minScore,
    trackFilter: opts.track,
    top: opts.top,
  });
  if (!useInMemoryState) {
    await stateStore.saveToFile(opts.statePath);
  }

  if (opts.snapshotOutPath) {
    await mkdir(dirname(resolve(opts.snapshotOutPath)), { recursive: true });
    await writeFile(opts.snapshotOutPath, renderReport(report, 'json'), 'utf8');
  }

  const rendered = renderReport(report, opts.format, {
    tracks: config.tracks,
    useColor: opts.noColor ? false : undefined,
  });

  if (opts.outPath) {
    await mkdir(dirname(resolve(opts.outPath)), { recursive: true });
    await writeFile(opts.outPath, rendered, 'utf8');
    io.stdout(
      `已生成 ${opts.format} 报告 (${report.items.length} 条信号) -> ${opts.outPath}`,
    );
  } else {
    io.stdout(rendered);
  }

  emitWarningsToStderr(report.warnings, io);
  return 0;
}

async function handleNotify(opts: ParsedCliOptions, io: CliIo): Promise<number> {
  const resolvedConfigPath = await resolveConfigPath(opts.configPath);
  const config = await loadRadarConfig(resolvedConfigPath);
  if (opts.timeoutMs !== undefined) {
    config.network.timeoutMs = opts.timeoutMs;
  }
  if (opts.minScore !== undefined) {
    config.notify.minScore = opts.minScore;
  }
  if (opts.top !== undefined) {
    config.notify.maxItems = opts.top;
  }
  if (opts.webhookUrl) {
    config.notify.webhooks = [
      {
        name: 'CLI Webhook',
        url: opts.webhookUrl,
        platform: opts.platform,
        chatId: opts.chatId,
        enabled: true,
      },
    ];
  }

  const enabledTargets = config.notify.webhooks.filter((w) => w.enabled !== false);
  if (enabledTargets.length === 0) {
    io.stderr(
      '未配置任何启用的 Webhook 目标（请在 radar.config.yaml 的 notify.webhooks 中配置，或传入 --webhook <url>）',
    );
    return 1;
  }

  // Telegram 目标前置校验：缺少 chatId 时在抓取与发送前直接报错中止
  for (const target of enabledTargets) {
    const platform = target.platform ?? detectWebhookPlatform(target.url);
    if (platform === 'telegram' && !target.chatId?.trim()) {
      io.stderr(
        `Telegram Webhook 目标 "${target.name}" 缺少 chat_id（请在配置中填写 chatId 或传入 --chat-id <id>）`,
      );
      return 1;
    }
  }

  let reportItems: TrackedSignal[];
  let generatedAt: string;
  let reportWarnings: string[] = [];
  let stateStore: RadarStateStore | null = null;
  let shouldPersistState = false;

  if (opts.fromSnapshotPath) {
    const snapshot = await loadSnapshotReport(opts.fromSnapshotPath);
    reportItems = filterItemsByTrack(snapshot.items, opts.track);
    generatedAt = snapshot.generatedAt;
    reportWarnings = snapshot.warnings;
  } else {
    // 若用户误将 RadarPipelineReport 传给 notify --fixture，友好提示并直接按快照模式复用
    let reusedSnapshot: LoadedSnapshotReport | null = null;
    if (opts.fixturePath) {
      const raw = await readFile(opts.fixturePath, 'utf8');
      const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
      const parsed = JSON.parse(cleaned) as unknown;
      if (!Array.isArray(parsed) && parsed && typeof parsed === 'object' && !('signals' in parsed)) {
        reusedSnapshot = tryExtractPipelineReport(parsed);
      }
    }

    if (reusedSnapshot) {
      io.stderr(
        '提示: 检测到 --fixture 为 RadarPipelineReport 报告快照，已自动按 --from-snapshot 模式直接复用（不重复抓取/覆盖状态）。',
      );
      reportItems = filterItemsByTrack(reusedSnapshot.items, opts.track);
      generatedAt = reusedSnapshot.generatedAt;
      reportWarnings = reusedSnapshot.warnings;
    } else {
      let fixtureSignals: RawSignal[] | undefined;
      let fixtureNow: Date | undefined;
      if (opts.fixturePath) {
        const loaded = await loadFixtureSignals(opts.fixturePath);
        fixtureSignals = loaded.signals;
        fixtureNow = loaded.now;
      }

      const useInMemoryState = Boolean(opts.fixturePath) && !opts.statePathExplicit;
      stateStore = useInMemoryState
        ? new RadarStateStore()
        : await RadarStateStore.loadFromFile(opts.statePath);
      const report = await runRadarPipeline({
        config,
        signals: fixtureSignals,
        stateStore,
        now: fixtureNow,
        disableAi: opts.noAi,
        env: io.env ?? process.env,
        trackFilter: opts.track,
      });

      reportItems = report.items;
      generatedAt = report.generatedAt;
      reportWarnings = report.warnings;
      shouldPersistState = !opts.dryRun && !useInMemoryState;
    }
  }

  emitWarningsToStderr(reportWarnings, io);

  const summary = await dispatchWebhooks({
    items: reportItems,
    generatedAt,
    notifyConfig: config.notify,
    dryRun: opts.dryRun,
    timeoutMs: config.network.timeoutMs,
  });

  if (opts.dryRun) {
    io.stdout(JSON.stringify(summary, null, 2));
    return 0;
  }

  // 仅在至少一个目标发送成功时才落盘增量状态；全部失败时绝不将本轮信号标为已读
  const anySucceeded = summary.results.some((r) => r.ok);
  if (shouldPersistState && stateStore && anySucceeded) {
    await stateStore.saveToFile(opts.statePath);
  }

  let hasFailure = false;
  for (const res of summary.results) {
    if (res.ok) {
      io.stdout(
        `[OK] ${res.name} (${res.platform}) -> ${res.redactedUrl}，推送 ${res.sentCount} 条信号`,
      );
    } else {
      hasFailure = true;
      io.stderr(
        `[FAIL] ${res.name} (${res.platform}) -> ${res.redactedUrl}：${res.error ?? '未知错误'}`,
      );
    }
  }
  return hasFailure ? 1 : 0;
}

function filterItemsByTrack(items: TrackedSignal[], trackFilter?: string): TrackedSignal[] {
  if (!trackFilter) return items;
  const target = trackFilter.trim().toLowerCase();
  if (!target) return items;
  return items.filter((item) =>
    item.matchedTracks.some((t) => t.trackId.toLowerCase() === target),
  );
}

async function handleServeMcp(opts: ParsedCliOptions): Promise<number> {
  await startFrontierRadarMcpServer({
    statePath: opts.statePath,
    snapshotPath: opts.snapshotPath,
    version: getPackageVersion(),
  });
  return 0;
}
