import type { RawSignal, SourceType } from '../types.js';
import { arxivCollector } from './arxiv.js';
import { githubCollector } from './github.js';
import { hackerNewsCollector } from './hackernews.js';
import { huggingFaceCollector } from './huggingface.js';
import { rssCollector } from './rss.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';

export const DEFAULT_COLLECTORS: readonly SignalCollector[] = [
  githubCollector,
  hackerNewsCollector,
  arxivCollector,
  huggingFaceCollector,
  rssCollector,
] as const;

export interface CollectAllOutput {
  signals: RawSignal[];
  bySource: Map<SourceType, number>;
  warnings: string[];
}

/**
 * 并行调度所有启用的数据源采集器，单个数据源失败不会导致整体中断
 */
export async function collectAllSignals(
  ctx: CollectorContext,
  collectors: readonly SignalCollector[] = DEFAULT_COLLECTORS,
): Promise<CollectAllOutput> {
  const settled = await Promise.all(
    collectors.map(async (collector): Promise<CollectorResult> => {
      try {
        return await collector.collect(ctx);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return {
          source: collector.source,
          signals: [],
          warnings: [`${collector.source} 采集器异常: ${msg}`],
        };
      }
    }),
  );

  const signals: RawSignal[] = [];
  const bySource = new Map<SourceType, number>();
  const warnings: string[] = [];

  for (const result of settled) {
    bySource.set(result.source, (bySource.get(result.source) ?? 0) + result.signals.length);
    signals.push(...result.signals);
    warnings.push(...result.warnings);
  }

  return { signals, bySource, warnings };
}
