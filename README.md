<div align="center">

# Frontier Radar

**Zero-API-Key Cross-Source Tech & Commercial Opportunity Radar**

[![CI](https://github.com/Sunly0126/frontier-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/Sunly0126/frontier-radar/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13.0-brightgreen.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

Frontier Radar discovers high-signal emerging technology and commercial opportunities by aggregating **5 free public sources** (GitHub, Hacker News, arXiv, Hugging Face Daily Papers, and custom RSS/Atom feeds), clustering cross-source resonance, and scoring each event with a **deterministic 0–100 five-dimension engine** — with zero external API keys required to get started.

---

## Interactive Dashboard Preview

Self-contained single-file HTML dashboard with zero external CDN requests, interactive track/resonance/delta filters, and expandable 5D radar breakdowns:

<p align="center">
  <img src="https://raw.githubusercontent.com/Sunly0126/frontier-radar/main/docs/assets/radar-dashboard.png" alt="Frontier Radar Dashboard Overview" width="100%" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Sunly0126/frontier-radar/main/docs/assets/radar-detail.png" alt="Frontier Radar Signal Detail & 5D Breakdown" width="100%" />
</p>

---

## 10-Second Zero-API-Key Offline Quickstart

Try the full pipeline immediately with the bundled offline fixture snapshot (no network requests, no API keys, and no workspace state pollution):

```bash
# 1. Inspect available commands
npx @sunly0126/frontier-radar --help

# 2. Generate a self-contained HTML dashboard from the bundled offline fixture
npx @sunly0126/frontier-radar run \
  --fixture node_modules/@sunly0126/frontier-radar/examples/fixtures/sample-snapshot.json \
  --format html \
  --out radar-board.html \
  --no-ai

# Or run directly inside a cloned repo:
npx @sunly0126/frontier-radar run \
  --fixture examples/fixtures/sample-snapshot.json \
  --format html \
  --out radar-board.html \
  --no-ai
```

### Install Globally or Use as a Library

```bash
# Global CLI install
npm install -g @sunly0126/frontier-radar

# Generate starter config (with 5 curated tracks)
frontier-radar init

# Run a live multi-source scan (100% free, no API key required)
frontier-radar run --format html --out radar-board.html --snapshot-out .frontier-radar.latest.json
```

Programmatic ESM / Node 22+ `createRequire` usage (zero top-level side effects):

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

## Five Curated Default Tracks

| Track ID | Focus | Allowed Sources | Default Weight |
| :--- | :--- | :--- | :---: |
| `ai-agents-mcp` | Autonomous agents, MCP, tool use, computer use, multi-agent orchestration | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.15` |
| `multimodal-video` | Video generation, world models, VLM, Diffusion Transformers, realtime voice | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.05` |
| `local-ai-devtools` | Local LLMs, Ollama, GGUF, vLLM, MLX, inference engines, coding agents & CLIs | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.10` |
| `embodied-robotics` | Embodied AI, VLA policies, humanoids, sim2real, ROS2, dexterous manipulation | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` | `1.00` |
| `indie-oss-saas` | Self-hosted open-source alternatives, Local-First tools, Show HN micro-SaaS | `github`, `hackernews`, `rss` | `1.10` |

Customize weights, keywords, exclusion filters, or add new tracks and RSS feeds in `radar.config.yaml` (created via `frontier-radar init`).

---

## Deterministic 5D Scoring Formula (0–100)

Every deduplicated event cluster is scored deterministically across five explainable dimensions:

$$\text{TotalScore} = \text{round}\big(\text{clamp}(S_{\text{momentum}} + S_{\text{resonance}} + S_{\text{commercial}} + S_{\text{trackFit}} + S_{\text{novelty}},\; 0,\; 100)\big)$$

| Dimension | Max | How It Works |
| :--- | :---: | :--- |
| **Momentum** | `25` | Time-decayed engagement velocity: $E = \text{stars} + 1.5\,\text{points} + 2\,\text{comments} + 4\,\text{upvotes} + 1.2\,\text{forks}$, mapped via $4.2 \ln(1 + E / (\text{ageDays} + 0.5)^{0.85})$. |
| **Resonance** | `25` | Rewards independent source overlap (1 src = `4–5`, 2 = `15`, 3 = `22`, ≥4 = `25`), with a `+3` cross-ecosystem bonus for Academic (`arXiv`/`HF`) + `GitHub` or `GitHub` + `HN`. |
| **Commercial** | `20` | Matches high-signal shipping & monetization phrases (`open-source alternative`, `self-hosted`, `show hn`, `production`, `sdk`, `mcp`, `local-first`, `saas`, `workflow`, etc.). |
| **Track Fit** | `20` | Enforces `TrackConfig.sources` and `excludeKeywords`; weights title hits (`+5.5`) over body hits (`+3.5`), capped at `16` for primary track + `4` cross-track bonus when secondary track scores `>= 6`. |
| **Novelty** | `10` | Blends first-seen age (60%) and latest resonance age (40%): `≤1d → 10`, `≤3d → 9`, `≤7d → 7.5`, `≤14d → 5.5`, `≤30d → 3`, `>30d → 1`. |

**Tiers**: `HOT` (`≥75`) · `RISING` (`55–74`) · `WATCH` (`35–54`) · `LOW` (`<35`)  
**Delta Status**: `NEW` (first seen) · `SURGING` (score `+8`, stars `+100 & +30%`, or new independent source) · `SEEN`

---

## Optional AI Deep Analysis

By default, Frontier Radar works completely offline with deterministic 4-column insights. To enable optional Top-N LLM analysis, set any of the following environment variables (no extra SDK packages required):

```bash
# Option A: OpenAI-compatible (OpenAI / DeepSeek / OpenRouter)
export OPENAI_API_KEY="sk-..."
export OPENAI_BASE_URL="https://api.deepseek.com/v1" # optional
export OPENAI_MODEL="deepseek-chat"                  # optional

# Option B: Local Ollama (loopback explicitly allowed only for local LLM endpoint)
export OPENAI_BASE_URL="http://127.0.0.1:11434/v1"
export OPENAI_MODEL="qwen2.5:14b"

# Option C: Google Gemini REST API
export GEMINI_API_KEY="AIza..."
export GEMINI_MODEL="gemini-2.5-flash"               # optional
```

Use `--no-ai` at any time to force 100% deterministic offline analysis.

---

## Read-Only MCP Server (Claude Desktop / Cursor)

Frontier Radar includes a strictly read-only Stdio MCP server (`serve-mcp`) that never writes to disk and never initiates network requests. It exposes three tools (`readOnlyHint: true`):

- `list_frontier_signals` — filter by track, minimum score, cross-source resonance, and delta status
- `search_frontier_signals` — search historical signals by keyword or source
- `get_radar_overview` — retrieve track heatmaps, source counts, and top resonant signals

Add to your Claude Desktop or Cursor MCP configuration:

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

## Free Daily Scheduled Patrol (GitHub Actions)

1. **Fork** this repository on GitHub.
2. Open `.github/workflows/daily-radar.yml` and uncomment the `schedule:` cron block to enable automatic daily runs (manual `workflow_dispatch` is already enabled).
3. *(Optional)* Add repository secrets under **Settings → Secrets and variables → Actions**:
   - `RADAR_WEBHOOK_URL` — Feishu / Lark, DingTalk, Discord, Slack, Telegram, or generic webhook URL for daily delta digests
   - `RADAR_TELEGRAM_CHAT_ID` — required only when pushing to Telegram
   - `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` or `GEMINI_API_KEY` — optional AI enrichment
4. Each run uploads both the interactive HTML dashboard and Markdown brief as GitHub Actions Artifacts.

---

## Security & Trust Boundaries

- **Unified SSRF Guard (`safeFetch`)**: Allows `http:`/`https:` only; blocks private, loopback, link-local, cloud metadata (`169.254.169.254`), SIIT (`::ffff:0:0:0/96`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), Teredo (`2001:0000::/32`), 6to4, and discard IP ranges; validates DNS lookup results on every redirect hop; strips `Authorization`, `X-Goog-Api-Key`, `Cookie`, and `Proxy-Authorization` on cross-origin redirects; enforces HTTP method downgrade (`303` and `POST` on `301`/`302` → bodyless `GET`); caps responses at 5 MB via streaming reader.
- **Strictly Read-Only MCP**: `serve-mcp` never writes files or opens sockets, and isolates corrupted or empty state/snapshot files with structured `warnings` instead of crashing.
- **Output & Terminal Hygiene**: Blocks `javascript:` / `data:` URLs across RSS, clustering, Markdown, HTML, and all webhook formatters; escapes URL metacharacters; strips ANSI escape sequences and ASCII control characters from terminal output; redacts tokens and webhook secrets from logs and error messages.
- **Custom RSS DNS Rebinding Note**: Because Node.js native `fetch` does not expose pinned-IP socket dialing directly, a tiny TOCTOU window exists between pre-flight DNS validation and TCP connection. Only subscribe to trusted custom RSS/Atom feeds, or run behind an egress proxy/firewall in high-security environments.

---

## Related Projects

- [mcp-data-lens](https://github.com/Sunly0126/mcp-data-lens) — Local read-only tabular data inspection & profiling MCP server.
- [mcp-xray](https://github.com/Sunly0126/mcp-xray) — Security & diagnostics toolkit for auditing MCP servers.

## License

[MIT](./LICENSE) © 2026 Sunly0126
