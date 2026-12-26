import type { RadarPipelineReport } from '../engine/pipeline.js';
import type { ReportFormat, TrackConfig } from '../types.js';
import { renderHtmlReport } from './html.js';
import { renderJsonReport } from './json.js';
import { renderMarkdownReport } from './markdown.js';
import { renderPrettyReport } from './pretty.js';

export interface RenderReportOptions {
  tracks?: readonly TrackConfig[];
  useColor?: boolean;
  title?: string;
}

/**
 * 按目标格式统一渲染情报报告
 */
export function renderReport(
  report: RadarPipelineReport,
  format: ReportFormat,
  options: RenderReportOptions = {},
): string {
  switch (format) {
    case 'pretty':
      return renderPrettyReport(report, { useColor: options.useColor });
    case 'json':
      return renderJsonReport(report, true);
    case 'markdown':
      return renderMarkdownReport(report);
    case 'html':
      return renderHtmlReport(report, { tracks: options.tracks, title: options.title });
  }
}

export { renderHtmlReport } from './html.js';
export { renderJsonReport } from './json.js';
export { renderMarkdownReport } from './markdown.js';
export { renderPrettyReport } from './pretty.js';
