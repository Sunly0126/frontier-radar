import type { TrackedSignal, WebhookPlatform } from '../types.js';

export interface FormatWebhookOptions {
  platform: WebhookPlatform;
  items: readonly TrackedSignal[];
  generatedAt: string;
  chatId?: string;
}

/**
 * 根据 Webhook URL 主机名自动推断推送平台
 */
export function detectWebhookPlatform(rawUrl: string): WebhookPlatform {
  let host = '';
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return 'generic';
  }

  if (host.includes('feishu.cn') || host.includes('larksuite.com')) return 'feishu';
  if (host.includes('dingtalk.com')) return 'dingtalk';
  if (host.includes('discord.com') || host.includes('discordapp.com')) return 'discord';
  if (host.includes('slack.com')) return 'slack';
  if (host.includes('telegram.org')) return 'telegram';
  return 'generic';
}

/**
 * 按目标平台生成标准 Webhook JSON 载荷
 */
export function formatWebhookPayload(options: FormatWebhookOptions): Record<string, unknown> {
  const { platform, items, generatedAt, chatId } = options;
  const dateLabel = generatedAt.slice(0, 10);
  const title = `Frontier Radar 情报雷达简报（${dateLabel}，共 ${items.length} 条高分增量信号）`;

  switch (platform) {
    case 'feishu':
      return {
        msg_type: 'interactive',
        card: {
          header: {
            template: 'wathet',
            title: { tag: 'plain_text', content: title },
          },
          elements: [
            ...items.map((item, idx) => ({
              tag: 'markdown',
              content: formatMarkdownLine(item, idx + 1),
            })),
            {
              tag: 'note',
              elements: [
                {
                  tag: 'plain_text',
                  content: `生成时间：${generatedAt} · 由 @sunly0126/frontier-radar 确定性五维评分引擎驱动`,
                },
              ],
            },
          ],
        },
      };

    case 'dingtalk':
      return {
        msgtype: 'markdown',
        markdown: {
          title,
          text: [
            `### ${title}`,
            '',
            ...items.map((item, idx) => formatMarkdownLine(item, idx + 1)),
          ].join('\n\n'),
        },
      };

    case 'discord':
      return {
        username: 'Frontier Radar',
        content: `**${title}**`,
        embeds: items.slice(0, 10).map((item) => {
          const safeUrl = sanitizeExternalUrl(item.cluster.primaryUrl);
          return {
            title: `[${item.tier} ${item.totalScore}分][${item.status}] ${item.cluster.title}`.slice(
              0,
              250,
            ),
            ...(safeUrl ? { url: safeUrl } : {}),
            color: item.tier === 'HOT' ? 0xa6635c : item.tier === 'RISING' ? 0x5e7a6d : 0x577087,
            description: (item.insight?.essence ?? item.cluster.summary).slice(0, 300),
            fields: [
              {
                name: '来源共振',
                value: item.cluster.sources.join(' + '),
                inline: true,
              },
              {
                name: '归属赛道',
                value: item.matchedTracks.map((t) => t.trackId).join(', ') || '综合',
                inline: true,
              },
              {
                name: '商业切入点',
                value: (item.insight?.opportunity ?? '持续观察').slice(0, 220),
                inline: false,
              },
            ],
          };
        }),
      };

    case 'slack':
      return {
        text: title,
        blocks: [
          {
            type: 'header',
            text: { type: 'plain_text', text: title.slice(0, 150) },
          },
          ...items.slice(0, 10).map((item, idx) => {
            const safeUrl = sanitizeExternalUrl(item.cluster.primaryUrl);
            const escapedTitle = escapeSlackLinkLabel(item.cluster.title);
            const headline = safeUrl
              ? `*${idx + 1}. <${safeUrl.replaceAll('&', '&amp;')}|${escapedTitle}>*`
              : `*${idx + 1}. ${escapeSlackText(item.cluster.title)}*`;
            return {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `${headline}\n` +
                  `\`${item.tier} ${item.totalScore}分\` · \`${item.status}\` · 来源: ${item.cluster.sources.join(' + ')}\n` +
                  `${escapeSlackText(item.insight?.essence ?? item.cluster.summary.slice(0, 140))}`,
              },
            };
          }),
        ],
      };

    case 'telegram':
      return {
        chat_id: chatId ?? '',
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        text: [
          `<b>${escapeTelegramHtml(title)}</b>`,
          '',
          ...items.map((item, idx) => {
            const safeUrl = sanitizeExternalUrl(item.cluster.primaryUrl);
            const titleHtml = safeUrl
              ? `<a href="${escapeTelegramHtml(safeUrl)}">${escapeTelegramHtml(item.cluster.title)}</a>`
              : escapeTelegramHtml(item.cluster.title);
            return (
              `${idx + 1}. <b>[${item.tier} ${item.totalScore}分][${item.status}]</b> ` +
              `${titleHtml}\n` +
              `来源：${escapeTelegramHtml(item.cluster.sources.join(' + '))}\n` +
              `${escapeTelegramHtml(item.insight?.essence ?? item.cluster.summary.slice(0, 120))}`
            );
          }),
        ].join('\n\n'),
      };

    case 'generic':
    default:
      return {
        event: 'frontier_radar.digest',
        generatedAt,
        count: items.length,
        items: items.map((item) => ({
          fingerprint: item.cluster.fingerprint,
          title: item.cluster.title,
          url: sanitizeExternalUrl(item.cluster.primaryUrl),
          totalScore: item.totalScore,
          tier: item.tier,
          status: item.status,
          sources: item.cluster.sources,
          tracks: item.matchedTracks.map((t) => t.trackId),
          breakdown: item.breakdown,
          metrics: item.cluster.metrics,
          insight: item.insight ?? null,
        })),
      };
  }
}

function formatMarkdownLine(item: TrackedSignal, index: number): string {
  const tracks = item.matchedTracks.map((t) => `\`${t.trackId}\``).join(' ') || '`general`';
  const essence = collapseLineBreaks(item.insight?.essence ?? item.cluster.summary.slice(0, 120));
  const nextStep = item.insight?.nextStep
    ? `\n> 建议跟进：${collapseLineBreaks(item.insight.nextStep)}`
    : '';
  const safeUrl = sanitizeExternalUrl(item.cluster.primaryUrl);
  const escapedTitle = escapeMdLinkText(item.cluster.title);
  const titlePart = safeUrl ? `[${escapedTitle}](${safeUrl})` : escapedTitle;
  return (
    `**${index}. ${titlePart}**\n` +
    `- 机会分：**${item.totalScore}/100**（${item.tier} / ${item.status}） · 来源：${item.cluster.sources.join(' + ')} · 赛道：${tracks}\n` +
    `- 摘要：${essence}${nextStep}`
  );
}

function collapseLineBreaks(text: string): string {
  return text.replace(/\r?\n|\r/g, ' ').trim();
}

function sanitizeExternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed
      .toString()
      .replaceAll('(', '%28')
      .replaceAll(')', '%29')
      .replaceAll('<', '%3C')
      .replaceAll('>', '%3E')
      .replaceAll('|', '%7C')
      .replaceAll(' ', '%20');
  } catch {
    return '';
  }
}

function escapeMdLinkText(text: string): string {
  return text.replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function escapeSlackText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeSlackLinkLabel(text: string): string {
  return escapeSlackText(text).replaceAll('|', '｜');
}

function escapeTelegramHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
