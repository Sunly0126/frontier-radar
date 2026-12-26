import type { RadarConfig, TrackConfig } from '../types.js';

/**
 * 5 条默认前沿热点赛道预设
 */
export const DEFAULT_TRACKS: readonly TrackConfig[] = [
  {
    id: 'ai-agents-mcp',
    name: 'AI Agents & MCP 生态',
    description: '聚焦自主智能体、Model Context Protocol、工具调用与多智能体编排框架',
    enabled: true,
    weight: 1.15,
    keywords: [
      'mcp',
      'model context protocol',
      'ai agent',
      'agentic',
      'multi-agent',
      'tool use',
      'computer use',
      'browser agent',
      'function calling',
      'agent framework',
      'workflow automation',
      'coding agent',
      'orchestrator',
      'autonomous agent',
    ],
    excludeKeywords: ['crypto airdrop', 'meme coin', 'forex signal', 'casino'],
    sources: ['github', 'hackernews', 'arxiv', 'huggingface', 'rss'],
  },
  {
    id: 'multimodal-video',
    name: '多模态与视频生成',
    description: '聚焦视频生成、世界模型、视觉语言模型（VLM）与实时音视频交互',
    enabled: true,
    weight: 1.05,
    keywords: [
      'video generation',
      'text-to-video',
      'image-to-video',
      'world model',
      'multimodal',
      'vision-language',
      'vlm',
      'diffusion transformer',
      'dit',
      'realtime voice',
      'audio-video',
      'omni model',
      '3d generation',
      'gaussian splatting',
    ],
    excludeKeywords: ['video game review', 'youtube vlog', 'movie trailer'],
    sources: ['github', 'hackernews', 'arxiv', 'huggingface', 'rss'],
  },
  {
    id: 'local-ai-devtools',
    name: '本地 AI 与开发者工具',
    description: '聚焦端侧推理引擎、量化部署、AI 编程助手与零云依赖开发工具链',
    enabled: true,
    weight: 1.1,
    keywords: [
      'local llm',
      'ollama',
      'gguf',
      'vllm',
      'mlx',
      'llama.cpp',
      'inference engine',
      'quantization',
      'edge ai',
      'on-device',
      'code agent',
      'coding assistant',
      'cli',
      'devtools',
      'ide',
      'speculative decoding',
    ],
    excludeKeywords: ['crack', 'keygen', 'pirated'],
    sources: ['github', 'hackernews', 'arxiv', 'huggingface', 'rss'],
  },
  {
    id: 'embodied-robotics',
    name: '具身智能与机器人',
    description: '聚焦具身智能、VLA 策略模型、人形机器人、仿真迁移与灵巧操作',
    enabled: true,
    weight: 1.0,
    keywords: [
      'embodied ai',
      'humanoid',
      'robotics',
      'robot',
      'vla',
      'vision-language-action',
      'sim2real',
      'manipulation',
      'teleoperation',
      'ros2',
      'isaac',
      'dexterous',
      'locomotion',
      'policy learning',
    ],
    excludeKeywords: ['robot vacuum coupon', 'toy sale'],
    sources: ['github', 'hackernews', 'arxiv', 'huggingface', 'rss'],
  },
  {
    id: 'indie-oss-saas',
    name: '开源替代与独立 SaaS',
    description: '聚焦可自托管的开源商业替代品、Local-First 工具与独立开发者微 SaaS',
    enabled: true,
    weight: 1.1,
    keywords: [
      'open-source alternative',
      'alternative to',
      'self-hosted',
      'show hn',
      'micro-saas',
      'indie hacker',
      'indie',
      'local-first',
      'zero-config',
      'saas',
      'billing',
      'analytics',
      'crm',
      'knowledge base',
    ],
    excludeKeywords: ['who is hiring', 'hiring thread', 'layoff tracker'],
    sources: ['github', 'hackernews', 'rss'],
  },
] as const;

export interface CommercialSignalTerm {
  phrase: string;
  weight: number;
}

/**
 * 商业与工程落地痛点信号词表
 */
export const COMMERCIAL_SIGNAL_TERMS: readonly CommercialSignalTerm[] = [
  // 高权重落地/变现信号词
  { phrase: 'open-source alternative', weight: 4.5 },
  { phrase: 'alternative to', weight: 4.0 },
  { phrase: 'self-hosted', weight: 4.0 },
  { phrase: 'show hn', weight: 4.0 },
  { phrase: 'production', weight: 3.5 },
  { phrase: 'enterprise', weight: 3.5 },
  { phrase: 'sdk', weight: 3.5 },
  { phrase: 'mcp', weight: 3.5 },
  { phrase: 'local-first', weight: 3.5 },
  { phrase: 'zero-config', weight: 3.5 },
  { phrase: 'workflow', weight: 3.5 },
  { phrase: 'saas', weight: 3.5 },
  { phrase: 'cli', weight: 3.0 },
  // 中权重工程验证词
  { phrase: 'open-source', weight: 2.5 },
  { phrase: 'open source', weight: 2.5 },
  { phrase: 'benchmark', weight: 2.5 },
  { phrase: 'framework', weight: 2.0 },
  { phrase: 'plugin', weight: 2.0 },
  { phrase: 'docker', weight: 2.0 },
  { phrase: 'deploy', weight: 2.0 },
  { phrase: 'api', weight: 2.0 },
  { phrase: 'privacy', weight: 2.0 },
  { phrase: 'realtime', weight: 2.0 },
  { phrase: 'real-time', weight: 2.0 },
  { phrase: 'eval', weight: 2.0 },
] as const;

/**
 * 生成默认完整雷达配置（深拷贝，避免调用方修改污染全局常量）
 */
export function createDefaultConfig(): RadarConfig {
  return {
    version: 1,
    windowDays: 14,
    network: {
      timeoutMs: 15_000,
      maxBytes: 5 * 1024 * 1024,
      maxConcurrency: 4,
      maxRetries: 2,
    },
    sources: {
      github: {
        enabled: true,
        minStars: 30,
        maxResults: 30,
        queries: [
          'topic:mcp',
          'topic:ai-agent',
          'topic:video-generation',
          'topic:local-llm',
          'topic:robotics',
          'topic:self-hosted',
        ],
      },
      hackernews: {
        enabled: true,
        minPoints: 30,
        maxResults: 40,
        tags: ['story', 'show_hn', 'ask_hn'],
      },
      arxiv: {
        enabled: true,
        categories: ['cs.AI', 'cs.CL', 'cs.CV', 'cs.RO'],
        maxResults: 30,
      },
      huggingface: {
        enabled: true,
        maxResults: 30,
      },
      rss: {
        enabled: true,
        maxItemsPerFeed: 20,
        feeds: [],
      },
    },
    tracks: DEFAULT_TRACKS.map((track) => ({
      ...track,
      keywords: [...track.keywords],
      excludeKeywords: [...track.excludeKeywords],
      sources: [...track.sources],
    })),
    ai: {
      enabled: true,
      topN: 10,
      provider: 'auto',
      timeoutMs: 25_000,
    },
    notify: {
      minScore: 60,
      maxItems: 8,
      onlyDelta: true,
      webhooks: [],
    },
  };
}
