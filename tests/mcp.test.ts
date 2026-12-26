import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/runner.js';
import { loadReadOnlyRadarDataset } from '../src/mcp/server.js';

const SNAPSHOT_FIXTURE = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const DIST_CLI_PATH = resolve(process.cwd(), 'dist', 'cli.js');

describe('只读 Stdio MCP Server（真实 MCP 客户端端到端验证）', () => {
  it('启动 serve-mcp 并通过真实 Stdio MCP Client 调用全部 3 个只读工具且零磁盘写入', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-mcp-'));
    const statePath = join(dir, 'radar.state.json');
    const latestSnapshotPath = join(dir, 'radar.latest.json');

    let client: Client | undefined;
    try {
      // 先通过离线 CLI 生成状态库与最新 JSON 快照
      const logs: string[] = [];
      const code = await runCli(
        [
          'run',
          '--fixture',
          SNAPSHOT_FIXTURE,
          '--format',
          'json',
          '--out',
          latestSnapshotPath,
          '--state',
          statePath,
          '--no-ai',
        ],
        {
          stdout: (msg) => logs.push(msg),
          stderr: (msg) => logs.push(msg),
        },
      );
      expect(code).toBe(0);

      const stateBefore = await readFile(statePath, 'utf8');
      const snapshotBefore = await readFile(latestSnapshotPath, 'utf8');
      const stateStatBefore = await stat(statePath);

      // 启动真实 Stdio MCP Server 子进程并连接
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [DIST_CLI_PATH, 'serve-mcp', '--state', statePath, '--snapshot', latestSnapshotPath],
        stderr: 'pipe',
      });

      client = new Client({
        name: 'frontier-radar-test-client',
        version: '0.1.0',
      });
      await client.connect(transport);

      // 1. 校验 3 个工具均注册且声明 readOnlyHint: true
      const toolsResp = await client.listTools();
      const toolNames = toolsResp.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        'get_radar_overview',
        'list_frontier_signals',
        'search_frontier_signals',
      ]);
      for (const tool of toolsResp.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      }

      // 2. 调用 list_frontier_signals（按赛道 + 共振筛选）
      const listResult = await client.callTool({
        name: 'list_frontier_signals',
        arguments: {
          track: 'ai-agents-mcp',
          minScore: 75,
          resonanceOnly: true,
          newOnly: true,
          limit: 5,
        },
      });
      const listText = extractToolText(listResult);
      const listJson = JSON.parse(listText) as {
        totalMatched: number;
        signals: Array<{ fingerprint: string; sources: string[] }>;
      };
      expect(listJson.totalMatched).toBeGreaterThanOrEqual(1);
      expect(listJson.signals[0]?.fingerprint).toBe('gh:open-forge/mcp-world-pilot');
      expect(listJson.signals[0]?.sources.length).toBeGreaterThanOrEqual(2);

      // 3. 调用 search_frontier_signals（按关键词 + 来源）
      const searchResult = await client.callTool({
        name: 'search_frontier_signals',
        arguments: {
          query: 'Stripe',
          source: 'hackernews',
          limit: 5,
        },
      });
      const searchJson = JSON.parse(extractToolText(searchResult)) as {
        totalMatched: number;
        signals: Array<{ fingerprint: string }>;
      };
      expect(searchJson.totalMatched).toBe(1);
      expect(searchJson.signals[0]?.fingerprint).toBe('gh:pulseledger/pulseledger');

      // 4. 调用 get_radar_overview
      const overviewResult = await client.callTool({
        name: 'get_radar_overview',
        arguments: { topN: 3 },
      });
      const overviewJson = JSON.parse(extractToolText(overviewResult)) as {
        totalSignals: number;
        resonanceCount: number;
        tracks: Array<{ trackId: string; count: number }>;
        topResonance: Array<{ fingerprint: string }>;
      };
      expect(overviewJson.totalSignals).toBe(7);
      expect(overviewJson.resonanceCount).toBe(5);
      expect(overviewJson.tracks).toHaveLength(5);
      expect(overviewJson.topResonance).toHaveLength(3);

      // 5. 严格只读验证：文件字节内容与修改时间均未发生任何变化
      const stateAfter = await readFile(statePath, 'utf8');
      const snapshotAfter = await readFile(latestSnapshotPath, 'utf8');
      const stateStatAfter = await stat(statePath);
      expect(stateAfter).toBe(stateBefore);
      expect(snapshotAfter).toBe(snapshotBefore);
      expect(stateStatAfter.mtimeMs).toBe(stateStatBefore.mtimeMs);
    } finally {
      if (client) {
        await client.close();
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('单个损坏文件或空文件不会导致 MCP 加载崩溃，保留有效文件数据并返回 warnings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-mcp-fault-'));
    const validStatePath = join(dir, 'valid.state.json');
    const brokenSnapshotPath = join(dir, 'broken.snapshot.json');
    const emptyStatePath = join(dir, 'empty.state.json');

    try {
      await writeFile(
        validStatePath,
        '\uFEFF' +
          JSON.stringify({
            version: 1,
            updatedAt: '2026-12-26T00:00:00.000Z',
            entries: {
              'gh:acme/resilient-tool': {
                fingerprint: 'gh:acme/resilient-tool',
                title: 'Resilient Tool',
                firstSeenAt: '2026-12-25T00:00:00.000Z',
                lastSeenAt: '2026-12-26T00:00:00.000Z',
                seenCount: 1,
                maxScore: 82,
                lastScore: 82,
                maxStars: 320,
                lastStars: 320,
                maxPoints: 0,
                sources: ['github'],
              },
            },
          }),
        'utf8',
      );
      await writeFile(brokenSnapshotPath, '{not-valid-json', 'utf8');
      await writeFile(emptyStatePath, '   \n\t  ', 'utf8');

      // 场景 1：snapshot 损坏但 state 有效 -> 不崩溃，保留 state 数据且附带 warning
      const dataset1 = await loadReadOnlyRadarDataset({
        snapshotPath: brokenSnapshotPath,
        statePath: validStatePath,
      });
      expect(dataset1.records).toHaveLength(1);
      expect(dataset1.records[0]?.fingerprint).toBe('gh:acme/resilient-tool');
      expect(dataset1.sourceFiles.statePath).toBe(validStatePath);
      expect(dataset1.sourceFiles.snapshotPath).toBeNull();
      expect(dataset1.warnings.length).toBeGreaterThanOrEqual(1);
      expect(dataset1.warnings[0]).toContain('快照文件');

      // 场景 2：纯空白文件视为空集跳过，不报错也不产生脏记录
      const dataset2 = await loadReadOnlyRadarDataset({
        snapshotPath: SNAPSHOT_FIXTURE,
        statePath: emptyStatePath,
      });
      expect(dataset2.records).toHaveLength(7);
      expect(dataset2.warnings).toEqual([]);
      expect(dataset2.sourceFiles.statePath).toBeNull();

      // 场景 3：显式传入不存在的 snapshotPath 与 statePath 时返回友好 warnings
      const dataset3 = await loadReadOnlyRadarDataset({
        snapshotPath: join(dir, 'missing-snapshot.json'),
        statePath: join(dir, 'missing-state.json'),
      });
      expect(dataset3.records).toEqual([]);
      expect(dataset3.warnings).toHaveLength(2);
      expect(dataset3.warnings[0]).toContain('快照文件不存在');
      expect(dataset3.warnings[1]).toContain('状态文件不存在');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function extractToolText(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  const textPart = content?.find((c) => c.type === 'text');
  return textPart?.text ?? '';
}
