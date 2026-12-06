# 永久双存储、模块级继承与三段式进化方案（v3.1）

---

## 一、永久双存储布局（SQLite WAL + FTS5 + 永久 `data/archives/`）

默认根目录为 `d:\edgeros\agent-guild\data\`（可通过环境变量 `AGENT_GUILD_DATA_DIR` 重定向，已加入 `.gitignore`，永不自动删除用户业务数据）：

```text
data/
├── db/
│   ├── guild.db                                      # SQLite WAL 主库（Node 22 原生 node:sqlite + FTS5）
│   └── backups/guild-YYYY-MM-DD.db                   # 每日启动自动热备快照
└── archives/                                         # 永久人类可读归档目录
    ├── knowledge/specialists/<id>.md                 # 专家手册（含双受众契约与生效经验）
    ├── interviews/<specialist-id>/<attempt-id>.md    # 完整面试归档（永不截断）
    ├── consultations/<specialist-id>/<session-id>.md # 单专家多轮对话永久归档
    ├── deliverables/<specialist-id>/                 # 按专家维度的最终产物永久档案
    │   └── <YYYY-MM-DD>-<artifact-id>.md             # 含元数据头 + 最终定稿 + 交接包 + 人工调优标注
    └── projects/<project-slug>/<run-id>/             # 按项目运行的完整交付包
        ├── 00-requirement.md
        ├── <node-id>.raw.md                          # AI 原始产物（人工调优时自动保留）
        ├── <node-id>.md                              # 最终定稿产物
        └── manifest.json                             # 全文件 SHA-256 完整性校验清单
```

### SQLite 核心表与 FTS5 索引（`server/storage/schema.sql`）
- 强制开启：`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`
- **13 张核心表 + 2 张 FTS5 虚拟检索表**：
  - `device_engines`、`specialists`（含 `engine_configured`、`output_contract_json`、`resource_hints_json`）、`interview_attempts`
  - `workflows`、`workflow_runs`、`run_node_executions`（含 `module_key`、`raw_output`、`final_handoff`、`human_edited`、`pending_resource_request_json`、`peer_reject_history_json`、`artifact_id`）
  - `lessons`（含 `module_key`）+ `lessons_fts`（FTS5）、`hard_gates`、`correction_inbox`（含 `module_key`）
  - `consult_sessions`、`consult_messages`
  - `recent_directories`、`workflow_schedules`（持久化最近常用项目目录与每天/每周/固定间隔定时任务）
  - `specialist_artifacts`（记录 `raw_content` / `final_content` / `handoff_summary` / `human_edited` / `lesson_extracted_ids_json`）+ `specialist_artifacts_fts`（FTS5）
  - `schema_migrations`（幂等无损升级，支持老 JSON → v3 → v3.1 平滑演进）

---

## 二、模块级透明继承（`moduleKey`：专家 A → 专家 A1 不丢记忆与产物）

- 流程节点、产物档案、经验条目与纠偏收件箱统一携带 **`moduleKey`**（节点未手填时默认采用稳定的 `workflowId:nodeId` 槽位标识）。
- 当专家 `A1` 接手「模块 1」执行时（默认开启 `inheritModuleContext: true`）：
  1. `retrieveContextualLessons(repo, sp.id, moduleKey)` 自动合并 **`A1 自身已激活经验` ∪ `模块 1 历史共享经验（含前任 A）`**；
  2. 自动从 `specialist_artifacts` 提取该模块最近 1–3 份最终定稿产物摘要（含人工调优定稿与交接包）透明注入，让新负责人站在前任肩膀上直接高水准交付。
- **模拟校验不污染**：通过详情页 `⋯` 菜单运行的拓扑模拟校验（`dry_run`）绝不写入 `specialist_artifacts` 正式产物档案。

---

## 三、纠偏三段式受控进化（严禁私自注入 Prompt）

```mermaid
flowchart LR
  S0["纠偏来源<br/>流程打回 / 人工调优 / 互审打回 / 单聊纠偏 / 面试淘汰"] --> S1["阶段 1：温和提醒<br/>写入 correction_inbox (pending)<br/>绝不注入 Prompt"]
  S1 -->|忽略| D0["dismissed"]
  S1 -->|总结优化| S2["阶段 2：三门槛提炼<br/>触发 / 根因 / 规则 / 实证 / 边界"]
  S2 --> Choice{"阶段 3：用户显式决定"}
  Choice -->|仅存草案| Draft["tier = draft（检索严格屏蔽）"]
  Choice -->|确认注入| L1["tier = soft（L1/L2 Top-K 生效）"]
  Choice -->|升级防线| L3["tier = promoted_hard_gate（L3 正则硬门禁）"]
```
