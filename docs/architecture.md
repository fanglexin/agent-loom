# 系统与代码架构设计（Agent Guild Studio v3.1）

本文档拆解 v3.1 的 **前端、服务端、统一协议层、可插拔引擎层与存储层** 架构及全部接口契约。

---

## 一、总体分层架构

```mermaid
flowchart TB
  subgraph FE["Frontend · Vue 3 + TSX + Vue Flow (src/)"]
    Views["Views (4 主页 + 列表/详情双态)<br/>WorkflowHub(List + Dual-Pane Detail) / RoleLibrary / Interview / Learning"]
    Drawers["Global Slide-Over Drawers<br/>ConsultDrawer(单专家直连) / EngineDeviceDrawer / CorrectionRefineBar"]
    Comps["Components<br/>workflow(List/ArtifactReview/Checkpoint) / role(QuickGenerate/Persona/Editor/SkillPicker) / interview(Synthesize) / common(Markdown/ResourceRequest)"]
    Store["Composables<br/>useGuildStore(SSE+状态) / useCorrectionFlow"]
    Api["API Clients<br/>system / specialists / workflows / memory / consult / artifacts"]
    Views --> Comps
    Views --> Store
    Drawers --> Store
    Store --> Api
  end

  subgraph BE["Server · Node 22 + TypeScript (server/)"]
    Entry["server/index.ts (组合根)"]
    Http["HTTP Transport (server/http/)<br/>HttpRouter / SseHub / StaticFiles / Routes(5组)"]
    Domains["Domain Services (server/domains/)<br/>specialist / roleGenerator / interview / synthesis / consult / workflow / learning / promptBuilder / skillsCatalog"]
    Engines["Pluggable Engines (server/engines/)<br/>EngineRegistry / IEngineAdapter / processRunner / protocolParser / thinkingParser"]
    Storage["Permanent Dual Storage (server/storage/)<br/>IGuildRepository / SqliteGuildRepository(WAL+FTS5) / ArchiveVault / migrateFromJson"]

    Entry --> Http
    Http --> Domains
    Domains --> Engines
    Domains --> Storage
  end

  Api <-->|REST + SSE| Http
```

---

## 二、统一专家输出协议解析器（`server/engines/protocolParser.ts`）

所有专家输出统一经过容错解析函数 `parseSpecialistOutput(rawText, nativeThinking)`，自动分离 5 类标准标签（JSON 损坏时平滑降级，永不崩溃）：
- `<thinking>...</thinking>`：推理过程（自动合并引擎原生 reasoning 流）
- `<resource_request>{...}</resource_request>`：缺外部硬资源时的标准表单请求（触发单聊表单卡或 DAG `awaiting_input`）
- `<peer_reject>{...}</peer_reject>`：下游/评审专家阻断级打回协议（触发 DAG 定向返工子图与 `maxRejectLoops` 熔断仲裁）
- `<handoff>...</handoff>`：面向下一位专家的精炼交接包
- `<answer>...</answer>`（或其余正文）：面向用户的标准最终交付产物

---

## 三、可插拔引擎接入层（`server/engines/`）

- 统一适配器契约 `IEngineAdapter`（`probe()` + `execute(req, callbacks)`），由 `EngineRegistry` 集中路由；
- `processRunner.ts` 统一封装 Windows `.cmd`/`.ps1` 调用、行缓冲 JSONL 流解析、`stderr` 隔离、`AbortSignal` 与 Windows `taskkill /T /F` 进程树强杀；
- 内置 4 引擎：`AntigravityAdapter`（默认超时 300s）、`CodexAdapter`（自动解析 WindowsApp `OpenAI.Codex` 只读沙箱，默认超时 300s）、`OcrAdapter`（降级容错）、`DeterministicAdapter`；
- 扩展新引擎仅需实现 `IEngineAdapter` 并在 `EngineRegistry` 注册。

---

## 四、完整 REST API 与 SSE 契约

### REST API
- **系统与设备引擎**：`GET /api/toolchain`、`GET /api/storage`、`GET /api/skills`、`GET /api/engines`、`PATCH /api/engines/:engine`
- **专家角色库与 AGY 快速建角**：`GET /api/specialists`、`POST /api/specialists/generate`、`POST /api/specialists`、`PATCH /api/specialists/:id`、`POST /api/specialists/:id/clone`、`DELETE /api/specialists/:id`
- **面试与融合孵化**：`POST /api/specialists/:id/interview`、`POST /api/specialists/:id/pk`、`POST /api/specialists/:id/decide`、`POST /api/specialists/:id/chief-case`、`POST /api/specialists/:id/chief-eval`、`POST /api/specialists/synthesize/preview`、`POST /api/specialists/synthesize/commit`
- **任务流程、把关与人工调优**：`GET/POST /api/workflows`、`PUT/DELETE /api/workflows/:id`、`GET/POST /api/runs`、`POST /api/runs/:id/checkpoint`（支持 `approve`/`revise`/`abort`/`provide_resources` 及携带 `finalContent`/`finalHandoff`）、`POST /api/runs/:id/abort`、`GET /api/runs/:id/artifact?nodeId=...`、`PUT /api/runs/:id/nodes/:nodeId/artifact`、`POST /api/runs/:id/nodes/:nodeId/refine-summary`
- **单专家直连对话**：`GET/POST /api/consult/sessions`、`GET/PATCH/DELETE /api/consult/sessions/:id`、`POST /api/consult/sessions/:id/messages`、`POST /api/consult/sessions/:id/resources`
- **本机目录选择**：`GET /api/fs/recent`、`POST /api/fs/pick-directory`（直接调用 Windows 原生 STA `FolderBrowserDialog`）
- **周期定时任务调度**：`GET/POST /api/schedules`、`PATCH/DELETE /api/schedules/:id`、`POST /api/schedules/:id/trigger`（内置防重入 30s 轮询调度器 `WorkflowScheduler` + SSE `schedule:triggered`）
- **永久最终产物档案**：`GET /api/artifacts`（支持 `specialistId`/`moduleKey`/`source`/`humanEdited`/`q` FTS5 检索）、`GET /api/artifacts/counts`、`GET /api/artifacts/:id`
- **三段式自主进化与硬门禁**：`GET/POST /api/lessons`、`PATCH /api/lessons/:id`、`POST /api/lessons/:id/promote`、`GET /api/hard-gates`、`POST /api/hard-gates/scan`、`GET/POST /api/corrections`、`GET /api/corrections/:id/draft`、`POST /api/corrections/:id/refine`、`PATCH /api/corrections/:id`

### SSE 实时事件流（`GET /api/events`）
- 流程事件：`run:start`、`node:update`、`node:stream`（实时节点思考/回答流）、`node:peer_rejected`、`run:waiting_approval`、`run:done`
- 单聊事件：`consult:start`、`consult:chunk`、`consult:done`
- 面试事件：`interview:start`、`interview:trace`、`interview:chunk`、`interview:done`
- 纠偏提醒：`correction:created`
