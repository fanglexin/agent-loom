<div align="center">

<img src="public/logo.svg" width="96" alt="AgentLoom">

# AgentLoom

### All your AI agents, one local studio. Orchestrated, reviewed, evolving.

**Claude Code, Codex, Gemini CLI, Antigravity, Ollama, and your API keys — working together as a structured team.**<br>
Wire specialists into visual DAG workflows, review deliverables at critical gates, and verify changes automatically.<br>
Every artifact, handoff, and correction stays on your machine — searchable, inheritable, and never silently injected.

**[Quick Start](#quick-start)** &nbsp;·&nbsp; **[Supported Agents](#supported-agents--models)** &nbsp;·&nbsp; **[Features](#what-it-does)** &nbsp;·&nbsp; **[Architecture](#how-it-fits-together)** &nbsp;·&nbsp; **[Docs](docs/README.md)** &nbsp;·&nbsp; **English** · [简体中文](README.zh-CN.md)

</div>

<br>

## Is AgentLoom for you?

Jumping between separate AI CLIs and chat windows means copying context by hand, losing track of who owns what, shipping unreviewed output, and repeating the same corrections every week. AgentLoom puts all of that into one local-first multi-agent studio:

- **Unify every local CLI, model server, and API key**: auto-discover installed coding agents (Claude Code, Codex, Gemini CLI, Antigravity, Pi, OpenCode, Aider…) alongside local servers (Ollama, LM Studio, vLLM) and cloud APIs, then assign any engine to any specialist.
- **Orchestrate specialists on a visual canvas**: connect roles into DAG workflows with approval gates, structured `<resource_request>` forms, and automatic peer-reject rework loops (`<peer_reject>`) with circuit breakers.
- **Dispatch concurrently and verify automatically**: queue single or batch missions with per-engine concurrency limits and directory write locks, then run real verification commands (`typecheck`, `test`, L3 hard gates) with automatic fix rounds.
- **Turn corrections into controlled institutional memory**: every manual edit, rejection, and artifact is archived locally in SQLite + Markdown. Lessons go through a strict 3-stage review pipeline (`inbox → draft → L1/L3`) — never silently injected behind your back.

It's for you if you coordinate multiple AI roles or coding agents on real repositories and want human-in-the-loop review plus repeatable quality gates. If a single chat window is all you need, you don't need it.

Runs locally as a **Web Studio** (`http://127.0.0.1:4310`) or a **Tauri 2 Desktop App** on Windows, macOS, and Linux.

<p align="center">
  <img src="docs/images/workflow-studio.png" alt="AgentLoom Workflow Studio run workspace showing run history, multi-expert DAG orchestration, and requirement launch panel" width="100%">
</p>

## Quick start

**1 · Install & run.** Requires **Node.js 22+** and **pnpm**:

```sh
pnpm install
pnpm dev
```

<sub>`pnpm dev` starts the local Runner API on `http://127.0.0.1:4310` and the Vue 3 Studio on `http://127.0.0.1:4311`. For production mode, run `pnpm build && pnpm start` and open `http://127.0.0.1:4310`. To run the native Tauri 2 desktop app (requires Rust toolchain), use `pnpm desktop:dev` or `pnpm desktop:build`. Local data defaults to `./data/` and can be relocated via `AGENTLOOM_DATA_DIR`.</sub>

**2 · Connect your agents.** Open **Agent Hub** (`Agent 接入`) and click **Scan** to auto-discover installed local CLIs, running local model servers, and environment API keys — or pick a provider preset and paste a key. Set a **Primary Agent** for AI-assisted role/workflow generation.

**3 · Run a workflow or mission.** Open **Workflows** (`任务流程`) to compose or run a multi-specialist DAG, or open **Mission Control** (`总控看板`) to dispatch queued tasks with automatic verification.

Run local checks anytime:

```sh
pnpm typecheck     # TypeScript check across frontend, server & shared
pnpm test          # Vitest unit & integration test suite
pnpm build         # Production frontend bundle
```

## Supported agents & models

AgentLoom decouples **specialist roles** from **execution engines**. Connect once in **Agent Hub**, test live connectivity, fetch available models, and bind any engine to any specialist.

<table>
<tr><td>

**Local Coding Agent CLIs (auto-discovered)**<br>
Claude Code · OpenAI Codex · Gemini CLI · Antigravity (AGY) · Pi Coding Agent · OpenCode · Cursor Agent · Aider · Qwen Code · Kimi CLI · GitHub Copilot CLI · Goose · Cline · Amp · Factory Droid · Open Code Review (OCR) · Custom CLI

</td></tr>
<tr><td>

**Local Model Servers (auto-probed)**<br>
Ollama (`:11434`) · LM Studio (`:1234`) · vLLM / SGLang (`:8000`) · llama.cpp Server (`:8080`) · Jan (`:1337`) · LocalAI (`:8081`)

</td></tr>
<tr><td>

**API Providers (built-in presets)**<br>
Anthropic (native Messages) · OpenAI · Azure OpenAI · DeepSeek · Google Gemini · Qwen (DashScope) · Moonshot (Kimi) · Zhipu GLM · Volcengine Ark · MiniMax · SiliconFlow · OpenRouter · xAI (Grok) · Groq · Together AI · Any OpenAI-compatible URL

</td></tr>
</table>

<sub>CLI adapters (`antigravity`, `codex`, `claude-code`, `gemini-cli`, `pi-cli`, `custom-cli`) support real `workspace-write` execution as well as `read-only` sandboxes, with live streaming of thinking blocks, tool calls, and token usage.</sub>

## How it fits together

The Studio UI (Web or Tauri 2 desktop shell) talks to a local Node.js Runner at `127.0.0.1:4310` over REST + SSE. Every specialist execution passes through a pluggable `EngineRegistry` and a unified protocol parser, while all state and deliverables are persisted locally in SQLite (WAL + FTS5) and plain Markdown files.

```mermaid
flowchart LR
    UI["Studio UI<br/>(Vue 3 + Vue Flow / Tauri 2)"] <-->|"REST + SSE<br/>127.0.0.1:4310"| Runner["Local Runner<br/>DAG · Queue · Harness · Scheduler"]
    Runner --> Registry["EngineRegistry<br/>Pluggable Adapters"]
    Registry --> CLIs["Local Agent CLIs<br/>Claude · Codex · Gemini · AGY · Pi ..."]
    Registry --> LocalLLM["Local Servers<br/>Ollama · LM Studio · vLLM ..."]
    Registry --> APIs["Cloud APIs<br/>Anthropic · OpenAI · DeepSeek ..."]
    Runner <--> Store["SQLite (WAL + FTS5)<br/>+ Markdown Archive Vault"]
```

## What it does

### Visual DAG workflows & AI composer

Design multi-specialist pipelines on a **Vue Flow** canvas with a fixed **Requirement Input** start node, parallel or sequential specialist nodes, approval gates, and rework edges.

| | |
| :-- | :-- |
| **AI workflow composer** | Describe your goal in plain language; AgentLoom matches existing specialists, proposes missing roles, and auto-layouts a runnable DAG (`dagre`) |
| **Dual-audience contract** | Every specialist produces both a user-facing deliverable and a structured `<handoff>` brief for downstream nodes |
| **Human-in-the-loop review** | Toggle approval gates on any node. Edit deliverables directly or ask AI to refine them from your inline notes — the original is preserved as `.raw.md` and your finalized version as `.md` |
| **Peer-reject rework loops** | Mark any edge as a dashed rework loop (`loop_on_fail`). When a reviewer outputs `<peer_reject>`, the upstream node automatically re-runs with the fix list and trips a circuit breaker after `maxRejectLoops` for human arbitration |
| **Structured resource requests** | When a specialist lacks external credentials, URLs, or decisions, `<resource_request>` renders a structured form right inside the review pane instead of stalling in free-form prose |
| **Module inheritance (`moduleKey`)** | Tag nodes with a module key so a newly assigned specialist transparently inherits prior approved artifacts and shared lessons for that module |

### Mission control & auto-verification harness

Run multiple tasks in parallel without stepping on each other's workspace, and let deterministic checks verify the work before it reaches your review queue.

| | |
| :-- | :-- |
| **Concurrent task queue** | Enqueue single tasks, multi-line batches, or AI-decomposed sub-tasks from a big goal with priority ordering and per-engine concurrency slots |
| **Workspace isolation** | Automatic directory write locks (`dir_lock`) prevent two `workspace-write` runs from clobbering the same repository simultaneously |
| **Verification harness** | Attach shell verification commands (e.g., `pnpm typecheck`, `pnpm test`) and L3 hard-gate scans per repository, workflow, or node |
| **Auto-fix loop** | When a verification command or hard gate fails, the specialist receives the failure tail and automatically retries up to `maxAutoFixRounds` (default 3) before escalating |

### Specialist library & direct consult

Specialists are first-class personas decoupled from underlying engines — create roles before choosing an engine, clone variants (`A@Codex` vs `A@Claude`), and delete roles without touching device engine configs.

- **8 ready-to-use built-in general roles**: ships with Product Manager, System Architect, Backend Engineer, Frontend Engineer, UI/UX Designer, QA Engineer, Code & Security Reviewer, and DevOps Engineer — all pre-hired with role-appropriate sandboxes (`read-only` vs `workspace-write`) and **freely deletable** via a one-time seed migration (deleted built-ins stay deleted across restarts).
- **Low-context injection (`native` mode)**: built-in general roles default to `native` prompt mode, stripping heavy contract and XML boilerplate and keeping each role's system prompt ultra-lean so your repository code and task context get the token budget.
- **One-sentence role creation**: describe a role once; AgentLoom drafts its persona, specialty tags, matched local Skills, dual-audience deliverable contract, and first trap interview question.
- **Slide-over direct consult (`💬`)**: open a full-width or side drawer from anywhere to chat directly with any specialist against a chosen local repository (`cwd`, read-only or workspace-write).
- **One-click promotion**: turn any consultation reply into a formal workflow run (**Promote to Workflow**) or send a correction straight to the evolution inbox.

### Interview bench & multi-engine PK

Hire and calibrate specialists before putting them in production workflows.

- **Chief Interviewer (`严衡`)**: generates realistic trap scenarios and provides advisory scoring without overriding your final hiring decision.
- **Multi-engine PK**: run the exact same prompt across two engines side by side with live streaming Markdown and permanent, non-truncated history playback.
- **Fusion & evolution incubator**: select 1 past attempt (targeted refinement) or 2+ attempts across engines/roles (cross-pollination) to synthesize an upgraded System Prompt — either upgrading in-place (`v+1`) or spawning a brand-new specialist.

### IM Bot Gateway (Feishu / WeCom / Personal WeChat 1v1)

Invoke your local specialist team from desktop or mobile IM clients without a public IP or reverse proxy:

- **Three zero-tunnel channels**: supports **Feishu/Lark** (`WSClient` long-connection with one-click permissions JSON), **WeCom AI Bot** (WebSocket long-connection, bridging to external WeChat groups), and **Personal WeChat 1v1** (QR login via official iLink protocol).
- **Group & 1v1 routing**: group chats support `@role` mentions, quote-reply follow-ups, and open discussion mode (`[PASS]` silence + `/stop` interrupt); 1v1 chats support sticky roles, `/roles`, `/use <role>` / `/切换 <role>` instant switching, and `/discuss <topic>` multi-expert consultations.
- **Wait feedback & debounce queue**: Feishu reacts with `🤔` (`THINKING`) and swaps to `✅` (`DONE`) on completion; WeChat syncs live typing indicators (`sendtyping`). Built-in 2s consecutive-message debounce merge and per-room serial FIFO queue prevent out-of-order replies.
- **Pre-assigned roles & editable sandbox**: pick a default role right on the channel card before any message arrives, bind a local repository via native picker, and toggle `read-only` vs `workspace-write` per session.

### Controlled 3-stage autonomous evolution

Every manual edit, consultation correction, or peer rejection feeds a disciplined learning loop that **never silently mutates prompts**:

| Stage | What happens |
| :-- | :-- |
| **1 · Inbox** | Manual edits, rejections, and user feedback are captured in the Correction Inbox (`待整理纠错`) |
| **2 · Draft** | AI distills raw corrections into structured `draft` lessons — strictly uninjected until you review them |
| **3 · Promote** | Explicitly activate a lesson into **L1/L2 memory** (searchable via SQLite FTS5, optionally shared by `moduleKey`) or promote deterministic rules into **L3 Hard Gates** with on-demand repo scanning |

### Also

- **Recurring schedules**: configure daily, weekly, or interval local cron triggers for any workflow, with built-in anti-reentrancy mutex locks and optional auto-pause at critical approval gates.
- **Native directory picker**: pick local repository paths using the OS native folder dialog (via Tauri 2 or Windows native bridge) with recent-directory memory.
- **Primary engine with fallback**: pick one default Primary Agent for meta-tasks (role/workflow generation, task decomposition); if it's offline, AgentLoom falls back cleanly to the next healthy engine.
- **Live thinking & trace stream**: real-time parsing of native reasoning blocks, `<think>…</think>` tags, tool calls, and elapsed timing across all streaming adapters.

## Documentation

| | |
| :-- | :-- |
| **[Docs Hub](docs/README.md)** | Overview and core design principles |
| **[Feature Guide](docs/features.md)** | Walkthrough of views, drawers, approval gates, and workflows |
| **[Architecture](docs/architecture.md)** | Codebase layers, `protocolParser`, `IEngineAdapter`, DAG state machine, REST & SSE APIs |
| **[Storage & Evolution](docs/storage-and-evolution.md)** | SQLite WAL + FTS5 schema, Markdown archive vault, `moduleKey` inheritance, and L3 hard gates |
| **[Feishu Bot Design](docs/feishu-bot-design.md)** | Feishu long-connection architecture, mobile/group UX, and wait-time feedback |
| **[WeChat 1v1 Design](docs/wechat-1v1-bot-design.md)** | Personal WeChat iLink QR login, sticky roles, and group/1v1 dual-mode design |
| **[Desktop Roadmap](docs/roadmap-rust-desktop.md)** | Tauri 2 desktop packaging and native integration notes |
| **[Scoped Storage RFC](docs/rfc-scoped-hybrid-storage.md)** | Future design for global / project / personal scoped storage |

## Local data & privacy

AgentLoom runs **100% locally** on your machine (`127.0.0.1:4310`) with zero telemetry or cloud accounts of its own:

- **Your data stays on disk**: structured records live in `data/db/` (SQLite WAL + FTS5) and human-readable deliverables, consultations, and `.raw.md` originals live in `data/archives/`. Both are Git-ignored and relocatable via `AGENTLOOM_DATA_DIR` (also compatible with `AGENT_GUILD_DATA_DIR`).
- **API keys stay server-side**: configured keys are sanitized out of client responses (`sanitizeDeviceConfigForClient`) and never echoed back to the browser.
- **Direct to your chosen engines**: prompts, repository context, and files are sent only to the local CLIs, local model servers, or API providers you explicitly configure and invoke.

<details>
<summary><b>Development scripts & tech stack</b></summary>

<br>

| Layer | Stack |
| :-- | :-- |
| **Frontend** | Vue 3 + TypeScript/TSX, Ant Design Vue 4, Vue Flow, Dagre, Lucide Icons, Marked + DOMPurify |
| **Local Runner** | Node.js 22+ (`node:sqlite`), TypeScript (`tsx`), HTTP Router + SSE Hub |
| **Desktop Shell** | Tauri 2 (Rust), managed local runner lifecycle, native folder dialogs |
| **Storage** | SQLite (WAL + FTS5) + Markdown Archive Vault |

```sh
pnpm dev                  # Local runner (:4310) + Vite studio (:4311)
pnpm dev:isolated         # Isolated web dev using ./data-test
pnpm dev:fresh            # Clean ./data-test and start fresh
pnpm desktop:dev          # Tauri 2 desktop app in dev mode
pnpm desktop:dev:isolated # Isolated Tauri 2 desktop dev using ./data-test
pnpm typecheck            # TypeScript check
pnpm test                 # Vitest suite
pnpm build                # Production web bundle
pnpm build:server         # Bundle local runner for desktop packaging
pnpm desktop:build        # Build Tauri 2 desktop installers
```

</details>
