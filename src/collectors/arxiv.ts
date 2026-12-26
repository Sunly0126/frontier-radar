import { extractArxivId, extractExternalUrls } from '../engine/normalize.js';
import { createSafeRecord, type RawSignal } from '../types.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';
import { findDescendants, findDirectChild, findDirectChildren, parseXml } from './xml-lite.js';

/**
 * 解析 arXiv Atom XML 为统一 RawSignal 数组
 */
export function parseArxivAtomXml(xml: string, fetchedAt: string): RawSignal[] {
  const roots = parseXml(xml);
  const entries = findDescendants(roots, 'entry');
  const signals: RawSignal[] = [];

  for (const entry of entries) {
    const rawId = findDirectChild(entry, ['id'])?.text.trim() ?? '';
    const title = collapseWhitespace(findDirectChild(entry, ['title'])?.text ?? '');
    if (!title || !rawId) {
      continue;
    }

    const summary = collapseWhitespace(findDirectChild(entry, ['summary'])?.text ?? '');
    const publishedAt =
      findDirectChild(entry, ['published', 'updated'])?.text.trim() || fetchedAt;

    const arxivId = extractArxivId(rawId);
    const primaryUrl = arxivId ? `https://arxiv.org/abs/${arxivId}` : rawId;

    const authors: string[] = [];
    for (const authorNode of findDirectChildren(entry, 'author')) {
      const name = findDirectChild(authorNode, ['name'])?.text.trim();
      if (name) authors.push(name);
    }

    const tags = new Set<string>();
    for (const catNode of findDirectChildren(entry, 'category')) {
      const term = catNode.attributes.get('term')?.trim();
      if (term) tags.add(term);
    }

    const externalLinks = new Set<string>(extractExternalUrls(summary));
    const commentNode = findDirectChild(entry, ['arxiv:comment']);
    const comment = commentNode ? collapseWhitespace(commentNode.text) : '';
    if (comment) {
      for (const link of extractExternalUrls(comment)) {
        externalLinks.add(link);
      }
    }

    const rawMeta = createSafeRecord<unknown>();
    rawMeta.arxivId = arxivId;
    rawMeta.comment = comment || null;

    signals.push({
      id: arxivId ? `arxiv:${arxivId}` : `arxiv:${rawId}`,
      source: 'arxiv',
      sourceName: 'arXiv',
      title,
      url: primaryUrl,
      canonicalUrl: primaryUrl,
      externalLinks: Array.from(externalLinks),
      summary: comment ? `${summary} (${comment})` : summary,
      authors,
      publishedAt,
      fetchedAt,
      tags: Array.from(tags),
      metrics: {},
      rawMeta,
    });
  }

  return signals;
}

function collapseWhitespace(input: string): string {
  const out: string[] = [];
  let prevSpace = true;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    if (ch === 32 || ch === 10 || ch === 13 || ch === 9) {
      if (!prevSpace) {
        out.push(' ');
        prevSpace = true;
      }
    } else {
      out.push(input[i]!);
      prevSpace = false;
    }
  }
  return out.join('').trim();
}

/**
 * arXiv Atom API 采集器（按可配分类拉取最新论文）
 */
export const arxivCollector: SignalCollector = {
  source: 'arxiv',
  async collect(ctx: CollectorContext): Promise<CollectorResult> {
    const cfg = ctx.config.sources.arxiv;
    if (!cfg.enabled || cfg.categories.length === 0) {
      return { source: 'arxiv', signals: [], warnings: [] };
    }

    const searchQuery = cfg.categories.map((cat) => `cat:${cat}`).join(' OR ');
    const url =
      `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(searchQuery)}` +
      `&sortBy=submittedDate&sortOrder=descending&start=0&max_results=${cfg.maxResults}`;
    const fetchedAt = ctx.now.toISOString();

    try {
      const res = await ctx.fetcher.fetch(url, {
        timeoutMs: ctx.config.network.timeoutMs,
        maxBytes: ctx.config.network.maxBytes,
        maxRetries: ctx.config.network.maxRetries,
      });
      const signals = parseArxivAtomXml(res.text(), fetchedAt);
      return { source: 'arxiv', signals, warnings: [] };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        source: 'arxiv',
        signals: [],
        warnings: [`arXiv 采集失败: ${msg}`],
      };
    }
  },
};
