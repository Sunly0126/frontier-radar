import type { SignalInsight, TrackedSignal } from '../types.js';

/**
 * 确定性四栏研判卡片生成器（零 API Key / --no-ai / 网络异常时的优雅降级实现）
 */
export function buildDeterministicInsight(item: TrackedSignal): SignalInsight {
  const { cluster, breakdown, matchedTracks, matchedCommercialSignals, totalScore, tier } = item;
  const primaryTrack = matchedTracks[0];
  const trackLabel = primaryTrack ? `${primaryTrack.trackName}（${primaryTrack.trackId}）` : '前沿综合方向';

  // 1. 一句话本质
  const summarySnippet = truncateClean(cluster.summary, 92);
  const essence = summarySnippet
    ? `面向「${trackLabel}」的早期信号：${summarySnippet}`
    : `定位在「${trackLabel}」领域的新兴项目/研究（${cluster.sources.join(' + ')} 命中，综合 ${totalScore} 分）。`;

  // 2. 核心技术或产品突破
  const breakthroughParts: string[] = [];
  if (cluster.sources.length >= 2) {
    breakthroughParts.push(
      `已在 ${cluster.sources.length} 个独立信息源形成跨源共振（${cluster.sources.join(' + ')}，共振 ${breakdown.resonance}/25 分）`,
    );
  } else {
    breakthroughParts.push(`当前由 ${cluster.sourceNames[0] ?? cluster.sources[0]} 单源首发`);
  }

  const metricHighlights: string[] = [];
  if (cluster.metrics.stars > 0) metricHighlights.push(`${cluster.metrics.stars} GitHub Stars`);
  if (cluster.metrics.points > 0) metricHighlights.push(`${cluster.metrics.points} HN Points`);
  if (cluster.metrics.comments > 0) metricHighlights.push(`${cluster.metrics.comments} 讨论评论`);
  if (cluster.metrics.upvotes > 0) metricHighlights.push(`${cluster.metrics.upvotes} HF Upvotes`);
  if (metricHighlights.length > 0) {
    breakthroughParts.push(`社区动量突出（${metricHighlights.join('、')}，动量 ${breakdown.momentum}/25 分）`);
  }

  if (cluster.arxivId && cluster.githubRepo) {
    breakthroughParts.push(`同时具备论文（arXiv:${cluster.arxivId}）与开源实现（${cluster.githubRepo}）闭环`);
  }
  const breakthrough = `${breakthroughParts.join('；')}。`;

  // 3. 潜在商业/独立开发切入点
  let opportunity: string;
  if (matchedCommercialSignals.length > 0) {
    const topSignals = matchedCommercialSignals.slice(0, 4).join(' / ');
    opportunity =
      `命中强落地痛点词（${topSignals}，商业落地 ${breakdown.commercial}/20 分），` +
      `可评估托管 SaaS、企业私有化部署、垂类工作流模板或围绕其生态打造插件工具。`;
  } else if (cluster.arxivId) {
    opportunity =
      '当前偏向学术前沿与底层算法验证，短期适合做开源复现、工程化封装或面向开发者的轻量 Demo / API 包装。';
  } else {
    opportunity =
      '商业化信号尚处于早期酝酿阶段，建议重点观察其开源生态采用率与真实用户痛点反馈。';
  }

  // 4. 建议跟进动作
  let nextStep: string;
  if (tier === 'HOT') {
    nextStep = cluster.githubRepo
      ? `优先克隆 ${cluster.githubRepo} 实测核心能力与架构边界，并持续追踪 7 天内 Star 与 Issue 活跃度。`
      : '列入本周高优先级研判清单，精读原文与社区高赞评论并验证可复现性。';
  } else if (tier === 'RISING') {
    nextStep = '纳入重点观察列表，关注下一次版本迭代或跨源扩散信号后再决定是否深度投入。';
  } else if (tier === 'WATCH') {
    nextStep = '保持低成本追踪，待出现第二独立信息源共振或显著 Star 跃升时再复查。';
  } else {
    nextStep = '当前信号强度较低，暂不投入精力，仅保留在历史状态库用于去重。';
  }

  return {
    essence,
    breakthrough,
    opportunity,
    nextStep,
    source: 'deterministic',
    provider: 'deterministic',
    model: 'deterministic-v1',
  };
}

function truncateClean(text: string, maxLen: number): string {
  const cleaned = text.trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen).trimEnd()}...`;
}
