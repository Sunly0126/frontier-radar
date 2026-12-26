/**
 * 核心领域类型定义
 */

export type SourceType = 'github' | 'hackernews' | 'arxiv' | 'huggingface' | 'rss';

export const ALL_SOURCE_TYPES: readonly SourceType[] = [
  'github',
  'hackernews',
  'arxiv',
  'huggingface',
  'rss',
] as const;

export interface SignalMetrics {
  stars?: number;
  forks?: number;
  points?: number;
  comments?: number;
  upvotes?: number;
}

export interface RawSignal {
  /** 源内唯一标识（例如 github:owner/repo、hn:12345、arxiv:2612.01234） */
  id: string;
  /** 来源类型 */
  source: SourceType;
  /** 来源可读名称（例如 GitHub、Hacker News 或自定义 RSS 名称） */
  sourceName: string;
  /** 原始标题或仓库名称 */
  title: string;
  /** 主链接 */
  url: string;
  /** 源内指向的核心外部链接（例如 HN 帖子指向的 GitHub 仓库或官网） */
  canonicalUrl?: string;
  /** 从摘要或正文中抽取出的外部项目/论文链接 */
  externalLinks?: string[];
  /** 摘要或简介 */
  summary: string;
  /** 作者或组织列表 */
  authors: string[];
  /** ISO 8601 发布或创建时间 */
  publishedAt: string;
  /** ISO 8601 采集时间 */
  fetchedAt: string;
  /** 标签或分类列表 */
  tags: string[];
  /** 互动指标 */
  metrics: SignalMetrics;
  /** 可选附加元数据（使用无原型字典保存） */
  rawMeta?: Record<string, unknown>;
}

export interface SignalIdentifiers {
  githubRepos: string[];
  arxivIds: string[];
  normalizedUrls: string[];
  normalizedTitle: string;
  titleTokens: string[];
}

export interface SignalCluster {
  /** 确定性稳定指纹（用于增量状态库追踪） */
  fingerprint: string;
  /** 代表标题 */
  title: string;
  /** 优选代表链接（GitHub > 产品/博客 > 论文 > 讨论页） */
  primaryUrl: string;
  /** 合并后的摘要 */
  summary: string;
  /** 去重后的独立来源类型列表 */
  sources: SourceType[];
  /** 去重后的来源名称列表 */
  sourceNames: string[];
  /** 命中同一事件的所有原始信号 */
  signals: RawSignal[];
  /** 去重后的作者列表 */
  authors: string[];
  /** 去重后的标签列表 */
  tags: string[];
  /** 聚合后的最高可信互动指标 */
  metrics: Required<SignalMetrics>;
  /** 关联的规范化 GitHub 仓库标识（owner/repo） */
  githubRepo?: string;
  /** 关联的规范化 arXiv ID（YYMM.NNNNN） */
  arxivId?: string;
  /** 关联的全部代表外部链接 */
  urls: string[];
  /** 最早发布时间（用于计算动量与新颖度） */
  earliestPublishedAt: string;
  /** 最新发布时间 */
  latestPublishedAt: string;
}

export type OpportunityTier = 'HOT' | 'RISING' | 'WATCH' | 'LOW';

export interface ScoreBreakdown {
  /** 动量增速（0–25） */
  momentum: number;
  /** 跨源共振（0–25） */
  resonance: number;
  /** 商业与落地痛点（0–20） */
  commercial: number;
  /** 赛道匹配度（0–20） */
  trackFit: number;
  /** 新颖度（0–10） */
  novelty: number;
}

export interface TrackMatch {
  trackId: string;
  trackName: string;
  score: number;
  matchedKeywords: string[];
}

export interface ScoredSignal {
  cluster: SignalCluster;
  /** 0–100 整数综合机会分 */
  totalScore: number;
  /** 机会分级 */
  tier: OpportunityTier;
  /** 五维可解释拆解 */
  breakdown: ScoreBreakdown;
  /** 命中的赛道列表（按相关性降序） */
  matchedTracks: TrackMatch[];
  /** 命中的商业与落地痛点关键词 */
  matchedCommercialSignals: string[];
  /** 简明可解释理由列表 */
  reasons: string[];
}

export type SignalDeltaStatus = 'NEW' | 'SURGING' | 'SEEN';

export type InsightProvider = 'openai' | 'gemini' | 'deterministic';

export interface SignalInsight {
  /** 一句话本质 */
  essence: string;
  /** 核心技术或产品突破 */
  breakthrough: string;
  /** 潜在商业/独立开发切入点 */
  opportunity: string;
  /** 建议跟进动作 */
  nextStep: string;
  /** 生成来源：AI 研判或离线确定性降级 */
  source: 'ai' | 'deterministic';
  /** 实际提供方 */
  provider: InsightProvider;
  /** 模型名称（确定性降级时为 deterministic-v1） */
  model: string;
}

export interface TrackedSignal extends ScoredSignal {
  status: SignalDeltaStatus;
  /** 相比上次记录的分差（NEW 时为 null） */
  scoreDelta: number | null;
  /** 相比上次记录的 Star 增量（NEW 时为 null） */
  starsDelta: number | null;
  /** 相比上次记录的新增独立来源 */
  newSources: SourceType[];
  /** 历史首次发现时间 */
  firstSeenAt: string;
  /** 可选深度研判四栏卡片（AI 研判或无 Key 确定性降级） */
  insight?: SignalInsight;
}

export type ReportFormat = 'pretty' | 'json' | 'markdown' | 'html';

export type WebhookPlatform =
  | 'feishu'
  | 'dingtalk'
  | 'discord'
  | 'slack'
  | 'telegram'
  | 'generic';

export interface WebhookTargetConfig {
  name: string;
  url: string;
  platform?: WebhookPlatform;
  /** Telegram 平台必填 chat_id */
  chatId?: string;
  enabled?: boolean;
}

export interface NotifyConfig {
  minScore: number;
  maxItems: number;
  onlyDelta: boolean;
  webhooks: WebhookTargetConfig[];
}

export interface AiConfig {
  enabled: boolean;
  /** 仅对 Top N 高分信号调用大模型，控制 Token 成本 */
  topN: number;
  provider?: 'auto' | 'openai' | 'gemini';
  model?: string;
  baseUrl?: string;
  timeoutMs: number;
}

export interface TrackConfig {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  weight: number;
  keywords: string[];
  excludeKeywords: string[];
  sources: SourceType[];
}

export interface RssFeedConfig {
  name: string;
  url: string;
  tags?: string[];
  enabled?: boolean;
}

export interface SourcesConfig {
  github: {
    enabled: boolean;
    minStars: number;
    maxResults: number;
    queries: string[];
  };
  hackernews: {
    enabled: boolean;
    minPoints: number;
    maxResults: number;
    tags: ('story' | 'show_hn' | 'ask_hn')[];
  };
  arxiv: {
    enabled: boolean;
    categories: string[];
    maxResults: number;
  };
  huggingface: {
    enabled: boolean;
    maxResults: number;
  };
  rss: {
    enabled: boolean;
    maxItemsPerFeed: number;
    feeds: RssFeedConfig[];
  };
}

export interface NetworkConfig {
  timeoutMs: number;
  maxBytes: number;
  maxConcurrency: number;
  maxRetries: number;
}

export interface RadarConfig {
  version: number;
  windowDays: number;
  network: NetworkConfig;
  sources: SourcesConfig;
  tracks: TrackConfig[];
  ai: AiConfig;
  notify: NotifyConfig;
}

export interface StateEntry {
  fingerprint: string;
  title: string;
  firstSeenAt: string;
  lastSeenAt: string;
  seenCount: number;
  maxScore: number;
  lastScore: number;
  maxStars: number;
  lastStars: number;
  maxPoints: number;
  sources: SourceType[];
}

export interface RadarStateFile {
  version: 1;
  updatedAt: string;
  entries: Record<string, StateEntry>;
}

/** 防止原型污染的危险键名集合 */
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isDangerousKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key);
}

/** 创建一个无原型的安全空对象 */
export function createSafeRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}
