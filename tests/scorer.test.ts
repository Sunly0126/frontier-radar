import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/config/presets.js';
import { clusterSignals } from '../src/engine/cluster.js';
import { scoreAndRankClusters, scoreCluster } from '../src/engine/scorer.js';
import type { RawSignal } from '../src/types.js';

const NOW = new Date('2026-12-26T00:00:00.000Z');

describe('确定性五维机会评分引擎', () => {
  it('为三源共振高动量项目打出 HOT 高分，并显著高于单源低噪项目', () => {
    const config = createDefaultConfig();
    const signals: RawSignal[] = [
      // 三源共振项目
      {
        id: 'github:open-forge/mcp-world-pilot',
        source: 'github',
        sourceName: 'GitHub',
        title: 'open-forge/mcp-world-pilot',
        url: 'https://github.com/open-forge/mcp-world-pilot',
        summary: 'Production MCP multi-agent SDK and open-source workflow orchestrator https://arxiv.org/abs/2612.08421',
        authors: ['open-forge'],
        publishedAt: '2026-12-24T06:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['mcp', 'ai-agent', 'sdk'],
        metrics: { stars: 1680, forks: 215 },
      },
      {
        id: 'arxiv:2612.08421',
        source: 'arxiv',
        sourceName: 'arXiv',
        title: 'MCP World Pilot: Multi-Agent Tool Use Framework',
        url: 'https://arxiv.org/abs/2612.08421',
        summary: 'Benchmark and SDK at https://github.com/open-forge/mcp-world-pilot',
        authors: ['Lin Chen'],
        publishedAt: '2026-12-24T04:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['cs.AI'],
        metrics: {},
      },
      {
        id: 'hn:42900101',
        source: 'hackernews',
        sourceName: 'Hacker News',
        title: 'MCP World Pilot',
        url: 'https://news.ycombinator.com/item?id=42900101',
        canonicalUrl: 'https://github.com/open-forge/mcp-world-pilot',
        summary: '',
        authors: ['alex'],
        publishedAt: '2026-12-25T09:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['story'],
        metrics: { points: 420, comments: 185 },
      },
      // 普通低噪单源项目
      {
        id: 'github:hobbydev/tiny-notes',
        source: 'github',
        sourceName: 'GitHub',
        title: 'hobbydev/tiny-notes',
        url: 'https://github.com/hobbydev/tiny-notes',
        summary: 'Minimal markdown notebook for personal journaling.',
        authors: ['hobbydev'],
        publishedAt: '2026-12-08T08:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['notes'],
        metrics: { stars: 25, forks: 1 },
      },
    ];

    const clusters = clusterSignals(signals);
    const ranked = scoreAndRankClusters(clusters, { tracks: config.tracks, now: NOW });

    expect(ranked).toHaveLength(2);
    const top = ranked[0]!;
    const bottom = ranked[1]!;

    expect(top.cluster.fingerprint).toBe('gh:open-forge/mcp-world-pilot');
    expect(top.tier).toBe('HOT');
    expect(top.totalScore).toBeGreaterThanOrEqual(80);
    expect(top.totalScore).toBeLessThanOrEqual(100);
    expect(top.breakdown.resonance).toBe(25);
    expect(top.breakdown.momentum).toBeGreaterThan(20);
    expect(top.matchedTracks[0]?.trackId).toBe('ai-agents-mcp');
    expect(top.matchedCommercialSignals).toContain('mcp');

    expect(bottom.cluster.fingerprint).toBe('gh:hobbydev/tiny-notes');
    expect(bottom.tier).toBe('LOW');
    expect(bottom.totalScore).toBeLessThan(35);
  });

  it('赛道 excludeKeywords 正确过滤招聘帖噪音，且新颖度按时间衰减', () => {
    const config = createDefaultConfig();

    const hiringCluster = clusterSignals([
      {
        id: 'hn:999',
        source: 'hackernews',
        sourceName: 'Hacker News',
        title: 'Ask HN: Who is hiring (December 2026)? Open source SaaS roles',
        url: 'https://news.ycombinator.com/item?id=999',
        summary: 'Self-hosted SaaS startup hiring engineers.',
        authors: ['whoishiring'],
        publishedAt: '2026-12-25T10:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['ask_hn'],
        metrics: { points: 120, comments: 300 },
      },
    ])[0]!;

    const hiringScored = scoreCluster(hiringCluster, { tracks: config.tracks, now: NOW });
    // 命中 indie-oss-saas 的 excludeKeywords ("who is hiring")，不应匹配该赛道
    expect(hiringScored.matchedTracks.some((t) => t.trackId === 'indie-oss-saas')).toBe(false);

    // 验证新颖度衰减：1 天前 vs 40 天前
    const freshCluster = clusterSignals([
      {
        id: 'rss:fresh',
        source: 'rss',
        sourceName: 'Blog',
        title: 'Fresh AI Agent SDK',
        url: 'https://example.com/fresh',
        summary: 'Fresh release.',
        authors: [],
        publishedAt: '2026-12-25T12:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: [],
        metrics: {},
      },
    ])[0]!;

    const staleCluster = clusterSignals([
      {
        id: 'rss:stale',
        source: 'rss',
        sourceName: 'Blog',
        title: 'Stale AI Agent SDK',
        url: 'https://example.com/stale',
        summary: 'Old release.',
        authors: [],
        publishedAt: '2026-11-10T12:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: [],
        metrics: {},
      },
    ])[0]!;

    const freshScore = scoreCluster(freshCluster, { tracks: config.tracks, now: NOW });
    const staleScore = scoreCluster(staleCluster, { tracks: config.tracks, now: NOW });
    expect(freshScore.breakdown.novelty).toBe(10);
    expect(staleScore.breakdown.novelty).toBe(1);
    expect(freshScore.totalScore).toBeGreaterThan(staleScore.totalScore);
  });

  it('纯 arXiv 论文含 open-source benchmark 不再误命中 indie-oss-saas，且次赛道得分 < 6 不触发跨赛道加分', () => {
    const config = createDefaultConfig();

    const pureArxivPaper = clusterSignals([
      {
        id: 'arxiv:2612.09100',
        source: 'arxiv',
        sourceName: 'arXiv',
        title: 'An Open-Source Benchmark for Self-Hosted Vision-Language Reasoning',
        url: 'https://arxiv.org/abs/2612.09100',
        summary: 'We release an open-source benchmark and self-hosted evaluation harness for multimodal models.',
        authors: ['Alice Zhang'],
        publishedAt: '2026-12-25T08:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['cs.CV', 'open-source'],
        metrics: {},
      },
    ])[0]!;

    const arxivScored = scoreCluster(pureArxivPaper, { tracks: config.tracks, now: NOW });
    // indie-oss-saas.sources 不含 arxiv，且已移除宽泛 open-source 关键词，绝不命中 indie-oss-saas
    expect(arxivScored.matchedTracks.some((t) => t.trackId === 'indie-oss-saas')).toBe(false);
    expect(arxivScored.matchedTracks.some((t) => t.trackId === 'multimodal-video')).toBe(true);

    // 验证次赛道得分 < 6 不触发 crossTrackBonus（+4）
    const singleWeakSecondaryCluster = clusterSignals([
      {
        id: 'github:edge-infer/mlx-tool',
        source: 'github',
        sourceName: 'GitHub',
        title: 'MLX Local LLM Quantization CLI Engine',
        url: 'https://github.com/edge-infer/mlx-tool',
        summary: 'Zero-config local LLM inference engine with gguf and quantization support.',
        authors: ['edge-infer'],
        publishedAt: '2026-12-25T08:00:00.000Z',
        fetchedAt: NOW.toISOString(),
        tags: ['local-llm', 'mlx', 'gguf', 'cli'],
        metrics: { stars: 200 },
      },
    ])[0]!;

    const weakSecondaryScored = scoreCluster(singleWeakSecondaryCluster, {
      tracks: config.tracks,
      now: NOW,
    });
    expect(weakSecondaryScored.matchedTracks[0]?.trackId).toBe('local-ai-devtools');
    const secondary = weakSecondaryScored.matchedTracks[1];
    expect(secondary).toBeDefined();
    expect(secondary!.score).toBeLessThan(6);
    // 未触发 +4 跨赛道加分，trackFit 应等于主赛道得分（上限 16）
    expect(weakSecondaryScored.breakdown.trackFit).toBe(weakSecondaryScored.matchedTracks[0]!.score);
  });
});
