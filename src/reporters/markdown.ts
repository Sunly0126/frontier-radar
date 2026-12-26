import type { RadarPipelineReport } from '../engine/pipeline.js';
import type { OpportunityTier, TrackedSignal } from '../types.js';

const TIER_ORDER: readonly OpportunityTier[] = ['HOT', 'RISING', 'WATCH', 'LOW'];

const TIER_TITLES: Record<OpportunityTier, string> = {
  HOT: 'HOT 高置信强机会（≥75 分）',
  RISING: 'RISING 上升期高潜信号（55–74 分）',
  WATCH: 'WATCH 持续观察信号（35–54 分）',
  LOW: 'LOW 低强度 / 噪音归档（<35 分）',
};

/**
 * 分组 Markdown 简报渲染器（适配 GitHub Issue / 飞书文档 / 周报）
 */
export function renderMarkdownReport(report: RadarPipelineReport): string {
  const lines: string[] = [];
  const sourceEntries = Object.entries(report.bySource).sort(([a], [b]) => a.localeCompare(b));

  lines.push(`# Frontier Radar 前沿科技与商业机会情报简报`);
  lines.push('');
  lines.push(
    `> 生成时间：\`${report.generatedAt}\` · 研判引擎：\`${report.aiSummary.provider}\`（AI=${report.aiSummary.aiAnalyzedCount} / 确定性=${report.aiSummary.deterministicCount}）`,
  );
  lines.push('');
  lines.push('## 一、扫描总览');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| :--- | ---: |');
  lines.push(`| 扫描数据源数 | ${sourceEntries.length} |`);
  lines.push(`| 原始信号总数 | ${report.rawSignalCount} |`);
  lines.push(`| 去重共振后事件数 | ${report.clusterCount} |`);
  lines.push(`| 跨源共振事件（≥2 源） | ${report.summary.resonanceCount} |`);
  lines.push(
    `| 机会分级分布 | HOT: ${report.summary.hot} / RISING: ${report.summary.rising} / WATCH: ${report.summary.watch} / LOW: ${report.summary.low} |`,
  );
  lines.push(
    `| 增量状态分布 | NEW: ${report.summary.newCount} / SURGING: ${report.summary.surgingCount} / SEEN: ${report.summary.seenCount} |`,
  );
  lines.push('');

  if (sourceEntries.length > 0) {
    lines.push(
      `数据源明细：${sourceEntries.map(([src, count]) => `\`${src}\` (${count})`).join(' · ')}`,
    );
    lines.push('');
  }

  lines.push('## 二、分级情报榜单');
  lines.push('');

  for (const tier of TIER_ORDER) {
    const group = report.items.filter((item) => item.tier === tier);
    if (group.length === 0) continue;

    lines.push(`### ${TIER_TITLES[tier]}（${group.length}）`);
    lines.push('');
    for (const item of group) {
      lines.push(...renderMarkdownItem(item));
    }
  }

  if (report.warnings.length > 0) {
    lines.push('## 三、运行告警');
    lines.push('');
    for (const warning of report.warnings) {
      lines.push(`- ${warning}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function renderMarkdownItem(item: TrackedSignal): string[] {
  const { cluster, breakdown, matchedTracks, matchedCommercialSignals, insight } = item;
  const tracks =
    matchedTracks.length > 0
      ? matchedTracks.map((t) => `\`${t.trackId}\``).join(' ')
      : '`general`';
  const sources = cluster.sources.map((s) => `\`${s}\``).join(' + ');

  const metrics: string[] = [];
  if (cluster.metrics.stars > 0) metrics.push(`Stars ${cluster.metrics.stars}`);
  if (cluster.metrics.points > 0) metrics.push(`HN ${cluster.metrics.points} pts`);
  if (cluster.metrics.comments > 0) metrics.push(`Comments ${cluster.metrics.comments}`);
  if (cluster.metrics.upvotes > 0) metrics.push(`HF Upvotes ${cluster.metrics.upvotes}`);

  const safeUrl = sanitizeExternalUrl(cluster.primaryUrl);
  const heading = safeUrl
    ? `#### [${escapeMd(cluster.title)}](${safeUrl})`
    : `#### ${escapeMd(cluster.title)}`;

  const out: string[] = [
    heading,
    '',
    `- **机会评分**：\`${item.totalScore}/100\`（\`${item.tier}\` · \`${item.status}\`）`,
    `- **五维拆解**：动量 \`${breakdown.momentum}/25\` · 共振 \`${breakdown.resonance}/25\` · 商业 \`${breakdown.commercial}/20\` · 赛道 \`${breakdown.trackFit}/20\` · 新颖 \`${breakdown.novelty}/10\``,
    `- **来源共振**：${sources}  |  **归属赛道**：${tracks}`,
  ];

  if (metrics.length > 0) {
    out.push(`- **核心指标**：${metrics.join(' · ')}`);
  }
  if (matchedCommercialSignals.length > 0) {
    out.push(`- **落地痛点词**：${matchedCommercialSignals.map((w) => `\`${w}\``).join(', ')}`);
  }

  if (insight) {
    out.push('');
    out.push(`> **一句话本质**：${collapseLineBreaks(insight.essence)}`);
    out.push(`> **核心突破**：${collapseLineBreaks(insight.breakthrough)}`);
    out.push(`> **商业与独立开发切入点**：${collapseLineBreaks(insight.opportunity)}`);
    out.push(`> **建议跟进**：${collapseLineBreaks(insight.nextStep)}`);
  }

  out.push('');
  return out;
}

function escapeMd(text: string): string {
  return text.replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function collapseLineBreaks(text: string): string {
  return text.replace(/\r?\n|\r/g, ' ').trim();
}

function sanitizeExternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed
      .toString()
      .replaceAll('(', '%28')
      .replaceAll(')', '%29')
      .replaceAll('<', '%3C')
      .replaceAll('>', '%3E')
      .replaceAll('|', '%7C')
      .replaceAll(' ', '%20');
  } catch {
    return '';
  }
}
