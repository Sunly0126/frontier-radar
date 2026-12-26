import type { SafeFetcher } from '../net/safe-fetch.js';
import type { RadarConfig, RawSignal, SourceType } from '../types.js';

export interface CollectorContext {
  config: RadarConfig;
  fetcher: SafeFetcher;
  now: Date;
  githubToken?: string;
}

export interface CollectorResult {
  source: SourceType;
  signals: RawSignal[];
  warnings: string[];
}

export interface SignalCollector {
  readonly source: SourceType;
  collect: (ctx: CollectorContext) => Promise<CollectorResult>;
}
