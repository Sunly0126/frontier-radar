import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  ALL_SOURCE_TYPES,
  createSafeRecord,
  isDangerousKey,
  type RadarStateFile,
  type ScoredSignal,
  type SignalDeltaStatus,
  type SourceType,
  type StateEntry,
  type TrackedSignal,
} from '../types.js';

export interface SurgeThresholds {
  /** 综合分较历史最高分提升阈值，默认 8 分 */
  scoreJump: number;
  /** GitHub Stars 绝对增量阈值，默认 100 */
  starsAbsJump: number;
  /** GitHub Stars 相对增幅阈值，默认 0.30（30%） */
  starsRatioJump: number;
}

export const DEFAULT_SURGE_THRESHOLDS: SurgeThresholds = {
  scoreJump: 8,
  starsAbsJump: 100,
  starsRatioJump: 0.3,
};

const VALID_SOURCES = new Set<string>(ALL_SOURCE_TYPES);

/**
 * 本地增量状态库（使用 Map 避免任何原型污染风险）
 */
export class RadarStateStore {
  private readonly entries = new Map<string, StateEntry>();
  private updatedAt: string;

  constructor(initialEntries?: Map<string, StateEntry>, updatedAt?: string) {
    if (initialEntries) {
      for (const [key, val] of initialEntries.entries()) {
        if (!isDangerousKey(key)) {
          this.entries.set(key, { ...val, sources: [...val.sources] });
        }
      }
    }
    this.updatedAt = updatedAt ?? new Date(0).toISOString();
  }

  public get size(): number {
    return this.entries.size;
  }

  public get(fingerprint: string): StateEntry | undefined {
    if (isDangerousKey(fingerprint)) return undefined;
    return this.entries.get(fingerprint);
  }

  public getUpdatedAt(): string {
    return this.updatedAt;
  }

  /**
   * 对比本轮评分结果与历史记录，判定 NEW / SURGING / SEEN 并原地更新状态库
   */
  public applyScoredSignals(
    scoredSignals: readonly ScoredSignal[],
    options: { now?: Date; thresholds?: Partial<SurgeThresholds> } = {},
  ): TrackedSignal[] {
    const nowIso = (options.now ?? new Date()).toISOString();
    const thresholds: SurgeThresholds = {
      ...DEFAULT_SURGE_THRESHOLDS,
      ...options.thresholds,
    };

    const tracked: TrackedSignal[] = [];

    for (const item of scoredSignals) {
      const fp = item.cluster.fingerprint;
      if (isDangerousKey(fp)) continue;

      const prev = this.entries.get(fp);
      const currentStars = item.cluster.metrics.stars;
      const currentPoints = item.cluster.metrics.points;
      const currentSources = item.cluster.sources;

      if (!prev) {
        const entry: StateEntry = {
          fingerprint: fp,
          title: item.cluster.title,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          seenCount: 1,
          maxScore: item.totalScore,
          lastScore: item.totalScore,
          maxStars: currentStars,
          lastStars: currentStars,
          maxPoints: currentPoints,
          sources: [...currentSources],
        };
        this.entries.set(fp, entry);

        tracked.push({
          ...item,
          status: 'NEW',
          scoreDelta: null,
          starsDelta: null,
          newSources: [...currentSources],
          firstSeenAt: nowIso,
        });
        continue;
      }

      const prevSourceSet = new Set<SourceType>(prev.sources);
      const newSources = currentSources.filter((src) => !prevSourceSet.has(src));

      const scoreDeltaFromMax = item.totalScore - prev.maxScore;
      const scoreDeltaFromLast = item.totalScore - prev.lastScore;
      const starsDeltaFromMax = currentStars - prev.maxStars;
      const starsDeltaFromLast = currentStars - prev.lastStars;

      const isScoreSurging = scoreDeltaFromMax >= thresholds.scoreJump;
      const isStarsSurging =
        starsDeltaFromMax >= thresholds.starsAbsJump &&
        (prev.maxStars === 0 || starsDeltaFromMax / prev.maxStars >= thresholds.starsRatioJump);
      const isNewResonanceSource = newSources.length > 0;

      const status: SignalDeltaStatus =
        isScoreSurging || isStarsSurging || isNewResonanceSource ? 'SURGING' : 'SEEN';

      const mergedSources = Array.from(new Set<SourceType>([...prev.sources, ...currentSources])).sort();

      this.entries.set(fp, {
        fingerprint: fp,
        title: item.cluster.title,
        firstSeenAt: prev.firstSeenAt,
        lastSeenAt: nowIso,
        seenCount: prev.seenCount + 1,
        maxScore: Math.max(prev.maxScore, item.totalScore),
        lastScore: item.totalScore,
        maxStars: Math.max(prev.maxStars, currentStars),
        lastStars: currentStars,
        maxPoints: Math.max(prev.maxPoints, currentPoints),
        sources: mergedSources,
      });

      tracked.push({
        ...item,
        status,
        scoreDelta: scoreDeltaFromLast,
        starsDelta: starsDeltaFromLast,
        newSources,
        firstSeenAt: prev.firstSeenAt,
      });
    }

    this.updatedAt = nowIso;
    return tracked;
  }

  /**
   * 序列化为可持久化对象（使用无原型字典确保安全）
   */
  public toJSON(): RadarStateFile {
    const entriesRecord = createSafeRecord<StateEntry>();
    const sortedKeys = Array.from(this.entries.keys()).sort();
    for (const key of sortedKeys) {
      if (isDangerousKey(key)) continue;
      const val = this.entries.get(key)!;
      entriesRecord[key] = { ...val, sources: [...val.sources] };
    }
    return {
      version: 1,
      updatedAt: this.updatedAt,
      entries: entriesRecord,
    };
  }

  /**
   * 从任意 JSON 文本安全反序列化（忽略危险原型键）
   */
  public static fromJSON(rawText: string): RadarStateStore {
    const cleaned = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`状态文件 JSON 解析失败: ${msg}`);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('状态文件根节点必须为 JSON 对象');
    }

    const obj = parsed as Record<string, unknown>;
    if (obj.version !== 1) {
      throw new Error(`不支持的状态文件版本: ${String(obj.version)}`);
    }

    const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString();
    const map = new Map<string, StateEntry>();

    if (obj.entries && typeof obj.entries === 'object' && !Array.isArray(obj.entries)) {
      const rawEntries = obj.entries as Record<string, unknown>;
      for (const key of Object.keys(rawEntries)) {
        if (isDangerousKey(key)) continue;
        const entry = parseStateEntry(key, rawEntries[key]);
        if (entry) {
          map.set(key, entry);
        }
      }
    }

    return new RadarStateStore(map, updatedAt);
  }

  /**
   * 从磁盘加载状态文件；不存在则返回空状态库
   */
  public static async loadFromFile(filePath: string): Promise<RadarStateStore> {
    try {
      const raw = await readFile(filePath, 'utf8');
      const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
      if (!cleaned.trim()) {
        return new RadarStateStore();
      }
      return RadarStateStore.fromJSON(cleaned);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        return new RadarStateStore();
      }
      throw error;
    }
  }

  /**
   * 原子写入状态文件（先写临时文件再 rename 替换，避免中途崩溃损坏文件）
   */
  public async saveToFile(filePath: string): Promise<void> {
    const dir = dirname(filePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = `${JSON.stringify(this.toJSON(), null, 2)}\n`;

    try {
      await writeFile(tmpPath, payload, 'utf8');
      await rename(tmpPath, filePath);
    } catch (error) {
      try {
        await unlink(tmpPath);
      } catch {
        // 清理失败忽略
      }
      throw error;
    }
  }
}

function parseStateEntry(key: string, raw: unknown): StateEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;

  const sources: SourceType[] = [];
  if (Array.isArray(item.sources)) {
    for (const s of item.sources) {
      if (typeof s === 'string' && VALID_SOURCES.has(s)) {
        sources.push(s as SourceType);
      }
    }
  }

  return {
    fingerprint: typeof item.fingerprint === 'string' && item.fingerprint ? item.fingerprint : key,
    title: typeof item.title === 'string' ? item.title : '',
    firstSeenAt: typeof item.firstSeenAt === 'string' ? item.firstSeenAt : new Date(0).toISOString(),
    lastSeenAt: typeof item.lastSeenAt === 'string' ? item.lastSeenAt : new Date(0).toISOString(),
    seenCount: typeof item.seenCount === 'number' && Number.isFinite(item.seenCount) ? item.seenCount : 1,
    maxScore: typeof item.maxScore === 'number' && Number.isFinite(item.maxScore) ? item.maxScore : 0,
    lastScore: typeof item.lastScore === 'number' && Number.isFinite(item.lastScore) ? item.lastScore : 0,
    maxStars: typeof item.maxStars === 'number' && Number.isFinite(item.maxStars) ? item.maxStars : 0,
    lastStars: typeof item.lastStars === 'number' && Number.isFinite(item.lastStars) ? item.lastStars : 0,
    maxPoints: typeof item.maxPoints === 'number' && Number.isFinite(item.maxPoints) ? item.maxPoints : 0,
    sources,
  };
}
