---
name: agent-guild
description: >-
  对接独立工程 d:\edgeros\agent-guild（首页任务流程调度中心 + 极简双栏画布与大屏产物调优 + 单专家直连滑动抽屉 + AGY 一句话建角 + 面试融合孵化 + 三段式自主进化库）。
  当用户要求管理任务流程、审校或调优专家产物、给单个专家直接提问、用 AGY 快速新建角色、面试融合孵化下一代或沉淀经验与硬门禁时使用。
---

# Agent Guild Studio v3.1 — 使用与协同规范

- 独立工程根目录：`d:\edgeros\agent-guild`
- 完整架构与功能文档：`d:\edgeros\agent-guild\docs\README.md`
- 生产构建与启动：`pnpm --dir d:\edgeros\agent-guild build && pnpm --dir d:\edgeros\agent-guild start`（访问 `http://127.0.0.1:4310`）
- 永久双存储（永不自动清理用户业务数据，支持 `AGENT_GUILD_DATA_DIR` 覆盖）：
  - SQLite WAL + FTS5：`d:\edgeros\agent-guild\data\db\guild.db`（每日自动热备至 `data\db\backups\`）
  - 永久归档目录：`d:\edgeros\agent-guild\data\archives\`（含 `knowledge/specialists/`、`interviews/`、`consultations/`、`deliverables/`、`projects/<slug>/<run-id>/manifest.json`）
- 核心铁律：
  1. **设备引擎与专家角色彻底分离**：本地引擎不删除；**新建角色时不选引擎**，建完进入「待面试」后再绑定引擎并面试上岗。
  2. **自主优先 + 标准资源请求**：能自己做绝不烦用户；仅缺外部硬资源时走 `<resource_request>` 表单提问。
  3. **双受众目标结果 + 模块透明继承**：全员具备 `outputContract`（给用户 + 给下位专家 `<handoff>`）；按 `moduleKey` 贯通产物与经验，换专家不丢积累。
  4. **纠偏三段式受控进化**：所有人工纠错/调优/打回先总结为 `draft`（**绝不自动注入 Prompt**），最终由用户显式决定是否注入 L1 或晋升 L3 硬门禁。
