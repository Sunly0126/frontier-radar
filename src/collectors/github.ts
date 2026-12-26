import { extractExternalUrls } from '../engine/normalize.js';
import { SafeFetchError } from '../net/safe-fetch.js';
import { redactSecrets } from '../notify/redact.js';
import { createSafeRecord, type RawSignal } from '../types.js';
import type { CollectorContext, CollectorResult, SignalCollector } from './types.js';

interface GitHubRepoItem {
  id: number;
  full_name: string;
  name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count?: number;
  language: string | null;
  topics?: string[];
  created_at: string;
  pushed_at?: string;
  owner?: {
    login?: string;
  };
}

interface GitHubSearchResponse {
  items?: GitHubRepoItem[];
}

/**
 * 解析 GitHub Search API JSON 响应为统一 RawSignal 数组
 */
export function parseGitHubSearchResponse(
  payload: unknown,
  fetchedAt: string,
): RawSignal[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  const items = (payload as GitHubSearchResponse).items;
  if (!Array.isArray(items)) {
    return [];
  }

  const signals: RawSignal[] = [];
  for (const repo of items) {
    if (!repo || typeof repo.full_name !== 'string' || typeof repo.html_url !== 'string') {
      continue;
    }
    const description = (repo.description ?? '').trim();
    const externalLinks = extractExternalUrls(description);
    if (repo.homepage && repo.homepage.startsWith('http')) {
      externalLinks.push(repo.homepage.trim());
    }

    const tags = new Set<string>();
    if (Array.isArray(repo.topics)) {
      for (const topic of repo.topics) {
        if (typeof topic === 'string' && topic.trim()) {
          tags.add(topic.trim().toLowerCase());
        }
      }
    }
    if (repo.language) {
      tags.add(repo.language.toLowerCase());
    }

    const rawMeta = createSafeRecord<unknown>();
    rawMeta.fullName = repo.full_name;
    rawMeta.language = repo.language ?? null;
    rawMeta.homepage = repo.homepage ?? null;
    rawMeta.pushedAt = repo.pushed_at ?? null;

    signals.push({
      id: `github:${repo.full_name.toLowerCase()}`,
      source: 'github',
      sourceName: 'GitHub',
      title: repo.full_name,
      url: repo.html_url,
      canonicalUrl: repo.html_url,
      externalLinks: Array.from(new Set(externalLinks)),
      summary: description,
      authors: repo.owner?.login ? [repo.owner.login] : [],
      publishedAt: repo.created_at || fetchedAt,
      fetchedAt,
      tags: Array.from(tags),
      metrics: {
        stars: Number.isFinite(repo.stargazers_count) ? repo.stargazers_count : 0,
        forks: Number.isFinite(repo.forks_count) ? repo.forks_count : 0,
      },
      rawMeta,
    });
  }

  return signals;
}

/**
 * GitHub Search API 采集器（近 windowDays 天新建或高增速仓库，无 Token 也可免费运行）
 */
export const githubCollector: SignalCollector = {
  source: 'github',
  async collect(ctx: CollectorContext): Promise<CollectorResult> {
    const cfg = ctx.config.sources.github;
    if (!cfg.enabled) {
      return { source: 'github', signals: [], warnings: [] };
    }

    const sinceDate = new Date(ctx.now.getTime() - ctx.config.windowDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const fetchedAt = ctx.now.toISOString();
    const token = ctx.githubToken ?? process.env.GITHUB_TOKEN;

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const queries =
      cfg.queries.length > 0 ? cfg.queries : [`stars:>=${cfg.minStars}`];
    const perPage = Math.min(100, Math.max(1, cfg.maxResults));

    const buckets: RawSignal[][] = [];
    const warnings: string[] = [];

    for (const q of queries) {
      const fullQuery = `${q} created:>=${sinceDate} stars:>=${cfg.minStars}`;
      const url =
        `https://api.github.com/search/repositories?q=${encodeURIComponent(fullQuery)}` +
        `&sort=stars&order=desc&per_page=${perPage}`;
      try {
        const res = await ctx.fetcher.fetch(url, {
          headers,
          timeoutMs: ctx.config.network.timeoutMs,
          maxBytes: ctx.config.network.maxBytes,
          maxRetries: ctx.config.network.maxRetries,
        });
        const items = parseGitHubSearchResponse(res.json(), fetchedAt);
        // 各查询桶内按 stars 降序排列，再通过 Round-Robin 交错抽取，避免靠前查询独占配额
        items.sort((a, b) => (b.metrics.stars ?? 0) - (a.metrics.stars ?? 0));
        buckets.push(items);
      } catch (error) {
        const rawMsg = error instanceof Error ? error.message : String(error);
        const msg = redactSecrets(rawMsg, [token]);
        if (isGitHubRateLimitError(error, rawMsg)) {
          warnings.push(
            `GitHub API 触发限流 (${q}): ${msg}；已提前中止剩余查询，建议配置 GITHUB_TOKEN 环境变量提升配额`,
          );
          break;
        }
        warnings.push(`GitHub 查询失败 (${q}): ${msg}`);
      }
    }

    return {
      source: 'github',
      signals: selectRoundRobin(buckets, cfg.maxResults),
      warnings,
    };
  },
};

function isGitHubRateLimitError(error: unknown, rawMsg: string): boolean {
  if (error instanceof SafeFetchError && (error.status === 403 || error.status === 429)) {
    return true;
  }
  return /\bHTTP\s+(403|429)\b/i.test(rawMsg) || /\brate\s+limit\b/i.test(rawMsg);
}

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
