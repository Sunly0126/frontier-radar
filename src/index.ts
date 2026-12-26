// 核心类型与工具（纯导出，零顶层副作用，支持 Node 22/24 createRequire 同步加载）
export * from './types.js';

// 网络安全与抓取层
export { isBlockedHostname, isPrivateOrReservedIP, parseIPv4Flexible, parseIPv6 } from './net/ip-guard.js';
export {
  assertSafeUrl,
  ConcurrencyLimiter,
  createSafeFetcher,
  safeFetch,
  SafeFetchError,
  type DnsAddress,
  type DnsLookupFn,
  type FetchImpl,
  type SafeFetcher,
  type SafeFetchErrorCode,
  type SafeFetchOptions,
  type SafeFetchResponse,
} from './net/safe-fetch.js';

// 配置系统与预设赛道
export { COMMERCIAL_SIGNAL_TERMS, createDefaultConfig, DEFAULT_TRACKS } from './config/presets.js';
export { ConfigValidationError, validateAndMergeConfig } from './config/schema.js';
export { loadRadarConfig, parseRadarConfigYaml, stripUtf8Bom } from './config/loader.js';
export { buildDefaultConfigTemplate } from './config/template.js';

// 五大免费数据源采集器与线性 XML 解析器
export type { CollectorContext, CollectorResult, SignalCollector } from './collectors/types.js';
export {
  decodeXmlEntities,
  findDescendants,
  findDirectChild,
  findDirectChildren,
  parseXml,
  type XmlNode,
} from './collectors/xml-lite.js';
export { githubCollector, parseGitHubSearchResponse } from './collectors/github.js';
export { hackerNewsCollector, parseHackerNewsResponse } from './collectors/hackernews.js';
export { arxivCollector, parseArxivAtomXml } from './collectors/arxiv.js';
export { huggingFaceCollector, parseHuggingFaceDailyPapers } from './collectors/huggingface.js';
export { parseRssOrAtomXml, rssCollector, type RssParseOptions } from './collectors/rss.js';
export { collectAllSignals, DEFAULT_COLLECTORS, type CollectAllOutput } from './collectors/index.js';

// 去重共振、评分与端到端管线
export {
  cleanDisplayUrl,
  containsPhrase,
  extractArxivId,
  extractExternalUrls,
  extractGitHubRepo,
  normalizeTitle,
  normalizeUrl,
  parseArxivIdToken,
  stripHtmlTags,
  tokenizeTitle,
} from './engine/normalize.js';
export { clusterSignals, extractSignalIdentifiers } from './engine/cluster.js';
export { classifyTier, scoreAndRankClusters, scoreCluster, type ScoreOptions } from './engine/scorer.js';
export { runRadarPipeline, type RadarPipelineReport, type RunRadarPipelineOptions } from './engine/pipeline.js';

// 本地增量状态库
export {
  DEFAULT_SURGE_THRESHOLDS,
  RadarStateStore,
  type SurgeThresholds,
} from './store/state.js';

// 可选 AI 深度研判与确定性降级
export { buildDeterministicInsight } from './analyst/deterministic.js';
export {
  analyzeSignals,
  parseStructuredInsight,
  resolveAiBackend,
  type AnalyzeSignalsOptions,
  type AnalyzeSignalsResult,
} from './analyst/ai-analyst.js';

// 多格式报告与零外链 HTML 看板
export {
  renderHtmlReport,
  renderJsonReport,
  renderMarkdownReport,
  renderPrettyReport,
  renderReport,
  type RenderReportOptions,
} from './reporters/index.js';
export type { HtmlReportOptions } from './reporters/html.js';
export type { PrettyReportOptions } from './reporters/pretty.js';

// Webhook 增量推送与脱敏
export { redactSecrets, redactWebhookUrl } from './notify/redact.js';
export { detectWebhookPlatform, formatWebhookPayload, type FormatWebhookOptions } from './notify/formatters.js';
export {
  dispatchWebhooks,
  selectSignalsForNotification,
  type WebhookDispatchOptions,
  type WebhookDispatchSummary,
  type WebhookTargetResult,
} from './notify/webhook.js';

// 只读 MCP Server
export {
  createFrontierRadarMcpServer,
  loadReadOnlyRadarDataset,
  startFrontierRadarMcpServer,
  type McpServerSourceOptions,
  type NormalizedMcpSignalRecord,
  type ReadOnlyRadarDataset,
} from './mcp/server.js';

// 无副作用 CLI 运行器重导出
export { formatCliHelp, getPackageVersion, runCli, type CliIo } from './cli/runner.js';
