import { describe, expect, it } from 'vitest';
import { isBlockedHostname, isPrivateOrReservedIP } from '../src/net/ip-guard.js';
import {
  createSafeFetcher,
  safeFetch,
  SafeFetchError,
  type DnsLookupFn,
  type FetchImpl,
} from '../src/net/safe-fetch.js';

const publicDns: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

describe('IP Guard & SafeFetch 安全基线', () => {
  it('拦截常见私网、回环、链路本地、云元数据与变形 IP', () => {
    const blockedIps = [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.10',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%eth0',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      '::ffff:0:127.0.0.1',
      '64:ff9b:1::127.0.0.1',
      '2001:0000:4136:e378:8000:63bf:3fff:fdd2',
      '100::1',
      '0177.0.0.1',
      '0x7f000001',
      '2130706433',
      '127.1',
    ];

    for (const ip of blockedIps) {
      expect(isPrivateOrReservedIP(ip), `应当拦截 ${ip}`).toBe(true);
    }

    const allowedIps = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'];
    for (const ip of allowedIps) {
      expect(isPrivateOrReservedIP(ip), `应当放行公网 IP ${ip}`).toBe(false);
    }

    expect(isBlockedHostname('localhost')).toBe(true);
    expect(isBlockedHostname('api.localhost')).toBe(true);
    expect(isBlockedHostname('metadata.google.internal')).toBe(true);
    expect(isBlockedHostname('printer.local')).toBe(true);
    expect(isBlockedHostname('api.github.com')).toBe(false);
  });

  it('拒绝非法协议与含凭据的 URL', async () => {
    const badUrls = [
      'file:///etc/passwd',
      'ftp://example.com/feed.xml',
      'javascript:alert(1)',
      'gopher://127.0.0.1:6379/_INFO',
      'data:text/plain;base64,SGVsbG8=',
    ];

    for (const url of badUrls) {
      await expect(
        safeFetch(url, { dnsLookup: publicDns, maxRetries: 0 }),
      ).rejects.toMatchObject({ code: 'BLOCKED_PROTOCOL' });
    }

    await expect(
      safeFetch('https://user:pass@example.com/feed.xml', { dnsLookup: publicDns, maxRetries: 0 }),
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED' });
  });

  it('拦截 DNS 解析返回私网地址（防 DNS Rebinding / 内网探测）', async () => {
    let fetchCalled = false;
    const mockFetch: FetchImpl = async () => {
      fetchCalled = true;
      return new Response('ok');
    };

    const evilDns: DnsLookupFn = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ];

    await expect(
      safeFetch('https://evil.example.com/rss', {
        fetchImpl: mockFetch,
        dnsLookup: evilDns,
        maxRetries: 2,
        sleepImpl: async () => {},
      }),
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED' });

    expect(fetchCalled).toBe(false);
  });

  it('拦截公网 URL 302 重定向到内网或云元数据地址', async () => {
    let callCount = 0;
    const mockFetch: FetchImpl = async () => {
      callCount += 1;
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    };

    await expect(
      safeFetch('https://short.example.com/go', {
        fetchImpl: mockFetch,
        dnsLookup: publicDns,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED' });

    expect(callCount).toBe(1);
  });

  it('跨域 302 重定向必剥离敏感认证头且 POST 降级为无 body GET', async () => {
    const calls: Array<{ url: string; method?: string; headers: Record<string, string>; body?: BodyInit | null }> = [];
    const mockFetch: FetchImpl = async (url, init) => {
      const normalizedHeaders: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          normalizedHeaders[k.toLowerCase()] = v;
        }
      }
      calls.push({
        url,
        method: init?.method,
        headers: normalizedHeaders,
        body: init?.body,
      });

      if (calls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.other-domain.example/final' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await safeFetch('https://api.origin.example/submit', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer super-secret-token',
        'X-Goog-Api-Key': 'AIza-secret-key',
        Cookie: 'session=secret-cookie',
        'Proxy-Authorization': 'Basic dXNlcjpwYXNz',
        'Content-Type': 'application/json',
        'Content-Length': '13',
        'X-Trace-Id': 'trace-123',
      },
      body: '{"hello":123}',
      fetchImpl: mockFetch,
      dnsLookup: publicDns,
      maxRetries: 0,
    });

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);

    // 第 1 跳为原 POST 且携带全部自定义请求头与 body
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toBe('{"hello":123}');
    expect(calls[0]?.headers['authorization']).toBe('Bearer super-secret-token');

    // 第 2 跳跨域：敏感凭据头已大小写不敏感剥离，POST 降级为无 body GET，且清空 content-type/content-length
    expect(calls[1]?.url).toBe('https://cdn.other-domain.example/final');
    expect(calls[1]?.method).toBe('GET');
    expect(calls[1]?.body).toBeUndefined();
    expect(calls[1]?.headers['authorization']).toBeUndefined();
    expect(calls[1]?.headers['x-goog-api-key']).toBeUndefined();
    expect(calls[1]?.headers['cookie']).toBeUndefined();
    expect(calls[1]?.headers['proxy-authorization']).toBeUndefined();
    expect(calls[1]?.headers['content-type']).toBeUndefined();
    expect(calls[1]?.headers['content-length']).toBeUndefined();
    expect(calls[1]?.headers['x-trace-id']).toBe('trace-123');
  });

  it('拦截超过 maxBytes 上限的响应体（支持 Content-Length 与流式分块两种场景）', async () => {
    // 场景 A：Content-Length 明确超限
    const headerTooLargeFetch: FetchImpl = async () =>
      new Response('hello', {
        status: 200,
        headers: { 'content-length': String(10 * 1024 * 1024) },
      });

    await expect(
      safeFetch('https://example.com/big-header', {
        fetchImpl: headerTooLargeFetch,
        dnsLookup: publicDns,
        maxBytes: 1024,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });

    // 场景 B：无 Content-Length，但流式分块实际超出 maxBytes
    const streamingTooLargeFetch: FetchImpl = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(600).fill(65));
          controller.enqueue(new Uint8Array(600).fill(66));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    };

    await expect(
      safeFetch('https://example.com/big-stream', {
        fetchImpl: streamingTooLargeFetch,
        dnsLookup: publicDns,
        maxBytes: 1024,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });
  });

  it('支持超时中止、并发限流与 429/503 指数退避重试', async () => {
    // 1. 测试 429 -> 503 -> 200 指数退避重试
    let attempts = 0;
    const delays: number[] = [];
    const flakyFetch: FetchImpl = async () => {
      attempts += 1;
      if (attempts === 1) return new Response('rate limited', { status: 429 });
      if (attempts === 2) return new Response('unavailable', { status: 503 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await safeFetch('https://api.example.com/data', {
      fetchImpl: flakyFetch,
      dnsLookup: publicDns,
      maxRetries: 2,
      retryBaseDelayMs: 50,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    expect(res.status).toBe(200);
    expect(res.json<{ ok: boolean }>()).toEqual({ ok: true });
    expect(attempts).toBe(3);
    expect(delays).toEqual([50, 100]);

    // 2. 测试超时中止
    const slowFetch: FetchImpl = async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new Error('aborted'));
        });
      });

    await expect(
      safeFetch('https://slow.example.com/feed', {
        fetchImpl: slowFetch,
        dnsLookup: publicDns,
        timeoutMs: 30,
        maxRetries: 0,
      }),
    ).rejects.toBeInstanceOf(SafeFetchError);

    // 3. 测试并发限流器 maxConcurrency = 2
    let currentRunning = 0;
    let maxObserved = 0;
    const concurrentFetch: FetchImpl = async () => {
      currentRunning += 1;
      maxObserved = Math.max(maxObserved, currentRunning);
      await new Promise((r) => setTimeout(r, 20));
      currentRunning -= 1;
      return new Response('ok', { status: 200 });
    };

    const fetcher = createSafeFetcher({
      fetchImpl: concurrentFetch,
      dnsLookup: publicDns,
      maxConcurrency: 2,
      maxRetries: 0,
    });
    await Promise.all([
      fetcher.fetch('https://example.com/1'),
      fetcher.fetch('https://example.com/2'),
      fetcher.fetch('https://example.com/3'),
      fetcher.fetch('https://example.com/4'),
    ]);
    expect(maxObserved).toBeLessThanOrEqual(2);
  });
});
