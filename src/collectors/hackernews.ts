import { extractExternalUrls, stripHtmlTags } from '../engine/normalize.js';
import { createSafeRecord, type RawSignal } from '../types.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';

interface HnAlgoliaHit {
  objectID: string;
  title?: string | null;
  story_title?: string | null;
  url?: string | null;
  story_url?: string | null;
  story_text?: string | null;
  author?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string | null;
  _tags?: string[];
}

interface HnAlgoliaResponse {
  hits?: HnAlgoliaHit[];
}

/**
 * 解析 HN Algolia Search API JSON 响应为统一 RawSignal 数组
 */
export function parseHackerNewsResponse(
  payload: unknown,
  fetchedAt: string,
): RawSignal[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  const hits = (payload as HnAlgoliaResponse).hits;
  if (!Array.isArray(hits)) {
    return [];
  }

  const signals: RawSignal[] = [];
  for (const hit of hits) {
    if (!hit || typeof hit.objectID !== 'string') {
      continue;
    }
    const title = (hit.title ?? hit.story_title ?? '').trim();
    if (!title) {
      continue;
    }

    const hnDiscussionUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
    const externalUrl = (hit.url ?? hit.story_url ?? '').trim();
    const cleanedBody = hit.story_text ? stripHtmlTags(hit.story_text) : '';

    const externalLinks = new Set<string>(extractExternalUrls(cleanedBody));
    if (externalUrl && (externalUrl.startsWith('http://') || externalUrl.startsWith('https://'))) {
      externalLinks.add(externalUrl);
    }

    const tags = new Set<string>();
    if (Array.isArray(hit._tags)) {
      for (const tag of hit._tags) {
        if (typeof tag === 'string' && !tag.startsWith('author_') && !tag.startsWith('story_')) {
          tags.add(tag.toLowerCase());
        }
      }
    }
    const lowerTitle = title.toLowerCase();
    if (lowerTitle.startsWith('show hn:')) tags.add('show_hn');
    if (lowerTitle.startsWith('ask hn:')) tags.add('ask_hn');

    const rawMeta = createSafeRecord<unknown>();
    rawMeta.objectID = hit.objectID;
    rawMeta.discussionUrl = hnDiscussionUrl;

    signals.push({
      id: `hn:${hit.objectID}`,
      source: 'hackernews',
      sourceName: 'Hacker News',
      title,
      url: hnDiscussionUrl,
      canonicalUrl: externalUrl || hnDiscussionUrl,
      externalLinks: Array.from(externalLinks),
      summary: cleanedBody,
      authors: hit.author ? [hit.author] : [],
      publishedAt: hit.created_at || fetchedAt,
      fetchedAt,
      tags: Array.from(tags),
      metrics: {
        points: typeof hit.points === 'number' && Number.isFinite(hit.points) ? hit.points : 0,
        comments:
          typeof hit.num_comments === 'number' && Number.isFinite(hit.num_comments)
            ? hit.num_comments
            : 0,
      },
      rawMeta,
    });
  }

  return signals;
}

/**
 * Hacker News Algolia API 采集器（覆盖 Top Story / Show HN / Ask HN）
 */
export const hackerNewsCollector: SignalCollector = {
  source: 'hackernews',
  async collect(ctx: CollectorContext): Promise<CollectorResult> {
    const cfg = ctx.config.sources.hackernews;
    if (!cfg.enabled) {
      return { source: 'hackernews', signals: [], warnings: [] };
    }

    const sinceEpochSec = Math.floor(
      (ctx.now.getTime() - ctx.config.windowDays * 86_400_000) / 1000,
    );
    const fetchedAt = ctx.now.toISOString();
    const buckets: RawSignal[][] = [];
    const warnings: string[] = [];

    const tagsToFetch = cfg.tags.length > 0 ? cfg.tags : (['story', 'show_hn'] as const);
    for (const tag of tagsToFetch) {
      const numericFilters = `created_at_i>${sinceEpochSec},points>=${cfg.minPoints}`;
      const url =
        `https://hn.algolia.com/api/v1/search?tags=${encodeURIComponent(tag)}` +
        `&numericFilters=${encodeURIComponent(numericFilters)}` +
        `&hitsPerPage=${Math.min(100, cfg.maxResults)}`;

      try {
        const res = await ctx.fetcher.fetch(url, {
          timeoutMs: ctx.config.network.timeoutMs,
          maxBytes: ctx.config.network.maxBytes,
          maxRetries: ctx.config.network.maxRetries,
        });
        const items = parseHackerNewsResponse(res.json(), fetchedAt);
        // 各 tag 桶内按 points 降序排列，再按 Round-Robin 轮询交错抽取
        items.sort((a, b) => (b.metrics.points ?? 0) - (a.metrics.points ?? 0));
        buckets.push(items);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        warnings.push(`Hacker News 采集失败 (${tag}): ${msg}`);
      }
    }

    return {
      source: 'hackernews',
      signals: selectRoundRobin(buckets, cfg.maxResults),
      warnings,
    };
  },
};

function selectRoundRobin(buckets: readonly RawSignal[][], maxResults: number): RawSignal[] {
  const selected: RawSignal[] = [];
  const seen = new Set<string>();
  const cursors = buckets.map(() => 0);

  while (selected.length < maxResults) {
    let progressed = false;
    for (let b = 0; b < buckets.length && selected.length < maxResults; b += 1) {
      const bucket = buckets[b]!;
      let idx = cursors[b]!;
      while (idx < bucket.length && seen.has(bucket[idx]!.id)) {
        idx += 1;
      }
      if (idx < bucket.length) {
        const item = bucket[idx]!;
        seen.add(item.id);
        selected.push(item);
        cursors[b] = idx + 1;
        progressed = true;
      } else {
        cursors[b] = idx;
      }
    }
    if (!progressed) break;
  }

  return selected;
}
