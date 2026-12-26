import type { RadarPipelineReport } from '../engine/pipeline.js';

/**
 * 结构化 JSON 报告渲染器
 */
export function renderJsonReport(report: RadarPipelineReport, pretty = true): string {
  return pretty ? `${JSON.stringify(report, null, 2)}\n` : `${JSON.stringify(report)}\n`;
}
