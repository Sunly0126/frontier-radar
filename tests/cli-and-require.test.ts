import { createRequire } from 'node:module';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/runner.js';
import { loadRadarConfig } from '../src/config/loader.js';

const SNAPSHOT_FIXTURE = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const DIST_INDEX_PATH = resolve(process.cwd(), 'dist', 'index.js');

describe('无副作用库入口（createRequire 同步加载）与完整 CLI 子命令', () => {
  it('支持在 Node 22/24 中通过 createRequire 同步加载 dist/index.js 且无顶层副作用', () => {
    const req = createRequire(import.meta.url);
    const mod = req(DIST_INDEX_PATH) as Record<string, unknown>;

    expect(typeof mod.runCli).toBe('function');
    expect(typeof mod.runRadarPipeline).toBe('function');
    expect(typeof mod.clusterSignals).toBe('function');
    expect(typeof mod.scoreAndRankClusters).toBe('function');
    expect(typeof mod.renderHtmlReport).toBe('function');
    expect(typeof mod.dispatchWebhooks).toBe('function');
    expect(typeof mod.createFrontierRadarMcpServer).toBe('function');
  });

  it('完整跑通 init / run(html/markdown/json) / notify(--dry-run) / --version / --help', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-cli-'));
    try {
      // 1. --version & --help
      const outVer: string[] = [];
      expect(await runCli(['--version'], { stdout: (s) => outVer.push(s), stderr: () => {} })).toBe(0);
      expect(outVer[0]).toMatch(/^\d+\.\d+\.\d+/);

      const outHelp: string[] = [];
      expect(await runCli(['--help'], { stdout: (s) => outHelp.push(s), stderr: () => {} })).toBe(0);
      expect(outHelp.join('\n')).toContain('serve-mcp');

      // 2. init 生成可被 loadRadarConfig 校验通过的 5 赛道配置文件
      const configPath = join(dir, 'radar.config.yaml');
      expect(
        await runCli(['init', '--out', configPath], { stdout: () => {}, stderr: () => {} }),
      ).toBe(0);
      const loadedCfg = await loadRadarConfig(configPath);
      expect(loadedCfg.tracks).toHaveLength(5);

      // 3. run 生成单文件 HTML 看板与 JSON 快照
      const htmlPath = join(dir, 'board.html');
      const statePath = join(dir, 'state.json');
      const snapOutPath = join(dir, 'latest.json');
      expect(
        await runCli(
          [
            'run',
            '--config',
            configPath,
            '--fixture',
            SNAPSHOT_FIXTURE,
            '--format',
            'html',
            '--out',
            htmlPath,
            '--state',
            statePath,
            '--snapshot-out',
            snapOutPath,
            '--no-ai',
          ],
          { stdout: () => {}, stderr: () => {} },
        ),
      ).toBe(0);

      const htmlContent = await readFile(htmlPath, 'utf8');
      expect(htmlContent).toContain('Frontier Radar');
      expect(htmlContent).toContain('open-forge/mcp-world-pilot');

      // 4. notify --dry-run 脱敏预览
      const notifyOut: string[] = [];
      const notifyStatePath = join(dir, 'notify-state.json');
      const secretHook = 'https://open.feishu.cn/open-apis/bot/v2/hook/cli-secret-token-778899';
      expect(
        await runCli(
          [
            'notify',
            '--fixture',
            SNAPSHOT_FIXTURE,
            '--state',
            notifyStatePath,
            '--webhook',
            secretHook,
            '--min-score',
            '75',
            '--no-ai',
            '--dry-run',
          ],
          { stdout: (s) => notifyOut.push(s), stderr: () => {} },
        ),
      ).toBe(0);

      const dryPreviewText = notifyOut.join('\n');
      expect(dryPreviewText).not.toContain('cli-secret-token-778899');
      expect(dryPreviewText).toContain('"dryRun": true');
      expect(dryPreviewText).toContain('"platform": "feishu"');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('--fixture 未传 --state 时默认不写 .frontier-radar.state.json，--min-score -5 报范围错误且校验 --webhook 协议', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-cli-p2-'));
    const origCwd = process.cwd();
    try {
      process.chdir(dir);

      // 1. run --fixture 不传 --state -> 使用纯内存临时状态，工作区不生成 .frontier-radar.state.json
      const stdout1: string[] = [];
      const stderr1: string[] = [];
      const code1 = await runCli(
        ['run', '--fixture', SNAPSHOT_FIXTURE, '--format', 'json', '--no-ai'],
        {
          stdout: (s) => stdout1.push(s),
          stderr: (s) => stderr1.push(s),
        },
      );
      expect(code1).toBe(0);
      expect(stderr1).toEqual([]);
      await expect(access(join(dir, '.frontier-radar.state.json'))).rejects.toThrow();

      // 2. --min-score -5 应进入数值校验分支并报范围错误，而非"缺少取值"
      const stderr2: string[] = [];
      const code2 = await runCli(
        ['run', '--fixture', SNAPSHOT_FIXTURE, '--min-score', '-5', '--no-ai'],
        {
          stdout: () => {},
          stderr: (s) => stderr2.push(s),
        },
      );
      expect(code2).toBe(1);
      expect(stderr2.join('\n')).toContain('0 到 100');
      expect(stderr2.join('\n')).not.toContain('缺少取值');

      // 3. --webhook 非 http(s) 协议在进入执行前即报错
      const stderr3: string[] = [];
      const code3 = await runCli(
        ['notify', '--fixture', SNAPSHOT_FIXTURE, '--webhook', 'javascript:alert(1)', '--dry-run'],
        {
          stdout: () => {},
          stderr: (s) => stderr3.push(s),
        },
      );
      expect(code3).toBe(1);
      expect(stderr3.join('\n')).toContain('http/https');
    } finally {
      process.chdir(origCwd);
      await rm(dir, { recursive: true, force: true });
    }
  });
});
