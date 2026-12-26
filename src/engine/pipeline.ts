import { analyzeSignals } from '../analyst/ai-analyst.js';
import { collectAllSignals } from '../collectors/index.js';
import type { SignalCollector } from '../collectors/types.js';
import { createDefaultConfig } from '../config/presets.js';
import { createSafeFetcher, type SafeFetcher } from '../net/safe-fetch.js';
import { RadarStateStore, type SurgeThresholds } from '../store/state.js';
import type { InsightProvider, RadarConfig, RawSignal, SourceType, TrackedSignal } from '../types.js';
import { clusterSignals } from './cluster.js';
import { scoreAndRankClusters } from './scorer.js';

export interface RunRadarPipelineOptions {
  config?: RadarConfig;
  /** 若直接提供离线信号数组，则跳过网络采集 */
  signals?: readonly RawSignal[];
  /** 可注入自定义 SafeFetcher（用于离线 Mock 测试） */
  fetcher?: SafeFetcher;
  /** 可注入自定义 AI SafeFetcher（用于离线 Mock AI 研判测试） */
  aiFetcher?: SafeFetcher;
  /** 可注入自定义采集器列表 */
  collectors?: readonly SignalCollector[];
  /** 历史状态库实例；不传则使用全新内存状态库 */
  stateStore?: RadarStateStore;
  /** 自定义当前时间（确保测试 100% 确定性） */
  now?: Date;
  githubToken?: string;
  surgeThresholds?: Partial<SurgeThresholds>;
  /** 显式禁用 AI 研判（等价 --no-ai，仍会生成确定性四栏摘要） */
  disableAi?: boolean;
  /** 自定义环境变量映射 */
  env?: Record<string, string | undefined>;
  /** 可选输出过滤：最低机会分 */
  minScore?: number;
  /** 可选输出过滤：限定赛道 ID */
  trackFilter?: string;
  /** 可选输出过滤：仅保留前 N 条 */
  top?: number;
}

export interface RadarPipelineReport {
  generatedAt: string;
  rawSignalCount: number;
  clusterCount: number;
  bySource: Record<string, number>;
  warnings: string[];
  items: TrackedSignal[];
  aiSummary: {
    provider: InsightProvider;
    aiAnalyzedCount: number;
    deterministicCount: number;
  };
  summary: {
    hot: number;
    rising: number;
    watch: number;
    low: number;
    newCount: number;
    surgingCount: number;
    seenCount: number;
    resonanceCount: number;
  };
}

/**
 * 端到端情报雷达执行管线：采集 -> 跨源去重共振 -> 五维评分排序 -> 增量状态对比
 */
export async function runRadarPipeline(
  options: RunRadarPipelineOptions = {},
): Promise<RadarPipelineReport> {
  const config = options.config ?? createDefaultConfig();
  const now = options.now ?? new Date();
  const stateStore = options.stateStore ?? new RadarStateStore();

  let rawSignals: RawSignal[];
  let warnings: string[] = [];
  const bySourceMap = new Map<SourceType, number>();

  if (options.signals) {
    rawSignals = [...options.signals];
    for (const sig of rawSignals) {
      bySourceMap.set(sig.source, (bySourceMap.get(sig.source) ?? 0) + 1);
    }
  } else {
    const fetcher =
      options.fetcher ??
      createSafeFetcher({
        timeoutMs: config.network.timeoutMs,
        maxBytes: config.network.maxBytes,
        maxConcurrency: config.network.maxConcurrency,
        maxRetries: config.network.maxRetries,
      });

    const collected = await collectAllSignals(
      {
        config,
        fetcher,
        now,
        githubToken: options.githubToken,
      },
      options.collectors,
    );
    rawSignals = collected.signals;
    warnings = collected.warnings;
    for (const [src, cnt] of collected.bySource.entries()) {
      bySourceMap.set(src, cnt);
    }
  }

  const clusters = clusterSignals(rawSignals);
  const scored = scoreAndRankClusters(clusters, { tracks: config.tracks, now });
  const trackedAll = stateStore.applyScoredSignals(scored, {
    now,
    thresholds: options.surgeThresholds,
  });

  // 应用可选筛选条件（最低分 / 赛道 / Top N）
  let filtered = trackedAll;
  if (options.minScore !== undefined) {
    filtered = filtered.filter((item) => item.totalScore >= options.minScore!);
  }
  if (options.trackFilter) {
    const targetTrack = options.trackFilter.trim().toLowerCase();
    filtered = filtered.filter((item) =>
      item.matchedTracks.some((t) => t.trackId.toLowerCase() === targetTrack),
    );
  }
  if (options.top !== undefined && options.top > 0) {
    filtered = filtered.slice(0, options.top);
  }

  // 对筛选后的 Top N 执行可选 AI 深度研判（无 Key 或 disableAi 时自动确定性降级）
  const analyzed = await analyzeSignals(filtered, {
    aiConfig: config.ai,
    disableAi: options.disableAi,
    env: options.env,
    fetcher: options.aiFetcher,
  });
  warnings = [...warnings, ...analyzed.warnings];
  const tracked = analyzed.items;

  const bySourceObj: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [src, cnt] of bySourceMap.entries()) {
    bySourceObj[src] = cnt;
  }

  let hot = 0;
  let rising = 0;
  let watch = 0;
  let low = 0;
  let newCount = 0;
  let surgingCount = 0;
  let seenCount = 0;
  let resonanceCount = 0;

  for (const item of tracked) {
    if (item.tier === 'HOT') hot += 1;
    else if (item.tier === 'RISING') rising += 1;
    else if (item.tier === 'WATCH') watch += 1;
    else low += 1;

    if (item.status === 'NEW') newCount += 1;
    else if (item.status === 'SURGING') surgingCount += 1;
    else seenCount += 1;

    if (item.cluster.sources.length >= 2) {
      resonanceCount += 1;
    }
  }

  return {
    generatedAt: now.toISOString(),
    rawSignalCount: rawSignals.length,
    clusterCount: clusters.length,
    bySource: bySourceObj,
    warnings,
    items: tracked,
    aiSummary: {
      provider: analyzed.providerUsed,
      aiAnalyzedCount: analyzed.aiAnalyzedCount,
      deterministicCount: analyzed.deterministicCount,
    },
    summary: {
      hot,
      rising,
      watch,
      low,
      newCount,
      surgingCount,
      seenCount,
      resonanceCount,
    },
  };
}
