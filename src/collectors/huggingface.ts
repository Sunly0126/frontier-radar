import { extractArxivId, extractExternalUrls } from '../engine/normalize.js';
import { createSafeRecord, type RawSignal } from '../types.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';

interface HfDailyPaperItem {
  title?: string;
  publishedAt?: string;
  numComments?: number;
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    upvotes?: number;
    publishedAt?: string;
    githubRepo?: string;
    projectPage?: string;
    authors?: Array<{ name?: string }>;
    ai_keywords?: string[];
  };
}

/**
 * 解析 Hugging Face Daily Papers 公开 JSON 为统一 RawSignal 数组
 */
export function parseHuggingFaceDailyPapers(
  payload: unknown,
  fetchedAt: string,
): RawSignal[] {
  if (!Array.isArray(payload)) {
    return [];
  }

  const signals: RawSignal[] = [];
  for (const item of payload as HfDailyPaperItem[]) {
    if (!item || typeof item !== 'object') continue;
    const paper = item.paper ?? {};
    const title = (item.title ?? paper.title ?? '').trim();
    const rawPaperId = (paper.id ?? '').trim();
    if (!title || !rawPaperId) continue;

    const arxivId = extractArxivId(rawPaperId) ?? rawPaperId;
    const hfUrl = `https://huggingface.co/papers/${arxivId}`;
    const arxivUrl = `https://arxiv.org/abs/${arxivId}`;
    const summary = (paper.summary ?? '').trim();

    const externalLinks = new Set<string>(extractExternalUrls(summary));
    externalLinks.add(arxivUrl);
    if (paper.githubRepo && paper.githubRepo.startsWith('http')) {
      externalLinks.add(paper.githubRepo.trim());
    }
    if (paper.projectPage && paper.projectPage.startsWith('http')) {
      externalLinks.add(paper.projectPage.trim());
    }

    const authors: string[] = [];
    if (Array.isArray(paper.authors)) {
      for (const author of paper.authors) {
        if (author?.name && typeof author.name === 'string') {
          authors.push(author.name.trim());
        }
      }
    }

    const tags = new Set<string>(['huggingface', 'daily-papers']);
    if (Array.isArray(paper.ai_keywords)) {
      for (const kw of paper.ai_keywords) {
        if (typeof kw === 'string' && kw.trim()) {
          tags.add(kw.trim().toLowerCase());
        }
      }
    }

    const rawMeta = createSafeRecord<unknown>();
    rawMeta.arxivId = arxivId;
    rawMeta.githubRepo = paper.githubRepo ?? null;
    rawMeta.projectPage = paper.projectPage ?? null;

    signals.push({
      id: `hf:${arxivId}`,
      source: 'huggingface',
      sourceName: 'Hugging Face Daily Papers',
      title,
      url: hfUrl,
      canonicalUrl: arxivUrl,
      externalLinks: Array.from(externalLinks),
      summary,
      authors,
      publishedAt: item.publishedAt ?? paper.publishedAt ?? fetchedAt,
      fetchedAt,
      tags: Array.from(tags),
      metrics: {
        upvotes: typeof paper.upvotes === 'number' && Number.isFinite(paper.upvotes) ? paper.upvotes : 0,
        comments:
          typeof item.numComments === 'number' && Number.isFinite(item.numComments)
            ? item.numComments
            : 0,
      },
      rawMeta,
    });
  }

  return signals;
}

/**
 * Hugging Face Daily Papers 公开 JSON 接口采集器
 */
export const huggingFaceCollector: SignalCollector = {
  source: 'huggingface',
  async collect(ctx: CollectorContext): Promise<CollectorResult> {
    const cfg = ctx.config.sources.huggingface;
    if (!cfg.enabled) {
      return { source: 'huggingface', signals: [], warnings: [] };
    }

    const fetchedAt = ctx.now.toISOString();
    const url = 'https://huggingface.co/api/daily_papers';

    try {
      const res = await ctx.fetcher.fetch(url, {
        timeoutMs: ctx.config.network.timeoutMs,
        maxBytes: ctx.config.network.maxBytes,
        maxRetries: ctx.config.network.maxRetries,
      });
      const signals = parseHuggingFaceDailyPapers(res.json(), fetchedAt).slice(0, cfg.maxResults);
      return { source: 'huggingface', signals, warnings: [] };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        source: 'huggingface',
        signals: [],
        warnings: [`Hugging Face Daily Papers 采集失败: ${msg}`],
      };
    }
  },
};
