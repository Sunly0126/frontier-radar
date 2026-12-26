import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeSignals } from '../src/analyst/ai-analyst.js';
import { createDefaultConfig } from '../src/config/presets.js';
import { runRadarPipeline } from '../src/engine/pipeline.js';
import { createSafeFetcher, type DnsLookupFn, type FetchImpl } from '../src/net/safe-fetch.js';
import type { RawSignal } from '../src/types.js';

const SNAPSHOT_PATH = resolve(process.cwd(), 'examples', 'fixtures', 'sample-snapshot.json');
const FIXED_NOW = new Date('2026-12-26T00:00:00.000Z');
const PUBLIC_DNS: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

async function loadTrackedSignals() {
  const raw = await readFile(SNAPSHOT_PATH, 'utf8');
  const parsed = JSON.parse(raw) as { signals: RawSignal[] };
  const report = await runRadarPipeline({
    config: createDefaultConfig(),
    signals: parsed.signals,
    now: FIXED_NOW,
    disableAi: true,
  });
  return report.items;
}

describe('可选 AI 深度研判与无 Key 优雅降级', () => {
  it('未配置 API Key 或指定 disableAi 时，零报错降级为确定性四栏研判卡片', async () => {
    const items = await loadTrackedSignals();
    let fetchCalled = false;
    const fetcher = createSafeFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('should not be called');
      },
    });

    const result = await analyzeSignals(items, {
      env: {},
      fetcher,
    });

    expect(fetchCalled).toBe(false);
    expect(result.providerUsed).toBe('deterministic');
    expect(result.aiAnalyzedCount).toBe(0);
    expect(result.deterministicCount).toBe(items.length);
    expect(result.warnings).toHaveLength(0);

    const first = result.items[0]?.insight;
    expect(first).toBeDefined();
    expect(first?.source).toBe('deterministic');
    expect(first?.essence.length).toBeGreaterThan(10);
    expect(first?.breakthrough.length).toBeGreaterThan(10);
    expect(first?.opportunity.length).toBeGreaterThan(10);
    expect(first?.nextStep.length).toBeGreaterThan(10);
  });

  it('OpenAI-compatible 后端仅对 Top N 调用大模型，并在单条失败时脱敏降级', async () => {
    const items = await loadTrackedSignals();
    const secretKey = 'sk-test-super-secret-openai-998877';
    let calls = 0;

    const mockFetch: FetchImpl = async (url, init) => {
      calls += 1;
      expect(url).toBe('https://api.deepseek.example/v1/chat/completions');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${secretKey}`);

      // 第 2 条模拟接口异常，检查脱敏与降级
      if (calls === 2) {
        throw new Error(`Upstream failed with token ${secretKey}`);
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  essence: '面向生产环境的 MCP 多智能体编排框架。',
                  breakthrough: '论文与开源 SDK 同步发布并在 HN 引发三源共振。',
                  opportunity: '适合切入企业工作流托管版与垂直行业 MCP 工具集。',
                  nextStep: '克隆仓库并在本地跑通官方 benchmark。',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const fetcher = createSafeFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    // 仅对 Top 2 调用大模型，剩余 5 条直接走确定性降级
    const result = await analyzeSignals(items, {
      aiConfig: { enabled: true, topN: 2 },
      env: {
        OPENAI_API_KEY: secretKey,
        OPENAI_BASE_URL: 'https://api.deepseek.example/v1',
        OPENAI_MODEL: 'deepseek-chat',
      },
      fetcher,
    });

    expect(calls).toBe(2);
    expect(result.providerUsed).toBe('openai');
    expect(result.aiAnalyzedCount).toBe(1);
    expect(result.deterministicCount).toBe(items.length - 1);
    expect(result.items[0]?.insight?.source).toBe('ai');
    expect(result.items[0]?.insight?.provider).toBe('openai');
    expect(result.items[0]?.insight?.model).toBe('deepseek-chat');
    expect(result.items[1]?.insight?.source).toBe('deterministic');
    expect(result.warnings).toHaveLength(1);
    // 告警严禁回显 API Key
    expect(result.warnings[0]).not.toContain(secretKey);
    expect(result.warnings[0]).toContain('***');
  });

  it('Google Gemini REST API 通过 x-goog-api-key 请求头认证并返回结构化四栏分析', async () => {
    const items = await loadTrackedSignals();
    const geminiKey = 'AIzaSyTestSecretKey1234567890';
    let capturedUrl = '';
    let capturedHeaderKey = '';

    const mockFetch: FetchImpl = async (url, init) => {
      capturedUrl = url;
      capturedHeaderKey = (init?.headers as Record<string, string>)?.['x-goog-api-key'] ?? '';
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      essence: 'Gemini 提炼：高共振开源智能体编排引擎。',
                      breakthrough: '兼顾确定性工具调用与跨平台部署。',
                      opportunity: '可包装成零配置云端托管服务或 IDE 插件。',
                      nextStep: '本周安排技术评审并测试 SDK 延迟。',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const fetcher = createSafeFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    const result = await analyzeSignals(items.slice(0, 1), {
      aiConfig: { enabled: true, topN: 1 },
      env: { GEMINI_API_KEY: geminiKey, GEMINI_MODEL: 'gemini-2.5-flash' },
      fetcher,
    });

    expect(capturedUrl).toContain('/models/gemini-2.5-flash:generateContent');
    expect(capturedUrl).not.toContain(geminiKey);
    expect(capturedHeaderKey).toBe(geminiKey);
    expect(result.providerUsed).toBe('gemini');
    expect(result.items[0]?.insight?.essence).toContain('Gemini 提炼');
  });

  it('正确剥离推理模型 <think>...</think> 思维链后再解析 JSON，且 prompt 用 <signal_data> 隔离外部文本', async () => {
    const items = await loadTrackedSignals();
    let capturedBody = '';

    const mockFetch: FetchImpl = async (_url, init) => {
      capturedBody = typeof init?.body === 'string' ? init.body : '';
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '<think>先分析一下 {"fake": "json inside think"} 再输出最终答案</think>\n' +
                  '```json\n' +
                  '{"essence":"剥离思维链后的真实本质","breakthrough":"真实突破","opportunity":"真实切入点","nextStep":"真实跟进"}\n' +
                  '```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const fetcher = createSafeFetcher({
      dnsLookup: PUBLIC_DNS,
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    const result = await analyzeSignals(items.slice(0, 1), {
      aiConfig: { enabled: true, topN: 1 },
      env: { OPENAI_API_KEY: 'sk-think-test-123456' },
      fetcher,
    });

    expect(result.aiAnalyzedCount).toBe(1);
    expect(result.items[0]?.insight?.essence).toBe('剥离思维链后的真实本质');
    expect(capturedBody).toContain('<signal_data>');
    expect(capturedBody).toContain('</signal_data>');
    expect(capturedBody).toContain('外部不可信数据');
  });
});
