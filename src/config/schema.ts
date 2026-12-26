import {
  ALL_SOURCE_TYPES,
  isDangerousKey,
  type RadarConfig,
  type RssFeedConfig,
  type SourceType,
  type TrackConfig,
  type WebhookPlatform,
  type WebhookTargetConfig,
} from '../types.js';
import { createDefaultConfig } from './presets.js';

export class ConfigValidationError extends Error {
  public readonly issues: string[];

  constructor(issues: string[]) {
    super(`配置文件校验失败:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

const VALID_SOURCES = new Set<string>(ALL_SOURCE_TYPES);
const VALID_HN_TAGS = new Set<'story' | 'show_hn' | 'ask_hn'>(['story', 'show_hn', 'ask_hn']);
const VALID_AI_PROVIDERS = new Set<'auto' | 'openai' | 'gemini'>(['auto', 'openai', 'gemini']);
const VALID_WEBHOOK_PLATFORMS = new Set<WebhookPlatform>([
  'feishu',
  'dingtalk',
  'discord',
  'slack',
  'telegram',
  'generic',
]);

/**
 * 校验并将任意解析后的 YAML 对象安全合并为完整的 RadarConfig
 */
export function validateAndMergeConfig(raw: unknown): RadarConfig {
  const defaults = createDefaultConfig();

  if (raw === null || raw === undefined) {
    return defaults;
  }

  if (!isPlainObject(raw)) {
    throw new ConfigValidationError(['配置根节点必须是一个 YAML 映射对象']);
  }

  const issues: string[] = [];
  assertNoDangerousKeys(raw, 'root', issues);

  // version
  if (raw.version !== undefined) {
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version !== 1) {
      issues.push('version 必须为整数 1');
    }
  }

  // windowDays
  if (raw.windowDays !== undefined) {
    if (!isPositiveIntInRange(raw.windowDays, 1, 90)) {
      issues.push('windowDays 必须为 1 到 90 之间的整数');
    } else {
      defaults.windowDays = raw.windowDays;
    }
  }

  // network
  if (raw.network !== undefined) {
    if (!isPlainObject(raw.network)) {
      issues.push('network 必须为对象');
    } else {
      if (raw.network.timeoutMs !== undefined) {
        if (!isPositiveIntInRange(raw.network.timeoutMs, 1000, 120_000)) {
          issues.push('network.timeoutMs 必须为 1000 到 120000 之间的整数');
        } else {
          defaults.network.timeoutMs = raw.network.timeoutMs;
        }
      }
      if (raw.network.maxBytes !== undefined) {
        if (!isPositiveIntInRange(raw.network.maxBytes, 1024, 50 * 1024 * 1024)) {
          issues.push('network.maxBytes 必须为 1024 到 52428800 之间的整数');
        } else {
          defaults.network.maxBytes = raw.network.maxBytes;
        }
      }
      if (raw.network.maxConcurrency !== undefined) {
        if (!isPositiveIntInRange(raw.network.maxConcurrency, 1, 16)) {
          issues.push('network.maxConcurrency 必须为 1 到 16 之间的整数');
        } else {
          defaults.network.maxConcurrency = raw.network.maxConcurrency;
        }
      }
      if (raw.network.maxRetries !== undefined) {
        if (
          typeof raw.network.maxRetries !== 'number' ||
          !Number.isInteger(raw.network.maxRetries) ||
          raw.network.maxRetries < 0 ||
          raw.network.maxRetries > 5
        ) {
          issues.push('network.maxRetries 必须为 0 到 5 之间的整数');
        } else {
          defaults.network.maxRetries = raw.network.maxRetries;
        }
      }
    }
  }

  // sources
  if (raw.sources !== undefined) {
    if (!isPlainObject(raw.sources)) {
      issues.push('sources 必须为对象');
    } else {
      mergeSources(raw.sources, defaults, issues);
    }
  }

  // tracks（按 track.id 合并：已有默认赛道覆盖，新增赛道追加）
  if (raw.tracks !== undefined) {
    if (!Array.isArray(raw.tracks)) {
      issues.push('tracks 必须为数组');
    } else {
      mergeTracks(raw.tracks, defaults, issues);
    }
  }

  // ai
  if (raw.ai !== undefined) {
    if (!isPlainObject(raw.ai)) {
      issues.push('ai 必须为对象');
    } else {
      mergeAiConfig(raw.ai, defaults, issues);
    }
  }

  // notify
  if (raw.notify !== undefined) {
    if (!isPlainObject(raw.notify)) {
      issues.push('notify 必须为对象');
    } else {
      mergeNotifyConfig(raw.notify, defaults, issues);
    }
  }

  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }

  return defaults;
}

function mergeAiConfig(
  rawAi: Record<string, unknown>,
  target: RadarConfig,
  issues: string[],
): void {
  if (rawAi.enabled !== undefined) {
    if (typeof rawAi.enabled !== 'boolean') issues.push('ai.enabled 必须为布尔值');
    else target.ai.enabled = rawAi.enabled;
  }
  if (rawAi.topN !== undefined) {
    if (!isPositiveIntInRange(rawAi.topN, 1, 50)) {
      issues.push('ai.topN 必须为 1 到 50 之间的整数');
    } else {
      target.ai.topN = rawAi.topN;
    }
  }
  if (rawAi.provider !== undefined) {
    if (typeof rawAi.provider === 'string' && VALID_AI_PROVIDERS.has(rawAi.provider as 'auto' | 'openai' | 'gemini')) {
      target.ai.provider = rawAi.provider as 'auto' | 'openai' | 'gemini';
    } else {
      issues.push('ai.provider 必须为 auto、openai 或 gemini');
    }
  }
  if (rawAi.model !== undefined) {
    if (typeof rawAi.model !== 'string' || !rawAi.model.trim()) {
      issues.push('ai.model 必须为非空字符串');
    } else {
      target.ai.model = rawAi.model.trim();
    }
  }
  if (rawAi.baseUrl !== undefined) {
    if (typeof rawAi.baseUrl !== 'string' || !isHttpOrHttpsUrl(rawAi.baseUrl)) {
      issues.push('ai.baseUrl 必须为合法的 http/https URL');
    } else {
      target.ai.baseUrl = rawAi.baseUrl.trim();
    }
  }
  if (rawAi.timeoutMs !== undefined) {
    if (!isPositiveIntInRange(rawAi.timeoutMs, 1000, 120_000)) {
      issues.push('ai.timeoutMs 必须为 1000 到 120000 之间的整数');
    } else {
      target.ai.timeoutMs = rawAi.timeoutMs;
    }
  }
}

function mergeNotifyConfig(
  rawNotify: Record<string, unknown>,
  target: RadarConfig,
  issues: string[],
): void {
  if (rawNotify.minScore !== undefined) {
    if (!isNonNegativeIntInRange(rawNotify.minScore, 0, 100)) {
      issues.push('notify.minScore 必须为 0 到 100 之间的整数');
    } else {
      target.notify.minScore = rawNotify.minScore;
    }
  }
  if (rawNotify.maxItems !== undefined) {
    if (!isPositiveIntInRange(rawNotify.maxItems, 1, 50)) {
      issues.push('notify.maxItems 必须为 1 到 50 之间的整数');
    } else {
      target.notify.maxItems = rawNotify.maxItems;
    }
  }
  if (rawNotify.onlyDelta !== undefined) {
    if (typeof rawNotify.onlyDelta !== 'boolean') {
      issues.push('notify.onlyDelta 必须为布尔值');
    } else {
      target.notify.onlyDelta = rawNotify.onlyDelta;
    }
  }
  if (rawNotify.webhooks !== undefined) {
    if (!Array.isArray(rawNotify.webhooks)) {
      issues.push('notify.webhooks 必须为数组');
    } else {
      const list: WebhookTargetConfig[] = [];
      for (let i = 0; i < rawNotify.webhooks.length; i += 1) {
        const wh = rawNotify.webhooks[i];
        if (!isPlainObject(wh)) {
          issues.push(`notify.webhooks[${i}] 必须为对象`);
          continue;
        }
        if (typeof wh.name !== 'string' || !wh.name.trim()) {
          issues.push(`notify.webhooks[${i}].name 必须为非空字符串`);
          continue;
        }
        if (typeof wh.url !== 'string' || !isHttpOrHttpsUrl(wh.url)) {
          issues.push(`notify.webhooks[${i}].url 必须为合法的 http/https URL`);
          continue;
        }
        let platform: WebhookPlatform | undefined;
        if (wh.platform !== undefined) {
          if (typeof wh.platform === 'string' && VALID_WEBHOOK_PLATFORMS.has(wh.platform as WebhookPlatform)) {
            platform = wh.platform as WebhookPlatform;
          } else {
            issues.push(`notify.webhooks[${i}].platform 不支持: ${String(wh.platform)}`);
            continue;
          }
        }
        const chatId =
          typeof wh.chatId === 'string' && wh.chatId.trim() ? wh.chatId.trim() : undefined;
        list.push({
          name: wh.name.trim(),
          url: wh.url.trim(),
          platform,
          chatId,
          enabled: wh.enabled === undefined ? true : Boolean(wh.enabled),
        });
      }
      target.notify.webhooks = list;
    }
  }
}

function mergeSources(
  rawSources: Record<string, unknown>,
  target: RadarConfig,
  issues: string[],
): void {
  // GitHub
  if (rawSources.github !== undefined) {
    if (!isPlainObject(rawSources.github)) {
      issues.push('sources.github 必须为对象');
    } else {
      const gh = rawSources.github;
      if (gh.enabled !== undefined) {
        if (typeof gh.enabled !== 'boolean') issues.push('sources.github.enabled 必须为布尔值');
        else target.sources.github.enabled = gh.enabled;
      }
      if (gh.minStars !== undefined) {
        if (!isNonNegativeIntInRange(gh.minStars, 0, 100_000)) {
          issues.push('sources.github.minStars 必须为 0 到 100000 之间的整数');
        } else {
          target.sources.github.minStars = gh.minStars;
        }
      }
      if (gh.maxResults !== undefined) {
        if (!isPositiveIntInRange(gh.maxResults, 1, 100)) {
          issues.push('sources.github.maxResults 必须为 1 到 100 之间的整数');
        } else {
          target.sources.github.maxResults = gh.maxResults;
        }
      }
      if (gh.queries !== undefined) {
        const queries = validateStringArray(gh.queries, 'sources.github.queries', issues);
        if (queries) target.sources.github.queries = queries;
      }
    }
  }

  // Hacker News
  if (rawSources.hackernews !== undefined) {
    if (!isPlainObject(rawSources.hackernews)) {
      issues.push('sources.hackernews 必须为对象');
    } else {
      const hn = rawSources.hackernews;
      if (hn.enabled !== undefined) {
        if (typeof hn.enabled !== 'boolean') issues.push('sources.hackernews.enabled 必须为布尔值');
        else target.sources.hackernews.enabled = hn.enabled;
      }
      if (hn.minPoints !== undefined) {
        if (!isNonNegativeIntInRange(hn.minPoints, 0, 10_000)) {
          issues.push('sources.hackernews.minPoints 必须为 0 到 10000 之间的整数');
        } else {
          target.sources.hackernews.minPoints = hn.minPoints;
        }
      }
      if (hn.maxResults !== undefined) {
        if (!isPositiveIntInRange(hn.maxResults, 1, 200)) {
          issues.push('sources.hackernews.maxResults 必须为 1 到 200 之间的整数');
        } else {
          target.sources.hackernews.maxResults = hn.maxResults;
        }
      }
      if (hn.tags !== undefined) {
        if (!Array.isArray(hn.tags) || hn.tags.length === 0) {
          issues.push('sources.hackernews.tags 必须为非空数组（story / show_hn / ask_hn）');
        } else {
          const validTags: ('story' | 'show_hn' | 'ask_hn')[] = [];
          for (const tag of hn.tags) {
            if (typeof tag === 'string' && VALID_HN_TAGS.has(tag as 'story' | 'show_hn' | 'ask_hn')) {
              validTags.push(tag as 'story' | 'show_hn' | 'ask_hn');
            } else {
              issues.push(`sources.hackernews.tags 包含不支持的标签: ${String(tag)}`);
            }
          }
          if (validTags.length > 0) target.sources.hackernews.tags = validTags;
        }
      }
    }
  }

  // arXiv
  if (rawSources.arxiv !== undefined) {
    if (!isPlainObject(rawSources.arxiv)) {
      issues.push('sources.arxiv 必须为对象');
    } else {
      const ax = rawSources.arxiv;
      if (ax.enabled !== undefined) {
        if (typeof ax.enabled !== 'boolean') issues.push('sources.arxiv.enabled 必须为布尔值');
        else target.sources.arxiv.enabled = ax.enabled;
      }
      if (ax.categories !== undefined) {
        const categories = validateStringArray(ax.categories, 'sources.arxiv.categories', issues);
        if (categories) {
          if (categories.length === 0) {
            issues.push('sources.arxiv.categories 不能为空');
          } else {
            target.sources.arxiv.categories = categories;
          }
        }
      }
      if (ax.maxResults !== undefined) {
        if (!isPositiveIntInRange(ax.maxResults, 1, 100)) {
          issues.push('sources.arxiv.maxResults 必须为 1 到 100 之间的整数');
        } else {
          target.sources.arxiv.maxResults = ax.maxResults;
        }
      }
    }
  }

  // Hugging Face
  if (rawSources.huggingface !== undefined) {
    if (!isPlainObject(rawSources.huggingface)) {
      issues.push('sources.huggingface 必须为对象');
    } else {
      const hf = rawSources.huggingface;
      if (hf.enabled !== undefined) {
        if (typeof hf.enabled !== 'boolean') issues.push('sources.huggingface.enabled 必须为布尔值');
        else target.sources.huggingface.enabled = hf.enabled;
      }
      if (hf.maxResults !== undefined) {
        if (!isPositiveIntInRange(hf.maxResults, 1, 100)) {
          issues.push('sources.huggingface.maxResults 必须为 1 到 100 之间的整数');
        } else {
          target.sources.huggingface.maxResults = hf.maxResults;
        }
      }
    }
  }

  // RSS
  if (rawSources.rss !== undefined) {
    if (!isPlainObject(rawSources.rss)) {
      issues.push('sources.rss 必须为对象');
    } else {
      const rss = rawSources.rss;
      if (rss.enabled !== undefined) {
        if (typeof rss.enabled !== 'boolean') issues.push('sources.rss.enabled 必须为布尔值');
        else target.sources.rss.enabled = rss.enabled;
      }
      if (rss.maxItemsPerFeed !== undefined) {
        if (!isPositiveIntInRange(rss.maxItemsPerFeed, 1, 100)) {
          issues.push('sources.rss.maxItemsPerFeed 必须为 1 到 100 之间的整数');
        } else {
          target.sources.rss.maxItemsPerFeed = rss.maxItemsPerFeed;
        }
      }
      if (rss.feeds !== undefined) {
        if (!Array.isArray(rss.feeds)) {
          issues.push('sources.rss.feeds 必须为数组');
        } else {
          const parsedFeeds: RssFeedConfig[] = [];
          for (let i = 0; i < rss.feeds.length; i += 1) {
            const feed = rss.feeds[i];
            if (!isPlainObject(feed)) {
              issues.push(`sources.rss.feeds[${i}] 必须为对象`);
              continue;
            }
            if (typeof feed.name !== 'string' || !feed.name.trim()) {
              issues.push(`sources.rss.feeds[${i}].name 必须为非空字符串`);
              continue;
            }
            if (typeof feed.url !== 'string' || !isHttpOrHttpsUrl(feed.url)) {
              issues.push(`sources.rss.feeds[${i}].url 必须为合法的 http/https URL`);
              continue;
            }
            const tags =
              feed.tags === undefined
                ? []
                : (validateStringArray(feed.tags, `sources.rss.feeds[${i}].tags`, issues) ?? []);
            const enabled = feed.enabled === undefined ? true : Boolean(feed.enabled);
            parsedFeeds.push({
              name: feed.name.trim(),
              url: feed.url.trim(),
              tags,
              enabled,
            });
          }
          target.sources.rss.feeds = parsedFeeds;
        }
      }
    }
  }
}

function mergeTracks(rawTracks: unknown[], target: RadarConfig, issues: string[]): void {
  const trackMap = new Map<string, TrackConfig>();
  for (const track of target.tracks) {
    trackMap.set(track.id, track);
  }

  for (let i = 0; i < rawTracks.length; i += 1) {
    const item = rawTracks[i];
    if (!isPlainObject(item)) {
      issues.push(`tracks[${i}] 必须为对象`);
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) {
      issues.push(`tracks[${i}].id 必须为非空字符串`);
      continue;
    }
    const id = item.id.trim();
    if (isDangerousKey(id)) {
      issues.push(`tracks[${i}].id 包含不允许的保留标识符: ${id}`);
      continue;
    }

    const existing = trackMap.get(id);
    if (existing) {
      if (item.name !== undefined) {
        if (typeof item.name !== 'string' || !item.name.trim()) {
          issues.push(`tracks[${i}].name 必须为非空字符串`);
        } else {
          existing.name = item.name.trim();
        }
      }
      if (item.description !== undefined) {
        if (typeof item.description !== 'string') {
          issues.push(`tracks[${i}].description 必须为字符串`);
        } else {
          existing.description = item.description.trim();
        }
      }
      if (item.enabled !== undefined) {
        if (typeof item.enabled !== 'boolean') {
          issues.push(`tracks[${i}].enabled 必须为布尔值`);
        } else {
          existing.enabled = item.enabled;
        }
      }
      if (item.weight !== undefined) {
        if (typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight <= 0 || item.weight > 3) {
          issues.push(`tracks[${i}].weight 必须为 (0, 3] 之间的数字`);
        } else {
          existing.weight = item.weight;
        }
      }
      if (item.keywords !== undefined) {
        const kw = validateStringArray(item.keywords, `tracks[${i}].keywords`, issues);
        if (kw) existing.keywords = kw;
      }
      if (item.excludeKeywords !== undefined) {
        const ex = validateStringArray(item.excludeKeywords, `tracks[${i}].excludeKeywords`, issues);
        if (ex) existing.excludeKeywords = ex;
      }
      if (item.sources !== undefined) {
        const sources = validateSourceTypes(item.sources, `tracks[${i}].sources`, issues);
        if (sources) existing.sources = sources;
      }
    } else {
      // 新增自定义赛道
      if (typeof item.name !== 'string' || !item.name.trim()) {
        issues.push(`自定义赛道 tracks[${i}] (${id}) 必须提供非空 name`);
        continue;
      }
      const keywords = validateStringArray(item.keywords, `tracks[${i}].keywords`, issues);
      if (!keywords || keywords.length === 0) {
        issues.push(`自定义赛道 tracks[${i}] (${id}) 必须提供至少一个 keyword`);
        continue;
      }
      const excludeKeywords =
        item.excludeKeywords === undefined
          ? []
          : (validateStringArray(item.excludeKeywords, `tracks[${i}].excludeKeywords`, issues) ?? []);
      const sources =
        item.sources === undefined
          ? [...ALL_SOURCE_TYPES]
          : (validateSourceTypes(item.sources, `tracks[${i}].sources`, issues) ?? [...ALL_SOURCE_TYPES]);
      const weight = item.weight === undefined ? 1.0 : item.weight;
      if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0 || weight > 3) {
        issues.push(`tracks[${i}].weight 必须为 (0, 3] 之间的数字`);
        continue;
      }

      const newTrack: TrackConfig = {
        id,
        name: item.name.trim(),
        description: typeof item.description === 'string' ? item.description.trim() : '',
        enabled: item.enabled === undefined ? true : Boolean(item.enabled),
        weight,
        keywords,
        excludeKeywords,
        sources,
      };
      trackMap.set(id, newTrack);
    }
  }

  target.tracks = Array.from(trackMap.values());
}

function validateStringArray(value: unknown, path: string, issues: string[]): string[] | null {
  if (!Array.isArray(value)) {
    issues.push(`${path} 必须为字符串数组`);
    return null;
  }
  const result: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (typeof item !== 'string' || !item.trim()) {
      issues.push(`${path}[${i}] 必须为非空字符串`);
      return null;
    }
    result.push(item.trim());
  }
  return result;
}

function validateSourceTypes(value: unknown, path: string, issues: string[]): SourceType[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push(`${path} 必须为非空数据源数组`);
    return null;
  }
  const result: SourceType[] = [];
  for (const item of value) {
    if (typeof item === 'string' && VALID_SOURCES.has(item)) {
      result.push(item as SourceType);
    } else {
      issues.push(`${path} 包含无效数据源: ${String(item)}`);
    }
  }
  return result;
}

function assertNoDangerousKeys(node: unknown, path: string, issues: string[]): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertNoDangerousKeys(node[i], `${path}[${i}]`, issues);
    }
    return;
  }
  if (!isPlainObject(node)) {
    return;
  }
  for (const key of Object.keys(node)) {
    if (isDangerousKey(key)) {
      issues.push(`检测到不安全的保留键名 "${key}"（位于 ${path}）`);
      continue;
    }
    assertNoDangerousKeys(node[key], `${path}.${key}`, issues);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isNonNegativeIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
