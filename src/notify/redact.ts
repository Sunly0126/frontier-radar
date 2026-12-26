/**
 * 敏感凭据与 Webhook URL 脱敏工具
 * 严禁在日志、dry-run 预览或错误信息中回显 Webhook Token、Secret 或 API Key。
 */

const KNOWN_NON_SECRET_SEGMENTS = new Set([
  'open-apis',
  'bot',
  'v2',
  'hook',
  'hooks',
  'robot',
  'send',
  'api',
  'webhooks',
  'services',
  'sendmessage',
]);

/**
 * 将 Webhook URL 中的路径 Token 与查询参数全部脱敏，仅保留协议、主机名与非敏感前缀
 */
export function redactWebhookUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return '<invalid-webhook-url>';
  }

  const host = parsed.host;
  const segments = parsed.pathname.split('/');
  const maskedSegments = segments.map((seg, idx) => {
    if (!seg) return '';
    // Telegram bot token: /bot123456:SECRET/sendMessage
    if (seg.toLowerCase().startsWith('bot') && seg.includes(':')) {
      return 'bot***';
    }
    // 保留常见固定 API 前缀，脱敏短/长 Token 或末尾高熵段
    const lower = seg.toLowerCase();
    if (KNOWN_NON_SECRET_SEGMENTS.has(lower)) {
      return seg;
    }
    // 其余路径段（尤其是末尾段或长度 >= 6 的非固定前缀段）统一打码
    if (idx >= segments.length - 2 || seg.length >= 6) {
      return '***';
    }
    return seg;
  });

  const queryNotice = parsed.search ? '?***' : '';
  return `${parsed.protocol}//${host}${maskedSegments.join('/')}${queryNotice}`;
}

/**
 * 线性替换任意文本中可能包含的敏感密钥（API Key、原始 Webhook URL、Token 子串）
 */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  const tokens = new Set<string>();

  for (const secret of secrets) {
    if (!secret) continue;
    const trimmed = secret.trim();
    if (trimmed.length < 4) continue;
    tokens.add(trimmed);

    // 如果是 URL，额外脱敏规范化 URL、敏感查询参数值（解码态/编码态/原始态）与末尾非固定前缀路径段（>= 6 位）
    try {
      const parsed = new URL(trimmed);
      const normalized = parsed.toString();
      if (normalized.length >= 4) {
        tokens.add(normalized);
      }

      for (const [, val] of parsed.searchParams.entries()) {
        if (val.length >= 6) {
          tokens.add(val);
          const encoded = encodeURIComponent(val);
          if (encoded.length >= 6) {
            tokens.add(encoded);
          }
        }
      }

      if (parsed.search.length > 1) {
        const rawPairs = parsed.search.slice(1).split('&');
        for (const pair of rawPairs) {
          const eqIdx = pair.indexOf('=');
          if (eqIdx !== -1) {
            const rawVal = pair.slice(eqIdx + 1);
            if (rawVal.length >= 6) {
              tokens.add(rawVal);
            }
          }
        }
      }

      const pathParts = parsed.pathname.split('/').filter(Boolean);
      for (let i = 0; i < pathParts.length; i += 1) {
        const part = pathParts[i]!;
        const lower = part.toLowerCase();
        if (KNOWN_NON_SECRET_SEGMENTS.has(lower)) {
          continue;
        }
        const isTrailingSegment = i >= pathParts.length - 2;
        const isTelegramBot = lower.startsWith('bot') && part.includes(':');
        if (isTelegramBot || part.length >= 12 || (isTrailingSegment && part.length >= 6)) {
          tokens.add(part);
        }
      }
    } catch {
      // 非 URL 忽略
    }
  }

  // 按长度降序替换，防止短子串先破坏长 URL 或编码串导致局部残留
  const ordered = Array.from(tokens).sort((a, b) => b.length - a.length);
  let output = text;
  for (const token of ordered) {
    output = output.split(token).join('***');
  }
  return output;
}
