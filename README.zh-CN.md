<div align="center">

<img src="public/logo.svg" width="96" alt="AgentLoom">

# AgentLoom

### 所有 AI 智能体，一座本机工作台。可编排、可审阅、可进化。

**Claude Code、Codex、Gemini CLI、Antigravity、Ollama 与你的 API Key —— 组成一支各司其职的本地专家团队。**<br>
在可视化 DAG 画布上编排专家协作，在关键节点人工审校定稿，用确定性命令自动验收闭环。<br>
所有产物、交接包与纠偏经验全部留存在你自己的电脑上 —— 可检索、可继承，绝不私自注入。

**[快速开始](#快速开始)** &nbsp;·&nbsp; **[支持的 Agent](#支持的-agent-与模型)** &nbsp;·&nbsp; **[功能](#功能)** &nbsp;·&nbsp; **[整体结构](#整体结构)** &nbsp;·&nbsp; **[文档](docs/README.md)** &nbsp;·&nbsp; [English](README.md) · **简体中文**

</div>

<br>

## AgentLoom 适合你吗？

在多个 AI CLI 和聊天窗口之间来回切换，常常意味着手工搬运上下文、专家分工不清、产出未经把关就直接流转，以及每周重复纠正同样的错误。AgentLoom 把这些收进一套本地优先的多智能体工作台：

- **统一接入本机 CLI、本地模型与 API Key**：自动发现本机已安装的编程 Agent（Claude Code、Codex、Gemini CLI、Antigravity、Pi、OpenCode、Aider……）、本地推理服务（Ollama、LM Studio、vLLM）与云端 API，任意引擎都可挂载给任意专家角色。
- **在可视化画布上编排多专家流程**：用 DAG 画布串联专家依赖、关键审校把关点、结构化缺资表单（`<resource_request>`）以及带熔断保护的互审打回返工线（`<peer_reject>`）。
- **并发调度 + 确定性自动验收**：在总控看板并发派发单任务或批量任务，按引擎限流、对同仓库加目录写锁，并自动执行 `typecheck` / `test` 与 L3 硬门禁扫描，不通过自动返工修复。
- **把每次纠偏沉淀为受控经验**：人工调优、打回与最终产物全部本地留档（SQLite + Markdown）。经验进化严格走三段式流程（`收件箱 → 草案 → L1/L3`），**严禁绕过你自动注入提示词**。

如果你需要在真实项目上协同多个 AI 角色或编码 Agent，并希望保留人工把关与可复现的质量门禁，它就适合你。如果你只需要一个单窗口对话框，那就不需要它。

支持以 **Web 工作台**（`http://127.0.0.1:4310`）或 **Tauri 2 原生桌面应用** 运行于 Windows、macOS 和 Linux。

<p align="center">
  <img src="docs/images/workflow-studio.png" alt="AgentLoom 任务流程运行工作台，支持运行记录查看、多专家 DAG 协同编排与新需求发起" width="100%">
</p>

## 快速开始

**1 · 安装并启动**。需要 **Node.js 22+** 和 **pnpm**：

```sh
pnpm install
pnpm dev
```

<sub>`pnpm dev` 会同时启动本地 Runner API（`http://127.0.0.1:4310`）与 Vue 3 前端工作台（`http://127.0.0.1:4311`）。生产模式可运行 `pnpm build && pnpm start` 后访问 `http://127.0.0.1:4310`。如需启动 Tauri 2 原生桌面端（需安装 Rust 工具链），运行 `pnpm desktop:dev` 或 `pnpm desktop:build`。本地数据默认保存在 `./data/`，可通过环境变量 `AGENTLOOM_DATA_DIR` 自定义目录。</sub>

**2 · 接入本机 Agent 与模型**。进入 **Agent 接入** 页面点击扫描，一键发现本机已安装的 CLI、运行中的本地模型服务和环境变量中的 API Key；也可以选一个厂商预设粘贴 Key，并指定一个 **主 Agent** 用于 AI 建角与流程生成。

**3 · 发起流程或任务**。进入 **任务流程** 编排并启动多专家 DAG，或在 **总控看板** 并发派发任务并开启自动验收闭环。

随时运行本地开发校验：

```sh
pnpm typecheck     # 前后端与共享类型检查
pnpm test          # Vitest 单元与集成测试
pnpm build         # 构建前端生产产物
```

## 支持的 Agent 与模型

AgentLoom 将 **专家角色** 与 **底层执行引擎** 彻底解耦：在 **Agent 接入** 一次配置、实测连通、拉取模型列表后，任何引擎都可以绑定给任何专家。

<table>
<tr><td>

**本机编程 Agent CLI（支持自动发现）**<br>
Claude Code · OpenAI Codex · Gemini CLI · Antigravity (AGY) · Pi Coding Agent · OpenCode · Cursor Agent · Aider · Qwen Code · Kimi CLI · GitHub Copilot CLI · Goose · Cline · Amp · Factory Droid · Open Code Review (OCR) · 自定义 CLI

</td></tr>
<tr><td>

**本机模型服务（支持自动探测）**<br>
Ollama（`:11434`）· LM Studio（`:1234`）· vLLM / SGLang（`:8000`）· llama.cpp Server（`:8080`）· Jan（`:1337`）· LocalAI（`:8081`）

</td></tr>
<tr><td>

**云端 API 预设**<br>
Anthropic（Claude 原生协议）· OpenAI · Azure OpenAI · DeepSeek · Google Gemini · 通义千问（DashScope）· 月之暗面（Kimi）· 智谱 GLM · 火山方舟（豆包 / Ark）· MiniMax · 硅基流动（SiliconFlow）· OpenRouter · xAI（Grok）· Groq · Together AI · 任意 OpenAI 兼容端点

</td></tr>
</table>

<sub>本地 CLI 适配器（`antigravity`、`codex`、`claude-code`、`gemini-cli`、`pi-cli`、`custom-cli`）支持真实的 `workspace-write` 仓库写入与 `read-only` 只读沙箱模式，并原生流式解析思考链、工具调用与 Token 用量。</sub>

## 整体结构

前端工作台（Web 或 Tauri 2 桌面端）通过 REST + SSE 与本机 `127.0.0.1:4310` 上的 Node.js Runner 通信。所有专家执行均经由可插拔 `EngineRegistry` 与统一协议解析器调度，状态与产物双写至本地 SQLite（WAL + FTS5）与人类可读的 Markdown 归档目录。

```mermaid
flowchart LR
    UI["工作台 UI<br/>(Vue 3 + Vue Flow / Tauri 2)"] <-->|"REST + SSE<br/>127.0.0.1:4310"| Runner["本地 Runner<br/>DAG · 并发队列 · 验收闭环 · 调度器"]
    Runner --> Registry["EngineRegistry<br/>可插拔引擎适配器"]
    Registry --> CLIs["本机 Agent CLI<br/>Claude · Codex · Gemini · AGY · Pi ..."]
    Registry --> LocalLLM["本地推理服务<br/>Ollama · LM Studio · vLLM ..."]
    Registry --> APIs["云端模型 API<br/>Anthropic · OpenAI · DeepSeek ..."]
    Runner <--> Store["SQLite (WAL + FTS5)<br/>+ Markdown 永久归档库"]
```

## 功能

### 任务流程与 AI 编排画布

在 **Vue Flow** 画布上编排多专家流水线，起点固定为「需求输入节点」，支持串并行专家节点、关键审校把关点与返工打回边。

| | |
| :-- | :-- |
| **AI 一句话生成流程** | 用自然语言描述目标，自动匹配已有专家、提议缺失岗位，并用 `dagre` 自动排布出可运行 DAG |
| **双受众交付契约** | 每位专家同时产出「面向用户的最终产物」与「面向下游专家的 `<handoff>` 交接包」 |
| **人工调优定稿** | 任意节点可开启把关；支持直接修改产物或写批注让 AI 整理定稿。AI 原版永久保留为 `.raw.md`，定稿保存为 `.md` 并放行下游 |
| **专家间打回返工线** | 点击任意连线可切换为橙色虚线返工边（`loop_on_fail`）。下游输出 `<peer_reject>` 时自动带着修改清单重跑上游，超出 `maxRejectLoops` 自动熔断交由人工仲裁 |
| **结构化缺资表单** | 专家缺少外部凭证、接口或决策时，通过 `<resource_request>` 在审阅区直接弹出表单，填写后继续执行 |
| **模块透明继承（`moduleKey`）** | 为节点标注责任模块名，后续更换专家接手同一模块时，自动透明继承前任的共享经验与历史定稿产物 |

### 总控看板与自动验收闭环

同时推进多个任务而不互相污染工作区，并让确定性命令先替你把第一道关。

| | |
| :-- | :-- |
| **并发任务队列** | 支持单任务派发、多行批量派发，或输入大目标由 AI 自动拆解为子任务队列；按优先级与单引擎并发上限调度 |
| **工作区写锁隔离** | 对 `workspace-write` 任务自动加目录级写锁（`dir_lock`），防止两个并发任务同时改乱同一个代码仓库 |
| **确定性验收 Harness** | 支持按仓库、流程或节点配置验收命令（如 `pnpm typecheck`、`pnpm test`）及 L3 硬门禁扫描 |
| **失败自动修复循环** | 验收命令或硬门禁未通过时，自动把错误日志尾部反馈给专家重试修复（默认最多 `maxAutoFixRounds = 3` 轮），仍未通过再升级人工介入 |

### 专家角色库与单专家直连

专家档案与设备引擎彻底分离：新建角色时不强制选引擎，支持同一角色克隆不同引擎变体（如 `A@Codex` 与 `A@Claude` 并存），删除角色绝不影响底层引擎配置。

- **8 个开箱即用的轻量级通用角色**：内置产品需求专家、系统架构师、后端开发工程师、前端开发工程师、UI/UX 设计师、测试与质量专家、代码与安全审查官、DevOps 运维工程专家。初始即为「已正式上岗」状态、按职责隔离 `read-only` / `workspace-write` 沙箱，且**支持用户随时彻底删除**（一次性初始化，删后重启不复活）。
- **低上下文注入（`native` 极简模式）**：内置通用角色默认采用 `native` 提示词模式，自动剥离重型契约与 XML 协议样板，将固定系统提示词控制在 150～220 字以内，把绝大部分上下文窗口留给仓库代码与任务本身。
- **一句话快速建角**：用一句话描述岗位诉求，自动生成花名、专长标签、匹配的本机 Skills、双受众目标契约与首轮陷阱面试题。
- **单专家直连抽屉（`💬`）**：随时在任何页面滑出宽屏对话抽屉，指定目标仓库路径（`cwd`）与只读/可写沙箱，直接向单个专家提问。
- **一键流转与纠偏**：每条专家回复都支持一键 **「带此结论去跑流程」**，或一键送入 **「纠偏总结」** 收件箱。

### 面试评测与多引擎 PK

在把专家正式接入生产流程之前，先在面试台做实机考核与能力校准。

- **首席面试官（`严衡`）**：自动出大厂陷阱面试题并给出初评建议，最终录用决定权完全留给你。
- **双引擎同题并发 PK**：同一道题并发跑两个引擎，实时流式对比输出，并永久保存完整不截断的历史回放。
- **融合孵化下一代**：勾选 1 条历史记录（定向修补短板）或多条跨引擎/跨角色记录（融合取长补短），AI 生成新版 System Prompt 预览，支持原地升级 `v+1` 或孵化为全新独立角色。

### 机器人网关（飞书 / 企业微信 / 个人微信 1v1）

无需公网 IP 或内网穿透，直接从手机或桌面 IM 客户端远程调用本地专家团队：

- **三通道零门槛接入**：支持 **飞书**（`WSClient` 长连接，附一键复制权限 JSON）、**企业微信智能机器人**（WebSocket 长连接，支持微信互通群）以及 **个人微信 1v1**（官方 iLink 协议扫码登录）。
- **群聊与 1v1 双形态路由**：群聊支持 `@角色名` 精准点名、引用卡片续聊与自由讨论模式（`[PASS]` 静默防刷屏 + `/stop` 急停）；1v1 私聊支持粘性角色、`/roles` 查看列表、`/use <角色>` / `/切换 <角色>` 秒切专家，以及 `/discuss <话题>` 多专家会诊。
- **零刷屏等待反馈与防抖队列**：飞书收到消息即贴 `🤔` 表情回应（完成后换为 `✅`），个人微信同步「对方正在输入…」；内置 2 秒连发防抖合并与同会话串行 FIFO 队列，消除并发抢答。
- **预选角色与可编辑读写沙箱**：接入渠道时即可直接预设默认角色，并可按会话选择原生关联仓库目录与 `read-only` / `workspace-write` 读写模式。

### 三段式受控经验进化

所有人工调优、单聊纠错与互审打回都进入严格的受控进化链路，**绝不私自篡改提示词**：

| 阶段 | 作用 |
| :-- | :-- |
| **1 · 收件箱** | 收集人工编辑、批注纠偏与打回记录（`待整理纠错`） |
| **2 · 草案审阅** | AI 将原始纠错提炼为结构化 `draft` 草案 —— 在你明确批准前**严禁注入**任何执行 |
| **3 · 显式晋升** | 由你决定激活为 **L1/L2 记忆**（支持 SQLite FTS5 全文检索与 `moduleKey` 模块共享），或晋升为可随时实扫仓库的 **L3 确定性硬门禁** |

### 还有

- **周期定时调度**：为任意流程配置每天、每周或固定间隔的本机定时触发，内置防重入互斥锁，并默认支持「到关键把关点自动暂停等你审校」。
- **原生系统目录选择器**：通过 Tauri 2 或系统原生弹窗直接选择本地项目目录，自动记住最近常用仓库。
- **主 Agent 自动降级**：指定一个主 Agent 负责建角、流程编排与任务拆解等元任务；主引擎离线时自动平滑降级到下一个可用引擎。
- **实时思考链与协议流**：统一解析原生推理块、`<think>…</think>` 标签、工具调用轨迹与耗时统计。

## 文档

| | |
| :-- | :-- |
| **[文档中心](docs/README.md)** | 文档导航与核心设计铁律 |
| **[功能与操作手册](docs/features.md)** | 各页面、抽屉、审校把关与流程操作详解 |
| **[系统架构](docs/architecture.md)** | 前后端分层、`protocolParser`、`IEngineAdapter`、DAG 状态机与 REST / SSE 清单 |
| **[存储与进化机制](docs/storage-and-evolution.md)** | SQLite WAL + FTS5、Markdown 永久归档库、`moduleKey` 透明继承与 L3 硬门禁 |
| **[飞书机器人设计](docs/feishu-bot-design.md)** | 飞书长连接架构、全场景群聊/手机端交互与即时等待反馈设计 |
| **[微信 1v1 接入方案](docs/wechat-1v1-bot-design.md)** | 个人微信 iLink 扫码协议、粘性角色与群聊/私聊双形态设计 |
| **[桌面端规划](docs/roadmap-rust-desktop.md)** | Tauri 2 原生桌面套壳与本地集成说明 |
| **[多作用域存储 RFC](docs/rfc-scoped-hybrid-storage.md)** | 全局 / 项目 / 个人多作用域混合存储演进方案 |

## 本地数据与隐私

AgentLoom **100% 运行在你自己的电脑上**（`127.0.0.1:4310`），不收集遥测，也不依赖任何云端托管账号：

- **数据全部落盘本机**：结构化数据存放在 `data/db/`（SQLite WAL + FTS5），人类可读的产物、单聊记录与 `.raw.md` 原版存放在 `data/archives/`；`data/` 已被 Git 忽略，并可通过 `AGENTLOOM_DATA_DIR`（兼容 `AGENT_GUILD_DATA_DIR`）迁至任意本机目录。
- **API Key 仅留服务端**：配置好的密钥在返回前端前会被自动脱敏剔除（`sanitizeDeviceConfigForClient`），不在浏览器明文回显。
- **直连你选定的引擎**：你的提示词、仓库上下文与文件只发往你明确配置并调用的本机 CLI、本地模型服务或 API 供应商。

<details>
<summary><b>开发命令与技术栈</b></summary>

<br>

| 层级 | 技术栈 |
| :-- | :-- |
| **前端工作台** | Vue 3 + TypeScript/TSX、Ant Design Vue 4、Vue Flow、Dagre、Lucide Icons、Marked + DOMPurify |
| **本地 Runner** | Node.js 22+（`node:sqlite`）、TypeScript（`tsx`）、HTTP Router + SSE Hub |
| **原生桌面端** | Tauri 2（Rust）、托管本地 Runner 生命周期、原生目录选择弹窗 |
| **持久化存储** | SQLite（WAL + FTS5）+ Markdown 永久归档库 |

```sh
pnpm dev                  # 同时启动本地 Runner (:4310) 与 Vite 前端 (:4311)
pnpm dev:isolated         # 使用独立 ./data-test 目录启动 Web 热更新
pnpm dev:fresh            # 清空 ./data-test 后以空白环境启动
pnpm desktop:dev          # 启动 Tauri 2 原生桌面开发模式
pnpm desktop:dev:isolated # 使用独立 ./data-test 启动 Tauri 2 桌面调试
pnpm typecheck            # TypeScript 类型检查
pnpm test                 # 运行 Vitest 测试套件
pnpm build                # 构建前端生产包
pnpm build:server         # 打包本地 Runner 供桌面端集成
pnpm desktop:build        # 构建 Tauri 2 桌面安装包
```

</details>
