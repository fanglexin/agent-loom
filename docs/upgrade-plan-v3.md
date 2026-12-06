# Agent Guild 专家治理升级：最终设计方案与实现方案（v3 · 4 页签终稿）

- 状态：**方案对齐中（待确认后实施）**
- 日期：2026-12-04
- 目标工程：`d:\edgeros\agent-guild`

---

## 〇、整体信息架构（4 大核心页签 + 本机引擎设备栏）

为了避免核心主屏拥挤，同时让你既能高效管理专家编制，又能专注盯紧任务流与关键节点把关，顶栏明确划分为 **4 个职责纯净的工作区**：

| 页签 | 名称 | 核心职责 |
| --- | --- | --- |
| **Tab 1（默认首页）** | **任务流程与把关** | 核心主屏：① 可视化 DAG 任务流程编排（自由增删 2/3/N 专家、连线/删线、新建/删流程）；② **显眼常驻的「关键节点人工确认信息」区**——一眼看到本流程全部人工把关点及当前审批状态，暂停时 Markdown 富文本审阅产出物，一键 `审批放行 / 打回重做 / 终止` |
| **Tab 2（新增独立页）** | **专家角色库** | 拟人化人才花名册：展示每位专家的头像、姓名代号、侧重点标签、挂载引擎、上任战绩、随身 Skills 装备与放权/禁区摘要；支持按引擎/状态筛选，集中操作 **+ 新增专家 / 克隆同岗位变体 / 在线编辑角色限定与绑定本机 Skills / 移除表现差的角色 / 一键加入当前流程 / 一键去面试** |
| **Tab 3** | **专家面试台** | 专注面试考核：首席面试官出大厂陷阱题与毒舌初审 + 实时流式 Markdown 思考/回答 + 完整历史回放 + 录用/淘汰升级 |
| **Tab 4** | **自主进化库** | 三段式进化闭环：纠错先提醒总结为 `待决定草案（未注入）` → 审阅定稿后再由你拍板注入 `L1 专家记忆` 或晋升 `L3 确定性硬门禁` |
| **顶栏右侧** | **本机引擎状态栏** | `AGY` / `Codex` / `OCR` 设备连通状态灯，点击打开「本机设备引擎配置」抽屉单独维护，绝不做业务删除 |

---

## 一、三大核心设计原则

### 1. 本地引擎与专家角色彻底解耦（设备底座 ⊥ 专家编制）

| 层级 | 定位 | 生命周期与操作 |
| --- | --- | --- |
| **本地引擎层（Device-Bound Engines）** | 与当前电脑环境绑定的底层能力底座（`Antigravity / agy.exe`、`OpenAI Codex / codex.exe`、`Open Code Review / ocr`） | **单独维护，不删除引擎**：仅管理本机可执行路径探查、连通性健康检查、默认超时/模型参数、故障诊断提示 |
| **专家角色层（Specialist Roster）** | 挂载在某个本地引擎上的具体拟人化“员工” | **自由新增 / 变更 / 克隆变体 / 删除**：支持同岗位并存多位侧重点不同的专家（例如 `架构专家 A1 @ Codex` 专注并发与安全、`架构专家 A2 @ AGY` 专注产品体验与前端架构）；表现好的全部保留，表现差的直接**删除该专家角色**（自动清理画布悬空节点） |

- **顶栏设计**：右上角 `AGY` / `Codex` / `OCR` 作为只读连通状态指示灯，点击可打开「本地引擎设备配置」抽屉查看本机路径、版本与健康探针，不再做误导性的“删除引擎”。
- **同岗位多专家支持**：
  - 点击 **`+ 招募新专家`** 或在任意专家卡上点 **`克隆变体`**，即可为同一岗位创建绑定不同引擎、不同侧重点的独立专家角色；
  - 面试或实际用下来，哪个角色差就点 **`移除此专家角色`**（二次确认防误删，自动清理画布关联节点与连线）；
  - 表现都好的多个角色全部保留在编制里，在 DAG 画布里按任务自由选用或并联协作。

---

### 2. 拟人化专家档案卡 + 角色限定编辑 + 随身 Skills 装备

将冷冰冰的配置项重构为一张**拟人化「专家工牌 / 人物档案卡」**，在面试台和画布节点抽屉中一眼读懂：

#### 2.1 人物身份与能力名片（浏览态一屏速览）
- **人物标识**：专属色块头像徽章 + 拟人化姓名/代号（可编辑，如 `陆锋 · 红队主审专家`、`苏白 · UI 工艺设计师`、`林砚 · 大厂调研专家`）+ 岗位头衔 + 性格/专攻侧重标签（如 `冷静毒舌 · 并发与数据安全`、`大厂克制美学 · 交互细节控`）。
- **上任与战绩条**：上任状态（`已上任 / 试用期 / 待面试`）· 候选版本 `v1/v2` · 面试最高分 · 已面试次数 · 已注入生效经验数。
- **底座与权限**：挂载引擎（`Antigravity` / `Codex` / `OCR`）· 模型 · 推理深度 · 沙箱权限（`🔒 只读顾问` vs `✏️ 可写代码`）。
- **随身装备的 Skills（本机真实技能）**：以装备胶囊列出该专家当前绑定的 Skills（如 `emil-design-eng`、`break-ui`、`fix-layout-shift`、`acohub-auto-e2e`）。
- **工作边界（左右双栏）**：左栏「我负责什么（放权清单）」、右栏「我绝不越界（硬性禁区）」+ 大厂大用户量标杆策略。

#### 2.2 在线编辑与 Skill 真实注入
- 点击 **`编辑角色与装备`** 展开行内编辑模式，可修改：
  - 拟人化姓名/代号、性格侧重标签、职责定位、挂载引擎/模型/推理深度/沙箱；
  - 大厂标杆策略、系统 Prompt；
  - 放权清单（逐条增删改）与硬性禁区（逐条增删改）；
  - **本机 Skills 搜索勾选器**（后端 `GET /api/skills` 自动扫描 `~/.gemini/config/skills`、`~/.agents/skills` 与 `plugin/skills`，提取真实 `name` + `description`）。
- **运行时真实生效**：`server/adapters.ts` 的 `composeSpecialistPrompt` 自动加载该专家 `boundSkills` 对应的 `SKILL.md` 核心指令并注入 Prompt，使其在面试和跑工作流时真正按所绑技能标准输出。

---

### 3. 纠错后的「先提醒总结优化 → 最后再决定是否注入」三段式闭环

把**「发现纠偏」**、**「总结优化成规范」**、**「是否注入生效」**严格拆成三步，彻底兼顾“及时不遗漏”与“绝不污染上下文”：

```text
[阶段 1 · 即时轻量提醒（不打断工作流）]
  触发时机：
    ① DAG 关键节点把关打回重做（revise + 意见）
    ② DAG 节点放行附带纠偏意见（approve + 意见）
    ③ DAG 任意节点产物下点击「💬 纠错反馈」
    ④ 面试台提交淘汰或纠偏评语
  UI 表现：
    页面右下角滑出轻量提醒条（不遮挡主操作）：
    「💡 你刚纠正了『苏白 · UI 工艺设计师』，是否先总结优化成经验草案？」
    按钮：[ 立即总结优化 ]   [ 放入待整理收件箱 ]   [ 仅此一次，忽略 ]

          │
          ▼

[阶段 2 · 总结优化草案（此时「尚未注入」任何专家！）]
  进入「经验草案整理面板」（可一键点击「✨ 请反思官润色提炼」）：
    - 归属专家：自动锁定被纠错的专家
    - 规范标题 / 触发场景 (Trigger) / 根因 (Root Cause) / 强制规则 (Rule) / 适用边界 (Boundary)
    - 默认状态：`draft`（草稿，**绝不参与 L2 自动注入**，零上下文污染）
  你可以反复修改措辞、删除一次性废话，直到变成一条高信噪比规范。

          │
          ▼

[阶段 3 · 最后显式决定「是否注入生效」]
  总结满意后，由你亲自决定注入级别（也可先存着以后再决定）：
    A. [ 仅保存草案，暂不注入 ]  → 留在「待决定草案库 (draft)」观察是否复发
    B. [ 确认注入该专家 (L1) ]   → 正式激活为 `soft`，下次该专家开工自动注入 Prompt
    C. [ 晋升确定性硬门禁 (L3) ] → 绑定文件 glob + 正则规则，机器 100% 拦死
```

- **对话侧联动**：在 `plugin/skills/agent-guild/SKILL.md` 同步约定——日常在 Antigravity 对话里你纠正某位专家错误时，我也会先帮你总结成结构化规范草案，最后询问你是否要注入该专家记忆或升为硬门禁。

---

## 二、代码架构全景设计（高可读性、高内聚、强鲁棒性）

### 2.1 分层与单向依赖铁律

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  1. Frontend (src/)        views(4主屏) → components → composables → api │
├─────────────────────────────────────────────────────────────────────────┤
│  2. Shared (shared/)       唯一类型契约（types.ts） + 统一错误码          │
├─────────────────────────────────────────────────────────────────────────┤
│  3. Server (server/)       http/(薄路由+SSE) → domains/(纯业务服务)      │
│                                                  ├─→ engines/(插件适配)  │
│                                                  └─→ storage/(仓储抽象)  │
└─────────────────────────────────────────────────────────────────────────┘
```

四条硬边界：
1. `http/` 仅做入参校验与路由分发，**禁止写业务逻辑或直接文件 I/O**；
2. `domains/` 只依赖 `IEngineAdapter` 与 `IGuildRepository` 接口，**禁止直接 `spawn` 或 `fs.writeFile`**；
3. `components/` 禁止直接调用 `fetch`，状态、SSE 与纠错流统一收口在 `composables/`；
4. 单文件高内聚（目标 `≤ 250–300` 行），拆解此前臃肿的巨型文件（原 `InterviewBench.tsx` 750+ 行、`interviewEngine.ts` 700+ 行、`adapters.ts` 600+ 行）。

---

### 2.2 前端目录拆解（`src/`）

```text
src/
├── api/                         # 强类型 HTTP 客户端（按域拆分）
│   ├── http.ts                  # 统一 fetch 封装与错误映射
│   ├── specialists.ts           # 专家档案/克隆/删除/面试/PK/首席面试官
│   ├── workflows.ts             # 编排图 CRUD / 运行 / 人工把关审批
│   ├── memory.ts                # 纠错总结草案 / 注入激活 / L3 晋升与扫描
│   └── system.ts                # 本机引擎设备探针 / 本机 Skills 目录
├── composables/                 # ★ 状态与副作用抽离（彻底瘦身 App.tsx）
│   ├── useGuildStore.ts         # 全局响应式数据与 Toast 通知
│   ├── useSseStream.ts          # 统一 SSE 断线重连与 run:*/interview:* 分发
│   └── useCorrectionFlow.ts     # 纠错提醒 → 总结优化草案 → 显式决定是否注入
├── views/                       # 4 个顶栏主屏（只负责布局拼装，每个 <= 200 行）
│   ├── WorkflowHubView.tsx      # Tab 1: 任务流程画布 + 顶部常驻「关键节点人工确认」区
│   ├── RoleLibraryView.tsx      # Tab 2: 拟人化专家角色库（卡片墙/筛选/新增/克隆/删除/编辑）
│   ├── InterviewView.tsx        # Tab 3: 纯粹面试考场（首席面试官 + 流式思考/回答 + 历史回放）
│   └── LearningView.tsx         # Tab 4: 自主进化库（待决定草案 / L1 软注入 / L3 硬门禁 / L4 归档）
├── components/                  # 按领域拆分的纯净可复用组件
│   ├── common/                  # MarkdownView.tsx、ConfirmButton.tsx
│   ├── workflow/                # CheckpointStrip.tsx、ApprovalBar.tsx、NodeInspector.tsx
│   ├── role/                    # PersonaCard.tsx、RoleEditorModal.tsx、SkillPicker.tsx
│   ├── interview/               # LiveStreamPanel.tsx、AttemptHistoryBar.tsx、ChiefEvalCard.tsx
│   ├── learning/                # CorrectionRefineBar.tsx、HardGateScanner.tsx
│   └── engine/                  # EngineDeviceDrawer.tsx（本机设备引擎健康与维护）
├── utils/                       # 零 JSX 纯函数（markdown.ts 等，可直接被 Node Vitest 单测）
└── styles/                      # tokens.css + app.css（遵循 Emil Design Eng 规范）
```

---

### 2.3 服务端目录拆解（`server/`）

```text
server/
├── index.ts                     # 极简入口（<= 40 行：装配 Storage + EngineRegistry + HTTP Server）
├── http/
│   ├── router.ts                # 轻量路由（支持 :id 路径参数、统一 AppError 状态码映射）
│   ├── sseHub.ts                # SSE 客户端连接池、定时心跳保活、单客户端写入异常隔离
│   ├── staticFiles.ts           # 生产 SPA 静态服务（canonicalize 路径穿越防护）
│   └── routes/                  # 分域薄路由：specialists.ts / workflows.ts / runs.ts / memory.ts / system.ts
├── domains/                     # 纯业务领域服务（可 100% 离线注入 Mock 引擎单测）
│   ├── specialistService.ts     # 招募 / 克隆变体 / 更新档案与限定 / 删除并清理画布悬空节点
│   ├── interviewService.ts      # 面试与 PK / 首席面试官出题与初审 / 淘汰升级 v+1
│   ├── workflowService.ts       # DAG 拓扑波次 / 并行执行 / 关键节点暂停审批与打回重做
│   ├── learningService.ts       # 纠错总结草案(draft) / 显式激活(L1) / 晋升硬门禁(L3) / 仓库实扫
│   ├── promptBuilder.ts         # 统一 Prompt 装配管线（人设+标杆+放权/禁区+Skills+L2经验）
│   └── skillsCatalog.ts         # 本机真实 Skills 扫描与预算裁剪加载
├── engines/                     # ★ 插件化本地引擎适配层（见 2.4）
└── storage/                     # ★ 仓储抽象与并发安全存储层（见 2.5）
```

---

### 2.4 引擎插件化接入架构（`server/engines/`）

**设计目标**：未来接入新引擎（如 Claude Code、OpenCode、Ollama 或 HTTP OpenAI-Compatible API），只需新增 1 个 `*Adapter.ts` 并在 `registry.ts` 注册，**业务层、前端、面试台、DAG 执行器零改动**。

```text
server/engines/
├── types.ts                     # 统一接口 IEngineAdapter / EngineExecutionRequest / EngineStreamEvent
├── registry.ts                  # EngineRegistry（注册、查找、并行探针）
├── processRunner.ts             # 统一进程守护：Windows .cmd/.ps1 包装、行级 JSONL 解析、AbortSignal 进程树强杀
├── thinkingParser.ts            # 统一 <thinking>/<answer> 拆分与引擎原生 reasoning 合并
├── antigravityAdapter.ts        # 适配 agy.exe --output-format stream-json
├── codexAdapter.ts              # 适配 OpenAI.Codex codex.exe exec --json（强锁 -s read-only）
└── ocrAdapter.ts                # 适配 ocr（背景自动精炼 <=1900 字 + 504 降级安全）
```

统一接口契约：
```ts
export interface EngineExecutionRequest {
  prompt: string;
  cwd: string;
  model?: string;
  effort: 'low' | 'medium' | 'high';
  sandbox: 'read-only' | 'workspace-write';
  timeoutMs: number;
  signal?: AbortSignal;          // 支持用户点「终止流程」立刻强杀底层进程树
}

export interface EngineStreamEvent {
  type: 'init' | 'thinking_delta' | 'text_delta' | 'tool_call' | 'usage' | 'error' | 'done';
  text?: string;
  summary?: string;
  detail?: string;
  usage?: TokenUsage;
}

export interface IEngineAdapter {
  readonly id: EngineType;
  readonly displayName: string;
  readonly capabilities: {
    supportsStreaming: boolean;
    supportsNativeThinking: boolean;
    supportsWorkspaceWrite: boolean;
    defaultTimeoutMs: number;
  };
  probe(): Promise<EngineHealthInfo>;
  execute(
    req: EngineExecutionRequest,
    onEvent: (ev: EngineStreamEvent) => void,
  ): Promise<EngineExecutionResult>;
}
```

引擎鲁棒性 4 条铁律：
1. **进程树强杀（防僵尸进程）**：超时或人工终止通过 `AbortSignal` 联动 `processRunner.ts` 清理子进程树（Windows 下避免 `cmd.exe` 退出但内层子进程仍在后台空跑）。
2. **流式协议归一化**：不同 CLI 的 JSONL 字段差异全部消化在各自 Adapter 内，对外只吐标准 `EngineStreamEvent`。
3. **stderr 噪声隔离**：严格仅从 stdout 解析 JSONL，stderr 仅在非零退出时截取尾部作为错误诊断。
4. **故障隔离与零密钥输出**：任一引擎探针/调用异常不影响主服务与其他引擎；日志与健康信息过滤敏感凭据字段。

---

### 2.5 存储层架构拆解：SQLite 永久业务主库 + 永久归档文件目录（`server/storage/`）

采用 **「SQLite WAL 结构化主库 + 人类可读永久文件目录」** 双存储模式，统一收口在 `IGuildRepository` 抽象接口下，确保所有平台业务数据与用户归档内容**永久保存、并发安全、随时可读可迁移**：

```text
d:\edgeros\agent-guild\
├── server/storage/
│   ├── repository.ts            # ★ IGuildRepository 统一仓储契约（领域层只依赖接口）
│   ├── schema.sql               # SQLite 建表 DDL（外键 + 索引 + FTS5 全文检索 + schema_migrations）
│   ├── sqliteRepository.ts      # SQLite WAL 主实现（事务原子写 + FTS5 召回 + 自动热备份）
│   ├── archiveVault.ts          # 永久归档文件目录管理器（Markdown/PNG 落盘 + SHA-256 指纹清单）
│   └── migrateFromJson.ts       # 首次启动自动无损迁移现有 JSON 面试记录/流程/经验至 SQLite（保留原 JSON 备份）
│
└── data/                        # ★ 统一永久数据根目录（独立于源码，永久保留）
    ├── db/
    │   ├── guild.db             # SQLite WAL 业务主库（永不截断历史）
    │   └── backups/             # 启动/升级前自动轮转热备份（guild-YYYYMMDD-HHmmss.db）
    └── archives/                # ★ 永久归档文件目录（绝不自动清理，人类与外部 AI 均可直读）
        ├── knowledge/           # 归档整理好的经验规范、专家手册镜像与大厂标杆 Markdown
        │   ├── specialists/<id>.md
        │   └── benchmarks/
        ├── interviews/<specialist-id>/
        │   └── <attempt-id>.md  # 面试完整复盘归档（考题 + 思考过程 + 回答 + 初审 + 评语）
        └── projects/<project-slug>/<run-id>/
            ├── manifest.json    # 产物清单 + SHA-256 完整性指纹
            ├── 01-research.md   # 调研报告归档
            ├── 02-spec.md       # 冻结规格归档
            ├── delivery-report.md
            └── screenshots/*.png
```

#### SQLite 核心表设计（均预留 `scope_uri` 支持后续多方向/多模块扩展）
1. `device_engines`：本机设备引擎配置（`id`, `binary_path`, `version`, `default_model`, `default_timeout_ms`, `last_health_json`, `updated_at`）。
2. `specialists`：专家角色编制（`id`, `persona_name`, `name`, `role_title`, `tagline`, `engine`, `model`, `effort`, `sandbox`, `hire_status`, `version`, `specialty_tags_json`, `bound_skills_json`, `allowed_json`, `forbidden_json`, `benchmark_policy`, `system_prompt`, `interview_cases_json`, `upgrade_log_json`, `scope_uri`, `created_at`, `updated_at`）。
3. `interview_attempts`：永久面试记录（`id`, `specialist_id` FK, `candidate_version`, `engine`, `model`, `case_title`, `prompt`, `full_prompt`, `thinking`, `response`, `trace_events_json`, `usage_json`, `injected_lesson_ids_json`, `score`, `verdict`, `reviewer_notes`, `interviewer_eval_json`, `archive_path`, `duration_ms`, `exit_code`, `created_at`）——**彻底取消“最多 30 条”截断，全部永久保留**。
4. `workflows`：可视化 DAG 编排图（`id`, `name`, `description`, `require_hired_only`, `nodes_json`, `edges_json`, `scope_uri`, `updated_at`）。
5. `workflow_runs` & `run_node_executions`：任务流程执行实例、各节点耗时/状态、关键节点人工审批/打回审计记录与 `archive_dir`。
6. `lessons` + `lessons_fts`（FTS5 全文索引）& `hard_gates`：待决定草案（`draft`）、已注入软记忆（`soft`）、L3 确定性硬门禁（`promoted_hard_gate`）、归档（`archived`），记录复发次数、拦截次数与对应归档 Markdown 路径 `archive_path`。
7. `correction_inbox`：用户纠错待整理收件箱（`id`, `specialist_id`, `source_type`, `source_ref`, `raw_feedback`, `draft_json`, `status`, `created_at`），刷新页面/重启服务永不丢失。

#### 存储鲁棒性保障
- **事务安全**：开启 `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`，彻底杜绝并行专家与双引擎 PK 并发写覆写。
- **零外部安装折腾**：优先采用 Node 22 原生内置 `node:sqlite`（`DatabaseSync`，实施前 1 秒实测确认），无需 C++ 编译环境即可在 Windows 开箱即用；如遇兼容限制自动回退 `better-sqlite3`。
- **数据双保险**：结构化业务查 SQLite（快且稳），归档与交付大文档同步落 `data/archives/`（不进黑盒、人类与任意工具直读、带 SHA-256 防篡改）。
- **无损平滑迁移**：首次启动自动读取你现有的 `specialists/registry.json`、`workflows/workflows.json`、`memory/*.json` 导入 `guild.db`，你已跑过的面试记录与精简后的编排流程 100% 完整继承，原 JSON 文件保留不动作为只读快照。

---

## 三、数据模型与具体功能实现清单

### 1. 数据模型扩展（`shared/types.ts`）
- `SpecialistProfile` 新增拟人化与能力字段：
  - `personaName?: string`（如 `林砚`、`沈策`、`陆锋`、`苏白`）
  - `specialtyTags?: string[]`（如 `['大厂标杆', '高并发边界', '毒舌排雷']`）
  - `boundSkills?: string[]`（绑定的本机 Skill 名称列表）
- `LessonTier` 扩展为：`'draft' | 'soft' | 'promoted_hard_gate' | 'archived'`
  - **关键保护**：`retrieveTopLessons()` 只召回 `soft` 与 `promoted_hard_gate`，**绝不将 `draft` 注入专家 Prompt**！
- 新增 `CorrectionItem`（待整理纠偏收件箱条目，支持随时打开总结优化）。

### 2. 后端服务层（`server/`）
- `server/store.ts`：
  - `deleteSpecialist(id)`（已有）
  - 保留设备级引擎配置 `settings/guild-settings.json`（改为设备参数维护，不做业务删除）
- `server/skillsCatalog.ts`（已就绪）：
  - `discoverInstalledSkills()` 扫描本机全部真实 `SKILL.md`
  - `loadBoundSkillsPromptBlock(boundSkills)` 在 `composeSpecialistPrompt` 中真实注入
- `server/interviewEngine.ts`：
  - `removeSpecialistRole(store, id)`（删除专家并自动清理 DAG 悬空节点与边，保护主考官）
  - `cloneSpecialistRole(store, sourceId, { personaName, name, engine, specialtyTags })`（一键克隆同岗位不同引擎/侧重点变体，如 A1 @ Codex + A2 @ AGY）
  - `summarizeCorrectionDraft(store, { specialistId, rawCorrection, context, dryRun })`（调用反思官把口头纠偏提炼成精炼四元组草案）
- `server/learningEngine.ts`：
  - `recordLesson()` 支持 `initialTier: 'draft' | 'soft'`（默认为 `draft` 或按调用显式指定）
  - `activateLessonInjection(store, lessonId)`（将 `draft` 显式激活为 `soft` 注入生效）
  - `retrieveTopLessons()` 严格过滤 `tier === 'soft' || tier === 'promoted_hard_gate'`（确保 `draft` 永不误注入！）
- `server/index.ts`：
  - `GET /api/skills`（获取本机全部可用 Skills）
  - `DELETE /api/specialists/:id`（移除专家角色并清理画布节点）
  - `POST /api/specialists/:id/clone`（克隆同岗位新引擎/新侧重专家）
  - `POST /api/memory/summarize-correction`（总结优化纠偏为规范草案）
  - `POST /api/memory/lessons/:id/tier`（支持 `draft` ↔ `soft` 激活注入 ↔ `archived`）

### 3. 前端工作台层（`src/`）
- **新建 `src/components/RoleLibrary.tsx`（Tab 2：独立专家与角色库）**：
  - 拟人化专家卡片墙（头像徽章、拟人化姓名代号、侧重标签、上任状态与战绩、挂载引擎/沙箱、已装备本机 Skills 胶囊、放权/禁区摘要）；
  - 顶部筛选条（全部 / 已上任 / 待面试 × 全部引擎 / AGY / Codex / OCR + 关键词搜索）+ **`+ 招募新专家`**；
  - 每张角色卡内置完整治理动作：**`编辑角色与限定/装备 Skills`**（展开行内编辑器，含本机 Skill 搜索勾选）、**`克隆变体`**（配另一引擎或侧重点）、**`移除角色`**（二次确认防误删，自动清理画布悬空节点）、**`加入编排画布 →`**、**`去面试 →`**。
- **强化 `src/components/DagCanvas.tsx`（Tab 1：核心首页 — 任务流程与关键节点把关）**：
  - 画布顶部新增常驻 **「关键节点人工确认清单条（Checkpoints Strip）」**：直观列出当前流程中所有标记为 `requireApproval` 的关键把关节点及其状态（`待执行 / 执行中 / 🔔 待你把关 / ✓ 已放行 / ↻ 已打回`），点击任意把关点直接定位节点并展开审阅；
  - 暂停把关时，审批条直接用 `MarkdownView` 富文本渲染该节点产出物，支持输入把关意见后点击 `✓ 放行下游`、`↻ 打回重做`、`✕ 终止流程`；
  - 节点检查器展示专家拟人化名片、已装备 Skills 与产物区 **「💬 纠错反馈」** 快捷按钮；所有纠错动作统一触发 `CorrectionRefineBar`。
- **新建 `src/components/EngineDeviceDrawer.tsx`**：点击顶栏 `AGY / Codex / OCR` 状态灯打开，单独查看和维护本机设备引擎路径、版本、连通状态（只维护设备，不删引擎）。
- **新建 `src/components/CorrectionRefineBar.tsx`**：
  - 纠错后右下角轻量提醒条（`立即总结优化` / `放进待整理收件箱` / `忽略`）；
  - 展开「总结优化抽屉」：支持一键请反思官提炼润色、手动微调四元组，底部清晰三选一：**「仅存草案（暂不注入）」** / **「确认注入该专家 (L1)」** / **「晋升 L3 硬门禁」**。
- **更新 `src/components/InterviewBench.tsx`（Tab 3：纯粹面试考场）**：
  - 移除之前不合理的「全局清理其他引擎 / 仅保留 antigravity」按钮，释放界面专注于实时流式 Markdown 思考/回答、首席面试官出题/初审、完整历史回放与任免裁决；
  - 面试提交低分/淘汰/纠偏评语后触发 `CorrectionRefineBar` 提醒（不再静默直接注入）。
- **更新 `src/components/LearningHub.tsx`（Tab 4：自主进化库）**：
  - 筛选栏新增 **`待决定草案（未注入）`** 标签页，支持一键对草案执行「确认注入 (L1)」或「晋升硬门禁 (L3)」。

---

## 三、验收标准（待确认实现后逐项实测）

1. **类型与构建**：`pnpm typecheck` (`exit 0`) + `pnpm build` (`exit 0`)。
2. **单测覆盖（`tests/engines.test.ts`）**：
   - 同岗位克隆专家 A1（Codex）与 A2（AGY）并存，移除表现差的 A1 后自动清理其画布节点且不影响 A2；
   - 本机 Skill 扫描与 `boundSkills` 真实注入 Prompt；
   - 纠错生成 `draft` 草案后，`retrieveTopLessons` **绝不误注入 `draft`**；显式确认注入转 `soft` 后才开始召回生效。
3. **真实浏览器验收（`http://127.0.0.1:4310`）**：
   - 0 Console 报错、0 Page 报错、0 失败请求、0 横向溢出；
   - 完好保留你已有的全部面试记录与流程；
   - 实测拟人化专家卡、编辑限定与 Skill 装备面板、克隆/移除确认交互、纠错提醒 → 总结优化 → 选择是否注入全链路。
