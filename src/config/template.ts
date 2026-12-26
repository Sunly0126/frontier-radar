/**
 * 生成带完整中文注释的开箱即用 radar.config.yaml 配置模板
 */
export function buildDefaultConfigTemplate(): string {
  return `# Frontier Radar 配置文件 (radar.config.yaml)
# 零外部 API Key 也能免费跑通 5 大公开数据源 + 确定性五维评分 + 交互式 HTML 看板
version: 1

# 信号采集时间窗口（天），默认 14 天
windowDays: 14

# 网络安全抓取基线（自动启用防 SSRF 与防 OOM）
network:
  timeoutMs: 15000
  maxBytes: 5242880 # 最大响应体 5 MB
  maxConcurrency: 4
  maxRetries: 2

# 五大免费公开数据源配置
sources:
  github:
    enabled: true
    minStars: 30
    maxResults: 30
    # 可选设置环境变量 GITHUB_TOKEN 提升速率限制；无 Token 也可匿名免费运行
    queries:
      - "topic:mcp"
      - "topic:ai-agent"
      - "topic:video-generation"
      - "topic:local-llm"
      - "topic:robotics"
      - "topic:self-hosted"

  hackernews:
    enabled: true
    minPoints: 30
    maxResults: 40
    tags:
      - story
      - show_hn
      - ask_hn

  arxiv:
    enabled: true
    categories:
      - cs.AI
      - cs.CL
      - cs.CV
      - cs.RO
    maxResults: 30

  huggingface:
    enabled: true
    maxResults: 30

  rss:
    enabled: true
    maxItemsPerFeed: 20
    # 可在此追加任意技术博客 / 官方发布源（所有 URL 均经防 SSRF 校验）
    feeds: []
    # 示例：
    # feeds:
    #   - name: "Simon Willison Weblog"
    #     url: "https://simonwillison.net/atom/everything/"
    #     tags: ["ai", "devtools"]

# 五大默认热点赛道（可按 id 覆盖权重/关键词，也可追加新赛道）
tracks:
  - id: ai-agents-mcp
    name: "AI Agents & MCP 生态"
    enabled: true
    weight: 1.15
    keywords:
      - mcp
      - model context protocol
      - ai agent
      - agentic
      - multi-agent
      - tool use
      - computer use
      - browser agent
      - function calling
      - workflow automation
      - orchestrator
    excludeKeywords:
      - crypto airdrop
      - meme coin

  - id: multimodal-video
    name: "多模态与视频生成"
    enabled: true
    weight: 1.05
    keywords:
      - video generation
      - text-to-video
      - world model
      - multimodal
      - vision-language
      - vlm
      - diffusion transformer
      - realtime voice
      - omni model
    excludeKeywords:
      - video game review
      - youtube vlog

  - id: local-ai-devtools
    name: "本地 AI 与开发者工具"
    enabled: true
    weight: 1.1
    keywords:
      - local llm
      - ollama
      - gguf
      - vllm
      - mlx
      - llama.cpp
      - inference engine
      - quantization
      - code agent
      - coding assistant
      - cli
      - devtools
    excludeKeywords:
      - crack
      - keygen

  - id: embodied-robotics
    name: "具身智能与机器人"
    enabled: true
    weight: 1.0
    keywords:
      - embodied ai
      - humanoid
      - robotics
      - vla
      - vision-language-action
      - sim2real
      - manipulation
      - teleoperation
      - ros2
      - isaac
      - dexterous
    excludeKeywords:
      - robot vacuum coupon

  - id: indie-oss-saas
    name: "开源替代与独立 SaaS"
    enabled: true
    weight: 1.1
    keywords:
      - open-source alternative
      - alternative to
      - self-hosted
      - show hn
      - micro-saas
      - indie hacker
      - indie
      - local-first
      - zero-config
      - saas
      - billing
      - analytics
    excludeKeywords:
      - who is hiring
      - hiring thread

# 可选 AI 深度研判（仅对 Top N 高分信号调用；未设置 API Key 时自动离线确定性降级）
# 支持环境变量：
#   OpenAI-compatible (DeepSeek / OpenRouter / Ollama): OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL
#   Google Gemini REST API: GEMINI_API_KEY, GEMINI_MODEL
ai:
  enabled: true
  topN: 10
  provider: auto
  timeoutMs: 25000

# 可选 Webhook 增量推送（支持 feishu / dingtalk / discord / slack / telegram / generic）
notify:
  minScore: 60
  maxItems: 8
  onlyDelta: true
  webhooks: []
  # 示例：
  # webhooks:
  #   - name: "飞书情报群"
  #     platform: feishu
  #     url: "https://open.feishu.cn/open-apis/bot/v2/hook/YOUR_TOKEN"
`;
}
