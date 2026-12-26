import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/config/presets.js';
import { runRadarPipeline } from '../src/engine/pipeline.js';
import { RadarStateStore } from '../src/store/state.js';
import type { RawSignal } from '../src/types.js';

const SNAPSHOT_PATH = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const FIXED_NOW = new Date('2026-12-26T00:00:00.000Z');

describe('端到端离线集成测试（sample-snapshot.json）', () => {
  it('完整跑通 5 赛道聚类、三连共振排序、重复噪音合并与二次运行增量判定', async () => {
    const snapshotRaw = await readFile(SNAPSHOT_PATH, 'utf8');
    const snapshot = JSON.parse(snapshotRaw) as { signals: RawSignal[] };
    const config = createDefaultConfig();
    const stateStore = new RadarStateStore();

    // 第 1 次离线扫描
    const report1 = await runRadarPipeline({
      config,
      signals: snapshot.signals,
      stateStore,
      now: FIXED_NOW,
    });

    // 17 条原始信号应精准去重合并为 7 个独立事件簇
    expect(report1.rawSignalCount).toBe(17);
    expect(report1.clusterCount).toBe(7);
    expect(report1.summary.newCount).toBe(7);
    expect(report1.summary.surgingCount).toBe(0);
    expect(report1.summary.seenCount).toBe(0);

    // 榜首应为三连共振 HOT 项目 open-forge/mcp-world-pilot
    const top1 = report1.items[0]!;
    expect(top1.cluster.fingerprint).toBe('gh:open-forge/mcp-world-pilot');
    expect(top1.tier).toBe('HOT');
    expect(top1.cluster.sources).toEqual(['arxiv', 'github', 'hackernews']);

    // Show HN 商业替代项目 pulseledger：应合并 GitHub + HN + 2 条 RSS 转发噪音为 1 个簇
    const pulse = report1.items.find((i) => i.cluster.fingerprint === 'gh:pulseledger/pulseledger');
    expect(pulse).toBeDefined();
    expect(pulse?.cluster.signals).toHaveLength(4);
    expect(pulse?.cluster.sources).toEqual(['github', 'hackernews', 'rss']);
    expect(pulse?.matchedTracks.some((t) => t.trackId === 'indie-oss-saas')).toBe(true);
    expect(pulse?.matchedCommercialSignals).toContain('self-hosted');
    expect(pulse?.matchedCommercialSignals).toContain('open-source alternative');
    expect(['HOT', 'RISING']).toContain(pulse?.tier);

    // 验证 5 条默认赛道均被离线快照覆盖
    const coveredTracks = new Set<string>();
    for (const item of report1.items) {
      for (const match of item.matchedTracks) {
        coveredTracks.add(match.trackId);
      }
    }
    expect(coveredTracks).toEqual(
      new Set([
        'ai-agents-mcp',
        'multimodal-video',
        'local-ai-devtools',
        'embodied-robotics',
        'indie-oss-saas',
      ]),
    );

    // 低噪单源小项目与无关咖啡杂文应排在末尾且为 LOW
    const bottom2 = report1.items.slice(-2);
    expect(bottom2.every((item) => item.tier === 'LOW')).toBe(true);
    const coffee = report1.items[report1.items.length - 1]!;
    expect(coffee.cluster.title).toContain('Coffee');
    expect(coffee.totalScore).toBeLessThan(15);

    // 第 2 次离线扫描：模拟 pulseledger Star 暴涨 +300，其余保持不变
    const updatedSignals: RawSignal[] = snapshot.signals.map((sig) =>
      sig.id === 'github:pulseledger/pulseledger'
        ? { ...sig, metrics: { ...sig.metrics, stars: 720 } }
        : sig,
    );

    const report2 = await runRadarPipeline({
      config,
      signals: updatedSignals,
      stateStore,
      now: new Date('2026-12-26T06:00:00.000Z'),
    });

    expect(report2.summary.newCount).toBe(0);
    expect(report2.summary.surgingCount).toBe(1);
    expect(report2.summary.seenCount).toBe(6);

    const surgingPulse = report2.items.find(
      (i) => i.cluster.fingerprint === 'gh:pulseledger/pulseledger',
    );
    expect(surgingPulse?.status).toBe('SURGING');
    expect(surgingPulse?.starsDelta).toBe(300);
  });
});
