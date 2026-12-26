import { lookup } from 'node:dns/promises';
import { isBlockedHostname, isPrivateOrReservedIP } from './ip-guard.js';

export type SafeFetchErrorCode =
  | 'INVALID_URL'
  | 'BLOCKED_PROTOCOL'
  | 'SSRF_BLOCKED'
  | 'TOO_MANY_REDIRECTS'
  | 'RESPONSE_TOO_LARGE'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR';

export class SafeFetchError extends Error {
  public readonly code: SafeFetchErrorCode;
  public readonly url: string;
  public readonly status?: number;

  constructor(code: SafeFetchErrorCode, message: string, url: string, status?: number) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
    this.url = url;
    this.status = status;
  }
}

export interface DnsAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddress[]>;
export type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  /** 可选请求体（用于 POST 请求，如 Webhook 推送或 AI 接口） */
  body?: string;
  /** 仅允许本地回环地址（默认 false，严防 SSRF；仅显式配置本地 Ollama 等场景按需开启） */
  allowLoopback?: boolean;
  /** 请求超时时间（毫秒），默认 15000ms */
  timeoutMs?: number;
  /** 最大允许响应体字节数，默认 5MB */
  maxBytes?: number;
  /** 最大重定向次数，默认 5 */
  maxRedirects?: number;
  /** 最大重试次数，默认 2 */
  maxRetries?: number;
  /** 重试基础退避延迟（毫秒），默认 300ms */
  retryBaseDelayMs?: number;
  /** 可选自定义 fetch 实现（用于离线测试注入） */
  fetchImpl?: FetchImpl;
  /** 可选自定义 DNS 解析函数（用于离线测试注入） */
  dnsLookup?: DnsLookupFn;
  /** 可选自定义延迟函数（用于加速重试测试） */
  sleepImpl?: (ms: number) => Promise<void>;
  /** 可选外部中断信号 */
  signal?: AbortSignal;
}

export interface SafeFetchResponse {
  url: string;
  status: number;
  headers: Headers;
  body: Uint8Array;
  text: () => string;
  json: <T = unknown>() => T;
}

export interface SafeFetcher {
  fetch: (url: string, options?: SafeFetchOptions) => Promise<SafeFetchResponse>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 300;
const DEFAULT_MAX_CONCURRENCY = 4;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'x-goog-api-key',
  'cookie',
  'proxy-authorization',
]);
const BODY_RELATED_HEADERS = new Set(['content-type', 'content-length']);

const defaultDnsLookup: DnsLookupFn = async (hostname: string): Promise<DnsAddress[]> => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((item) => ({ address: item.address, family: item.family }));
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * 轻量异步信号量，用于限制外部请求并发数
 */
export class ConcurrencyLimiter {
  private readonly maxConcurrency: number;
  private activeCount = 0;
  private readonly queue: (() => void)[] = [];

  constructor(maxConcurrency: number) {
    this.maxConcurrency = Math.max(1, Math.floor(maxConcurrency));
  }

  public async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.activeCount += 1;
    try {
      return await task();
    } finally {
      this.activeCount -= 1;
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
  }
}

/**
 * 校验目标 URL 合法性、协议白名单、主机名黑名单与 DNS 解析结果（防 SSRF）
 */
export async function assertSafeUrl(
  rawUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
  options: { allowLoopback?: boolean } = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('INVALID_URL', `无效的 URL: ${rawUrl}`, rawUrl);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SafeFetchError(
      'BLOCKED_PROTOCOL',
      `禁止使用非 HTTP(S) 协议: ${parsed.protocol}`,
      rawUrl,
    );
  }

  if (parsed.username || parsed.password) {
    throw new SafeFetchError(
      'SSRF_BLOCKED',
      '禁止在目标 URL 中嵌入凭据（userinfo）',
      rawUrl,
    );
  }

  const hostname = parsed.hostname;
  const unwrappedHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  const isExplicitLoopback =
    unwrappedHost.toLowerCase() === 'localhost' ||
    unwrappedHost === '127.0.0.1' ||
    unwrappedHost === '::1';

  if (!(options.allowLoopback && isExplicitLoopback) && isBlockedHostname(hostname)) {
    throw new SafeFetchError(
      'SSRF_BLOCKED',
      `拦截本地或内网目标主机: ${hostname}`,
      rawUrl,
    );
  }

  // 如果主机名不是 IP 字面量，执行 DNS 解析并校验每一个返回地址
  if (!isIpLiteral(unwrappedHost) && !(options.allowLoopback && isExplicitLoopback)) {
    let addresses: DnsAddress[];
    try {
      addresses = await dnsLookup(unwrappedHost);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new SafeFetchError('NETWORK_ERROR', `DNS 解析失败 (${unwrappedHost}): ${msg}`, rawUrl);
    }
    if (addresses.length === 0) {
      throw new SafeFetchError('NETWORK_ERROR', `DNS 未返回任何记录: ${unwrappedHost}`, rawUrl);
    }
    for (const record of addresses) {
      if (isPrivateOrReservedIP(record.address)) {
        throw new SafeFetchError(
          'SSRF_BLOCKED',
          `拦截 DNS 解析至私网/保留地址: ${unwrappedHost} -> ${record.address}`,
          rawUrl,
        );
      }
    }
  }

  return parsed;
}

function isIpLiteral(host: string): boolean {
  if (host.includes(':')) return true;
  // 纯数字和点构成且以数字开头（标准 IPv4）
  let hasDot = false;
  for (let i = 0; i < host.length; i += 1) {
    const ch = host.charCodeAt(i);
    if (ch === 46) {
      hasDot = true;
      continue;
    }
    if (ch < 48 || ch > 57) {
      return false;
    }
  }
  return hasDot && host.length > 0;
}

/**
 * 统一安全抓取函数：防 SSRF、防 DNS 重定向、超时中止、最大响应体限流、指数退避重试
 */
export async function safeFetch(
  url: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResponse> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const sleep = options.sleepImpl ?? defaultSleep;

  let attempt = 0;
  let lastError: unknown;

  while (attempt <= maxRetries) {
    try {
      return await safeFetchOnce(url, options);
    } catch (error) {
      lastError = error;
      if (!isRetryableError(error) || attempt >= maxRetries) {
        throw error;
      }
      const backoffMs = retryBaseDelayMs * 2 ** attempt;
      await sleep(backoffMs);
      attempt += 1;
    }
  }

  throw lastError instanceof Error ? lastError : new SafeFetchError('NETWORK_ERROR', String(lastError), url);
}

async function safeFetchOnce(
  initialUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new SafeFetchError('TIMEOUT', `请求超时 (${timeoutMs}ms)`, initialUrl));
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort(options.signal?.reason ?? new SafeFetchError('TIMEOUT', '请求已被取消', initialUrl));
  };

  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timeoutId);
      throw new SafeFetchError('TIMEOUT', '请求在发起前已取消', initialUrl);
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    let currentUrl = initialUrl;
    let initialOrigin: string | undefined;
    let currentMethod: 'GET' | 'HEAD' | 'POST' = options.method ?? 'GET';
    let currentBody: string | undefined = currentMethod === 'POST' ? options.body : undefined;
    let currentHeaders: Record<string, string> = {
      'User-Agent': 'frontier-radar/0.1.0 (+https://github.com/Sunly0126/frontier-radar)',
      Accept:
        'application/json, application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      ...options.headers,
    };
    let redirects = 0;

    while (true) {
      const validated = await assertSafeUrl(currentUrl, dnsLookup, {
        allowLoopback: options.allowLoopback,
      });
      initialOrigin ??= validated.origin;

      let response: Response;
      try {
        response = await fetchImpl(validated.toString(), {
          method: currentMethod,
          headers: { ...currentHeaders },
          body: currentMethod === 'POST' ? currentBody : undefined,
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof SafeFetchError) {
          throw error;
        }
        if (controller.signal.aborted) {
          const reason = controller.signal.reason;
          if (reason instanceof SafeFetchError) {
            throw reason;
          }
          throw new SafeFetchError('TIMEOUT', `请求超时或被中止 (${timeoutMs}ms)`, currentUrl);
        }
        const msg = error instanceof Error ? error.message : String(error);
        throw new SafeFetchError('NETWORK_ERROR', `网络请求失败: ${msg}`, currentUrl);
      }

      // 手动安全处理重定向，每一跳重新做 SSRF 与 DNS 检查，并处理跨域凭据剔除与方法降级
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        await cancelBodyQuietly(response);
        if (!location) {
          throw new SafeFetchError('HTTP_ERROR', `收到重定向状态 ${response.status} 但缺少 Location 头`, currentUrl, response.status);
        }
        redirects += 1;
        if (redirects > maxRedirects) {
          throw new SafeFetchError(
            'TOO_MANY_REDIRECTS',
            `超过最大重定向次数 (${maxRedirects})`,
            currentUrl,
            response.status,
          );
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, validated);
        } catch {
          throw new SafeFetchError('INVALID_URL', `无效的重定向目标: ${location}`, currentUrl, response.status);
        }

        // 跨域跳转时，大小写不敏感地剔除所有敏感认证凭据头
        if (nextUrl.origin !== initialOrigin) {
          currentHeaders = stripHeadersCaseInsensitive(currentHeaders, SENSITIVE_REDIRECT_HEADERS);
        }

        // 遵循 HTTP 规范：303 或 POST 遇到 301/302 时切换为无 body 的 GET
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && currentMethod === 'POST')
        ) {
          currentMethod = 'GET';
          currentBody = undefined;
          currentHeaders = stripHeadersCaseInsensitive(currentHeaders, BODY_RELATED_HEADERS);
        }

        currentUrl = nextUrl.toString();
        continue;
      }

      if (response.status >= 400) {
        await cancelBodyQuietly(response);
        throw new SafeFetchError(
          'HTTP_ERROR',
          `目标返回错误状态码 HTTP ${response.status}`,
          currentUrl,
          response.status,
        );
      }

      const body = await readBodyWithLimit(response, maxBytes, currentUrl);
      const decoder = new TextDecoder('utf-8');

      return {
        url: currentUrl,
        status: response.status,
        headers: response.headers,
        body,
        text: () => decoder.decode(body),
        json: <T = unknown>() => JSON.parse(decoder.decode(body)) as T,
      };
    }
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  url: string,
): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelBodyQuietly(response);
      throw new SafeFetchError(
        'RESPONSE_TOO_LARGE',
        `响应 Content-Length (${declared} bytes) 超过上限 ${maxBytes} bytes`,
        url,
      );
    }
  }

  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new SafeFetchError(
        'RESPONSE_TOO_LARGE',
        `响应体大小 (${buffer.byteLength} bytes) 超过上限 ${maxBytes} bytes`,
        url,
      );
    }
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Response exceeded maxBytes limit');
        throw new SafeFetchError(
          'RESPONSE_TOO_LARGE',
          `响应体流式大小已超过上限 ${maxBytes} bytes`,
          url,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function stripHeadersCaseInsensitive(
  headers: Record<string, string>,
  namesToStrip: ReadonlySet<string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!namesToStrip.has(key.toLowerCase())) {
      next[key] = value;
    }
  }
  return next;
}

async function cancelBodyQuietly(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // 忽略取消响应流时的非致命错误
  }
}

function isRetryableError(error: unknown): boolean {
  if (!(error instanceof SafeFetchError)) {
    return false;
  }
  if (error.code === 'HTTP_ERROR' && error.status !== undefined) {
    return RETRYABLE_HTTP_STATUSES.has(error.status);
  }
  return error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT';
}

/**
 * 创建带并发限流与默认参数的 SafeFetcher 实例
 */
export function createSafeFetcher(
  defaults: SafeFetchOptions & { maxConcurrency?: number } = {},
): SafeFetcher {
  const limiter = new ConcurrencyLimiter(defaults.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  return {
    fetch: (url: string, overrides?: SafeFetchOptions) =>
      limiter.run(() =>
        safeFetch(url, {
          ...defaults,
          ...overrides,
          headers: {
            ...defaults.headers,
            ...overrides?.headers,
          },
        }),
      ),
  };
}
