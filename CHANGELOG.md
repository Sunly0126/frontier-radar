# Changelog

All notable changes to `@sunly0126/frontier-radar` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-26

### Added
- **Multi-Source Signal Collection (Zero API Key Required)**:
  - Built-in collectors for GitHub Search API (6 focused topic queries without top-level `OR`), Hacker News Algolia API (`story`, `show_hn`, `ask_hn`), arXiv Atom API, Hugging Face Daily Papers, and generic RSS 2.0 / Atom 1.0 feeds with linear XML parsing.
  - Round-Robin interleaving across multiple GitHub queries and HN tags to prevent FIFO truncation.
- **Cross-Source Resonance & Deterministic Scoring Engine**:
  - Union-Find clustering across GitHub repos, arXiv IDs, canonical URLs, and normalized title token similarity.
  - Explainable 0–100 five-dimension scoring formula (`Momentum` 25 + `Resonance` 25 + `Commercial` 20 + `TrackFit` 20 + `Novelty` 10) with `HOT` / `RISING` / `WATCH` / `LOW` tiers.
  - Five default curated tracks (`ai-agents-mcp`, `multimodal-video`, `local-ai-devtools`, `embodied-robotics`, `indie-oss-saas`) with source filtering and noise exclusion keywords.
- **Local Delta Tracking & Optional AI Analyst**:
  - Atomic `.frontier-radar.state.json` persistence with `NEW` / `SURGING` / `SEEN` detection and UTF-8 BOM compatibility.
  - Optional Top-N LLM analysis supporting OpenAI-compatible APIs (OpenAI / DeepSeek / OpenRouter / local Ollama) and Google Gemini REST API, with automatic deterministic fallback when no key is configured.
- **Multi-Format Reports & Zero-CDN HTML Dashboard**:
  - Terminal `pretty` (ANSI control-char sanitized), `json`, `markdown`, and self-contained zero-external-link interactive `html` dashboard with 5D radar chart and live filters.
- **Webhook Notifications & Read-Only MCP Server**:
  - Delta notifications for Feishu/Lark, DingTalk, Discord, Slack, Telegram, and generic webhooks with `--dry-run` previews and secret redaction.
  - Strictly read-only Stdio MCP server (`serve-mcp`) exposing `list_frontier_signals`, `search_frontier_signals`, and `get_radar_overview`, with fault isolation for corrupted or empty files.
- **Security Hardening**:
  - Unified `safeFetch` SSRF guard (IPv4/IPv6 private, loopback, link-local, cloud metadata, SIIT, NAT64, Teredo, discard ranges), DNS validation, manual redirect validation with cross-origin credential stripping and HTTP method downgrade, 5 MB streaming response cap, and strict `http(s):` URL sanitization across all output channels.
