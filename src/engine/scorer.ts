import { COMMERCIAL_SIGNAL_TERMS } from '../config/presets.js';
import type {
  OpportunityTier,
  ScoreBreakdown,
  ScoredSignal,
  SignalCluster,
  SourceType,
  TrackConfig,
  TrackMatch,
} from '../types.js';
import { containsPhrase } from './normalize.js';

export interface ScoreOptions {
  tracks: readonly TrackConfig[];
  now?: Date;
}

/**
 * 确定性 0–100 五维机会评分引擎
 * 维度分布：Momentum(25) + Resonance(25) + Commercial(20) + TrackFit(20) + Novelty(10) = 100
 */
export function scoreCluster(cluster: SignalCluster, options: ScoreOptions): ScoredSignal {
  const nowMs = (options.now ?? new Date()).getTime();
  const textCorpus = buildSearchCorpus(cluster);

  const momentum = scoreMomentum(cluster, nowMs);
  const resonance = scoreResonance(cluster);
  const { score: commercial, matchedTerms: matchedCommercialSignals } = scoreCommercial(
    textCorpus.fullLower,
  );
  const { score: trackFit, matchedTracks } = scoreTrackFit(
    textCorpus.titleLower,
    textCorpus.fullLower,
    cluster.sources,
    options.tracks,
  );
  const novelty = scoreNovelty(cluster, nowMs);

  const rawTotal = momentum + resonance + commercial + trackFit + novelty;
  const totalScore = Math.round(clamp(rawTotal, 0, 100));
  const tier = classifyTier(totalScore);

  const breakdown: ScoreBreakdown = {
    momentum: round1(momentum),
    resonance: round1(resonance),
    commercial: round1(commercial),
    trackFit: round1(trackFit),
    novelty: round1(novelty),
  };

  const reasons = buildReasons(
    cluster,
    breakdown,
    matchedTracks,
    matchedCommercialSignals,
  );

  return {
    cluster,
    totalScore,
    tier,
    breakdown,
    matchedTracks,
    matchedCommercialSignals,
    reasons,
  };
}

/**
 * 批量对所有信号簇评分并按综合机会分降序稳定排序
 */
export function scoreAndRankClusters(
  clusters: readonly SignalCluster[],
  options: ScoreOptions,
): ScoredSignal[] {
  const scored = clusters.map((cluster) => scoreCluster(cluster, options));
  scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.breakdown.resonance !== a.breakdown.resonance) {
      return b.breakdown.resonance - a.breakdown.resonance;
    }
    if (b.breakdown.momentum !== a.breakdown.momentum) {
      return b.breakdown.momentum - a.breakdown.momentum;
    }
    return a.cluster.fingerprint.localeCompare(b.cluster.fingerprint);
  });
  return scored;
}

/**
 * 维度 1：动量增速（0–25 分）
 */
function scoreMomentum(cluster: SignalCluster, nowMs: number): number {
  const earliestMs = Date.parse(cluster.earliestPublishedAt);
  const ageDays = Number.isNaN(earliestMs)
    ? 7
    : Math.max(0.25, (nowMs - earliestMs) / 86_400_000);

  const { stars, forks, points, comments, upvotes } = cluster.metrics;
  const engagement =
    stars + 1.5 * points + 2.0 * comments + 4.0 * upvotes + 1.2 * forks;

  if (engagement <= 0) {
    return 0;
  }

  const velocity = engagement / Math.pow(ageDays + 0.5, 0.85);
  return clamp(4.2 * Math.log(1 + velocity), 0, 25);
}

/**
 * 维度 2：跨源共振（0–25 分）
 */
function scoreResonance(cluster: SignalCluster): number {
  const sourceCount = cluster.sources.length;
  let score = 0;

  if (sourceCount <= 1) {
    score = cluster.signals.length > 1 ? 5 : 4;
  } else if (sourceCount === 2) {
    score = 15;
  } else if (sourceCount === 3) {
    score = 22;
  } else {
    score = 25;
  }

  // 高价值跨生态共振加成：学术前沿(arXiv/HF)+开源实现(GitHub) 或 开源(GitHub)+社区热议(HN)
  const hasAcademic =
    cluster.sources.includes('arxiv') || cluster.sources.includes('huggingface');
  const hasGitHub = cluster.sources.includes('github');
  const hasHn = cluster.sources.includes('hackernews');

  if ((hasAcademic && hasGitHub) || (hasGitHub && hasHn)) {
    score += 3;
  }

  return clamp(score, 0, 25);
}

/**
 * 维度 3：商业与落地痛点（0–20 分）
 */
function scoreCommercial(fullLower: string): {
  score: number;
  matchedTerms: string[];
} {
  let raw = 0;
  const matchedTerms: string[] = [];

  for (const term of COMMERCIAL_SIGNAL_TERMS) {
    if (containsPhrase(fullLower, term.phrase)) {
      raw += term.weight;
      matchedTerms.push(term.phrase);
    }
  }

  return {
    score: clamp(raw, 0, 20),
    matchedTerms,
  };
}

/**
 * 维度 4：赛道匹配度（0–20 分）
 */
function scoreTrackFit(
  titleLower: string,
  fullLower: string,
  sources: readonly SourceType[],
  tracks: readonly TrackConfig[],
): { score: number; matchedTracks: TrackMatch[] } {
  const matchedTracks: TrackMatch[] = [];

  for (const track of tracks) {
    if (!track.enabled) continue;

    // 校验信号来源是否命中该赛道允许的数据源集合
    if (!sources.some((s) => track.sources.includes(s))) {
      continue;
    }

    // 检查降噪排除词：命中则跳过该赛道
    let excluded = false;
    for (const ex of track.excludeKeywords) {
      if (containsPhrase(fullLower, ex.toLowerCase())) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;

    let hitPoints = 0;
    const matchedKeywords: string[] = [];

    for (const kw of track.keywords) {
      const kwLower = kw.toLowerCase();
      if (containsPhrase(titleLower, kwLower)) {
        hitPoints += 5.5;
        matchedKeywords.push(kw);
      } else if (containsPhrase(fullLower, kwLower)) {
        hitPoints += 3.5;
        matchedKeywords.push(kw);
      }
    }

    if (matchedKeywords.length > 0) {
      const weighted = clamp(hitPoints * track.weight, 0, 16);
      matchedTracks.push({
        trackId: track.id,
        trackName: track.name,
        score: round1(weighted),
        matchedKeywords,
      });
    }
  }

  matchedTracks.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.trackId.localeCompare(b.trackId);
  });

  if (matchedTracks.length === 0) {
    return { score: 0, matchedTracks: [] };
  }

  const primaryTrackScore = matchedTracks[0]!.score;
  const crossTrackBonus =
    matchedTracks.length >= 2 && matchedTracks[1]!.score >= 6 ? 4 : 0;
  return {
    score: clamp(primaryTrackScore + crossTrackBonus, 0, 20),
    matchedTracks,
  };
}

/**
 * 维度 5：新颖度（0–10 分）
 */
function scoreNovelty(cluster: SignalCluster, nowMs: number): number {
  const earliestMs = Date.parse(cluster.earliestPublishedAt);
  const latestMs = Date.parse(cluster.latestPublishedAt);

  const earliestAgeDays = Number.isNaN(earliestMs)
    ? 7
    : Math.max(0, (nowMs - earliestMs) / 86_400_000);
  const latestAgeDays = Number.isNaN(latestMs)
    ? earliestAgeDays
    : Math.max(0, (nowMs - latestMs) / 86_400_000);

  // 兼顾首创发布时间（权重 60%）与最新共振时间（权重 40%），避免陈年旧闻反复霸榜
  const effectiveAgeDays = 0.6 * earliestAgeDays + 0.4 * latestAgeDays;

  if (effectiveAgeDays <= 1) return 10;
  if (effectiveAgeDays <= 3) return 9;
  if (effectiveAgeDays <= 7) return 7.5;
  if (effectiveAgeDays <= 14) return 5.5;
  if (effectiveAgeDays <= 30) return 3;
  return 1;
}

export function classifyTier(totalScore: number): OpportunityTier {
  if (totalScore >= 75) return 'HOT';
  if (totalScore >= 55) return 'RISING';
  if (totalScore >= 35) return 'WATCH';
  return 'LOW';
}

function buildSearchCorpus(cluster: SignalCluster): {
  titleLower: string;
  fullLower: string;
} {
  const titleParts: string[] = [cluster.title];
  const bodyParts: string[] = [cluster.title, cluster.summary, ...cluster.tags];

  for (const sig of cluster.signals) {
    titleParts.push(sig.title);
    bodyParts.push(sig.title, sig.summary, ...sig.tags);
  }

  return {
    titleLower: titleParts.join(' ').toLowerCase(),
    fullLower: bodyParts.join(' ').toLowerCase(),
  };
}

function buildReasons(
  cluster: SignalCluster,
  breakdown: ScoreBreakdown,
  matchedTracks: TrackMatch[],
  commercialSignals: string[],
): string[] {
  const reasons: string[] = [];

  if (cluster.sources.length >= 2) {
    reasons.push(`跨 ${cluster.sources.length} 源共振（${cluster.sources.join(' + ')}）`);
  }
  if (breakdown.momentum >= 15) {
    const parts: string[] = [];
    if (cluster.metrics.stars > 0) parts.push(`${cluster.metrics.stars} Stars`);
    if (cluster.metrics.points > 0) parts.push(`${cluster.metrics.points} HN Points`);
    if (cluster.metrics.upvotes > 0) parts.push(`${cluster.metrics.upvotes} HF Upvotes`);
    if (parts.length > 0) {
      reasons.push(`高增速动量（${parts.join(' / ')}）`);
    }
  }
  if (commercialSignals.length > 0) {
    reasons.push(`命中落地信号：${commercialSignals.slice(0, 4).join(', ')}`);
  }
  if (matchedTracks.length > 0) {
    reasons.push(
      `归属赛道：${matchedTracks
        .slice(0, 2)
        .map((t) => t.trackId)
        .join(', ')}`,
    );
  }
  return reasons;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}
