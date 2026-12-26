/**
 * IP 与主机名安全守卫（防 SSRF）
 * 纯线性解析实现，无回溯正则，不依赖原生模块。
 */

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
];

/**
 * 判断主机名本身是否属于本地/内网保留域名
 */
export function isBlockedHostname(rawHostname: string): boolean {
  const host = stripTrailingDots(rawHostname.trim().toLowerCase());
  if (!host) {
    return true;
  }
  // 去掉 IPv6 方括号
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!unwrapped) {
    return true;
  }
  if (BLOCKED_EXACT_HOSTS.has(unwrapped)) {
    return true;
  }
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (unwrapped.endsWith(suffix)) {
      return true;
    }
  }
  // 如果主机名本身是 IP 字面量（含畸形数字/八进制/十六进制 IPv4），校验是否为私网或保留段
  const ipv4Num = parseIPv4Flexible(unwrapped);
  if (ipv4Num !== null) {
    return isBlockedIPv4Int(ipv4Num);
  }
  if (unwrapped.includes(':')) {
    const ipv6Words = parseIPv6(unwrapped);
    // 包含冒号但无法合法解析的视为不安全主机名
    if (ipv6Words === null) {
      return true;
    }
    return isBlockedIPv6Words(ipv6Words);
  }
  return false;
}

/**
 * 判断任意 IPv4 或 IPv6 字符串是否属于私网、回环、链路本地、云元数据或保留地址
 */
export function isPrivateOrReservedIP(rawIp: string): boolean {
  const cleaned = stripZoneId(rawIp.trim().toLowerCase());
  if (!cleaned) {
    return true;
  }
  const unwrapped = cleaned.startsWith('[') && cleaned.endsWith(']') ? cleaned.slice(1, -1) : cleaned;

  const ipv4Int = parseIPv4Flexible(unwrapped);
  if (ipv4Int !== null) {
    return isBlockedIPv4Int(ipv4Int);
  }

  const ipv6Words = parseIPv6(unwrapped);
  if (ipv6Words !== null) {
    return isBlockedIPv6Words(ipv6Words);
  }

  // 无法识别的 IP 格式按 fail-closed 原则拦截
  return true;
}

/**
 * 校验标准及变形 IPv4（支持十进制、八进制 0177、十六进制 0x7f、单整数与短格式 127.1）
 */
export function parseIPv4Flexible(input: string): number | null {
  if (!input || input.length > 64) {
    return null;
  }
  const parts = input.split('.');
  if (parts.length < 1 || parts.length > 4) {
    return null;
  }

  const values: number[] = [];
  for (const part of parts) {
    if (!part) {
      return null;
    }
    const num = parseIPv4Part(part);
    if (num === null) {
      return null;
    }
    values.push(num);
  }

  // 标准 4 段或 BSD 短格式（1/2/3 段）换算为无符号 32 位整数
  if (values.length === 1) {
    const v0 = values[0]!;
    return v0 <= 0xffffffff ? v0 >>> 0 : null;
  }
  if (values.length === 2) {
    const [a, b] = values as [number, number];
    if (a > 0xff || b > 0xffffff) return null;
    return ((a << 24) | b) >>> 0;
  }
  if (values.length === 3) {
    const [a, b, c] = values as [number, number, number];
    if (a > 0xff || b > 0xff || c > 0xffff) return null;
    return ((a << 24) | (b << 16) | c) >>> 0;
  }
  const [a, b, c, d] = values as [number, number, number, number];
  if (a > 0xff || b > 0xff || c > 0xff || d > 0xff) return null;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function parseIPv4Part(part: string): number | null {
  let radix = 10;
  let digits = part;
  if (part.startsWith('0x') || part.startsWith('0X')) {
    radix = 16;
    digits = part.slice(2);
  } else if (part.length > 1 && part.startsWith('0')) {
    radix = 8;
    digits = part.slice(1);
  }
  if (!digits) {
    return null;
  }
  let acc = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const ch = digits.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) {
      digit = ch - 48;
    } else if (radix === 16 && ch >= 65 && ch <= 70) {
      digit = ch - 55;
    } else if (radix === 16 && ch >= 97 && ch <= 102) {
      digit = ch - 87;
    }
    if (digit < 0 || digit >= radix) {
      return null;
    }
    acc = acc * radix + digit;
    if (acc > 0xffffffff) {
      return null;
    }
  }
  return acc;
}

function isBlockedIPv4Int(ip: number): boolean {
  const first = (ip >>> 24) & 0xff;
  const second = (ip >>> 16) & 0xff;
  const third = (ip >>> 8) & 0xff;

  // 0.0.0.0/8 (本网络 / 未指定)
  if (first === 0) return true;
  // 10.0.0.0/8 (RFC1918 私网)
  if (first === 10) return true;
  // 100.64.0.0/10 (RFC6598 运营商级 NAT)
  if (first === 100 && second >= 64 && second <= 127) return true;
  // 127.0.0.0/8 (回环)
  if (first === 127) return true;
  // 169.254.0.0/16 (链路本地 & 云元数据 169.254.169.254)
  if (first === 169 && second === 254) return true;
  // 172.16.0.0/12 (RFC1918 私网)
  if (first === 172 && second >= 16 && second <= 31) return true;
  // 192.0.0.0/24 (IETF 协议保留)
  if (first === 192 && second === 0 && third === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (first === 192 && second === 0 && third === 2) return true;
  // 192.168.0.0/16 (RFC1918 私网)
  if (first === 192 && second === 168) return true;
  // 198.18.0.0/15 (基准测试保留网段)
  if (first === 198 && (second === 18 || second === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (first === 198 && second === 51 && third === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (first === 203 && second === 0 && third === 113) return true;
  // 224.0.0.0/4 (多播) 及 240.0.0.0/4 (保留与广播 255.255.255.255)
  if (first >= 224) return true;

  return false;
}

/**
 * 线性解析 IPv6 地址为 8 个 16-bit 无符号整数组
 */
export function parseIPv6(input: string): Uint16Array | null {
  const cleaned = stripZoneId(input.trim().toLowerCase());
  if (!cleaned || cleaned.length > 64 || !cleaned.includes(':')) {
    return null;
  }

  // 检查 "::" 出现次数（最多 1 次）
  const doubleColonIdx = cleaned.indexOf('::');
  if (doubleColonIdx !== -1 && cleaned.indexOf('::', doubleColonIdx + 2) !== -1) {
    return null;
  }

  let leftPart = cleaned;
  let rightPart = '';
  let hasDoubleColon = false;
  if (doubleColonIdx !== -1) {
    hasDoubleColon = true;
    leftPart = cleaned.slice(0, doubleColonIdx);
    rightPart = cleaned.slice(doubleColonIdx + 2);
  }

  const leftWords = parseIPv6Side(leftPart, false);
  if (leftWords === null) return null;

  const rightWords = parseIPv6Side(rightPart, true);
  if (rightWords === null) return null;

  // 若没有 "::"，则左侧可能包含末尾 IPv4 嵌段，需重新解析
  if (!hasDoubleColon) {
    const fullWords = parseIPv6Side(cleaned, true);
    if (fullWords === null || fullWords.length !== 8) {
      return null;
    }
    return Uint16Array.from(fullWords);
  }

  const totalCount = leftWords.length + rightWords.length;
  if (totalCount > 7) {
    return null;
  }

  const result = new Uint16Array(8);
  for (let i = 0; i < leftWords.length; i += 1) {
    result[i] = leftWords[i]!;
  }
  const offset = 8 - rightWords.length;
  for (let i = 0; i < rightWords.length; i += 1) {
    result[offset + i] = rightWords[i]!;
  }
  return result;
}

function parseIPv6Side(side: string, allowTrailingIPv4: boolean): number[] | null {
  if (!side) {
    return [];
  }
  const tokens = side.split(':');
  const words: number[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (!token) {
      return null;
    }
    if (token.includes('.')) {
      if (!allowTrailingIPv4 || i !== tokens.length - 1) {
        return null;
      }
      const ipv4 = parseIPv4Strict(token);
      if (ipv4 === null) {
        return null;
      }
      words.push((ipv4 >>> 16) & 0xffff);
      words.push(ipv4 & 0xffff);
      continue;
    }
    if (token.length > 4) {
      return null;
    }
    const word = parseHexWord(token);
    if (word === null) {
      return null;
    }
    words.push(word);
  }
  return words;
}

function parseIPv4Strict(input: string): number | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const part of parts) {
    if (!part || part.length > 3) return null;
    let val = 0;
    for (let i = 0; i < part.length; i += 1) {
      const ch = part.charCodeAt(i);
      if (ch < 48 || ch > 57) return null;
      val = val * 10 + (ch - 48);
    }
    if (val > 255) return null;
    acc = (acc << 8) | val;
  }
  return acc >>> 0;
}

function parseHexWord(token: string): number | null {
  let val = 0;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) digit = ch - 48;
    else if (ch >= 97 && ch <= 102) digit = ch - 87;
    else if (ch >= 65 && ch <= 70) digit = ch - 55;
    if (digit < 0) return null;
    val = (val << 4) | digit;
  }
  return val;
}

function isBlockedIPv6Words(words: Uint16Array): boolean {
  const w0 = words[0]!;
  const w1 = words[1]!;
  const w2 = words[2]!;
  const w3 = words[3]!;
  const w4 = words[4]!;
  const w5 = words[5]!;
  const w6 = words[6]!;
  const w7 = words[7]!;

  // :: (未指定地址) 与 ::1 (回环地址)
  const prefixAllZero = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0;
  if (prefixAllZero && w6 === 0 && (w7 === 0 || w7 === 1)) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96) 及 IPv4-compatible (::/96)
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && (w5 === 0xffff || w5 === 0)) {
    const embeddedIPv4 = (((w6 << 16) | w7) >>> 0);
    return isBlockedIPv4Int(embeddedIPv4);
  }

  // SIIT IPv4-translated (::ffff:0:0:0/96，RFC 2765)，校验内嵌 IPv4
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0xffff && w5 === 0) {
    const embeddedIPv4 = (((w6 << 16) | w7) >>> 0);
    return isBlockedIPv4Int(embeddedIPv4);
  }

  // NAT64 知名段 (64:ff9b::/96)
  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
    const embeddedIPv4 = (((w6 << 16) | w7) >>> 0);
    return isBlockedIPv4Int(embeddedIPv4);
  }

  // 本地 NAT64 段 (64:ff9b:1::/48，RFC 8215)
  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0x0001) {
    return true;
  }

  // 丢弃段 (100::/64，RFC 6666)
  if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) {
    return true;
  }

  // Teredo 隧道段 (2001:0000::/32，RFC 4380)
  if (w0 === 0x2001 && w1 === 0x0000) {
    return true;
  }

  // 6to4 (2002::/16) 内嵌 IPv4
  if (w0 === 0x2002) {
    const embeddedIPv4 = (((w1 << 16) | w2) >>> 0);
    return isBlockedIPv4Int(embeddedIPv4);
  }

  // fc00::/7 (唯一本地地址 ULA)
  if ((w0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (链路本地地址)
  if ((w0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // fec0::/10 (已废弃站点本地)
  if ((w0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (多播)
  if ((w0 & 0xff00) === 0xff00) {
    return true;
  }

  // 2001:db8::/32 (文档示例保留段)
  if (w0 === 0x2001 && w1 === 0x0db8) {
    return true;
  }

  return false;
}

function stripTrailingDots(host: string): string {
  let end = host.length;
  while (end > 0 && host.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return host.slice(0, end);
}

function stripZoneId(ip: string): string {
  const pct = ip.indexOf('%');
  return pct === -1 ? ip : ip.slice(0, pct);
}
