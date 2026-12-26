import type { RadarPipelineReport } from '../engine/pipeline.js';
import type { OpportunityTier, SignalDeltaStatus, TrackedSignal } from '../types.js';

export interface PrettyReportOptions {
  useColor?: boolean;
}

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
} as const;

/**
 * 终端彩色情报简报渲染器
 */
export function renderPrettyReport(
  report: RadarPipelineReport,
  options: PrettyReportOptions = {},
): string {
  const color = options.useColor ?? Boolean(process.stdout.isTTY);
  const c = (code: string, text: string): string => (color ? `${code}${text}${ANSI.reset}` : text);

  const lines: string[] = [];
  const sourceCount = Object.keys(report.bySource).length;

  lines.push(c(ANSI.bold + ANSI.cyan, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'));
  lines.push(
    c(ANSI.bold, '  FRONTIER RADAR · 前沿科技与商业机会跨源情报简报') +
      c(ANSI.gray, `  (${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC)`),
  );
  lines.push(c(ANSI.bold + ANSI.cyan, '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'));
  lines.push(
    `  扫描源: ${c(ANSI.bold, String(sourceCount))}  |  原始信号: ${c(ANSI.bold, String(report.rawSignalCount))}  |  ` +
      `去重聚类: ${c(ANSI.bold, String(report.clusterCount))}  |  跨源共振: ${c(ANSI.bold + ANSI.blue, String(report.summary.resonanceCount))}`,
  );
  lines.push(
    `  分级: ${c(ANSI.red, `HOT=${report.summary.hot}`)}  ${c(ANSI.yellow, `RISING=${report.summary.rising}`)}  ` +
      `${c(ANSI.blue, `WATCH=${report.summary.watch}`)}  ${c(ANSI.gray, `LOW=${report.summary.low}`)}  |  ` +
      `增量: ${c(ANSI.green, `NEW=${report.summary.newCount}`)}  ${c(ANSI.yellow, `SURGING=${report.summary.surgingCount}`)}  ` +
      `研判: ${report.aiSummary.provider}`,
  );
  lines.push('');

  if (report.items.length === 0) {
    lines.push(c(ANSI.gray, '  (当前筛选条件下无匹配信号)'));
    return lines.join('\n');
  }

  for (let i = 0; i < report.items.length; i += 1) {
    const item = report.items[i]!;
    lines.push(...formatPrettyItem(item, i + 1, c));
  }

  if (report.warnings.length > 0) {
    lines.push(c(ANSI.yellow, `  ⚠ 告警 (${report.warnings.length}):`));
    for (const w of report.warnings) {
      lines.push(c(ANSI.gray, `    - ${sanitizeTerminalText(w)}`));
    }
  }

  return lines.join('\n');
}

function formatPrettyItem(
  item: TrackedSignal,
  rank: number,
  c: (code: string, text: string) => string,
): string[] {
  const { cluster, breakdown, matchedTracks, insight } = item;
  const tierBadge = formatTierBadge(item.tier, item.totalScore, c);
  const statusBadge = formatStatusBadge(item.status, c);
  const sourceBadges = cluster.sources.map((s) => c(ANSI.blue, `[${s}]`)).join(' ');
  const trackBadges =
    matchedTracks.length > 0
      ? matchedTracks.map((t) => c(ANSI.cyan, `#${t.trackId}`)).join(' ')
      : c(ANSI.gray, '#general');

  const bar = renderMiniScoreBar(item.totalScore);
  const safeTitle = sanitizeTerminalText(cluster.title);
  const safeUrl = sanitizeTerminalText(cluster.primaryUrl);
  const out: string[] = [
    `${c(ANSI.bold, `${String(rank).padStart(2, ' ')}.`)} ${tierBadge} ${statusBadge} ${c(ANSI.bold, safeTitle)}`,
    `    ${c(ANSI.gray, bar)}  ${sourceBadges}  ${trackBadges}`,
    `    ${c(ANSI.dim, `M:${breakdown.momentum}/25  R:${breakdown.resonance}/25  C:${breakdown.commercial}/20  T:${breakdown.trackFit}/20  N:${breakdown.novelty}/10`)}`,
    `    ${c(ANSI.gray, `链接: ${safeUrl}`)}`,
  ];

  if (insight) {
    out.push(`    ${c(ANSI.green, '本质:')} ${sanitizeTerminalText(insight.essence)}`);
    out.push(`    ${c(ANSI.yellow, '切入:')} ${sanitizeTerminalText(insight.opportunity)}`);
  }
  out.push('');
  return out;
}

function formatTierBadge(
  tier: OpportunityTier,
  score: number,
  c: (code: string, text: string) => string,
): string {
  const label = `[${tier.padEnd(6)} ${String(score).padStart(3)}分]`;
  if (tier === 'HOT') return c(ANSI.bold + ANSI.red, label);
  if (tier === 'RISING') return c(ANSI.bold + ANSI.yellow, label);
  if (tier === 'WATCH') return c(ANSI.blue, label);
  return c(ANSI.gray, label);
}

function formatStatusBadge(
  status: SignalDeltaStatus,
  c: (code: string, text: string) => string,
): string {
  if (status === 'NEW') return c(ANSI.bold + ANSI.green, '[NEW]');
  if (status === 'SURGING') return c(ANSI.bold + ANSI.yellow, '[SURGING]');
  return c(ANSI.gray, '[SEEN]');
}

function renderMiniScoreBar(score: number): string {
  const totalSlots = 12;
  const filled = Math.round((Math.max(0, Math.min(100, score)) / 100) * totalSlots);
  return `[${'█'.repeat(filled)}${'░'.repeat(totalSlots - filled)}]`;
}

/**
 * 线性剥离 ANSI 转义序列与全部 ASCII 控制字符（[\x00-\x1f\x7f]），防止恶意 RSS 注入终端控制符
 */
export function sanitizeTerminalText(input: string): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    const code = input.charCodeAt(i);
    // 剥离 ANSI CSI 序列（ESC [ ... 终止字节 0x40-0x7E）
    if (code === 0x1b && i + 1 < input.length && input.charCodeAt(i + 1) === 0x5b) {
      i += 2;
      while (i < input.length) {
        const c = input.charCodeAt(i);
        i += 1;
        if (c >= 0x40 && c <= 0x7e) {
          break;
        }
      }
      continue;
    }
    // 剥离全部 [\x00-\x1f\x7f] 控制字符
    if (code <= 0x1f || code === 0x7f) {
      i += 1;
      continue;
    }
    out += input[i]!;
    i += 1;
  }
  return out;
}
