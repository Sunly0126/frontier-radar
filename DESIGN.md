# Frontier Radar 设计文档（DESIGN.md）

> **项目名称**：`@sunly0126/frontier-radar`（CLI 命令：`frontier-radar`）
> **定位**：零外部 API Key 也能离线/免费跑通的「前沿科技与商业机会跨源情报雷达」。通过多源信号共振 + 确定性五维评分 + 本地增量追踪 + 可选 AI 深度研判与只读 MCP 接口，从高噪声信息流中筛出真正值得关注的早期技术与产品机会。

---

## 1. 架构原则与工程基线

1. **零外部依赖起步（Zero-Key & Offline-Ready）**：核心采集、去重共振、五维评分、增量状态与测试全部可在无任何第三方 API Key 的环境下运行，并支持 100% 离线夹具（Fixture）回放。
2. **零原生编译依赖**：纯 TypeScript / ESM（Node.js `>=22.13.0`），不引入任何 C++ / node-gyp / WASM 原生模块；所有 HTTP 请求基于原生 `fetch`，YAML 配置使用纯 JS `yaml` 库，RSS/Atom 使用线性状态机解析器。
3. **纵深网络安全（防 SSRF & 防 OOM）**：所有外部网络请求必须经 `src/net/safe-fetch.ts` 统一出口，严格限制协议（仅 `http:` / `https:`）、阻止私网/回环/链路本地/云元数据 IP、执行 DNS 解析结果核查、拦截重定向跳入内网、强制超时与最大响应体字节上限（默认 5 MB）、内置并发限流与指数退避重试。
4. **算法与字典安全**：杜绝嵌套量化回溯正则（全 $O(N)$ 线性实现）；所有动态键映射采用 `Map` 或 `Object.create(null)`，杜绝 `__proto__` / `constructor` / `prototype` 原型污染。
5. **跨平台确定性构建**：`tsconfig.json` 固定 `newLine: "lf"`、`sourceMap: false`、`declarationMap: false`，仓库根目录配置 `.gitattributes` 保证换行符一致。

---

## 2. 目录结构

```text
frontier-radar/
├── .gitattributes                 # 统一 LF 换行与二进制标记
├── .gitignore                     # 忽略 node_modules / dist / 本地状态文件
├── DESIGN.md                      # 架构与算法设计文档（本文档）
├── package.json                   # @sunly0126/frontier-radar，纯 ESM，bin=frontier-radar
├── tsconfig.json                  # NodeNext / strict / LF / 无 sourcemap
├── vitest.config.ts               # Vitest 单元测试与集成测试配置
├── examples/
│   └── fixtures/                  # 高仿真离线抓取夹具（涵盖 5 大赛道与共振/噪音用例）
│       ├── github.json
│       ├── hackernews.json
│       ├── arxiv.xml
│       ├── huggingface.json
│       ├── rss.xml
│       └── sample-snapshot.json   # 聚合离线快照（一键离线演练与集成测试）
├── src/
│   ├── index.ts                   # 包主入口与公共 API 导出
│   ├── cli.ts                     # CLI 入口（M1 提供基础骨架，M2 扩展完整子命令）
│   ├── types.ts                   # 核心领域类型（RawSignal / SignalCluster / ScoredSignal 等）
│   ├── net/
│   │   ├── ip-guard.ts            # IPv4/IPv6 私网、回环、链路本地、云元数据判定与 CIDR 检查
│   │   └── safe-fetch.ts          # 统一安全抓取器（SSRF 拦截、DNS 校验、重定向检查、5MB 限流、重试）
│   ├── config/
│   │   ├── presets.ts             # 5 条默认热点赛道预设与商业痛点信号词库
│   │   ├── schema.ts              # radar.config.yaml 校验器与安全归一化（防原型污染）
│   │   └── loader.ts              # YAML 配置加载器（支持 UTF-8 BOM 与默认合并）
│   ├── collectors/
│   │   ├── types.ts               # Collector 接口、Fetch 注入签名与通用参数
│   │   ├── github.ts              # GitHub Search API 适配器（可选 GITHUB_TOKEN）
│   │   ├── hackernews.ts          # HN Algolia API 适配器（Top / Show HN / Ask HN）
│   │   ├── arxiv.ts               # arXiv Atom API 适配器（线性 XML 解析）
│   │   ├── huggingface.ts         # Hugging Face Daily Papers 公开 JSON 适配器
│   │   ├── rss.ts                 # 通用 RSS 2.0 / Atom 线性 XML 解析器与适配器
│   │   └── index.ts               # 多源并行采集编排器（容错隔离、超时控制、统计汇总）
│   ├── engine/
│   │   ├── normalize.ts           # URL 规范化、GitHub 仓库/arXiv ID 提取、线性文本分词
│   │   ├── cluster.ts             # 跨源去重与共振聚类引擎（输出 SignalCluster）
│   │   ├── scorer.ts              # 0–100 确定性五维机会评分与分级引擎
│   │   └── pipeline.ts            # 端到端信号处理管线（采集 -> 聚类 -> 评分 -> 增量状态对比）
│   └── store/
│       └── state.ts               # .frontier-radar.state.json 原子读写与 NEW/SURGING/SEEN 判定
└── tests/                         # 100% 离线 Vitest 单元测试与端到端集成测试
    ├── safe-fetch.test.ts
    ├── config.test.ts
    ├── collectors.test.ts
    ├── cluster.test.ts
    ├── scorer.test.ts
    ├── state.test.ts
    ├── security.test.ts
    └── integration.test.ts
```

---

## 3. 五条默认热点赛道设计

在 `src/config/presets.ts` 中内置 5 条默认热点赛道，每条赛道均包含 `id`、`name`、`description`、`weight`（赛道加权系数，默认 `0.8`–`1.2`）、`keywords`（命中正向词）、`excludeKeywords`（降噪排除词）与 `sources`（启用数据源开关）：

| 赛道 ID | 赛道名称 | 核心关键词示例 | 排除词示例 | 默认权重 | 默认启用源 |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `ai-agents-mcp` | AI Agents & MCP 生态 | `mcp`, `model context protocol`, `ai agent`, `agentic`, `tool use`, `multi-agent`, `computer use`, `browser agent`, `function calling`, `workflow automation` | `crypto airdrop`, `meme coin`, `forex` | `1.15` | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` |
| `multimodal-video` | 多模态与视频生成 | `video generation`, `text-to-video`, `world model`, `multimodal`, `vision-language`, `vlm`, `audio-video`, `realtime voice`, `diffusion transformer`, `omni model` | `video game review`, `youtube vlog` | `1.05` | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` |
| `local-ai-devtools` | 本地 AI 与开发者工具 | `local llm`, `ollama`, `gguf`, `vllm`, `mlx`, `code agent`, `coding assistant`, `ide`, `cli`, `devtools`, `inference engine`, `quantization`, `edge ai` | `crack`, `keygen` | `1.10` | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` |
| `embodied-robotics` | 具身智能与机器人 | `embodied ai`, `humanoid`, `robotics`, `vla`, `vision-language-action`, `sim2real`, `manipulation`, `teleoperation`, `ros2`, `isaac`, `dexterous hand` | `robot vacuum coupon` | `1.00` | `github`, `hackernews`, `arxiv`, `huggingface`, `rss` |
| `indie-oss-saas` | 开源替代与独立 SaaS | `open-source alternative`, `alternative to`, `self-hosted`, `show hn`, `micro-saas`, `indie hacker`, `indie`, `local-first`, `zero-config`, `saas`, `billing`, `analytics` | `who is hiring`, `hiring thread`, `layoff tracker` | `1.10` | `github`, `hackernews`, `rss` |

用户可在 `radar.config.yaml` 中：
- 覆盖任意默认赛道的权重、关键词或开关；
- 追加自定义赛道；
- 配置自定义 RSS/Atom 订阅列表、arXiv 分类（默认 `cs.AI`、`cs.CL`、`cs.CV`、`cs.RO`）、抓取窗口天数（默认 `14` 天）、超时与并发数。

---

## 4. 多源采集架构与网络安全基线

### 4.1 统一信号结构（`RawSignal`）

所有采集器均输出标准化 `RawSignal`：

```ts
export type SourceType = 'github' | 'hackernews' | 'arxiv' | 'huggingface' | 'rss';

export interface RawSignal {
  id: string;                  // 源内唯一 ID（如 github:owner/repo、hn:12345、arxiv:2612.01234）
  source: SourceType;          // 来源类型
  sourceName: string;          // 人类可读源名（如 "GitHub"、"Hacker News"、"Simon Willison Blog"）
  title: string;               // 原始标题或仓库名
  url: string;                 // 主链接
  canonicalUrl?: string;       // 源内发现的外部指向链接（如 HN 帖文指向的 GitHub 仓库或论文）
  externalLinks?: string[];    // 文本/摘要中提取到的 GitHub / arXiv / 产品链接
  summary: string;             // 摘要或仓库描述
  authors: string[];           // 作者/组织列表
  publishedAt: string;         // ISO 8601 发布或创建时间
  fetchedAt: string;           // ISO 8601 采集时间
  tags: string[];              // 原始标签（GitHub topics、arXiv categories、RSS categories）
  metrics: {
    stars?: number;            // GitHub Stars
    forks?: number;            // GitHub Forks
    points?: number;           // HN Points / HF Upvotes
    comments?: number;         // HN Comments / Discussion count
    upvotes?: number;          // HF Daily Papers Upvotes
  };
  rawMeta?: Record<string, unknown>; // 轻量附加元数据（使用无原型对象存储）
}
```

### 4.2 五大免费数据源适配器

1. **`github.ts`**：调用 `https://api.github.com/search/repositories`，按近 `windowDays`（默认 14 天）新建或活跃高星仓库查询，支持读取环境变量 `GITHUB_TOKEN` 自动附带 `Authorization: Bearer ...` 提额；无 Token 时退化为匿名免费请求，自动识别 `403`/`429` 限流响应。
2. **`hackernews.ts`**：调用 Algolia HN Search API（`https://hn.algolia.com/api/v1/search_by_date` / `search`），覆盖首页热门（`story`）、`show_hn` 与 `ask_hn`，提取 `points`、`num_comments`、外部 URL 与正文内的 GitHub/arXiv 链接。
3. **`arxiv.ts`**：调用 `https://export.arxiv.org/api/query`，按配置分类（如 `cat:cs.AI OR cat:cs.CL OR cat:cs.CV OR cat:cs.RO`）拉取最新提交，使用自研线性 XML 解析器提取论文 ID（归一化 `YYMM.NNNNN`）、标题、摘要、作者、分类及摘要中提及的 GitHub 代码仓库链接。
4. **`huggingface.ts`**：调用 `https://huggingface.co/api/daily_papers` 公开 JSON 接口，提取论文 `id`（即 arXiv ID）、标题、摘要、社区 `upvotes`、作者及关联项目/GitHub 链接。
5. **`rss.ts`**：内置通用 RSS 2.0 与 Atom 1.0 线性扫描 XML 解析器（无回溯正则、防实体炸弹、限制单节点长度），支持 CDATA、常见命名空间（`dc:creator`、`content:encoded`），允许用户配置任意数量的技术博客或官方发布源。

### 4.3 `src/net/safe-fetch.ts` 安全抓取层

- **协议白名单**：仅允许 `http:` 与 `https:`，拒绝 `file:`、`ftp:`、`data:`、`javascript:`、`gopher:` 等一切协议。
- **主机名与 IP 守卫（`src/net/ip-guard.ts`）**：
  - 拦截 `localhost`、`*.localhost`、`*.local`、`*.internal` 及无点纯数字/八进制/十六进制变形 IP；
  - 完整校验 IPv4 保留段：`0.0.0.0/8`、`10.0.0.0/8`、`100.64.0.0/10`（CGNAT）、`127.0.0.0/8`、`169.254.0.0/16`（含云元数据 `169.254.169.254`）、`172.16.0.0/12`、`192.0.0.0/24`、`192.168.0.0/16`、`198.18.0.0/15`、`224.0.0.0/4`、`240.0.0.0/4`；
  - 完整校验 IPv6 保留段：`::`、`::1`、`fc00::/7`（ULA）、`fe80::/10`（Link-Local）、`fec0::/10`、`ff00::/8`（多播）、`2001:db8::/32`、IPv4-mapped IPv6（`::ffff:0:0/96`）、SIIT IPv4-translated（`::ffff:0:0:0/96`）、NAT64（`64:ff9b::/96` 与本地 `64:ff9b:1::/48`）、Teredo（`2001:0000::/32`）、6to4（`2002::/16`）与丢弃段（`100::/64`）。
- **DNS 解析核查与信任边界**：默认调用 `dns.lookup(hostname, { all: true })` 检查解析出的**每一个** A/AAAA 地址，任一地址命中私网即拒绝请求；支持注入自定义 `dnsLookup` 便于 100% 离线测试。由于 Node.js 原生 `fetch` 在 DNS 预检与底层连接建立之间存在极短的 TOCTOU 窗口，仅建议订阅受信任的自定义 RSS 源（高安全隔离环境请配合出口代理/防火墙策略）。
- **重定向防护与凭据隔离**：使用 `redirect: 'manual'` 自行处理 `301/302/303/307/308`，每一跳重新执行协议 + 主机名 + DNS 校验（最大跳数默认 `5`）；一旦发生跨域跳转，大小写不敏感地剔除 `Authorization`、`X-Goog-Api-Key`、`Cookie`、`Proxy-Authorization`；遵循 HTTP 规范，遇 `303` 或 `POST` 遇 `301/302` 时降级为无 body 的 `GET` 并清空 `Content-Type` / `Content-Length`。
- **协议收敛与脱敏防护**：RSS/Atom、聚类引擎、Markdown 报告、HTML 看板与全部 Webhook 格式化器均强制收敛为 `http:`/`https:` 协议并对特殊字符转义/编码；终端输出剥离 ANSI 控制序列与 `[\x00-\x1f\x7f]`；所有日志与异常告警均经 `redactSecrets` / `redactWebhookUrl` 脱敏。
- **防 OOM 与超时**：通过 `AbortController` 强制 `--timeout`（默认 15s）；先检查 `Content-Length`，再用流式 `response.body.getReader()` 逐块累计字节数，超过 `maxBytes`（默认 `5 * 1024 * 1024` = 5 MB）立即 `cancel()` 并抛出 `ResponseTooLargeError`。
- **并发限流与指数退避重试**：内置轻量信号量控制最大并发数（默认 4），对网络瞬断、`429`、`502/503/504` 执行带抖动的指数退避重试（默认最多 2 次重试）。

---

## 5. 跨源去重与共振聚类算法（`src/engine/cluster.ts`）

### 5.1 强实体标识符提取（确定性高置信度匹配）

针对每条 `RawSignal` 的 `url`、`canonicalUrl`、`externalLinks` 及 `title`/`summary`，通过纯线性解析提取以下三类规范化强键：
1. **GitHub 仓库键**：`gh:<owner>/<repo>`（小写化，去除 `.git`、`/tree/...`、`/blob/...`、`/releases/...`、尾斜杠与查询串）。
2. **arXiv 论文键**：`arxiv:<YYMM.NNNNN>`（去除版本号后缀 `v1`/`v2` 等，同时覆盖 `arxiv.org/abs/...`、`arxiv.org/pdf/...`、`huggingface.co/papers/...`）。
3. **规范化 URL 键**：去除 `utm_*`、`ref`、`source`、`fbclid`、`gclid`、`spm` 等常见追踪参数，统一小写主机名、移除 `www.` 前缀、去掉 hash 与尾部斜杠。

### 5.2 两阶段合并策略

- **第一阶段（强标识并查集聚合）**：使用 `Map<string, number>` 索引上述三类强键。只要两条信号共享任意一个 GitHub 仓库键、arXiv 键或规范化 URL 键，即通过并查集（Disjoint Set Union）无损合并为同一簇。
  - 例如：arXiv 论文摘要包含 `github.com/acme/mcp-orchestrator`，GitHub 采集到该仓库，HN 帖子链接指向该仓库，三者自动汇聚为一个**三源共振簇**。
- **第二阶段（归一化标题相似度补充合并）**：对尚未合并的候选簇，基于线性分词（保留字母/数字/CJK，过滤停用词）计算标题 Token 集合的 Jaccard 相似度与包含度：
  - 当两个信号拥有高度一致的项目名/标题（Jaccard `>= 0.72` 且共享关键实词 `>= 3`，或完整标题归一化相等）时，合并为同一簇（用于捕捉同源/跨源转发噪音或无外链的博客报道）。
- **代表元数据选择**：
  - 优先级挑选主链接：`GitHub 仓库 > 产品官网/博客原文 > arXiv/HF 论文 > HN 讨论页`；
  - 汇总去重后的 `sources`（独立源类型集合）、`sourceNames`、`signals`（全部原始信号明细）、聚合指标 `metrics`（保留各维最高可信值）及确定性稳定指纹 `fingerprint`（优先基于 `gh:` / `arxiv:` 键，其次基于规范化 URL 或标题哈希）。

---

## 6. 确定性 0–100 五维机会评分公式（`src/engine/scorer.ts`）

每个 `SignalCluster` 计算 **0–100 整数综合分**，由五个可解释维度加总后截断至 `[0, 100]`：

$$
\text{TotalScore} = \text{round}\big(\text{clamp}(S_{\text{momentum}} + S_{\text{resonance}} + S_{\text{commercial}} + S_{\text{trackFit}} + S_{\text{novelty}},\; 0,\; 100)\big)
$$

### 6.1 五维分项定义

1. **动量增速（`momentum`，满分 `25` 分）**
   - 衡量单位时间内的关注度陡峭度：计算簇的年龄 `ageDays = max(0.25, (now - earliestPublishedAt) / 86400_000)`。
   - 综合互动当量：
     $$
     E = \text{stars} + 1.5 \times \text{points} + 2.0 \times \text{comments} + 4.0 \times \text{upvotes} + 1.2 \times \text{forks}
     $$
   - 速率指标 `velocity = E / pow(ageDays + 0.5, 0.85)`。
   - 对数平滑映射：$S_{\text{momentum}} = \min\big(25,\; 4.2 \times \ln(1 + \text{velocity})\big)$，保证爆发新项目能拿高分，同时避免超大旧仓库垄断。

2. **跨源共振（`resonance`，满分 `25` 分）**
   - 独立信息源数量 `uniqueSources = cluster.sources.length`（按 `github`/`hackernews`/`arxiv`/`huggingface`/`rss` 去重）：
     - `1` 个源：`4` 分（若同源多条独立讨论可额外 `+1`，上限 `5`）；
     - `2` 个独立源：`15` 分；
     - `3` 个独立源：`22` 分；
     - `>= 4` 个独立源：`25` 分；
   - **高价值共振组合加成**：若同时命中 `arxiv/huggingface`（学术前沿） + `github`（开源实现），或 `github` + `hackernews`（开发者社区验证），额外 `+3` 分（总分不超过 `25`）。

3. **商业与落地痛点（`commercial`，满分 `20` 分）**
   - 对标题、摘要、标签及 HN `Show HN` 标识进行线性关键词匹配，按 6 档权重累加（详见 `src/config/presets.ts`）：
     - **`+4.5` 分**：`open-source alternative`；
     - **`+4.0` 分**：`alternative to`、`self-hosted`、`show hn`；
     - **`+3.5` 分**：`production`、`enterprise`、`sdk`、`mcp`、`local-first`、`zero-config`、`workflow`、`saas`；
     - **`+3.0` 分**：`cli`；
     - **`+2.5` 分**：`open-source`、`open source`、`benchmark`；
     - **`+2.0` 分**：`framework`、`plugin`、`docker`、`deploy`、`api`、`privacy`、`realtime`、`real-time`、`eval`。
   - 封顶 `20` 分，并输出 `matchedCommercialSignals` 列表便于溯源解释。

4. **赛道匹配度（`trackFit`，满分 `20` 分）**
   - 逐赛道扫描启用赛道的 `sources`、`keywords` 与 `excludeKeywords`：
     - 先校验 `cluster.sources` 至少命中一个该赛道允许的数据源（`track.sources`），否则跳过该赛道；
     - 若命中某赛道 `excludeKeywords`，该赛道得分清零；
     - 否则按命中关键词数计算基础分（标题命中 `+5.5`，摘要/标签命中 `+3.5`），乘以赛道 `weight`；
     - 取最高匹配赛道分为主分（上限 `16` 分），仅当次赛道得分 `>= 6` 分时额外给予 `+4` 分（跨赛道交叉机会加分），总上限 `20` 分。
   - 记录所有命中赛道 ID 到 `matchedTracks`（按相关性降序排列）。

5. **新颖度（`novelty`，满分 `10` 分）**
   - 兼顾首创发布时间（权重 60%）与最新共振时间（权重 40%）：`effectiveAgeDays = 0.6 * earliestAgeDays + 0.4 * latestAgeDays`，按分段衰减计分：
     - `<= 1` 天：`10` 分；
     - `<= 3` 天：`9` 分；
     - `<= 7` 天：`7.5` 分；
     - `<= 14` 天：`5.5` 分；
     - `<= 30` 天：`3` 分；
     - `> 30` 天：`1` 分。

### 6.2 机会分级（`tier`）

| 分级 | 分数区间 | 含义 |
| :--- | :---: | :--- |
| `HOT` | `>= 75` | 高置信度强共振/强动量机会，建议立即深度研判 |
| `RISING` | `55` – `74` | 具备明显增速或落地价值的上升期信号 |
| `WATCH` | `35` – `54` | 值得进入观察名单持续追踪的新苗头 |
| `LOW` | `< 35` | 弱信号、低相关性或噪音内容 |

---

## 7. 本地增量状态库设计（`src/store/state.ts`）

状态文件默认路径为工作区 `.frontier-radar.state.json`，采用「临时文件 + `fs.rename`」原子写策略防止中途崩溃写坏文件，读取后立即转为无原型 `Map` 结构处理。

### 7.1 文件格式（Version 1）

```json
{
  "version": 1,
  "updatedAt": "2026-12-26T01:00:00.000Z",
  "entries": {
    "gh:open-forge/mcp-world-pilot": {
      "fingerprint": "gh:open-forge/mcp-world-pilot",
      "title": "MCP World Pilot",
      "firstSeenAt": "2026-12-24T08:00:00.000Z",
      "lastSeenAt": "2026-12-26T01:00:00.000Z",
      "seenCount": 3,
      "maxScore": 88,
      "lastScore": 88,
      "maxStars": 1420,
      "lastStars": 1420,
      "maxPoints": 410,
      "sources": ["arxiv", "github", "hackernews"]
    }
  }
}
```

### 7.2 增量状态判定规则

每次运行对比历史记录（默认阈值可配置）：
- **`NEW`**：状态库中不存在该 `fingerprint`，首次发现。
- **`SURGING`**：状态库中已存在，但满足以下任一跃升条件：
  1. 当前综合分较历史 `maxScore` 提升 `>= 8` 分；
  2. 当前 GitHub Stars 较历史 `maxStars` 绝对增长 `>= 100` 且相对增长 `>= 30%`（或从 `0` 跃升至 `>= 100`）；
  3. 独立共振来源数较历史记录新增 `>= 1` 个独立源（例如从单源 arXiv 扩散到 GitHub/HN）。
- **`SEEN`**：已存在且未达到跃升阈值，避免重复推送冷饭。

---

## 8. CLI 子命令总览

CLI 二进制入口为 `frontier-radar`（`./dist/cli.js`）：

| 子命令 | 说明 |
| :--- | :--- |
| `frontier-radar init [--out radar.config.yaml] [--force]` | 生成带完整中文注释与 5 条默认热点赛道的 `radar.config.yaml` 配置模板 |
| `frontier-radar run [options]`（别名 `scan`） | 执行多源采集或 `--fixture <path>` 离线快照回放、跨源共振聚类、五维评分、可选 AI 研判与增量追踪，支持 `--format pretty\|json\|markdown\|html`、`--json`、`--no-color`、`--out`、`--state`、`--snapshot-out`、`--no-ai`、`--top`、`--min-score`、`--track`、`--timeout` |
| `frontier-radar notify [options]` | 筛选高分增量信号并推送至多平台 Webhook（飞书 / 钉钉 / Discord / Slack / Telegram / Generic），支持 `--from-snapshot <path>` 复用 `run --snapshot-out` 报告快照、`--dry-run` 脱敏预览、`--webhook`、`--platform`、`--chat-id` |
| `frontier-radar serve-mcp [--state <file>] [--snapshot <file>]` | 启动严格只读 Stdio MCP Server，暴露 `list_frontier_signals`、`search_frontier_signals`、`get_radar_overview` 三个工具（零磁盘写入、零网络请求、损坏/空文件隔离容错） |
| `frontier-radar tracks [--config radar.config.yaml]` | 列出当前生效的所有热点赛道、启用状态与权重配置 |

> 注：执行 `run --fixture <path>` 或 `notify --fixture <path>` 且未显式传入 `--state` 时，默认使用纯内存临时状态，不会读写工作区 `.frontier-radar.state.json`。

---

## 9. `v0.1.0` 交付里程碑与质量验收

`v0.1.0` 已完整交付并通过全量离线验证：
- **核心引擎与安全基线**：`src/net/ip-guard.ts`、`src/net/safe-fetch.ts`、`src/config/`、`src/collectors/`（5 大公开源 + Round-Robin 均衡抽样）、`src/engine/`（强实体并查集 + 标题相似度聚类 + 确定性五维评分）、`src/store/state.ts`（原子写 + BOM 兼容）；
- **研判、报告与交互看板**：`src/analyst/`（OpenAI-compatible / DeepSeek / Ollama / Gemini 可选研判与确定性四栏降级）、`src/reporters/`（Pretty / JSON / Markdown / 零外链单文件 HTML 交互看板，内嵌五维雷达图与多维筛选）；
- **增量推送与只读 MCP**：`src/notify/`（6 平台 Webhook 适配 + 严格脱敏）与 `src/mcp/server.ts`（Stdio 只读 MCP Server，单文件损坏/空文件隔离容错）；
- **自动化验证与 CI**：13 个测试文件 / 42 项离线单元与端到端测试、`eslint --max-warnings=0`、`tsc --noEmit`、洁净 `npm pack` 黑盒验证与 GitHub Actions Node 22/24 双矩阵 CI。
