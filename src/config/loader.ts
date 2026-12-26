import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import type { RadarConfig } from '../types.js';
import { createDefaultConfig } from './presets.js';
import { ConfigValidationError, validateAndMergeConfig } from './schema.js';

/**
 * 剥离字符串开头的 UTF-8 BOM (\uFEFF)
 */
export function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * 解析 YAML 字符串并校验合并为完整的 RadarConfig
 */
export function parseRadarConfigYaml(yamlText: string): RadarConfig {
  const cleaned = stripUtf8Bom(yamlText);
  if (!cleaned.trim()) {
    return createDefaultConfig();
  }

  let parsed: unknown;
  try {
    // 禁用重复键静默覆盖，确保配置清晰可查
    parsed = parseYaml(cleaned, { uniqueKeys: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new ConfigValidationError([`YAML 语法解析失败: ${msg}`]);
  }

  return validateAndMergeConfig(parsed);
}

/**
 * 从文件路径加载 radar.config.yaml；若未指定路径则返回默认配置
 */
export async function loadRadarConfig(configPath?: string): Promise<RadarConfig> {
  if (!configPath) {
    return createDefaultConfig();
  }

  let content: string;
  try {
    content = await readFile(configPath, 'utf8');
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      throw new ConfigValidationError([`配置文件不存在: ${configPath}`]);
    }
    throw new ConfigValidationError([`读取配置文件失败 (${configPath}): ${err.message}`]);
  }

  return parseRadarConfigYaml(content);
}
