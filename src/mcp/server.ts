import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildDeterministicInsight } from '../analyst/deterministic.js';
import { createDefaultConfig, DEFAULT_TRACKS } from '../config/presets.js';
import { clusterSignals } from '../engine/cluster.js';
import type { RadarPipelineReport } from '../engine/pipeline.js';
import { classifyTier, scoreAndRankClusters } from '../engine/scorer.js';
import { RadarStateStore } from '../store/state.js';
import {
  ALL_SOURCE_TYPES,
  type OpportunityTier,
  type RawSignal,
  type SignalDeltaStatus,
  type SourceType,
  type TrackedSignal,
} from '../types.js';

export interface McpServerSourceOptions {
  statePath?: string;
  snapshotPath?: string;
  version?: string;
}

export interface NormalizedMcpSignalRecord {
  fingerprint: string;
  title: string;
  url: string;
  totalScore: number;
  tier: OpportunityTier;
  status: SignalDeltaStatus;
  sources: SourceType[];
  tracks: string[];
  stars: number;
  points: number;
  comments: number;
  upvotes: number;
  summary: string;
  essence: string;
  opportunity: string;
  nextStep: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ReadOnlyRadarDataset {
  generatedAt: string;
  records: NormalizedMcpSignalRecord[];
  warnings: string[];
  sourceFiles: {
    statePath: string | null;
    snapshotPath: string | null;
  };
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/**
 * 严格只读加载本地快照与增量状态库（绝不修改磁盘文件，绝不发起网络请求）
 */
export async function loadReadOnlyRadarDataset(
  options: McpServerSourceOptions = {},
): Promise<ReadOnlyRadarDataset> {
  const byFingerprint = new Map<string, NormalizedMcpSignalRecord>();
  let generatedAt = new Date(0).toISOString();
  let loadedSnapshotPath: string | null = null;
  let loadedStatePath: string | null = null;
  const warnings: string[] = [];

  // 1. 只读加载最新快照（支持 RadarPipelineReport JSON 或原始 RawSignal 快照 JSON，单文件异常不影响状态库）
  if (options.snapshotPath) {
    try {
      const raw = await readFileIfExists(options.snapshotPath);
      if (raw === null) {
        warnings.push(`指定的快照文件不存在 (${options.snapshotPath})：已忽略并继续加载其余数据源`);
      } else {
        const cleaned = stripBom(raw);
        if (cleaned.trim()) {
          const parsed = JSON.parse(cleaned) as unknown;
          const reportItems = extractTrackedSignalsFromSnapshot(parsed);
          if (reportItems) {
            loadedSnapshotPath = options.snapshotPath;
            generatedAt = reportItems.generatedAt;
            for (const item of reportItems.items) {
              byFingerprint.set(item.cluster.fingerprint, trackedSignalToMcpRecord(item));
            }
          } else {
            warnings.push(`快照文件格式无法识别 (${options.snapshotPath})：已忽略并继续加载其余数据源`);
          }
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      warnings.push(`快照文件加载或解析失败 (${options.snapshotPath}): ${msg}`);
    }
  }

  // 2. 只读加载增量状态库（.frontier-radar.state.json，独立容错）
  const statePathExplicit = options.statePath !== undefined;
  const statePath = options.statePath ?? '.frontier-radar.state.json';
  try {
    const rawState = await readFileIfExists(statePath);
    if (rawState === null) {
      if (statePathExplicit) {
        warnings.push(`指定的状态文件不存在 (${statePath})：已忽略并继续加载其余数据源`);
      }
    } else {
      const cleanedState = stripBom(rawState);
      if (cleanedState.trim()) {
        const store = RadarStateStore.fromJSON(cleanedState);
        loadedStatePath = statePath;
        const jsonState = store.toJSON();
        if (generatedAt === new Date(0).toISOString()) {
          generatedAt = jsonState.updatedAt;
        }

        for (const entry of Object.values(jsonState.entries)) {
          const existing = byFingerprint.get(entry.fingerprint);
          if (existing) {
            existing.firstSeenAt = entry.firstSeenAt;
            existing.lastSeenAt = entry.lastSeenAt;
            continue;
          }

          const derivedUrl = deriveUrlFromFingerprint(entry.fingerprint);
          const status: SignalDeltaStatus = entry.seenCount <= 1 ? 'NEW' : 'SEEN';

          byFingerprint.set(entry.fingerprint, {
            fingerprint: entry.fingerprint,
            title: entry.title || entry.fingerprint,
            url: derivedUrl,
            totalScore: entry.maxScore,
            tier: classifyTier(entry.maxScore),
            status,
            sources: [...entry.sources],
            tracks: [],
            stars: entry.maxStars,
            points: entry.maxPoints,
            comments: 0,
            upvotes: 0,
            summary: '',
            essence: `${entry.title || entry.fingerprint}（历史记录最高 ${entry.maxScore} 分，命中源：${entry.sources.join(' + ')}）`,
            opportunity: '如需完整五维拆解与研判，请配合最新 JSON 快照文件（--snapshot）使用。',
            nextStep: '可运行 frontier-radar run --format json --out .frontier-radar.latest.json 更新完整快照。',
            firstSeenAt: entry.firstSeenAt,
            lastSeenAt: entry.lastSeenAt,
          });
        }
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    warnings.push(`状态文件加载或解析失败 (${statePath}): ${msg}`);
  }

  const records = Array.from(byFingerprint.values()).sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
    return a.fingerprint.localeCompare(b.fingerprint);
  });

  return {
    generatedAt,
    records,
    warnings,
    sourceFiles: {
      statePath: loadedStatePath,
      snapshotPath: loadedSnapshotPath,
    },
  };
}

/**
 * 创建只读 Frontier Radar MCP Server 实例
 */
export function createFrontierRadarMcpServer(options: McpServerSourceOptions = {}): McpServer {
  const server = new McpServer({
    name: 'frontier-radar',
    version: options.version ?? '0.1.0',
  });

  // 工具 1：按赛道、最低机会分、是否跨源共振、是否仅看新增筛选信号
  server.registerTool(
    'list_frontier_signals',
    {
      title: '筛选前沿科技与商业机会信号',
      description:
        '按赛道标签、最低机会分、是否跨源共振（≥2 源）以及是否仅看增量（NEW/SURGING）筛选本地情报库中的信号。严格只读。',
      inputSchema: {
        track: z
          .string()
          .optional()
          .describe('赛道 ID，例如 ai-agents-mcp、multimodal-video、local-ai-devtools、embodied-robotics、indie-oss-saas'),
        minScore: z.number().min(0).max(100).optional().describe('最低综合机会分（0–100）'),
        resonanceOnly: z.boolean().optional().describe('是否仅返回跨源共振（≥2 个独立信息源）信号'),
        newOnly: z.boolean().optional().describe('是否仅返回新增/跃升（NEW 或 SURGING）信号'),
        limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 20'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      const dataset = await loadReadOnlyRadarDataset(options);
      let items = dataset.records;

      if (args.track) {
        const target = args.track.trim().toLowerCase();
        items = items.filter((item) => item.tracks.some((t) => t.toLowerCase() === target));
      }
      if (args.minScore !== undefined) {
        items = items.filter((item) => item.totalScore >= args.minScore!);
      }
      if (args.resonanceOnly) {
        items = items.filter((item) => item.sources.length >= 2);
      }
      if (args.newOnly) {
        items = items.filter((item) => item.status === 'NEW' || item.status === 'SURGING');
      }

      const limit = args.limit ?? 20;
      const sliced = items.slice(0, limit);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                generatedAt: dataset.generatedAt,
                totalMatched: items.length,
                returned: sliced.length,
                warnings: dataset.warnings,
                signals: sliced,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 工具 2：按关键词或来源检索历史信号
  server.registerTool(
    'search_frontier_signals',
    {
      title: '检索历史前沿情报信号',
      description:
        '按关键词（匹配标题、摘要、赛道与研判）或信息来源（github / hackernews / arxiv / huggingface / rss）检索本地情报库。严格只读。',
      inputSchema: {
        query: z.string().optional().describe('检索关键词（不区分大小写）'),
        source: z
          .enum(['github', 'hackernews', 'arxiv', 'huggingface', 'rss'])
          .optional()
          .describe('限定信息源类型'),
        limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 20'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      const dataset = await loadReadOnlyRadarDataset(options);
      let items = dataset.records;

      if (args.source) {
        items = items.filter((item) => item.sources.includes(args.source!));
      }
      if (args.query && args.query.trim()) {
        const q = args.query.trim().toLowerCase();
        items = items.filter((item) => {
          const hay = [
            item.fingerprint,
            item.title,
            item.summary,
            item.essence,
            item.opportunity,
            item.tracks.join(' '),
            item.sources.join(' '),
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        });
      }

      const limit = args.limit ?? 20;
      const sliced = items.slice(0, limit);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                generatedAt: dataset.generatedAt,
                query: args.query ?? null,
                source: args.source ?? null,
                totalMatched: items.length,
                returned: sliced.length,
                warnings: dataset.warnings,
                signals: sliced,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 工具 3：返回各赛道热度统计与 Top 共振热点摘要
  server.registerTool(
    'get_radar_overview',
    {
      title: '获取情报雷达总览与赛道热度',
      description:
        '返回本地情报库的总体统计、各数据源覆盖数、5 大热点赛道热度分布以及 Top 跨源共振热点摘要。严格只读。',
      inputSchema: {
        topN: z.number().int().min(1).max(20).optional().describe('返回的 Top 共振热点数量，默认 5'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      const dataset = await loadReadOnlyRadarDataset(options);
      const topN = args.topN ?? 5;

      const trackCounts = new Map<
        string,
        { trackId: string; name: string; count: number; hotCount: number; maxScore: number }
      >();
      for (const t of DEFAULT_TRACKS) {
        trackCounts.set(t.id, {
          trackId: t.id,
          name: t.name,
          count: 0,
          hotCount: 0,
          maxScore: 0,
        });
      }

      const sourceCounts: Record<string, number> = Object.create(null) as Record<string, number>;
      for (const s of ALL_SOURCE_TYPES) {
        sourceCounts[s] = 0;
      }

      const tierCounts = { HOT: 0, RISING: 0, WATCH: 0, LOW: 0 };
      let resonanceCount = 0;
      let newCount = 0;
      let surgingCount = 0;

      for (const rec of dataset.records) {
        tierCounts[rec.tier] += 1;
        if (rec.sources.length >= 2) resonanceCount += 1;
        if (rec.status === 'NEW') newCount += 1;
        if (rec.status === 'SURGING') surgingCount += 1;

        for (const src of rec.sources) {
          sourceCounts[src] = (sourceCounts[src] ?? 0) + 1;
        }
        for (const trackId of rec.tracks) {
          const stat = trackCounts.get(trackId) ?? {
            trackId,
            name: trackId,
            count: 0,
            hotCount: 0,
            maxScore: 0,
          };
          stat.count += 1;
          if (rec.tier === 'HOT') stat.hotCount += 1;
          if (rec.totalScore > stat.maxScore) stat.maxScore = rec.totalScore;
          trackCounts.set(trackId, stat);
        }
      }

      const topResonance = dataset.records
        .filter((r) => r.sources.length >= 2)
        .slice(0, topN)
        .map((r) => ({
          fingerprint: r.fingerprint,
          title: r.title,
          url: r.url,
          totalScore: r.totalScore,
          tier: r.tier,
          sources: r.sources,
          tracks: r.tracks,
          essence: r.essence,
        }));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                generatedAt: dataset.generatedAt,
                totalSignals: dataset.records.length,
                resonanceCount,
                newCount,
                surgingCount,
                tierCounts,
                sourceCounts,
                tracks: Array.from(trackCounts.values()),
                topResonance,
                warnings: dataset.warnings,
                sourceFiles: dataset.sourceFiles,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

/**
 * 启动 Stdio 只读 MCP Server
 */
export async function startFrontierRadarMcpServer(
  options: McpServerSourceOptions = {},
): Promise<McpServer> {
  const server = createFrontierRadarMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}

function extractTrackedSignalsFromSnapshot(
  parsed: unknown,
): { generatedAt: string; items: TrackedSignal[] } | null {
  if (!parsed || typeof parsed !== 'object') return null;

  // 格式 A：RadarPipelineReport JSON
  const obj = parsed as Partial<RadarPipelineReport> & {
    signals?: RawSignal[];
    capturedAt?: string;
  };
  if (Array.isArray(obj.items)) {
    return {
      generatedAt: typeof obj.generatedAt === 'string' ? obj.generatedAt : new Date().toISOString(),
      items: obj.items,
    };
  }

  // 格式 B：原始 RawSignal[] 或 { signals: RawSignal[] }（纯内存只读聚类评分，不写磁盘）
  const rawSignals = Array.isArray(parsed)
    ? (parsed as RawSignal[])
    : Array.isArray(obj.signals)
      ? obj.signals
      : null;

  if (!rawSignals) return null;

  const now =
    typeof obj.capturedAt === 'string' && !Number.isNaN(Date.parse(obj.capturedAt))
      ? new Date(obj.capturedAt)
      : new Date();
  const cfg = createDefaultConfig();
  const clusters = clusterSignals(rawSignals);
  const scored = scoreAndRankClusters(clusters, { tracks: cfg.tracks, now });
  const tempStore = new RadarStateStore();
  const tracked = tempStore.applyScoredSignals(scored, { now }).map((item) => ({
    ...item,
    insight: buildDeterministicInsight(item),
  }));

  return {
    generatedAt: now.toISOString(),
    items: tracked,
  };
}

function trackedSignalToMcpRecord(item: TrackedSignal): NormalizedMcpSignalRecord {
  const insight = item.insight ?? buildDeterministicInsight(item);
  return {
    fingerprint: item.cluster.fingerprint,
    title: item.cluster.title,
    url: item.cluster.primaryUrl,
    totalScore: item.totalScore,
    tier: item.tier,
    status: item.status,
    sources: [...item.cluster.sources],
    tracks: item.matchedTracks.map((t) => t.trackId),
    stars: item.cluster.metrics.stars,
    points: item.cluster.metrics.points,
    comments: item.cluster.metrics.comments,
    upvotes: item.cluster.metrics.upvotes,
    summary: item.cluster.summary,
    essence: insight.essence,
    opportunity: insight.opportunity,
    nextStep: insight.nextStep,
    firstSeenAt: item.firstSeenAt,
    lastSeenAt: item.cluster.latestPublishedAt,
  };
}

function deriveUrlFromFingerprint(fp: string): string {
  if (fp.startsWith('gh:')) return `https://github.com/${fp.slice(3)}`;
  if (fp.startsWith('arxiv:')) return `https://arxiv.org/abs/${fp.slice(6)}`;
  if (fp.startsWith('url:')) {
    const candidate = fp.slice(4);
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return '';
    }
  }
  return '';
}

async function readFileIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') return null;
    throw error;
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
