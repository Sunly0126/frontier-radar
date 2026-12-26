import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/config/presets.js';
import { runRadarPipeline } from '../src/engine/pipeline.js';
import { renderHtmlReport, renderReport } from '../src/reporters/index.js';
import type { RawSignal } from '../src/types.js';

const SNAPSHOT_PATH = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const FIXED_NOW = new Date('2026-12-26T00:00:00.000Z');

describe('多格式报告与零外链单文件 HTML 情报看板', () => {
  it('生成 pretty / json / markdown / html 四种格式报告，且 HTML 零外部资源外链', async () => {
    const raw = await readFile(SNAPSHOT_PATH, 'utf8');
    const parsed = JSON.parse(raw) as { signals: RawSignal[] };
    const config = createDefaultConfig();

    const report = await runRadarPipeline({
      config,
      signals: parsed.signals,
      now: FIXED_NOW,
      disableAi: true,
    });

    const prettyText = renderReport(report, 'pretty', { useColor: false });
    expect(prettyText).toContain('FRONTIER RADAR');
    expect(prettyText).toContain('MCP World Pilot');
    expect(prettyText).toContain('[NEW]');

    const jsonText = renderReport(report, 'json');
    const parsedJson = JSON.parse(jsonText) as { clusterCount: number; items: unknown[] };
    expect(parsedJson.clusterCount).toBe(7);
    expect(parsedJson.items).toHaveLength(7);

    const mdText = renderReport(report, 'markdown');
    expect(mdText).toContain('# Frontier Radar');
    expect(mdText).toContain('HOT 高置信强机会');
    expect(mdText).toContain('一句话本质');

    const html = renderReport(report, 'html', { tracks: config.tracks });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('id="radar-data"');
    expect(html).toContain('id="track-chart"');
    expect(html).toContain('id="search-input"');

    // 验证绝对无外部 http(s):// 资源外链（零 <script src>、<link href>、<img src>、@import、CSS url()）
    expect(html).not.toMatch(/<script[^>]+src\s*=\s*["']https?:\/\//i);
    expect(html).not.toMatch(/<link[^>]+href\s*=\s*["']https?:\/\//i);
    expect(html).not.toMatch(/<img[^>]+src\s*=\s*["']https?:\/\//i);
    expect(html).not.toMatch(/@import\s+url\(\s*["']?https?:\/\//i);
    expect(html).not.toMatch(/background[^;]*url\(\s*["']?https?:\/\//i);
    // 除内嵌数据与 SVG xmlns 外，HTML 骨架本身不引用外网 CDN
    expect(html).not.toContain('cdn.jsdelivr.net');
    expect(html).not.toContain('unpkg.com');
    expect(html).not.toContain('fonts.googleapis.com');
  });

  it('严格防 XSS：恶意标题、脚本闭合标签与 javascript: 链接均被安全转义或剥离', async () => {
    const xssSignal: RawSignal = {
      id: 'rss:xss-1',
      source: 'rss',
      sourceName: '<img src=x onerror=alert(1)>',
      title: 'Evil </script><script>window.__xss=1</script> <b>MCP</b>',
      url: 'javascript:alert(1)',
      canonicalUrl: 'javascript:alert(document.cookie)',
      summary: 'Payload <svg onload=alert(1)> & "quotes"',
      authors: ['"><script>alert(2)</script>'],
      publishedAt: '2026-12-25T10:00:00.000Z',
      fetchedAt: FIXED_NOW.toISOString(),
      tags: ['mcp'],
      metrics: {},
    };

    const report = await runRadarPipeline({
      config: createDefaultConfig(),
      signals: [xssSignal],
      now: FIXED_NOW,
      disableAi: true,
    });

    const html = renderHtmlReport(report, {
      title: 'Radar <script>alert(9)</script>',
    });

    expect(html).not.toContain('<script>alert(9)</script>');
    expect(html).not.toContain('</script><script>window.__xss=1</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).not.toContain('javascript:alert(document.cookie)');
    // 确认内嵌 JSON 中的尖括号已被转义为 \u003c / \u003e
    expect(html).toContain('\\u003c/script\\u003e\\u003cscript\\u003e');

    // Markdown 输出也不含任何 javascript: 协议链接
    const md = renderReport(report, 'markdown');
    expect(md).not.toContain('javascript:');
  });

  it('Markdown 对外链中的 ) / > / | 做安全编码，且 pretty 渲染剥离 ANSI 转义序列与控制字符', async () => {
    const trickySignals: RawSignal[] = [
      {
        id: 'rss:tricky-url',
        source: 'rss',
        sourceName: 'Feed',
        title: 'Evil \x1b[31mRED\x1b[0m Title\x07\r\nInjected',
        url: 'https://example.com/a)b>c|d',
        canonicalUrl: 'https://example.com/a)b>c|d',
        summary: 'Summary with \x1b[2J\x00control chars',
        authors: [],
        publishedAt: '2026-12-25T10:00:00.000Z',
        fetchedAt: FIXED_NOW.toISOString(),
        tags: ['mcp'],
        metrics: {},
      },
      {
        id: 'rss:data-url',
        source: 'rss',
        sourceName: 'Feed',
        title: 'Data Payload Signal',
        url: 'data:text/html;base64,SGVsbG8=',
        canonicalUrl: 'data:text/html;base64,SGVsbG8=',
        summary: 'Data link test',
        authors: [],
        publishedAt: '2026-12-25T10:00:00.000Z',
        fetchedAt: FIXED_NOW.toISOString(),
        tags: [],
        metrics: {},
      },
    ];

    const report = await runRadarPipeline({
      config: createDefaultConfig(),
      signals: trickySignals,
      now: FIXED_NOW,
      disableAi: true,
    });

    const md = renderReport(report, 'markdown');
    expect(md).not.toContain('data:text/html');
    expect(md).toContain('https://example.com/a%29b%3Ec%7Cd');

    const pretty = renderReport(report, 'pretty', { useColor: false });
    expect(pretty).not.toContain('\x1b');
    expect(pretty).not.toContain('\x07');
    expect(pretty).not.toContain('\x00');
    expect(pretty).not.toContain('[31m');
    expect(pretty).toContain('Evil RED TitleInjected');
  });

  it('HTML 看板多源链接保留各源原始 sig.url、展示可折叠 warnings，且 Markdown 引用块折叠换行', async () => {
    const signals: RawSignal[] = [
      {
        id: 'github:acme/demo-mcp',
        source: 'github',
        sourceName: 'GitHub',
        title: 'acme/demo-mcp',
        url: 'https://github.com/acme/demo-mcp',
        canonicalUrl: 'https://github.com/acme/demo-mcp',
        summary: 'Open-source MCP demo',
        authors: ['acme'],
        publishedAt: '2026-12-25T10:00:00.000Z',
        fetchedAt: FIXED_NOW.toISOString(),
        tags: ['mcp'],
        metrics: { stars: 400 },
      },
      {
        id: 'hn:778899',
        source: 'hackernews',
        sourceName: 'Hacker News',
        title: 'Show HN: Demo MCP',
        url: 'https://news.ycombinator.com/item?id=778899',
        canonicalUrl: 'https://github.com/acme/demo-mcp',
        summary: 'HN discussion thread',
        authors: ['founder'],
        publishedAt: '2026-12-25T12:00:00.000Z',
        fetchedAt: FIXED_NOW.toISOString(),
        tags: ['show_hn'],
        metrics: { points: 180, comments: 45 },
      },
    ];

    const report = await runRadarPipeline({
      config: createDefaultConfig(),
      signals,
      now: FIXED_NOW,
      disableAi: true,
    });
    report.warnings.push('GitHub API 限流告警 <script>alert(1)</script>');
    if (report.items[0]?.insight) {
      report.items[0].insight.essence = '第一行本质\n第二行本质';
    }

    const html = renderHtmlReport(report);
    // 多源链接中 HN 必须保留其原始讨论页 sig.url，而非被覆盖为 canonicalUrl
    expect(html).toContain('https://news.ycombinator.com/item?id=778899');
    expect(html).toContain('id="warnings-banner"');
    expect(html).toContain('GitHub API 限流告警 \\u003cscript\\u003ealert(1)\\u003c/script\\u003e');

    const md = renderReport(report, 'markdown');
    expect(md).toContain('> **一句话本质**：第一行本质 第二行本质');
  });
});
