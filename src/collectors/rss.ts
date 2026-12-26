import { extractExternalUrls, stripHtmlTags } from '../engine/normalize.js';
import { createSafeRecord, type RawSignal } from '../types.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';
import {
  findDescendants,
  findDirectChild,
  findDirectChildren,
  parseXml,
  type XmlNode,
} from './xml-lite.js';

export interface RssParseOptions {
  feedName: string;
  feedUrl?: string;
  defaultTags?: string[];
  maxItems?: number;
}

/**
 * 通用 RSS 2.0 / Atom 1.0 轻量解析器（纯代码线性解析）
 */
export function parseRssOrAtomXml(
  xml: string,
  fetchedAt: string,
  options: RssParseOptions,
): RawSignal[] {
  const roots = parseXml(xml);
  const rssItems = findDescendants(roots, 'item');
  const atomEntries = rssItems.length === 0 ? findDescendants(roots, 'entry') : [];

  const maxItems = options.maxItems ?? 50;
  const signals: RawSignal[] = [];

  if (rssItems.length > 0) {
    for (const item of rssItems.slice(0, maxItems)) {
      const signal = parseRssItem(item, fetchedAt, options);
      if (signal) signals.push(signal);
    }
  } else {
    for (const entry of atomEntries.slice(0, maxItems)) {
      const signal = parseAtomEntry(entry, fetchedAt, options);
      if (signal) signals.push(signal);
    }
  }

  return signals;
}

function parseRssItem(
  item: XmlNode,
  fetchedAt: string,
  options: RssParseOptions,
): RawSignal | null {
  const title = stripHtmlTags(findDirectChild(item, ['title'])?.text ?? '').trim();
  const link = sanitizeHttpUrl(findDirectChild(item, ['link'])?.text ?? '');
  const guidRaw = findDirectChild(item, ['guid'])?.text.trim() ?? '';
  const guidUrl = sanitizeHttpUrl(guidRaw);
  const primaryUrl = link || guidUrl;
  if (!title || !primaryUrl) {
    return null;
  }

  const rawDesc =
    findDirectChild(item, ['description', 'content:encoded', 'summary'])?.text ?? '';
  const summary = stripHtmlTags(rawDesc);

  const pubDateRaw = findDirectChild(item, ['pubdate', 'dc:date', 'updated'])?.text.trim() ?? '';
  const publishedAt = normalizeIsoDate(pubDateRaw, fetchedAt);

  const authors: string[] = [];
  for (const authorNode of [
    ...findDirectChildren(item, 'author'),
    ...findDirectChildren(item, 'dc:creator'),
  ]) {
    const val = authorNode.text.trim();
    if (val) authors.push(val);
  }

  const tags = new Set<string>(options.defaultTags ?? []);
  for (const catNode of findDirectChildren(item, 'category')) {
    const val = catNode.text.trim().toLowerCase();
    if (val) tags.add(val);
  }

  const externalLinks = new Set<string>(extractExternalUrls(rawDesc));
  externalLinks.add(primaryUrl);

  const rawMeta = createSafeRecord<unknown>();
  rawMeta.feedUrl = options.feedUrl ?? null;
  rawMeta.guid = guidRaw || null;

  return {
    id: `rss:${options.feedName.toLowerCase()}:${guidRaw || primaryUrl}`,
    source: 'rss',
    sourceName: options.feedName,
    title,
    url: primaryUrl,
    canonicalUrl: primaryUrl,
    externalLinks: Array.from(externalLinks),
    summary,
    authors,
    publishedAt,
    fetchedAt,
    tags: Array.from(tags),
    metrics: {},
    rawMeta,
  };
}

function parseAtomEntry(
  entry: XmlNode,
  fetchedAt: string,
  options: RssParseOptions,
): RawSignal | null {
  const title = stripHtmlTags(findDirectChild(entry, ['title'])?.text ?? '').trim();
  const linkNodes = findDirectChildren(entry, 'link');
  let primaryUrl = '';
  for (const ln of linkNodes) {
    const rel = ln.attributes.get('rel') ?? 'alternate';
    const href = sanitizeHttpUrl(ln.attributes.get('href') ?? '');
    if (href && rel === 'alternate') {
      primaryUrl = href;
      break;
    }
    if (!primaryUrl && href) {
      primaryUrl = href;
    }
  }
  if (!primaryUrl) {
    const fallbackLink = sanitizeHttpUrl(findDirectChild(entry, ['id'])?.text ?? '');
    if (fallbackLink) primaryUrl = fallbackLink;
  }

  if (!title || !primaryUrl) {
    return null;
  }

  const rawSummary = findDirectChild(entry, ['summary', 'content'])?.text ?? '';
  const summary = stripHtmlTags(rawSummary);

  const dateRaw = findDirectChild(entry, ['published', 'updated'])?.text.trim() ?? '';
  const publishedAt = normalizeIsoDate(dateRaw, fetchedAt);

  const authors: string[] = [];
  for (const authorNode of findDirectChildren(entry, 'author')) {
    const name = findDirectChild(authorNode, ['name'])?.text.trim() || authorNode.text.trim();
    if (name) authors.push(name);
  }

  const tags = new Set<string>(options.defaultTags ?? []);
  for (const catNode of findDirectChildren(entry, 'category')) {
    const term = (catNode.attributes.get('term') ?? catNode.text).trim().toLowerCase();
    if (term) tags.add(term);
  }

  const externalLinks = new Set<string>(extractExternalUrls(rawSummary));
  externalLinks.add(primaryUrl);

  const idNode = findDirectChild(entry, ['id'])?.text.trim() ?? primaryUrl;
  const rawMeta = createSafeRecord<unknown>();
  rawMeta.feedUrl = options.feedUrl ?? null;

  return {
    id: `rss:${options.feedName.toLowerCase()}:${idNode}`,
    source: 'rss',
    sourceName: options.feedName,
    title,
    url: primaryUrl,
    canonicalUrl: primaryUrl,
    externalLinks: Array.from(externalLinks),
    summary,
    authors,
    publishedAt,
    fetchedAt,
    tags: Array.from(tags),
    metrics: {},
    rawMeta,
  };
}

function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // 非法 URL 忽略
  }
  return '';
}

function normalizeIsoDate(raw: string, fallback: string): string {
  if (!raw) return fallback;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return fallback;
  return new Date(ms).toISOString();
}

/**
 * 通用 RSS / Atom 订阅采集器（所有 URL 必须经 safeFetch 防 SSRF 校验）
 */
export const rssCollector: SignalCollector = {
  source: 'rss',
  async collect(ctx: CollectorContext): Promise<CollectorResult> {
    const cfg = ctx.config.sources.rss;
    if (!cfg.enabled || cfg.feeds.length === 0) {
      return { source: 'rss', signals: [], warnings: [] };
    }

    const fetchedAt = ctx.now.toISOString();
    const signals: RawSignal[] = [];
    const warnings: string[] = [];

    for (const feed of cfg.feeds) {
      if (feed.enabled === false) continue;
      try {
        const res = await ctx.fetcher.fetch(feed.url, {
          timeoutMs: ctx.config.network.timeoutMs,
          maxBytes: ctx.config.network.maxBytes,
          maxRetries: ctx.config.network.maxRetries,
        });
        const items = parseRssOrAtomXml(res.text(), fetchedAt, {
          feedName: feed.name,
          feedUrl: feed.url,
          defaultTags: feed.tags,
          maxItems: cfg.maxItemsPerFeed,
        });
        signals.push(...items);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        warnings.push(`RSS 采集失败 (${feed.name}): ${msg}`);
      }
    }

    return { source: 'rss', signals, warnings };
  },
};
