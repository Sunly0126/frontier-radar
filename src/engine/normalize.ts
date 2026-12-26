/**
 * URL 规范化、强实体键提取（GitHub 仓库 / arXiv ID）与线性文本分词工具
 * 所有函数严格 O(N) 线性实现，杜绝嵌套回溯正则（ReDoS）。
 */

const TRACKING_PARAMS = new Set([
  'ref',
  'source',
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'spm',
  'si',
  'igshid',
  'feature',
  'mkt_tok',
  'trk',
]);

const GITHUB_RESERVED_OWNERS = new Set([
  'topics',
  'search',
  'explore',
  'trending',
  'orgs',
  'users',
  'settings',
  'marketplace',
  'sponsors',
  'features',
  'about',
  'pricing',
  'login',
  'signup',
  'join',
  'issues',
  'pulls',
  'notifications',
  'new',
  'enterprise',
  'collections',
  'events',
  'sponsors',
  'security',
  'site',
]);

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'for',
  'of',
  'to',
  'in',
  'on',
  'at',
  'by',
  'with',
  'from',
  'as',
  'is',
  'are',
  'be',
  'this',
  'that',
  'it',
  'its',
  'your',
  'our',
  'we',
  'you',
  'new',
  'show',
  'hn',
  'ask',
  'tell',
  'launch',
  'introducing',
  'announcing',
  'release',
  'released',
  'using',
  'via',
  'based',
]);

/**
 * 从任意 URL 中提取规范化 GitHub 仓库键（owner/repo），不匹配则返回 null
 */
export function extractGitHubRepo(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname.split('/').filter((s) => s.length > 0);
  if (segments.length < 2) {
    return null;
  }

  const owner = segments[0]!.toLowerCase();
  let repo = segments[1]!.toLowerCase();
  if (GITHUB_RESERVED_OWNERS.has(owner)) {
    return null;
  }
  if (repo.endsWith('.git')) {
    repo = repo.slice(0, -4);
  }
  if (!isValidGitHubSegment(owner) || !isValidGitHubSegment(repo)) {
    return null;
  }

  return `${owner}/${repo}`;
}

function isValidGitHubSegment(seg: string): boolean {
  if (!seg || seg.length > 100) return false;
  for (let i = 0; i < seg.length; i += 1) {
    const ch = seg.charCodeAt(i);
    const valid =
      (ch >= 97 && ch <= 122) || // a-z
      (ch >= 48 && ch <= 57) || // 0-9
      ch === 45 || // -
      ch === 95 || // _
      ch === 46; // .
    if (!valid) return false;
  }
  return true;
}

/**
 * 从 URL 或文本中提取规范化 arXiv ID（YYMM.NNNNN，自动去掉 v1/v2 版本号）
 */
export function extractArxivId(input: string): string | null {
  const text = input.trim();
  if (!text) return null;

  // 1. 优先解析 URL 路径
  try {
    const parsed = new URL(text);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'arxiv.org' ||
      host === 'www.arxiv.org' ||
      host === 'export.arxiv.org' ||
      host === 'arxiv.labs.arxiv.org'
    ) {
      const segments = parsed.pathname.split('/').filter((s) => s.length > 0);
      if (segments.length >= 2 && (segments[0] === 'abs' || segments[0] === 'pdf' || segments[0] === 'html')) {
        return parseArxivIdToken(segments[1]!);
      }
    }
    if (host === 'huggingface.co' || host === 'www.huggingface.co') {
      const segments = parsed.pathname.split('/').filter((s) => s.length > 0);
      if (segments.length >= 2 && segments[0] === 'papers') {
        return parseArxivIdToken(segments[1]!);
      }
    }
  } catch {
    // 非 URL，继续按纯文本检查
  }

  // 2. 尝试匹配 "arxiv:" 前缀或直接传入的纯 ID
  const lower = text.toLowerCase();
  const prefixIdx = lower.indexOf('arxiv:');
  if (prefixIdx !== -1) {
    const candidate = readTokenUntilSeparator(text, prefixIdx + 6);
    const parsedId = parseArxivIdToken(candidate);
    if (parsedId) return parsedId;
  }

  return parseArxivIdToken(text);
}

/**
 * 线性解析单个 arXiv ID token（如 2612.01234、2612.01234v2、2612.01234.pdf）
 */
export function parseArxivIdToken(rawToken: string): string | null {
  let token = rawToken.trim();
  if (!token) return null;
  if (token.toLowerCase().endsWith('.pdf')) {
    token = token.slice(0, -4);
  }
  // 去掉版本号后缀 v1 / v23
  const vIdx = token.lastIndexOf('v');
  if (vIdx > 0) {
    let allDigitsAfterV = true;
    for (let i = vIdx + 1; i < token.length; i += 1) {
      const ch = token.charCodeAt(i);
      if (ch < 48 || ch > 57) {
        allDigitsAfterV = false;
        break;
      }
    }
    if (allDigitsAfterV && vIdx + 1 < token.length) {
      token = token.slice(0, vIdx);
    }
  }

  // 验证 YYMM.NNNN 或 YYMM.NNNNN
  const dotIdx = token.indexOf('.');
  if (dotIdx !== 4) return null;
  const suffixLen = token.length - 5;
  if (suffixLen !== 4 && suffixLen !== 5) return null;

  for (let i = 0; i < token.length; i += 1) {
    if (i === 4) continue;
    const ch = token.charCodeAt(i);
    if (ch < 48 || ch > 57) return null;
  }

  const month = Number(token.slice(2, 4));
  if (month < 1 || month > 12) return null;

  return token;
}

/**
 * 规范化任意 URL（去除 utm_* 等追踪参数、统一 GitHub/arXiv 根链接、移除 hash 与尾斜杠）
 */
export function normalizeUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const ghRepo = extractGitHubRepo(parsed.toString());
  if (ghRepo) {
    return `https://github.com/${ghRepo}`;
  }

  const arxivId = extractArxivId(parsed.toString());
  if (arxivId) {
    return `https://arxiv.org/abs/${arxivId}`;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let pathname = parsed.pathname;
  while (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  const keptParams: [string, string][] = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
      continue;
    }
    keptParams.push([key, value]);
  }
  keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const search =
    keptParams.length > 0
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';

  const port = parsed.port && parsed.port !== '80' && parsed.port !== '443' ? `:${parsed.port}` : '';
  return `https://${host}${port}${pathname}${search}`;
}

/**
 * 清洗对外展示用 URL：去除 utm_* 等追踪参数与 hash/尾斜杠，但保留站点原始协议（http: 或 https:）
 * 避免对纯 http:// 站点强行改写为 https:// 导致点击死链
 */
export function cleanDisplayUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const ghRepo = extractGitHubRepo(parsed.toString());
  if (ghRepo) {
    return `https://github.com/${ghRepo}`;
  }

  const arxivId = extractArxivId(parsed.toString());
  if (arxivId) {
    return `https://arxiv.org/abs/${arxivId}`;
  }

  const host = parsed.hostname.toLowerCase();
  let pathname = parsed.pathname;
  while (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  const keptParams: [string, string][] = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
      continue;
    }
    keptParams.push([key, value]);
  }

  const search =
    keptParams.length > 0
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';

  const isDefaultPort =
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443');
  const port = parsed.port && !isDefaultPort ? `:${parsed.port}` : '';
  return `${parsed.protocol}//${host}${port}${pathname}${search}`;
}

/**
 * 线性扫描正文中的全部 http(s) URL（O(N)，无回溯正则）
 */
export function extractExternalUrls(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const lower = text.toLowerCase();
  let pos = 0;

  while (pos < text.length) {
    const httpIdx = lower.indexOf('http://', pos);
    const httpsIdx = lower.indexOf('https://', pos);
    let start = -1;
    if (httpIdx !== -1 && httpsIdx !== -1) {
      start = Math.min(httpIdx, httpsIdx);
    } else {
      start = Math.max(httpIdx, httpsIdx);
    }
    if (start === -1) break;

    let end = start;
    while (end < text.length) {
      const ch = text.charCodeAt(end);
      // 遇到空白、引号、尖括号、括号或换行时终止
      if (
        ch <= 32 ||
        ch === 34 || // "
        ch === 39 || // '
        ch === 60 || // <
        ch === 62 || // >
        ch === 91 || // [
        ch === 93 || // ]
        ch === 40 || // (
        ch === 41 || // )
        ch === 123 || // {
        ch === 125 // }
      ) {
        break;
      }
      end += 1;
    }

    let candidate = text.slice(start, end);
    // 剥离末尾标点符号
    while (candidate.length > 0) {
      const last = candidate[candidate.length - 1]!;
      if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
        candidate = candidate.slice(0, -1);
      } else {
        break;
      }
    }

    if (candidate.length >= 10 && !seen.has(candidate)) {
      seen.add(candidate);
      results.push(candidate);
    }
    pos = end + 1;
  }

  return results;
}

/**
 * 线性清洗文本用于标题归一化（转小写、剥离 Show HN/Ask HN 前缀、仅保留字母数字与 CJK）
 */
export function normalizeTitle(rawTitle: string): string {
  let text = rawTitle.trim().toLowerCase();
  if (text.startsWith('show hn:')) text = text.slice(8).trim();
  else if (text.startsWith('ask hn:')) text = text.slice(7).trim();
  else if (text.startsWith('launch hn:')) text = text.slice(10).trim();

  const out: string[] = [];
  let prevSpace = true;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    const isWord = isWordCharCode(ch);
    if (isWord) {
      out.push(text[i]!);
      prevSpace = false;
    } else if (!prevSpace) {
      out.push(' ');
      prevSpace = true;
    }
  }

  return out.join('').trim();
}

/**
 * 线性分词并去除常见停用词，用于跨源标题相似度匹配
 */
export function tokenizeTitle(rawTitle: string): string[] {
  const normalized = normalizeTitle(rawTitle);
  if (!normalized) return [];
  const rawTokens = normalized.split(' ');
  const unique = new Set<string>();
  for (const token of rawTokens) {
    if (token.length < 2) continue;
    if (STOP_WORDS.has(token)) continue;
    unique.add(token);
  }
  return Array.from(unique);
}

/**
 * 判断短语是否以词边界形式命中目标文本（线性扫描，避免误伤如 "mcp" 命中 "amcpx"）
 */
export function containsPhrase(haystackLower: string, phraseLower: string): boolean {
  if (!haystackLower || !phraseLower) return false;
  let searchFrom = 0;
  while (searchFrom <= haystackLower.length - phraseLower.length) {
    const idx = haystackLower.indexOf(phraseLower, searchFrom);
    if (idx === -1) return false;

    const beforeOk = idx === 0 || !isAsciiAlphaNum(haystackLower.charCodeAt(idx - 1));
    const afterIdx = idx + phraseLower.length;
    const afterOk =
      afterIdx >= haystackLower.length || !isAsciiAlphaNum(haystackLower.charCodeAt(afterIdx));

    if (beforeOk && afterOk) {
      return true;
    }
    searchFrom = idx + 1;
  }
  return false;
}

/**
 * 纯线性 HTML 标签剥离器（O(N)，避免复杂正则）
 */
export function stripHtmlTags(input: string): string {
  if (!input) return '';
  const out: string[] = [];
  let inTag = false;
  let prevSpace = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '<') {
      inTag = true;
      if (!prevSpace) {
        out.push(' ');
        prevSpace = true;
      }
      continue;
    }
    if (ch === '>') {
      inTag = false;
      continue;
    }
    if (!inTag) {
      if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') {
        if (!prevSpace) {
          out.push(' ');
          prevSpace = true;
        }
      } else {
        out.push(ch);
        prevSpace = false;
      }
    }
  }
  return out.join('').trim();
}

function readTokenUntilSeparator(text: string, start: number): string {
  let end = start;
  while (end < text.length) {
    const ch = text.charCodeAt(end);
    if (ch <= 32 || ch === 41 || ch === 93 || ch === 44 || ch === 59) {
      break;
    }
    end += 1;
  }
  return text.slice(start, end);
}

function isAsciiAlphaNum(ch: number): boolean {
  return (
    (ch >= 97 && ch <= 122) || // a-z
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 48 && ch <= 57) // 0-9
  );
}

function isWordCharCode(ch: number): boolean {
  return (
    isAsciiAlphaNum(ch) ||
    (ch >= 0x4e00 && ch <= 0x9fff) // 常用 CJK 统一表意文字
  );
}
