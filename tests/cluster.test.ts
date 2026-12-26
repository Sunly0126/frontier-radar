import { describe, expect, it } from 'vitest';
import { clusterSignals } from '../src/engine/cluster.js';
import { extractArxivId, extractGitHubRepo, normalizeUrl } from '../src/engine/normalize.js';
import type { RawSignal } from '../src/types.js';

function makeSignal(partial: Partial<RawSignal> & Pick<RawSignal, 'id' | 'source' | 'title' | 'url'>): RawSignal {
  return {
    sourceName: partial.source,
    summary: '',
    authors: [],
    publishedAt: '2026-12-25T00:00:00.000Z',
    fetchedAt: '2026-12-26T00:00:00.000Z',
    tags: [],
    metrics: {},
    ...partial,
  };
}

describe('跨源去重与共振聚类引擎', () => {
  it('规范化 URL、GitHub 仓库根路径与 arXiv ID', () => {
    expect(
      normalizeUrl('https://github.com/Open-Forge/MCP-World-Pilot/tree/main/docs?utm_source=hn'),
    ).toBe('https://github.com/open-forge/mcp-world-pilot');

    expect(extractGitHubRepo('https://github.com/pulseledger/pulseledger.git?ref=mirror')).toBe(
      'pulseledger/pulseledger',
    );
    expect(extractGitHubRepo('https://github.com/topics/mcp')).toBeNull();

    expect(extractArxivId('https://arxiv.org/pdf/2612.08421v3.pdf')).toBe('2612.08421');
    expect(extractArxivId('https://huggingface.co/papers/2612.08102')).toBe('2612.08102');
    expect(extractArxivId('arXiv:2612.07955v1')).toBe('2612.07955');

    expect(
      normalizeUrl('https://www.example.com/post/abc/?utm_source=x&fbclid=123&page=2#top'),
    ).toBe('https://example.com/post/abc?page=2');
  });

  it('将 arXiv + GitHub + HN 指向同一项目的三源信号合并为单个共振簇', () => {
    const signals: RawSignal[] = [
      makeSignal({
        id: 'arxiv:2612.08421',
        source: 'arxiv',
        sourceName: 'arXiv',
        title: 'MCP World Pilot: Deterministic Tool-Use Orchestration',
        url: 'https://arxiv.org/abs/2612.08421v1',
        summary: 'Code at https://github.com/open-forge/mcp-world-pilot',
        publishedAt: '2026-12-24T04:00:00.000Z',
      }),
      makeSignal({
        id: 'github:open-forge/mcp-world-pilot',
        source: 'github',
        sourceName: 'GitHub',
        title: 'open-forge/mcp-world-pilot',
        url: 'https://github.com/open-forge/mcp-world-pilot',
        metrics: { stars: 1680, forks: 215 },
        publishedAt: '2026-12-24T06:00:00.000Z',
      }),
      makeSignal({
        id: 'hn:42900101',
        source: 'hackernews',
        sourceName: 'Hacker News',
        title: 'MCP World Pilot: Open-Source Orchestrator',
        url: 'https://news.ycombinator.com/item?id=42900101',
        canonicalUrl: 'https://github.com/open-forge/mcp-world-pilot?utm_source=hn',
        metrics: { points: 420, comments: 185 },
        publishedAt: '2026-12-25T09:30:00.000Z',
      }),
    ];

    const clusters = clusterSignals(signals);
    expect(clusters).toHaveLength(1);

    const cluster = clusters[0]!;
    expect(cluster.fingerprint).toBe('gh:open-forge/mcp-world-pilot');
    expect(cluster.githubRepo).toBe('open-forge/mcp-world-pilot');
    expect(cluster.arxivId).toBe('2612.08421');
    expect(cluster.sources).toEqual(['arxiv', 'github', 'hackernews']);
    expect(cluster.signals).toHaveLength(3);
    expect(cluster.metrics.stars).toBe(1680);
    expect(cluster.metrics.points).toBe(420);
    expect(cluster.primaryUrl).toBe('https://github.com/open-forge/mcp-world-pilot');
  });

  it('去重合并同源重复转发噪音与高度相似标题（不虚增独立源数量）', () => {
    const signals: RawSignal[] = [
      makeSignal({
        id: 'rss:1',
        source: 'rss',
        sourceName: 'Feed A',
        title: 'PulseLedger Self-Hosted Open-Source Billing Alternative',
        url: 'https://pulseledger.io/blog/launch?utm_source=a',
      }),
      makeSignal({
        id: 'rss:2',
        source: 'rss',
        sourceName: 'Feed B',
        title: 'PulseLedger Self-Hosted Open-Source Billing Alternative',
        url: 'https://mirror.example.com/repost-123',
      }),
      makeSignal({
        id: 'rss:3',
        source: 'rss',
        sourceName: 'Feed C',
        title: 'PulseLedger Launch Story',
        url: 'https://pulseledger.io/blog/launch/?ref=aggregator&fbclid=abc',
      }),
    ];

    const clusters = clusterSignals(signals);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.signals).toHaveLength(3);
    // 全来自 rss，独立来源类型数仍为 1
    expect(clusters[0]?.sources).toEqual(['rss']);
  });

  it('彻底阻断 javascript:/data: 等危险协议 URL 透传至 cluster.primaryUrl 与 cluster.urls', () => {
    const clusters = clusterSignals([
      makeSignal({
        id: 'rss:js',
        source: 'rss',
        title: 'Dangerous JS Scheme',
        url: 'javascript:alert(1)',
        canonicalUrl: 'javascript:alert(1)',
      }),
      makeSignal({
        id: 'rss:data',
        source: 'rss',
        title: 'Dangerous Data Scheme',
        url: 'data:text/html,<script>alert(1)</script>',
        canonicalUrl: 'data:text/html,<script>alert(1)</script>',
      }),
    ]);

    expect(clusters).toHaveLength(2);
    for (const c of clusters) {
      expect(c.primaryUrl).toBe('');
      expect(c.urls).toEqual([]);
    }
  });

  it('保留纯 http:// 站点的原始协议作为 primaryUrl，同时聚类去重仍统一规范化键', () => {
    const clusters = clusterSignals([
      makeSignal({
        id: 'hn:http-only',
        source: 'hackernews',
        sourceName: 'Hacker News',
        title: 'Classic HTTP-Only Engineering Blog',
        url: 'https://news.ycombinator.com/item?id=99001',
        canonicalUrl: 'http://legacy.example.org/notes/mcp/?utm_source=hn&ref=frontpage',
      }),
    ]);

    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.primaryUrl).toBe('http://legacy.example.org/notes/mcp');
    expect(clusters[0]?.fingerprint).toBe('url:https://legacy.example.org/notes/mcp');
  });
});
