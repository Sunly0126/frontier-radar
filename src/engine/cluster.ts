import { createHash } from 'node:crypto';
import type { RawSignal, SignalCluster, SignalIdentifiers, SourceType } from '../types.js';
import {
  cleanDisplayUrl,
  extractArxivId,
  extractExternalUrls,
  extractGitHubRepo,
  normalizeTitle,
  normalizeUrl,
  tokenizeTitle,
} from './normalize.js';

/**
 * 简单并查集（Union-Find），用于多源信号的高效合并
 */
class DisjointSet {
  private readonly parent: Int32Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    for (let i = 0; i < size; i += 1) {
      this.parent[i] = i;
    }
  }

  public find(x: number): number {
    let root = x;
    while (this.parent[root]! !== root) {
      root = this.parent[root]!;
    }
    let curr = x;
    while (curr !== root) {
      const next = this.parent[curr]!;
      this.parent[curr] = root;
      curr = next;
    }
    return root;
  }

  public union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      if (ra < rb) this.parent[rb] = ra;
      else this.parent[ra] = rb;
    }
  }
}

/**
 * 提取单条原始信号的强实体标识与规范化标题特征
 */
export function extractSignalIdentifiers(signal: RawSignal): SignalIdentifiers {
  const githubRepos = new Set<string>();
  const arxivIds = new Set<string>();
  const normalizedUrls = new Set<string>();

  const candidateUrls: string[] = [signal.url];
  if (signal.canonicalUrl) candidateUrls.push(signal.canonicalUrl);
  if (Array.isArray(signal.externalLinks)) {
    candidateUrls.push(...signal.externalLinks);
  }
  // 同时扫描标题和摘要中夹带的链接
  candidateUrls.push(...extractExternalUrls(signal.title));
  candidateUrls.push(...extractExternalUrls(signal.summary));

  for (const rawUrl of candidateUrls) {
    if (!rawUrl) continue;
    const gh = extractGitHubRepo(rawUrl);
    if (gh) {
      githubRepos.add(gh);
    }
    const arxiv = extractArxivId(rawUrl);
    if (arxiv) {
      arxivIds.add(arxiv);
    }
    const norm = normalizeUrl(rawUrl);
    if (norm && !isGenericDiscussionUrl(norm)) {
      normalizedUrls.add(norm);
    }
  }

  // 兜底检查 signal.id / title / summary 中的 "arXiv:YYMM.NNNNN" 标记
  const idArxiv = extractArxivId(signal.id);
  if (idArxiv) arxivIds.add(idArxiv);
  const titleArxiv = extractArxivId(signal.title);
  if (titleArxiv) arxivIds.add(titleArxiv);

  const normalizedTitle = normalizeTitle(signal.title);
  const titleTokens = tokenizeTitle(signal.title);

  return {
    githubRepos: Array.from(githubRepos),
    arxivIds: Array.from(arxivIds),
    normalizedUrls: Array.from(normalizedUrls),
    normalizedTitle,
    titleTokens,
  };
}

function isGenericDiscussionUrl(normalizedUrl: string): boolean {
  return (
    normalizedUrl.startsWith('https://news.ycombinator.com/item') ||
    normalizedUrl.startsWith('https://huggingface.co/papers/')
  );
}

/**
 * 跨源去重与共振聚类主入口
 */
export function clusterSignals(signals: readonly RawSignal[]): SignalCluster[] {
  if (signals.length === 0) {
    return [];
  }

  const dsu = new DisjointSet(signals.length);
  const identifiers = signals.map((s) => extractSignalIdentifiers(s));

  // 第一阶段：基于强实体键（GitHub 仓库 / arXiv ID / 规范化 URL）精确合并
  const keyIndex = new Map<string, number>();

  for (let i = 0; i < signals.length; i += 1) {
    const idf = identifiers[i]!;
    const keys: string[] = [];
    for (const repo of idf.githubRepos) keys.push(`gh:${repo}`);
    for (const ax of idf.arxivIds) keys.push(`arxiv:${ax}`);
    for (const url of idf.normalizedUrls) keys.push(`url:${url}`);

    for (const key of keys) {
      const prevIdx = keyIndex.get(key);
      if (prevIdx !== undefined) {
        dsu.union(prevIdx, i);
      } else {
        keyIndex.set(key, i);
      }
    }
  }

  // 第二阶段：基于归一化标题与词袋相似度补充合并（捕获无外链的同项目报道与重复转发）
  // 先按规范化完整标题快速合并
  const exactTitleIndex = new Map<string, number>();
  for (let i = 0; i < signals.length; i += 1) {
    const title = identifiers[i]!.normalizedTitle;
    if (title.length < 6) continue;
    const prevIdx = exactTitleIndex.get(title);
    if (prevIdx !== undefined) {
      dsu.union(prevIdx, i);
    } else {
      exactTitleIndex.set(title, i);
    }
  }

  // 再使用倒排索引查找共享实词的候选信号，避免 O(N^2) 全对比
  const tokenPosting = new Map<string, number[]>();
  for (let i = 0; i < signals.length; i += 1) {
    for (const token of identifiers[i]!.titleTokens) {
      const list = tokenPosting.get(token);
      if (list) list.push(i);
      else tokenPosting.set(token, [i]);
    }
  }

  for (let i = 0; i < signals.length; i += 1) {
    const tokensA = identifiers[i]!.titleTokens;
    if (tokensA.length < 3) continue;

    const candidateCounts = new Map<number, number>();
    for (const token of tokensA) {
      const posting = tokenPosting.get(token);
      if (!posting || posting.length > 80) continue; // 跳过高频泛词
      for (const j of posting) {
        if (j <= i) continue;
        candidateCounts.set(j, (candidateCounts.get(j) ?? 0) + 1);
      }
    }

    for (const [j, overlap] of candidateCounts.entries()) {
      if (overlap < 3) continue;
      if (dsu.find(i) === dsu.find(j)) continue;
      const tokensB = identifiers[j]!.titleTokens;
      const unionSize = tokensA.length + tokensB.length - overlap;
      const jaccard = unionSize > 0 ? overlap / unionSize : 0;
      const minLen = Math.min(tokensA.length, tokensB.length);
      const containment = minLen > 0 ? overlap / minLen : 0;

      if (jaccard >= 0.72 || (containment >= 0.85 && overlap >= 4)) {
        dsu.union(i, j);
      }
    }
  }

  // 按连通分量组装 SignalCluster
  const groups = new Map<number, number[]>();
  for (let i = 0; i < signals.length; i += 1) {
    const root = dsu.find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }

  const clusters: SignalCluster[] = [];
  for (const indices of groups.values()) {
    const groupSignals = indices.map((idx) => signals[idx]!);
    const groupIdentifiers = indices.map((idx) => identifiers[idx]!);
    clusters.push(buildCluster(groupSignals, groupIdentifiers));
  }

  // 按指纹稳定排序，确保确定性输出
  clusters.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  return clusters;
}

function buildCluster(
  groupSignals: RawSignal[],
  groupIdentifiers: SignalIdentifiers[],
): SignalCluster {
  const sourcesSet = new Set<SourceType>();
  const sourceNamesSet = new Set<string>();
  const authorsSet = new Set<string>();
  const tagsSet = new Set<string>();
  const urlsSet = new Set<string>();
  const ghRepoCounts = new Map<string, number>();
  const arxivIdCounts = new Map<string, number>();

  let maxStars = 0;
  let maxForks = 0;
  let maxPoints = 0;
  let maxComments = 0;
  let maxUpvotes = 0;

  let earliestMs = Number.POSITIVE_INFINITY;
  let latestMs = Number.NEGATIVE_INFINITY;
  let earliestIso = groupSignals[0]!.publishedAt;
  let latestIso = groupSignals[0]!.publishedAt;

  for (let i = 0; i < groupSignals.length; i += 1) {
    const sig = groupSignals[i]!;
    const idf = groupIdentifiers[i]!;

    sourcesSet.add(sig.source);
    sourceNamesSet.add(sig.sourceName);
    for (const author of sig.authors) {
      if (author.trim()) authorsSet.add(author.trim());
    }
    for (const tag of sig.tags) {
      if (tag.trim()) tagsSet.add(tag.trim().toLowerCase());
    }

    const normSigUrl = normalizeUrl(sig.url);
    if (normSigUrl) urlsSet.add(normSigUrl);
    if (sig.canonicalUrl) {
      const normCanonical = normalizeUrl(sig.canonicalUrl);
      if (normCanonical) urlsSet.add(normCanonical);
    }
    for (const u of idf.normalizedUrls) urlsSet.add(u);

    for (const repo of idf.githubRepos) {
      ghRepoCounts.set(repo, (ghRepoCounts.get(repo) ?? 0) + 1);
    }
    for (const ax of idf.arxivIds) {
      arxivIdCounts.set(ax, (arxivIdCounts.get(ax) ?? 0) + 1);
    }

    if ((sig.metrics.stars ?? 0) > maxStars) maxStars = sig.metrics.stars ?? 0;
    if ((sig.metrics.forks ?? 0) > maxForks) maxForks = sig.metrics.forks ?? 0;
    if ((sig.metrics.points ?? 0) > maxPoints) maxPoints = sig.metrics.points ?? 0;
    if ((sig.metrics.comments ?? 0) > maxComments) maxComments = sig.metrics.comments ?? 0;
    if ((sig.metrics.upvotes ?? 0) > maxUpvotes) maxUpvotes = sig.metrics.upvotes ?? 0;

    const ts = Date.parse(sig.publishedAt);
    if (!Number.isNaN(ts)) {
      if (ts < earliestMs) {
        earliestMs = ts;
        earliestIso = new Date(ts).toISOString();
      }
      if (ts > latestMs) {
        latestMs = ts;
        latestIso = new Date(ts).toISOString();
      }
    }
  }

  const githubRepo = pickMostFrequentKey(ghRepoCounts);
  const arxivId = pickMostFrequentKey(arxivIdCounts);
  const primaryUrl = selectPrimaryUrl(groupSignals, githubRepo, arxivId);
  const title = selectRepresentativeTitle(groupSignals);
  const summary = selectRepresentativeSummary(groupSignals);
  const fingerprint = computeFingerprint(githubRepo, arxivId, primaryUrl, title);

  const sources = Array.from(sourcesSet).sort();
  const sourceNames = Array.from(sourceNamesSet).sort();

  return {
    fingerprint,
    title,
    primaryUrl,
    summary,
    sources,
    sourceNames,
    signals: groupSignals,
    authors: Array.from(authorsSet),
    tags: Array.from(tagsSet),
    metrics: {
      stars: maxStars,
      forks: maxForks,
      points: maxPoints,
      comments: maxComments,
      upvotes: maxUpvotes,
    },
    githubRepo,
    arxivId,
    urls: Array.from(urlsSet),
    earliestPublishedAt: earliestIso,
    latestPublishedAt: latestIso,
  };
}

function pickMostFrequentKey(counts: Map<string, number>): string | undefined {
  let bestKey: string | undefined;
  let bestCount = 0;
  for (const [key, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && bestKey !== undefined && key < bestKey)) {
      bestKey = key;
      bestCount = count;
    }
  }
  return bestKey;
}

function selectPrimaryUrl(
  signals: RawSignal[],
  githubRepo?: string,
  arxivId?: string,
): string {
  if (githubRepo) {
    return `https://github.com/${githubRepo}`;
  }

  // 优先非讨论页的外链（产品官网、博客），去除追踪参数但保留原始协议（http/https）
  for (const sig of signals) {
    const candidate = sig.canonicalUrl ?? sig.url;
    const norm = normalizeUrl(candidate);
    if (
      norm &&
      !norm.startsWith('https://news.ycombinator.com/') &&
      !norm.startsWith('https://arxiv.org/') &&
      !norm.startsWith('https://huggingface.co/papers/')
    ) {
      return cleanDisplayUrl(candidate) ?? norm;
    }
  }

  if (arxivId) {
    return `https://arxiv.org/abs/${arxivId}`;
  }

  const fallback = signals[0]!.canonicalUrl ?? signals[0]!.url;
  return cleanDisplayUrl(fallback) ?? normalizeUrl(fallback) ?? '';
}

function selectRepresentativeTitle(signals: RawSignal[]): string {
  // 优先级：学术/新闻/博客可读标题 > Show HN 标题 > GitHub 仓库名
  const ranked = [...signals].sort((a, b) => {
    const scoreA = titleReadabilityScore(a);
    const scoreB = titleReadabilityScore(b);
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.title.length - a.title.length;
  });
  return ranked[0]!.title;
}

function titleReadabilityScore(signal: RawSignal): number {
  const looksLikeRepoSlug =
    signal.source === 'github' && !signal.title.includes(' ') && signal.title.includes('/');
  if (looksLikeRepoSlug) return 1;
  if (signal.source === 'arxiv' || signal.source === 'huggingface') return 4;
  if (signal.source === 'rss') return 3;
  if (signal.source === 'hackernews') return 3;
  return 2;
}

function selectRepresentativeSummary(signals: RawSignal[]): string {
  // 优先选择信息密度最高（非空且长度适中）的摘要
  let best = '';
  for (const sig of signals) {
    const cleaned = sig.summary.trim();
    if (cleaned.length > best.length) {
      best = cleaned;
    }
  }
  return best;
}

function computeFingerprint(
  githubRepo: string | undefined,
  arxivId: string | undefined,
  primaryUrl: string,
  title: string,
): string {
  if (githubRepo) {
    return `gh:${githubRepo}`;
  }
  if (arxivId) {
    return `arxiv:${arxivId}`;
  }
  const normalized = normalizeUrl(primaryUrl);
  if (normalized) {
    return `url:${normalized}`;
  }
  const digest = createHash('sha256').update(normalizeTitle(title)).digest('hex').slice(0, 16);
  return `title:${digest}`;
}
