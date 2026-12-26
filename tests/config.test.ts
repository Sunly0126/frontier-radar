import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRadarConfig, parseRadarConfigYaml } from '../src/config/loader.js';
import { createDefaultConfig, DEFAULT_TRACKS } from '../src/config/presets.js';
import { ConfigValidationError } from '../src/config/schema.js';

describe('配置系统与 5 条热点赛道预设', () => {
  it('默认内置 5 条热点赛道且字段齐全', () => {
    const cfg = createDefaultConfig();
    const ids = cfg.tracks.map((t) => t.id);
    expect(ids).toEqual([
      'ai-agents-mcp',
      'multimodal-video',
      'local-ai-devtools',
      'embodied-robotics',
      'indie-oss-saas',
    ]);
    expect(DEFAULT_TRACKS.length).toBe(5);
    for (const track of cfg.tracks) {
      expect(track.keywords.length).toBeGreaterThan(5);
      expect(track.weight).toBeGreaterThan(0);
    }
  });

  it('正确加载带 UTF-8 BOM 的 YAML 配置文件并合并覆盖/新增赛道', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-cfg-'));
    try {
      const configPath = join(dir, 'radar.config.yaml');
      const yamlContent =
        '\uFEFF' +
        [
          'version: 1',
          'windowDays: 10',
          'sources:',
          '  rss:',
          '    enabled: true',
          '    feeds:',
          '      - name: "Custom AI Blog"',
          '        url: "https://blog.example.com/rss.xml"',
          '        tags: ["ai", "engineering"]',
          'tracks:',
          '  - id: ai-agents-mcp',
          '    weight: 1.5',
          '  - id: bio-ai-drug',
          '    name: "AI 制药与蛋白质设计"',
          '    weight: 1.2',
          '    keywords:',
          '      - "protein folding"',
          '      - "alphafold"',
        ].join('\n');

      await writeFile(configPath, yamlContent, 'utf8');
      const loaded = await loadRadarConfig(configPath);

      expect(loaded.windowDays).toBe(10);
      expect(loaded.sources.rss.feeds).toHaveLength(1);
      expect(loaded.sources.rss.feeds[0]?.name).toBe('Custom AI Blog');

      // 默认赛道被保留，ai-agents-mcp 权重已覆盖，新赛道已追加
      expect(loaded.tracks).toHaveLength(6);
      const mcpTrack = loaded.tracks.find((t) => t.id === 'ai-agents-mcp');
      expect(mcpTrack?.weight).toBe(1.5);
      const customTrack = loaded.tracks.find((t) => t.id === 'bio-ai-drug');
      expect(customTrack?.name).toBe('AI 制药与蛋白质设计');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('对非法配置给出清晰的 ConfigValidationError 错误提示', () => {
    const invalidYaml = [
      'version: 2',
      'windowDays: 999',
      'sources:',
      '  rss:',
      '    feeds:',
      '      - name: "Evil Local Feed"',
      '        url: "file:///etc/passwd"',
      'tracks:',
      '  - id: ai-agents-mcp',
      '    weight: -5',
    ].join('\n');

    expect(() => parseRadarConfigYaml(invalidYaml)).toThrow(ConfigValidationError);
    try {
      parseRadarConfigYaml(invalidYaml);
    } catch (error) {
      const err = error as ConfigValidationError;
      expect(err.issues.length).toBeGreaterThanOrEqual(4);
      expect(err.message).toContain('version');
      expect(err.message).toContain('windowDays');
      expect(err.message).toContain('http/https');
    }
  });
});
