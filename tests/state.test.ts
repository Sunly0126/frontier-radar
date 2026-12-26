import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RadarStateStore } from '../src/store/state.js';
import type { ScoredSignal, SourceType } from '../src/types.js';

function makeScored(params: {
  fingerprint: string;
  title: string;
  totalScore: number;
  stars?: number;
  sources?: SourceType[];
}): ScoredSignal {
  const sources = params.sources ?? ['github'];
  return {
    cluster: {
      fingerprint: params.fingerprint,
      title: params.title,
      primaryUrl: 'https://github.com/acme/demo',
      summary: 'demo',
      sources,
      sourceNames: sources,
      signals: [],
      authors: [],
      tags: [],
      metrics: {
        stars: params.stars ?? 0,
        forks: 0,
        points: 0,
        comments: 0,
        upvotes: 0,
      },
      urls: ['https://github.com/acme/demo'],
      earliestPublishedAt: '2026-12-24T00:00:00.000Z',
      latestPublishedAt: '2026-12-25T00:00:00.000Z',
    },
    totalScore: params.totalScore,
    tier: params.totalScore >= 75 ? 'HOT' : params.totalScore >= 55 ? 'RISING' : 'WATCH',
    breakdown: { momentum: 10, resonance: 10, commercial: 10, trackFit: 10, novelty: 10 },
    matchedTracks: [],
    matchedCommercialSignals: [],
    reasons: [],
  };
}

describe('本地增量状态库（NEW / SURGING / SEEN）', () => {
  it('准确识别 NEW、SEEN 及分数/Star/新增共振源触发的 SURGING，并支持原子持久化', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frontier-radar-state-'));
    const statePath = join(dir, '.frontier-radar.state.json');

    try {
      const store = await RadarStateStore.loadFromFile(statePath);
      expect(store.size).toBe(0);

      // 第 1 轮：全部为 NEW
      const round1 = store.applyScoredSignals(
        [
          makeScored({ fingerprint: 'gh:a/stable', title: 'Stable Repo', totalScore: 60, stars: 200 }),
          makeScored({ fingerprint: 'gh:a/score-jump', title: 'Score Jump Repo', totalScore: 52, stars: 150 }),
          makeScored({ fingerprint: 'gh:a/star-surge', title: 'Star Surge Repo', totalScore: 70, stars: 300 }),
          makeScored({
            fingerprint: 'arxiv:2612.09999',
            title: 'Paper Spreading',
            totalScore: 50,
            stars: 0,
            sources: ['arxiv'],
          }),
        ],
        { now: new Date('2026-12-25T00:00:00.000Z') },
      );

      expect(round1.every((item) => item.status === 'NEW')).toBe(true);
      await store.saveToFile(statePath);

      // 重新从磁盘加载，验证持久化完整性
      const reloaded = await RadarStateStore.loadFromFile(statePath);
      expect(reloaded.size).toBe(4);

      // 第 2 轮：测试 4 种增量变化分支
      const round2 = reloaded.applyScoredSignals(
        [
          // 无显著变化 -> SEEN
          makeScored({ fingerprint: 'gh:a/stable', title: 'Stable Repo', totalScore: 62, stars: 220 }),
          // 分数提升 +10 >= 8 -> SURGING
          makeScored({ fingerprint: 'gh:a/score-jump', title: 'Score Jump Repo', totalScore: 62, stars: 160 }),
          // Stars 增长 +180 (>=100 且 +60% >= 30%) -> SURGING
          makeScored({ fingerprint: 'gh:a/star-surge', title: 'Star Surge Repo', totalScore: 72, stars: 480 }),
          // 新增独立来源 github -> SURGING
          makeScored({
            fingerprint: 'arxiv:2612.09999',
            title: 'Paper Spreading',
            totalScore: 54,
            stars: 40,
            sources: ['arxiv', 'github'],
          }),
        ],
        { now: new Date('2026-12-26T00:00:00.000Z') },
      );

      const byFp = new Map(round2.map((item) => [item.cluster.fingerprint, item]));
      expect(byFp.get('gh:a/stable')?.status).toBe('SEEN');
      expect(byFp.get('gh:a/score-jump')?.status).toBe('SURGING');
      expect(byFp.get('gh:a/score-jump')?.scoreDelta).toBe(10);
      expect(byFp.get('gh:a/star-surge')?.status).toBe('SURGING');
      expect(byFp.get('gh:a/star-surge')?.starsDelta).toBe(180);
      expect(byFp.get('arxiv:2612.09999')?.status).toBe('SURGING');
      expect(byFp.get('arxiv:2612.09999')?.newSources).toEqual(['github']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('RadarStateStore.fromJSON 兼容带 UTF-8 BOM 的 JSON 字符串', () => {
    const bomJson =
      '\uFEFF' +
      JSON.stringify({
        version: 1,
        updatedAt: '2026-12-26T00:00:00.000Z',
        entries: {
          'gh:acme/bom-test': {
            fingerprint: 'gh:acme/bom-test',
            title: 'BOM Test Repo',
            firstSeenAt: '2026-12-25T00:00:00.000Z',
            lastSeenAt: '2026-12-26T00:00:00.000Z',
            seenCount: 1,
            maxScore: 80,
            lastScore: 80,
            maxStars: 500,
            lastStars: 500,
            maxPoints: 0,
            sources: ['github'],
          },
        },
      });

    const store = RadarStateStore.fromJSON(bomJson);
    expect(store.size).toBe(1);
    expect(store.get('gh:acme/bom-test')?.title).toBe('BOM Test Repo');
  });
});
