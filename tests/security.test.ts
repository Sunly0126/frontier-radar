import { describe, expect, it } from 'vitest';
import { parseRssOrAtomXml } from '../src/collectors/rss.js';
import { parseRadarConfigYaml } from '../src/config/loader.js';
import { ConfigValidationError } from '../src/config/schema.js';
import {
  extractExternalUrls,
  normalizeTitle,
  stripHtmlTags,
  tokenizeTitle,
} from '../src/engine/normalize.js';
import { RadarStateStore } from '../src/store/state.js';

describe('安全边界：原型污染防护与 ReDoS 线性复杂度验证', () => {
  it('彻底拦截配置 YAML 与状态 JSON 中的 __proto__ / constructor / prototype 污染尝试', () => {
    // 1. YAML 尝试注入 __proto__ 键
    const maliciousYaml = [
      'version: 1',
      '__proto__:',
      '  polluted: true',
      'tracks:',
      '  - id: "__proto__"',
      '    name: "Evil"',
      '    keywords: ["evil"]',
    ].join('\n');

    expect(() => parseRadarConfigYaml(maliciousYaml)).toThrow(ConfigValidationError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // 2. 状态 JSON 尝试注入 __proto__ / constructor 键
    const maliciousStateJson = JSON.stringify({
      version: 1,
      updatedAt: '2026-12-26T00:00:00.000Z',
      entries: JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":{"bad":1},"gh:safe/repo":{"fingerprint":"gh:safe/repo","title":"Safe","firstSeenAt":"2026-12-25T00:00:00.000Z","lastSeenAt":"2026-12-25T00:00:00.000Z","seenCount":1,"maxScore":50,"lastScore":50,"maxStars":10,"lastStars":10,"maxPoints":0,"sources":["github"]}}',
      ),
    });

    const store = RadarStateStore.fromJSON(maliciousStateJson);
    expect(store.size).toBe(1);
    expect(store.get('__proto__')).toBeUndefined();
    expect(store.get('constructor')).toBeUndefined();
    expect(store.get('gh:safe/repo')?.title).toBe('Safe');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // 序列化输出的 entries 为无原型对象
    const serialized = store.toJSON();
    expect(Object.getPrototypeOf(serialized.entries)).toBeNull();
  });

  it('在超长病态输入下保持 O(N) 线性性能，杜绝 ReDoS 卡死', () => {
    const start = performance.now();

    // 1. 50,000 字符重复尖括号与未闭合 HTML 标签
    const pathologicalHtml = '<div class="a'.repeat(5000) + 'hello world';
    const stripped = stripHtmlTags(pathologicalHtml);
    expect(stripped.length).toBeGreaterThanOrEqual(0);

    // 2. 60,000 字符近似 URL 诱饵与重复标点
    const pathologicalText = 'https://' + 'a.'.repeat(25_000) + 'com/path ' + '!'.repeat(10_000);
    const urls = extractExternalUrls(pathologicalText);
    expect(urls.length).toBe(1);

    // 3. 50,000 字符重复空白和特殊字符标题分词
    const pathologicalTitle = 'Show HN: ' + 'agent---   '.repeat(5000);
    const normalized = normalizeTitle(pathologicalTitle);
    const tokens = tokenizeTitle(pathologicalTitle);
    expect(normalized.length).toBeGreaterThan(0);
    expect(tokens).toEqual(['agent']);

    // 4. 恶意畸形嵌套 XML（无闭合标签 + 重复实体 &）
    const pathologicalXml =
      '<rss><channel><item><title>' +
      '&amp;'.repeat(5000) +
      '&notanentity'.repeat(5000) +
      '</title><link>https://example.com/a</link><description>' +
      '<a>'.repeat(4000) +
      '</description></item></channel></rss>';
    const items = parseRssOrAtomXml(pathologicalXml, '2026-12-26T00:00:00.000Z', {
      feedName: 'Stress Feed',
    });
    expect(items).toHaveLength(1);

    const elapsedMs = performance.now() - start;
    // 线性实现应在极短时间内完成（宽松给 1500ms 防止 CI 机器波动）
    expect(elapsedMs).toBeLessThan(1500);
  });
});
