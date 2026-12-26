<div align="center">

# Frontier Radar（前沿情报雷达）

**零外部 API Key 也能离线/免费跑通的前沿科技与商业机会跨源情报雷达**

[![CI](https://github.com/Sunly0126/frontier-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/Sunly0126/frontier-radar/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13.0-brightgreen.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

Frontier Radar 自动聚合 **5 大免费公开数据源**（GitHub、Hacker News、arXiv、Hugging Face Daily Papers 与自定义 RSS/Atom 订阅），通过**跨源共振聚类**、**确定性 0–100 五维机会评分**、**本地增量追踪**、**零外链交互看板**、**多平台 Webhook 推送**与**只读 MCP Server**，帮助开发者与研究者从高噪声信息流中筛出高置信度的早期技术与商业机会。

---

## 交互式单文件看板预览

零外部 CDN 请求、支持按赛道 / 跨源共振 / 增量状态实时筛选，点击任意信号即可展开五维评分雷达图、多源关联链接与机会研判四栏：

<p align="center">
  <img src="https://raw.githubusercontent.com/Sunly0126/frontier-radar/main/docs/assets/radar-dashboard.png" alt="Frontier Radar 看板总览" width="100%" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Sunly0126/frontier-radar/main/docs/assets/radar-detail.png" alt="Frontier Radar 信号详情与五维评分拆解" width="100%" />
</p>

---

## 10 秒零 API Key 离线体验

直接回放内置的高仿真离线快照（不发任何外网请求、无需任何 API Key，且默认使用纯内存状态，不污染工作区）：

```bash
# 1. 查看全部子命令与选项
npx @sunly0126/frontier-radar --help

# 2. 使用包内离线快照一键生成单文件交互 HTML 看板
npx @sunly0126/frontier-radar run \
  --fixture node_modules/@sunly0126/frontier-radar/examples/fixtures/sample-snapshot.json \
  --format html \
  --out radar-board.html \
  --no-ai

# 若在克隆后的仓库根目录运行：
npx @sunly0126/frontier-radar run \
  --fixture examples/fixtures/sample-snapshot.json \
  --format html \
  --out radar-board.html \
  --no-ai
```

### 全局安装或作为库导入

```bash
# 全局安装 CLI
npm install -g @sunly0126/frontier-radar

# 生成带 5 大热点赛道与中文注释的默认配置
frontier-radar init

# 执行真实免费多源采集并生成看板 + 只读 MCP 快照
frontier-radar run --format html --out radar-board.html --snapshot-out .frontier-radar.latest.json
```

作为 ESM 库导入（零顶层副作用，支持 Node 22/24 `createRequire` 同步加载）：

```ts
import {
  createDefaultConfig,
  runRadarPipeline,
  renderHtmlReport,
} from "@sunly0126/frontier-radar";

const report = await runRadarPipeline({
  config: createDefaultConfig(),
  disableAi: true,
});
const html = renderHtmlReport(report);
```

---

## 内置 5 大默认热点赛道

| 赛道 ID | 赛道名称 | 关注方向 | 允许数据源 | 默认权重 |
| :--- | :--- | :--- | :--- | :---: |
| `ai-agents-mcp` | AI Agents & MCP 生态 | 自主智能体、MCP、工具调用、Computer Use、多智能体编排 | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.15` |
| `multimodal-video` | 多模态与视频生成 | 视频生成、世界模型、VLM、Diffusion Transformer、实时语音 | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.05` |
| `local-ai-devtools` | 本地 AI 与开发者工具 | 端侧推理、Ollama、GGUF、vLLM、MLX、AI 编程助手与 CLI | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.10` |
| `embodied-robotics` | 具身智能与机器人 | 具身智能、VLA 策略模型、人形机器人、Sim2Real、ROS2、灵巧操作 | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.00` |
| `indie-oss-saas` | 开源替代与独立 SaaS | 可自托管的开源商业替代品、Local-First 工具与 Show HN 微 SaaS | `github`, `hackernews`, `rss` | `1.10` |

可通过 `frontier-radar init` 生成 `radar.config.yaml` 自定义权重、关键词、排除词或追加新赛道与 RSS 订阅源。

---

## 确定性 0–100 五维机会评分公式

每个去重共振后的事件簇都会按以下公式计算可解释的综合分：

$$\text{TotalScore} = \text{round}\big(\text{clamp}(S_{\text{momentum}} + S_{\text{resonance}} + S_{\text{commercial}} + S_{\text{trackFit}} + S_{\text{novelty}},\; 0,\; 100)\big)$$

| 维度 | 满分 | 评分逻辑 |
| :--- | :---: | :--- |
| **动量增速（Momentum）** | `25` | 按时间衰减计算互动速率 $E = \text{stars} + 1.5\,\text{points} + 2\,\text{comments} + 4\,\text{upvotes} + 1.2\,\text{forks}$，经 $4.2 \ln(1 + E / (\text{ageDays} + 0.5)^{0.85})$ 对数平滑映射。 |
| **跨源共振（Resonance）** | `25` | 按独立数据源数量计分（1 源 `4–5`、2 源 `15`、3 源 `22`、≥4 源 `25`）；命中「学术 (`arXiv`/`HF`) + 开源 (`GitHub`)」或「开源 (`GitHub`) + 社区 (`HN`)」额外 `+3` 分。 |
| **商业落地（Commercial）** | `20` | 匹配商业与工程落地高价值信号词（`open-source alternative`、`self-hosted`、`show hn`、`production`、`sdk`、`mcp`、`local-first`、`saas`、`workflow` 等）。 |
| **赛道匹配（Track Fit）** | `20` | 严格校验赛道允许数据源与排除词；标题命中权重高于正文，主赛道上限 `16` 分，仅当次赛道得分 `>= 6` 分时叠加 `+4` 分跨赛道交叉加分。 |
| **新颖度（Novelty）** | `10` | 综合首创发布时间（60%）与最新共振时间（40%）分段衰减：`≤1天=10`、`≤3天=9`、`≤7天=7.5`、`≤14天=5.5`、`≤30天=3`、`>30天=1`。 |

- **机会分级**：`HOT`（`≥75`） · `RISING`（`55–74`） · `WATCH`（`35–54`） · `LOW`（`<35`）
- **增量状态**：`NEW`（首次发现） · `SURGING`（评分跃升 `≥8`、Stars 增长 `≥100` 且 `≥30%` 或新增独立共振源） · `SEEN`（已见过）

---

## 可选 AI 深度研判配置

未配置任何 Key 时自动使用零成本确定性四栏研判；配置环境变量后仅对 Top N 高分信号调用大模型（零额外 SDK 依赖）：

```bash
# 方式一：OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter）
export OPENAI_API_KEY="sk-..."
export OPENAI_BASE_URL="https://api.deepseek.com/v1" # 可选
export OPENAI_MODEL="deepseek-chat"                  # 可选

# 方式二：本地 Ollama（仅对显式配置的本地大模型地址放行 loopback）
export OPENAI_BASE_URL="http://127.0.0.1:11434/v1"
export OPENAI_MODEL="qwen2.5:14b"

# 方式三：Google Gemini REST API
export GEMINI_API_KEY="AIza..."
export GEMINI_MODEL="gemini-2.5-flash"               # 可选
```

随时可附加 `--no-ai` 强制关闭外部大模型调用。

---

## 只读 MCP Server（Claude Desktop / Cursor）

内置严格只读 Stdio MCP Server（`serve-mcp`），绝不写盘、绝不发外网请求，暴露 3 个工具（均声明 `readOnlyHint: true`）：

- `list_frontier_signals`：按赛道、最低分、是否跨源共振、是否仅看增量筛选信号
- `search_frontier_signals`：按关键词或来源检索历史信号
- `get_radar_overview`：返回 5 大赛道热度分布、来源统计与 Top 共振热点

在 Claude Desktop 或 Cursor 的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "frontier-radar": {
      "command": "npx",
      "args": [
        "-y",
        "@sunly0126/frontier-radar",
        "serve-mcp",
        "--state",
        "/path/to/.frontier-radar.state.json",
        "--snapshot",
        "/path/to/.frontier-radar.latest.json"
      ]
    }
  }
}
```

---

## Fork 后开启免费每日定时巡航（GitHub Actions）

1. **Fork** 本仓库到你的 GitHub 账号。
2. 打开 `.github/workflows/daily-radar.yml`，取消注释 `schedule:` 定时触发配置即可每天自动运行（默认已开启 `workflow_dispatch` 手动触发）。
3. *（可选）* 在仓库 **Settings → Secrets and variables → Actions** 中按需配置：
   - `RADAR_WEBHOOK_URL`：飞书 / 钉钉 / Discord / Slack / Telegram / 通用 Webhook 地址，用于推送每日高分增量简报
   - `RADAR_TELEGRAM_CHAT_ID`：仅推送 Telegram 时需要
   - `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` 或 `GEMINI_API_KEY`：可选开启 AI 深度研判
4. 每次巡航都会自动将交互式 HTML 看板与 Markdown 简报上传为 GitHub Actions Artifact 供下载查阅。

---

## 安全与信任边界

- **统一 SSRF 守卫（`safeFetch`）**：仅放行 `http:`/`https:`；拦截 IPv4/IPv6 私网、回环、链路本地、云元数据（`169.254.169.254`）、SIIT（`::ffff:0:0:0/96`）、NAT64（`64:ff9b::/96` 与本地 `64:ff9b:1::/48`）、Teredo（`2001:0000::/32`）、6to4 及丢弃段；手动处理重定向并逐跳复检 DNS；跨域重定向自动剥离 `Authorization`、`X-Goog-Api-Key`、`Cookie`、`Proxy-Authorization`；遵循 HTTP 规范对 `303` 及 `POST` 遇 `301/302` 降级为无 body `GET`；流式限制单次响应上限 5 MB。
- **严格只读 MCP 容错**：`serve-mcp` 零写盘、零外网请求；面对单个损坏或空白状态/快照文件时自动隔离容错，保留有效数据并返回可读 `warnings`。
- **全通道输出安全与脱敏**：RSS、聚类、Markdown、HTML 与 6 平台 Webhook 均彻底阻断 `javascript:`/`data:` 协议并对特殊字符编码；终端输出剥离 ANSI 转义序列与控制字符；日志与报错信息自动脱敏 Token 与 Webhook 密钥。
- **自定义 RSS 源 DNS 重绑定信任说明**：由于 Node.js 原生 `fetch` 在 DNS 预检与底层建立 TCP 连接之间存在极短的 TOCTOU 窗口，请仅订阅受信任的自定义 RSS/Atom 源；高安全隔离环境建议配合出口代理或网络防火墙策略使用。

---

## 相关项目

- [mcp-data-lens](https://github.com/Sunly0126/mcp-data-lens) — 本地只读表格数据探测与分析 MCP Server。
- [mcp-xray](https://github.com/Sunly0126/mcp-xray) — 面向 MCP Server 的安全审计与诊断工具集。

## 许可证

[MIT](./LICENSE) © 2026 Sunly0126
