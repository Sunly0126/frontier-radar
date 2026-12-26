import { DEFAULT_TRACKS } from '../config/presets.js';
import type { RadarPipelineReport } from '../engine/pipeline.js';
import type { TrackConfig } from '../types.js';

export interface HtmlReportOptions {
  tracks?: readonly TrackConfig[];
  title?: string;
}

interface HtmlTrackStat {
  id: string;
  name: string;
  count: number;
  maxScore: number;
}

interface HtmlSafePayload {
  title: string;
  generatedAt: string;
  sourceCount: number;
  rawSignalCount: number;
  clusterCount: number;
  resonanceCount: number;
  hotCount: number;
  aiSummary: RadarPipelineReport['aiSummary'];
  warnings: string[];
  bySource: Record<string, number>;
  trackStats: HtmlTrackStat[];
  items: Array<{
    fingerprint: string;
    title: string;
    primaryUrl: string;
    summary: string;
    totalScore: number;
    tier: string;
    status: string;
    scoreDelta: number | null;
    starsDelta: number | null;
    sources: string[];
    sourceNames: string[];
    tracks: Array<{ id: string; name: string; score: number }>;
    commercialSignals: string[];
    reasons: string[];
    breakdown: {
      momentum: number;
      resonance: number;
      commercial: number;
      trackFit: number;
      novelty: number;
    };
    metrics: {
      stars: number;
      forks: number;
      points: number;
      comments: number;
      upvotes: number;
    };
    earliestPublishedAt: string;
    latestPublishedAt: string;
    links: Array<{ source: string; sourceName: string; title: string; url: string }>;
    insight: {
      essence: string;
      breakthrough: string;
      opportunity: string;
      nextStep: string;
      source: string;
      provider: string;
      model: string;
    } | null;
  }>;
}

/**
 * 零外部 CDN / http(s):// 资源外链的单文件交互式情报看板生成器
 * - 莫兰迪低饱和护眼配色 + 浅色/深色主题切换
 * - 纯内联 CSS + 原生 JS + 内联 SVG 图表（KPI + 5 大赛道分布条 + 五维雷达图）
 * - 严格防 XSS：内嵌 JSON 字符实体转义 + 客户端纯 DOM textContent 渲染 + URL 协议白名单校验
 */
export function renderHtmlReport(
  report: RadarPipelineReport,
  options: HtmlReportOptions = {},
): string {
  const tracks = options.tracks ?? DEFAULT_TRACKS;
  const pageTitle = options.title ?? 'Frontier Radar · 前沿科技与商业机会情报看板';

  // 统计各赛道分布
  const trackStatMap = new Map<string, HtmlTrackStat>();
  for (const t of tracks) {
    trackStatMap.set(t.id, { id: t.id, name: t.name, count: 0, maxScore: 0 });
  }
  for (const item of report.items) {
    for (const match of item.matchedTracks) {
      const stat = trackStatMap.get(match.trackId) ?? {
        id: match.trackId,
        name: match.trackName,
        count: 0,
        maxScore: 0,
      };
      stat.count += 1;
      if (item.totalScore > stat.maxScore) stat.maxScore = item.totalScore;
      trackStatMap.set(match.trackId, stat);
    }
  }

  const payload: HtmlSafePayload = {
    title: pageTitle,
    generatedAt: report.generatedAt,
    sourceCount: Object.keys(report.bySource).length,
    rawSignalCount: report.rawSignalCount,
    clusterCount: report.clusterCount,
    resonanceCount: report.summary.resonanceCount,
    hotCount: report.summary.hot,
    aiSummary: report.aiSummary,
    warnings: [...report.warnings],
    bySource: report.bySource,
    trackStats: Array.from(trackStatMap.values()),
    items: report.items.map((item) => ({
      fingerprint: item.cluster.fingerprint,
      title: item.cluster.title,
      primaryUrl: sanitizeHref(item.cluster.primaryUrl),
      summary: item.cluster.summary,
      totalScore: item.totalScore,
      tier: item.tier,
      status: item.status,
      scoreDelta: item.scoreDelta,
      starsDelta: item.starsDelta,
      sources: item.cluster.sources,
      sourceNames: item.cluster.sourceNames,
      tracks: item.matchedTracks.map((t) => ({
        id: t.trackId,
        name: t.trackName,
        score: t.score,
      })),
      commercialSignals: item.matchedCommercialSignals,
      reasons: item.reasons,
      breakdown: item.breakdown,
      metrics: item.cluster.metrics,
      earliestPublishedAt: item.cluster.earliestPublishedAt,
      latestPublishedAt: item.cluster.latestPublishedAt,
      links: item.cluster.signals.map((sig) => ({
        source: sig.source,
        sourceName: sig.sourceName,
        title: sig.title,
        url: sanitizeHref(sig.url || sig.canonicalUrl || ''),
      })),
      insight: item.insight
        ? {
            essence: item.insight.essence,
            breakthrough: item.insight.breakthrough,
            opportunity: item.insight.opportunity,
            nextStep: item.insight.nextStep,
            source: item.insight.source,
            provider: item.insight.provider,
            model: item.insight.model,
          }
        : null,
    })),
  };

  const escapedTitle = escapeHtmlText(pageTitle);
  const safeJson = serializeJsonForHtmlScript(payload);

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapedTitle}</title>
<style>
:root {
  --bg: #f3f1eb;
  --surface: #fbfaf6;
  --surface-alt: #f0ede5;
  --border: #dfdbd0;
  --border-strong: #cbc6b8;
  --text: #2a2f34;
  --text-muted: #5f6870;
  --text-subtle: #7e868d;
  --accent: #557466;
  --accent-soft: #e4ede8;
  --blue: #556f87;
  --blue-soft: #e3ebf1;
  --hot: #a35e54;
  --hot-soft: #f4e5e2;
  --rising: #9e7b44;
  --rising-soft: #f4ecd9;
  --watch: #5b7287;
  --watch-soft: #e5ecf2;
  --low: #7a8187;
  --low-soft: #ebeae6;
  --new-bg: #e2ede6;
  --new-fg: #3b634e;
  --surge-bg: #f3e8d2;
  --surge-fg: #876123;
  --shadow: 0 1px 2px rgba(38, 42, 46, 0.05);
}

html[data-theme="dark"] {
  --bg: #181b1e;
  --surface: #22262b;
  --surface-alt: #2a2f35;
  --border: #353b42;
  --border-strong: #464e57;
  --text: #e6e4de;
  --text-muted: #a6adb5;
  --text-subtle: #828a93;
  --accent: #7ea391;
  --accent-soft: #26352f;
  --blue: #7e9eb8;
  --blue-soft: #25323d;
  --hot: #d1867b;
  --hot-soft: #3d2825;
  --rising: #cfa96b;
  --rising-soft: #3a3223;
  --watch: #829fb8;
  --watch-soft: #26313c;
  --low: #9aa1a8;
  --low-soft: #2c3136;
  --new-bg: #23372c;
  --new-fg: #8ec2a5;
  --surge-bg: #3d311e;
  --surge-fg: #dfb774;
  --shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.55;
  overflow-x: hidden;
}

.page {
  max-width: 960px;
  margin: 0 auto;
  padding: 20px 18px 40px;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border);
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.brand-icon {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.brand-meta {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.engine-pill {
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-muted);
}

.btn {
  appearance: none;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.btn:hover {
  background: var(--surface-alt);
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 13px 15px;
  box-shadow: var(--shadow);
}

.kpi-label {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.kpi-value {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.kpi-sub {
  font-size: 11px;
  color: var(--text-subtle);
  margin-top: 4px;
}

.kpi-accent { color: var(--accent); }
.kpi-blue { color: var(--blue); }
.kpi-hot { color: var(--hot); }

.warnings-panel {
  background: var(--rising-soft);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 10px 14px;
  margin-bottom: 16px;
  color: var(--text);
  font-size: 12.5px;
}

.warnings-panel summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--rising);
}

.warnings-list {
  margin: 8px 0 0;
  padding-left: 18px;
  color: var(--text-muted);
}

.warnings-list li {
  margin: 3px 0;
  word-break: break-word;
}

.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 16px;
  box-shadow: var(--shadow);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.panel-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.panel-hint {
  font-size: 12px;
  color: var(--text-subtle);
}

.track-chart {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.track-row {
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr) 76px;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  padding: 3px 6px;
  border-radius: 6px;
}

.track-row:hover {
  background: var(--surface-alt);
}

.track-row.active {
  background: var(--accent-soft);
}

.track-row-name {
  font-size: 12px;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-bar-svg {
  width: 100%;
  height: 14px;
  display: block;
}

.track-row-val {
  font-size: 12px;
  color: var(--text-muted);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.filters-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pill {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--surface-alt);
  color: var(--text-muted);
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  cursor: pointer;
}

.pill:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.pill.active {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
  font-weight: 600;
}

.filter-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.search-input {
  flex: 1 1 240px;
  min-width: 0;
  padding: 7px 11px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--text);
  font-size: 13px;
}

.search-input:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
  user-select: none;
}

.result-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
  margin: 0 2px 10px;
}

.signal-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.signal-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  overflow: hidden;
}

.signal-card.expanded {
  border-color: var(--accent);
}

.signal-summary-row {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr) auto;
  gap: 14px;
  padding: 14px 16px;
  align-items: start;
  cursor: pointer;
}

.signal-summary-row:hover {
  background: var(--surface-alt);
}

.score-box {
  border-radius: 9px;
  padding: 8px 6px;
  text-align: center;
  border: 1px solid transparent;
}

.score-box.tier-HOT { background: var(--hot-soft); color: var(--hot); border-color: rgba(163, 94, 84, 0.25); }
.score-box.tier-RISING { background: var(--rising-soft); color: var(--rising); border-color: rgba(158, 123, 68, 0.25); }
.score-box.tier-WATCH { background: var(--watch-soft); color: var(--watch); border-color: rgba(91, 114, 135, 0.25); }
.score-box.tier-LOW { background: var(--low-soft); color: var(--low); border-color: rgba(122, 129, 135, 0.22); }

.score-num {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.score-tier {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.05em;
  margin-top: 2px;
}

.signal-main {
  min-width: 0;
}

.signal-title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  margin-bottom: 5px;
}

.signal-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--text);
  word-break: break-word;
}

.badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 5px;
  line-height: 1.3;
}

.badge-NEW { background: var(--new-bg); color: var(--new-fg); }
.badge-SURGING { background: var(--surge-bg); color: var(--surge-fg); }
.badge-SEEN { background: var(--low-soft); color: var(--low); }
.badge-source { background: var(--blue-soft); color: var(--blue); font-weight: 500; white-space: nowrap; flex-shrink: 0; }
.badge-track { background: var(--accent-soft); color: var(--accent); font-weight: 500; }

.signal-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.signal-essence {
  font-size: 13px;
  color: var(--text-muted);
  margin: 0;
  word-break: break-word;
}

.metrics-line {
  font-size: 12px;
  color: var(--text-subtle);
  margin-top: 6px;
}

.expand-btn {
  appearance: none;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--text-muted);
  border-radius: 7px;
  padding: 5px 10px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.signal-detail {
  border-top: 1px solid var(--border);
  background: var(--surface-alt);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-grid {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.detail-box {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
  min-width: 0;
}

.detail-box-title {
  font-size: 12px;
  font-weight: 650;
  color: var(--text);
  margin: 0 0 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.radar-wrap {
  display: flex;
  justify-content: center;
  margin-bottom: 8px;
}

.dim-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dim-item {
  display: grid;
  grid-template-columns: 62px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.dim-bar-track {
  height: 7px;
  border-radius: 999px;
  background: var(--surface-alt);
  overflow: hidden;
}

.dim-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
}

.dim-score {
  text-align: right;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.insight-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.insight-cell {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 10px 11px;
  min-width: 0;
}

.insight-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
  margin-bottom: 4px;
}

.insight-text {
  font-size: 12.5px;
  color: var(--text);
  margin: 0;
  word-break: break-word;
}

.links-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.link-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  min-width: 0;
}

.link-anchor {
  color: var(--blue);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-anchor:hover {
  text-decoration: underline;
}

.empty-state {
  text-align: center;
  padding: 36px 16px;
  color: var(--text-muted);
  background: var(--surface);
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
}

@media (max-width: 820px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .detail-grid { grid-template-columns: 1fr; }
  .insight-grid { grid-template-columns: 1fr; }
  .track-row { grid-template-columns: 130px minmax(0, 1fr) 68px; }
}
</style>
</head>
<body>
<div class="page">
  <header class="header">
    <div class="brand">
      <div class="brand-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="9"></circle>
          <circle cx="12" cy="12" r="5"></circle>
          <circle cx="12" cy="12" r="1.5" fill="currentColor"></circle>
          <line x1="12" y1="12" x2="18.5" y2="5.5"></line>
        </svg>
      </div>
      <div>
        <h1 id="page-title">${escapedTitle}</h1>
        <div class="brand-meta" id="generated-meta"></div>
      </div>
    </div>
    <div class="header-actions">
      <span class="engine-pill" id="engine-pill"></span>
      <button type="button" class="btn" id="theme-toggle">深色模式</button>
    </div>
  </header>

  <div id="warnings-banner"></div>

  <section class="kpi-grid" aria-label="关键指标概览">
    <div class="kpi-card">
      <div class="kpi-label">今日扫描数据源</div>
      <div class="kpi-value kpi-accent" id="kpi-sources">0</div>
      <div class="kpi-sub" id="kpi-sources-sub"></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">去重后信号事件</div>
      <div class="kpi-value" id="kpi-clusters">0</div>
      <div class="kpi-sub" id="kpi-raw-sub"></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">跨源共振事件 (≥2源)</div>
      <div class="kpi-value kpi-blue" id="kpi-resonance">0</div>
      <div class="kpi-sub">多生态交叉验证</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">HOT 高置信机会</div>
      <div class="kpi-value kpi-hot" id="kpi-hot">0</div>
      <div class="kpi-sub">综合评分 ≥ 75 分</div>
    </div>
  </section>

  <section class="panel" aria-label="五大热点赛道分布">
    <div class="panel-header">
      <h2 class="panel-title">5 大热点赛道信号分布</h2>
      <span class="panel-hint">点击任意赛道条快速筛选</span>
    </div>
    <div class="track-chart" id="track-chart"></div>
  </section>

  <section class="panel filters-panel" aria-label="信号筛选栏">
    <div class="filter-pills" id="track-pills"></div>
    <div class="filter-controls">
      <input type="search" class="search-input" id="search-input" placeholder="实时搜索标题、摘要、赛道或商业信号词（如 MCP / self-hosted / robotics）..." aria-label="关键词实时搜索">
      <label class="toggle-label">
        <input type="checkbox" id="resonance-only">
        <span>仅看跨源共振 (≥2 源)</span>
      </label>
      <label class="toggle-label">
        <input type="checkbox" id="delta-only">
        <span>仅看增量 (NEW / SURGING)</span>
      </label>
      <button type="button" class="btn" id="reset-filters">重置筛选</button>
    </div>
  </section>

  <div class="result-meta">
    <span id="result-count"></span>
    <span>点击卡片展开五维评分雷达、关联多源链接与机会研判四栏</span>
  </div>

  <main class="signal-list" id="signal-list"></main>
</div>

<script id="radar-data" type="application/json">${safeJson}</script>
<script>
(function () {
  'use strict';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var dataEl = document.getElementById('radar-data');
  var DATA = JSON.parse(dataEl ? dataEl.textContent || '{}' : '{}');

  var state = {
    track: 'all',
    resonanceOnly: false,
    deltaOnly: false,
    query: '',
    expanded: new Set(),
    theme: 'light'
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) {
        node.setAttribute(k, String(attrs[k]));
      }
    }
    return node;
  }

  function isSafeHref(url) {
    return typeof url === 'string' && (url.indexOf('https://') === 0 || url.indexOf('http://') === 0);
  }

  function renderHeaderAndKpis() {
    var meta = document.getElementById('generated-meta');
    if (meta) {
      meta.textContent = '生成时间：' + (DATA.generatedAt || '').replace('T', ' ').slice(0, 19) + ' UTC · 确定性五维评分引擎';
    }
    var pill = document.getElementById('engine-pill');
    if (pill && DATA.aiSummary) {
      pill.textContent = DATA.aiSummary.provider === 'deterministic'
        ? '离线确定性研判'
        : ('AI 研判: ' + DATA.aiSummary.provider + ' (' + DATA.aiSummary.aiAnalyzedCount + ')');
    }
    document.getElementById('kpi-sources').textContent = String(DATA.sourceCount || 0);
    var srcNames = Object.keys(DATA.bySource || {});
    document.getElementById('kpi-sources-sub').textContent = srcNames.length > 0 ? srcNames.join(' · ') : '离线快照';
    document.getElementById('kpi-clusters').textContent = String(DATA.clusterCount || 0);
    document.getElementById('kpi-raw-sub').textContent = '原始采集 ' + String(DATA.rawSignalCount || 0) + ' 条信号';
    document.getElementById('kpi-resonance').textContent = String(DATA.resonanceCount || 0);
    document.getElementById('kpi-hot').textContent = String(DATA.hotCount || 0);

    var warnBanner = document.getElementById('warnings-banner');
    if (warnBanner) {
      warnBanner.textContent = '';
      var warnings = Array.isArray(DATA.warnings) ? DATA.warnings : [];
      if (warnings.length > 0) {
        var details = el('details', 'warnings-panel');
        details.appendChild(el('summary', '', '运行告警 (' + warnings.length + ' 条) — 点击展开查看详情'));
        var ul = el('ul', 'warnings-list');
        for (var w = 0; w < warnings.length; w += 1) {
          ul.appendChild(el('li', '', warnings[w]));
        }
        details.appendChild(ul);
        warnBanner.appendChild(details);
      }
    }
  }

  function renderTrackChart() {
    var container = document.getElementById('track-chart');
    container.textContent = '';
    var stats = DATA.trackStats || [];
    var maxCount = 1;
    for (var i = 0; i < stats.length; i += 1) {
      if (stats[i].count > maxCount) maxCount = stats[i].count;
    }

    for (var j = 0; j < stats.length; j += 1) {
      (function (st) {
        var row = el('div', 'track-row' + (state.track === st.id ? ' active' : ''));
        row.setAttribute('data-track-row', st.id);
        row.appendChild(el('div', 'track-row-name', st.name));

        var svg = svgEl('svg', { class: 'track-bar-svg', viewBox: '0 0 300 14', preserveAspectRatio: 'none' });
        svg.appendChild(svgEl('rect', { x: 0, y: 2, width: 300, height: 10, rx: 5, fill: 'var(--surface-alt)' }));
        var ratio = st.count > 0 ? Math.max(0.08, st.count / maxCount) : 0;
        svg.appendChild(svgEl('rect', {
          x: 0,
          y: 2,
          width: Math.round(ratio * 300),
          height: 10,
          rx: 5,
          fill: state.track === st.id ? 'var(--accent)' : 'var(--blue)'
        }));
        row.appendChild(svg);

        row.appendChild(el('div', 'track-row-val', st.count + ' 条 · 最高 ' + st.maxScore));
        row.addEventListener('click', function () {
          state.track = state.track === st.id ? 'all' : st.id;
          renderAll();
        });
        container.appendChild(row);
      })(stats[j]);
    }
  }

  function renderTrackPills() {
    var container = document.getElementById('track-pills');
    container.textContent = '';

    var allBtn = el('button', 'pill' + (state.track === 'all' ? ' active' : ''), '全部赛道 (' + (DATA.items || []).length + ')');
    allBtn.type = 'button';
    allBtn.setAttribute('data-track-pill', 'all');
    allBtn.addEventListener('click', function () {
      state.track = 'all';
      renderAll();
    });
    container.appendChild(allBtn);

    var stats = DATA.trackStats || [];
    for (var i = 0; i < stats.length; i += 1) {
      (function (st) {
        var btn = el('button', 'pill' + (state.track === st.id ? ' active' : ''), st.name + ' (' + st.count + ')');
        btn.type = 'button';
        btn.setAttribute('data-track-pill', st.id);
        btn.addEventListener('click', function () {
          state.track = st.id;
          renderAll();
        });
        container.appendChild(btn);
      })(stats[i]);
    }
  }

  function getFilteredItems() {
    var items = DATA.items || [];
    var q = state.query.trim().toLowerCase();
    var out = [];

    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (state.track !== 'all') {
        var hasTrack = false;
        for (var t = 0; t < item.tracks.length; t += 1) {
          if (item.tracks[t].id === state.track) {
            hasTrack = true;
            break;
          }
        }
        if (!hasTrack) continue;
      }
      if (state.resonanceOnly && item.sources.length < 2) continue;
      if (state.deltaOnly && item.status === 'SEEN') continue;
      if (q) {
        var hay = [
          item.title,
          item.summary,
          item.sources.join(' '),
          item.commercialSignals.join(' '),
          item.tracks.map(function (x) { return x.id + ' ' + x.name; }).join(' '),
          item.insight ? item.insight.essence + ' ' + item.insight.opportunity : ''
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      out.push(item);
    }
    return out;
  }

  function buildRadarSvg(breakdown) {
    var cx = 110;
    var cy = 100;
    var r = 68;
    var dims = [
      { label: '动量', val: breakdown.momentum, max: 25 },
      { label: '共振', val: breakdown.resonance, max: 25 },
      { label: '商业', val: breakdown.commercial, max: 20 },
      { label: '赛道', val: breakdown.trackFit, max: 20 },
      { label: '新颖', val: breakdown.novelty, max: 10 }
    ];

    var svg = svgEl('svg', { width: 220, height: 196, viewBox: '0 0 220 196', role: 'img', 'aria-label': '五维机会评分雷达图' });

    var levels = [0.33, 0.66, 1.0];
    for (var lv = 0; lv < levels.length; lv += 1) {
      var pts = [];
      for (var i = 0; i < 5; i += 1) {
        var angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        pts.push((cx + Math.cos(angle) * r * levels[lv]).toFixed(1) + ',' + (cy + Math.sin(angle) * r * levels[lv]).toFixed(1));
      }
      svg.appendChild(svgEl('polygon', { points: pts.join(' '), fill: 'none', stroke: 'var(--border-strong)', 'stroke-width': 1 }));
    }

    var valuePts = [];
    for (var k = 0; k < 5; k += 1) {
      var ang = -Math.PI / 2 + (k * 2 * Math.PI) / 5;
      var ax = cx + Math.cos(ang) * r;
      var ay = cy + Math.sin(ang) * r;
      svg.appendChild(svgEl('line', { x1: cx, y1: cy, x2: ax.toFixed(1), y2: ay.toFixed(1), stroke: 'var(--border)', 'stroke-width': 1 }));

      var ratio = Math.max(0.05, Math.min(1, dims[k].val / dims[k].max));
      var px = cx + Math.cos(ang) * r * ratio;
      var py = cy + Math.sin(ang) * r * ratio;
      valuePts.push(px.toFixed(1) + ',' + py.toFixed(1));

      var lx = cx + Math.cos(ang) * (r + 18);
      var ly = cy + Math.sin(ang) * (r + 16) + 4;
      var textNode = svgEl('text', {
        x: lx.toFixed(1),
        y: ly.toFixed(1),
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-size': 11
      });
      textNode.textContent = dims[k].label;
      svg.appendChild(textNode);
    }

    svg.appendChild(svgEl('polygon', {
      points: valuePts.join(' '),
      fill: 'var(--accent)',
      'fill-opacity': 0.24,
      stroke: 'var(--accent)',
      'stroke-width': 2
    }));

    return svg;
  }

  function renderSignalList() {
    var listEl = document.getElementById('signal-list');
    listEl.textContent = '';
    var items = getFilteredItems();

    document.getElementById('result-count').textContent =
      '当前展示 ' + items.length + ' / ' + (DATA.items || []).length + ' 条信号事件';

    if (items.length === 0) {
      listEl.appendChild(el('div', 'empty-state', '当前筛选条件下暂无匹配信号，请尝试放宽筛选或重置关键词。'));
      return;
    }

    for (var i = 0; i < items.length; i += 1) {
      (function (item) {
        var isExpanded = state.expanded.has(item.fingerprint);
        var card = el('article', 'signal-card' + (isExpanded ? ' expanded' : ''));
        card.setAttribute('data-fingerprint', item.fingerprint);

        var summaryRow = el('div', 'signal-summary-row');
        summaryRow.addEventListener('click', function () {
          if (state.expanded.has(item.fingerprint)) state.expanded.delete(item.fingerprint);
          else state.expanded.add(item.fingerprint);
          renderSignalList();
        });

        var scoreBox = el('div', 'score-box tier-' + item.tier);
        scoreBox.appendChild(el('div', 'score-num', item.totalScore));
        scoreBox.appendChild(el('div', 'score-tier', item.tier));
        summaryRow.appendChild(scoreBox);

        var main = el('div', 'signal-main');
        var titleLine = el('div', 'signal-title-line');
        titleLine.appendChild(el('span', 'badge badge-' + item.status, item.status));
        titleLine.appendChild(el('span', 'signal-title', item.title));
        main.appendChild(titleLine);

        var metaRow = el('div', 'signal-meta-row');
        for (var s = 0; s < item.sources.length; s += 1) {
          metaRow.appendChild(el('span', 'badge badge-source', item.sources[s]));
        }
        for (var t = 0; t < item.tracks.length; t += 1) {
          metaRow.appendChild(el('span', 'badge badge-track', '#' + item.tracks[t].id));
        }
        main.appendChild(metaRow);

        var brief = item.insight ? item.insight.essence : item.summary;
        if (brief) {
          main.appendChild(el('p', 'signal-essence', brief));
        }

        var metricParts = [];
        if (item.metrics.stars > 0) metricParts.push('Stars ' + item.metrics.stars);
        if (item.metrics.points > 0) metricParts.push('HN ' + item.metrics.points + ' pts');
        if (item.metrics.comments > 0) metricParts.push('Comments ' + item.metrics.comments);
        if (item.metrics.upvotes > 0) metricParts.push('HF Upvotes ' + item.metrics.upvotes);
        if (item.sources.length >= 2) metricParts.push(item.sources.length + ' 源共振');
        if (metricParts.length > 0) {
          main.appendChild(el('div', 'metrics-line', metricParts.join(' · ')));
        }

        summaryRow.appendChild(main);

        var toggleBtn = el('button', 'expand-btn', isExpanded ? '收起详情' : '展开详情');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        summaryRow.appendChild(toggleBtn);
        card.appendChild(summaryRow);

        if (isExpanded) {
          var detail = el('div', 'signal-detail');
          var grid = el('div', 'detail-grid');

          // 左侧：五维雷达 + 进度条
          var scorePanel = el('div', 'detail-box');
          scorePanel.appendChild(el('h3', 'detail-box-title', '五维评分拆解'));
          var radarWrap = el('div', 'radar-wrap');
          radarWrap.appendChild(buildRadarSvg(item.breakdown));
          scorePanel.appendChild(radarWrap);

          var dimDefs = [
            { label: '动量增速', val: item.breakdown.momentum, max: 25 },
            { label: '跨源共振', val: item.breakdown.resonance, max: 25 },
            { label: '商业落地', val: item.breakdown.commercial, max: 20 },
            { label: '赛道匹配', val: item.breakdown.trackFit, max: 20 },
            { label: '新颖度', val: item.breakdown.novelty, max: 10 }
          ];
          var dimList = el('div', 'dim-list');
          for (var d = 0; d < dimDefs.length; d += 1) {
            var dimRow = el('div', 'dim-item');
            dimRow.appendChild(el('span', '', dimDefs[d].label));
            var trackEl = el('div', 'dim-bar-track');
            var fillEl = el('div', 'dim-bar-fill');
            fillEl.style.width = Math.round((dimDefs[d].val / dimDefs[d].max) * 100) + '%';
            trackEl.appendChild(fillEl);
            dimRow.appendChild(trackEl);
            dimRow.appendChild(el('span', 'dim-score', dimDefs[d].val + '/' + dimDefs[d].max));
            dimList.appendChild(dimRow);
          }
          scorePanel.appendChild(dimList);
          grid.appendChild(scorePanel);

          // 右侧：机会研判四栏
          var insightPanel = el('div', 'detail-box');
          var insightHeader = el('h3', 'detail-box-title');
          insightHeader.appendChild(el('span', '', '机会研判四栏'));
          if (item.insight) {
            insightHeader.appendChild(el('span', 'panel-hint', item.insight.source === 'ai' ? ('AI · ' + item.insight.model) : '确定性研判'));
          }
          insightPanel.appendChild(insightHeader);

          var insightGrid = el('div', 'insight-grid');
          var cards = item.insight
            ? [
                { label: '一句话本质', text: item.insight.essence },
                { label: '核心技术 / 产品突破', text: item.insight.breakthrough },
                { label: '商业与独立开发切入点', text: item.insight.opportunity },
                { label: '建议跟进动作', text: item.insight.nextStep }
              ]
            : [{ label: '摘要', text: item.summary || '暂无摘要' }];

          for (var cIdx = 0; cIdx < cards.length; cIdx += 1) {
            var cell = el('div', 'insight-cell');
            cell.appendChild(el('div', 'insight-label', cards[cIdx].label));
            cell.appendChild(el('p', 'insight-text', cards[cIdx].text));
            insightGrid.appendChild(cell);
          }
          insightPanel.appendChild(insightGrid);
          grid.appendChild(insightPanel);
          detail.appendChild(grid);

          // 底部：关联多源链接
          var linksBox = el('div', 'detail-box');
          linksBox.appendChild(el('h3', 'detail-box-title', '关联多源信号链接 (' + item.links.length + ')'));
          var linksList = el('div', 'links-list');
          for (var lIdx = 0; lIdx < item.links.length; lIdx += 1) {
            var linkObj = item.links[lIdx];
            var linkRow = el('div', 'link-item');
            linkRow.appendChild(el('span', 'badge badge-source', linkObj.sourceName || linkObj.source));
            if (isSafeHref(linkObj.url)) {
              var a = el('a', 'link-anchor', linkObj.title + ' — ' + linkObj.url);
              a.href = linkObj.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              linkRow.appendChild(a);
            } else {
              linkRow.appendChild(el('span', '', linkObj.title));
            }
            linksList.appendChild(linkRow);
          }
          linksBox.appendChild(linksList);
          detail.appendChild(linksBox);

          card.appendChild(detail);
        }

        listEl.appendChild(card);
      })(items[i]);
    }
  }

  function renderAll() {
    renderTrackChart();
    renderTrackPills();
    renderSignalList();
  }

  document.getElementById('search-input').addEventListener('input', function (e) {
    state.query = e.target.value || '';
    renderSignalList();
  });

  document.getElementById('resonance-only').addEventListener('change', function (e) {
    state.resonanceOnly = Boolean(e.target.checked);
    renderSignalList();
  });

  document.getElementById('delta-only').addEventListener('change', function (e) {
    state.deltaOnly = Boolean(e.target.checked);
    renderSignalList();
  });

  document.getElementById('reset-filters').addEventListener('click', function () {
    state.track = 'all';
    state.resonanceOnly = false;
    state.deltaOnly = false;
    state.query = '';
    document.getElementById('search-input').value = '';
    document.getElementById('resonance-only').checked = false;
    document.getElementById('delta-only').checked = false;
    renderAll();
  });

  document.getElementById('theme-toggle').addEventListener('click', function (e) {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    e.target.textContent = state.theme === 'light' ? '深色模式' : '浅色模式';
  });

  renderHeaderAndKpis();
  renderAll();
})();
</script>
</body>
</html>
`;
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * 将 JSON 安全序列化进 HTML <script type="application/json"> 中，彻底阻断 </script> 与 XSS 注入
 */
function serializeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function sanitizeHref(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // 非法 URL 置空
  }
  return '';
}
