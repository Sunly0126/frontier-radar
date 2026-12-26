import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArxivAtomXml } from '../src/collectors/arxiv.js';
import { githubCollector, parseGitHubSearchResponse } from '../src/collectors/github.js';
import { hackerNewsCollector, parseHackerNewsResponse } from '../src/collectors/hackernews.js';
import { parseHuggingFaceDailyPapers } from '../src/collectors/huggingface.js';
import { collectAllSignals } from '../src/collectors/index.js';
import { parseRssOrAtomXml } from '../src/collectors/rss.js';
import { createDefaultConfig } from '../src/config/presets.js';
import { createSafeFetcher, type DnsLookupFn, type FetchImpl } from '../src/net/safe-fetch.js';

const FIXTURES_DIR = resolve(process.cwd(), 'examples', 'fixtures');
const FIXED_NOW = new Date('2026-12-26T00:00:00.000Z');
const FIXED_ISO = FIXED_NOW.toISOString();

describe('五大免费数据源适配器（离线 Fixture 验证）', () => {
  it('正确解析 GitHub / HN / arXiv / Hugging Face / RSS 五类原始载荷', async () => {
    const [ghRaw, hnRaw, arxivXml, hfRaw, rssXml] = await Promise.all([
      readFile(resolve(FIXTURES_DIR, 'github.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'hackernews.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'arxiv.xml'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'huggingface.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'rss.xml'), 'utf8'),
    ]);

    const ghSignals = parseGitHubSearchResponse(JSON.parse(ghRaw), FIXED_ISO);
    expect(ghSignals).toHaveLength(5);
    expect(ghSignals[0]?.id).toBe('github:open-forge/mcp-world-pilot');
    expect(ghSignals[0]?.metrics.stars).toBe(1680);
    expect(ghSignals[0]?.externalLinks).toContain('https://arxiv.org/abs/2612.08421v1');

    const hnSignals = parseHackerNewsResponse(JSON.parse(hnRaw), FIXED_ISO);
    expect(hnSignals).toHaveLength(4);
    expect(hnSignals[1]?.tags).toContain('show_hn');
    expect(hnSignals[1]?.metrics.points).toBe(310);

    const arxivSignals = parseArxivAtomXml(arxivXml, FIXED_ISO);
    expect(arxivSignals).toHaveLength(3);
    expect(arxivSignals[0]?.id).toBe('arxiv:2612.08421');
    expect(arxivSignals[0]?.externalLinks).toContain('https://github.com/open-forge/mcp-world-pilot');

    const hfSignals = parseHuggingFaceDailyPapers(JSON.parse(hfRaw), FIXED_ISO);
    expect(hfSignals).toHaveLength(2);
    expect(hfSignals[0]?.id).toBe('hf:2612.08102');
    expect(hfSignals[0]?.metrics.upvotes).toBe(96);

    const rssSignals = parseRssOrAtomXml(rssXml, FIXED_ISO, {
      feedName: 'Frontier Tech Engineering Digest',
      feedUrl: 'https://digest.frontier.example/rss.xml',
    });
    expect(rssSignals).toHaveLength(4);
    expect(rssSignals[0]?.externalLinks).toContain('https://arxiv.org/abs/2612.07955');
  });

  it('兼容 Atom 1.0 格式 RSS 源解析', () => {
    const atomXml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Engineering Atom Feed</title>
        <entry>
          <id>tag:blog.example.com,2026:mcp-sdk</id>
          <title>Launching Local-First MCP SDK &amp; CLI</title>
          <link rel="alternate" href="https://blog.example.com/mcp-sdk"/>
          <published>2026-12-25T12:00:00Z</published>
          <author><name>Jane Doe</name></author>
          <category term="mcp"/>
          <summary><![CDATA[Check out https://github.com/acme/local-mcp-sdk for production workflows.]]></summary>
        </entry>
      </feed>`;

    const signals = parseRssOrAtomXml(atomXml, FIXED_ISO, { feedName: 'Atom Blog' });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.title).toBe('Launching Local-First MCP SDK & CLI');
    expect(signals[0]?.url).toBe('https://blog.example.com/mcp-sdk');
    expect(signals[0]?.externalLinks).toContain('https://github.com/acme/local-mcp-sdk');
  });

  it('collectAllSignals 支持通过注入 Mock Fetcher 全离线并行采集与单源容错', async () => {
    const [ghRaw, hnRaw, arxivXml, hfRaw, rssXml] = await Promise.all([
      readFile(resolve(FIXTURES_DIR, 'github.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'hackernews.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'arxiv.xml'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'huggingface.json'), 'utf8'),
      readFile(resolve(FIXTURES_DIR, 'rss.xml'), 'utf8'),
    ]);

    const mockFetch: FetchImpl = async (url) => {
      if (url.startsWith('https://api.github.com/')) return new Response(ghRaw, { status: 200 });
      if (url.startsWith('https://hn.algolia.com/')) return new Response(hnRaw, { status: 200 });
      if (url.startsWith('https://export.arxiv.org/')) return new Response(arxivXml, { status: 200 });
      if (url.startsWith('https://huggingface.co/api/daily_papers')) {
        return new Response(hfRaw, { status: 200 });
      }
      if (url === 'https://digest.frontier.example/rss.xml') {
        return new Response(rssXml, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
    const fetcher = createSafeFetcher({
      fetchImpl: mockFetch,
      dnsLookup: publicDns,
      maxRetries: 0,
    });

    const config = createDefaultConfig();
    config.sources.github.queries = ['topic:mcp'];
    config.sources.hackernews.tags = ['story'];
    config.sources.rss.feeds = [
      { name: 'Frontier Tech Engineering Digest', url: 'https://digest.frontier.example/rss.xml' },
      { name: 'Broken Feed', url: 'https://broken.example.com/404.xml' },
    ];

    const result = await collectAllSignals({ config, fetcher, now: FIXED_NOW });
    expect(result.signals.length).toBe(18);
    expect(result.bySource.get('github')).toBe(5);
    expect(result.bySource.get('hackernews')).toBe(4);
    expect(result.bySource.get('arxiv')).toBe(3);
    expect(result.bySource.get('huggingface')).toBe(2);
    expect(result.bySource.get('rss')).toBe(4);
    // 坏源只记录 warning，不中断其他采集器
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain('Broken Feed');
  });

  it('默认 GitHub 查询不含顶层 OR，且多条满额查询/多 tag 经 Round-Robin 截断后均保留后续分支', async () => {
    const defaultCfg = createDefaultConfig();
    expect(defaultCfg.sources.github.queries.length).toBeGreaterThanOrEqual(5);
    expect(defaultCfg.sources.github.queries.length).toBeLessThanOrEqual(6);
    for (const q of defaultCfg.sources.github.queries) {
      expect(q).not.toMatch(/\bOR\b/i);
    }

    const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

    // 1. GitHub：3 条满额查询（各返回 6 条），maxResults=6 时应各保留 2 条且按 stars 降序
    const ghConfig = createDefaultConfig();
    ghConfig.sources.github.queries = ['topic:mcp', 'topic:robotics', 'topic:self-hosted'];
    ghConfig.sources.github.maxResults = 6;

    const makeGhItems = (prefix: string, baseStars: number) =>
      Array.from({ length: 6 }, (_, i) => ({
        id: baseStars + i,
        full_name: `${prefix}/repo-${i}`,
        name: `repo-${i}`,
        html_url: `https://github.com/${prefix}/repo-${i}`,
        description: `${prefix} project ${i}`,
        homepage: null,
        stargazers_count: baseStars - i * 10,
        forks_count: 10,
        language: 'TypeScript',
        topics: [prefix],
        created_at: '2026-12-25T00:00:00.000Z',
      }));

    const ghFetcher = createSafeFetcher({
      dnsLookup: publicDns,
      maxRetries: 0,
      fetchImpl: async (url) => {
        if (url.includes(encodeURIComponent('topic:mcp'))) {
          return new Response(JSON.stringify({ items: makeGhItems('mcp', 900) }), { status: 200 });
        }
        if (url.includes(encodeURIComponent('topic:robotics'))) {
          return new Response(JSON.stringify({ items: makeGhItems('robotics', 600) }), { status: 200 });
        }
        return new Response(JSON.stringify({ items: makeGhItems('saas', 400) }), { status: 200 });
      },
    });

    const ghResult = await githubCollector.collect({
      config: ghConfig,
      fetcher: ghFetcher,
      now: FIXED_NOW,
    });
    expect(ghResult.signals).toHaveLength(6);
    const ghIds = ghResult.signals.map((s) => s.id);
    expect(ghIds.filter((id) => id.includes('mcp/'))).toHaveLength(2);
    expect(ghIds.filter((id) => id.includes('robotics/'))).toHaveLength(2);
    expect(ghIds.filter((id) => id.includes('saas/'))).toHaveLength(2);

    // 2. HN：3 个满额 tag（story / show_hn / ask_hn，各返回 6 条），maxResults=6 时均应保留
    const hnConfig = createDefaultConfig();
    hnConfig.sources.hackernews.tags = ['story', 'show_hn', 'ask_hn'];
    hnConfig.sources.hackernews.maxResults = 6;

    const makeHnHits = (tag: string, basePts: number) =>
      Array.from({ length: 6 }, (_, i) => ({
        objectID: `${tag}-${i}`,
        title: `${tag === 'show_hn' ? 'Show HN: ' : tag === 'ask_hn' ? 'Ask HN: ' : ''}Item ${tag} ${i}`,
        url: `https://example.com/${tag}/${i}`,
        points: basePts - i * 5,
        num_comments: 20,
        created_at: '2026-12-25T00:00:00.000Z',
        _tags: [tag],
      }));

    const hnFetcher = createSafeFetcher({
      dnsLookup: publicDns,
      maxRetries: 0,
      fetchImpl: async (url) => {
        if (url.includes('tags=story')) {
          return new Response(JSON.stringify({ hits: makeHnHits('story', 500) }), { status: 200 });
        }
        if (url.includes('tags=show_hn')) {
          return new Response(JSON.stringify({ hits: makeHnHits('show_hn', 350) }), { status: 200 });
        }
        return new Response(JSON.stringify({ hits: makeHnHits('ask_hn', 200) }), { status: 200 });
      },
    });

    const hnResult = await hackerNewsCollector.collect({
      config: hnConfig,
      fetcher: hnFetcher,
      now: FIXED_NOW,
    });
    expect(hnResult.signals).toHaveLength(6);
    expect(hnResult.signals.some((s) => s.tags.includes('story'))).toBe(true);
    expect(hnResult.signals.some((s) => s.tags.includes('show_hn'))).toBe(true);
    expect(hnResult.signals.some((s) => s.tags.includes('ask_hn'))).toBe(true);
  });

  it('GitHub 异常告警必脱敏 GITHUB_TOKEN，RSS/Atom 解析丢弃非 http(s) 危险协议链接', async () => {
    const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
    const secretToken = 'ghp_SuperSecretToken987654321';
    const ghConfig = createDefaultConfig();
    ghConfig.sources.github.queries = ['topic:mcp'];

    const failingFetcher = createSafeFetcher({
      dnsLookup: publicDns,
      maxRetries: 0,
      fetchImpl: async () => {
        throw new Error(`Unauthorized with token ${secretToken}`);
      },
    });

    const ghRes = await githubCollector.collect({
      config: ghConfig,
      fetcher: failingFetcher,
      now: FIXED_NOW,
      githubToken: secretToken,
    });
    expect(ghRes.warnings).toHaveLength(1);
    expect(ghRes.warnings[0]).not.toContain(secretToken);
    expect(ghRes.warnings[0]).toContain('***');

    // RSS/Atom 拦截 javascript: 与 data: 协议
    const evilRss = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0"><channel>
        <item><title>JS Link</title><link>javascript:alert(1)</link></item>
        <item><title>Data Link</title><link>data:text/html;base64,PHNjcmlwdD4=</link></item>
        <item><title>Safe Link</title><link>https://safe.example.com/post</link></item>
      </channel></rss>`;
    const rssSignals = parseRssOrAtomXml(evilRss, FIXED_ISO, { feedName: 'Evil RSS' });
    expect(rssSignals).toHaveLength(1);
    expect(rssSignals[0]?.url).toBe('https://safe.example.com/post');

    const evilAtom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>tag:bad,2026:1</id>
          <title>Evil Atom</title>
          <link rel="alternate" href="javascript:alert(2)"/>
        </entry>
      </feed>`;
    expect(parseRssOrAtomXml(evilAtom, FIXED_ISO, { feedName: 'Evil Atom' })).toHaveLength(0);
  });

  it('GitHub 采集遇到 HTTP 403/429 限流时提前中断剩余查询并在 warning 提示配置 GITHUB_TOKEN', async () => {
    const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
    const ghConfig = createDefaultConfig();
    ghConfig.sources.github.queries = ['topic:mcp', 'topic:ai-agent', 'topic:robotics'];

    let requestCount = 0;
    const rateLimitedFetcher = createSafeFetcher({
      dnsLookup: publicDns,
      maxRetries: 0,
      fetchImpl: async () => {
        requestCount += 1;
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403 });
      },
    });

    const res = await githubCollector.collect({
      config: ghConfig,
      fetcher: rateLimitedFetcher,
      now: FIXED_NOW,
    });

    expect(requestCount).toBe(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('GITHUB_TOKEN');
  });
});
