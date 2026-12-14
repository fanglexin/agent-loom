# AgentLoom 文档中心（v3.1）

项目解决的问题、主要用途与启动方式见[根目录 README](../README.md)。本文档列出更详细的功能与架构说明。

**AgentLoom** 是一套面向多智能体研发与专业协作的可视化流程调度中心、拟人化专家角色库与三段式受控自主进化平台。

## 文档目录导航

### 核心文档

| 文档 | 核心内容 | 适用人群 |
| --- | --- | --- |
| [features.md](./features.md) | 4 大主页面 + 2 大宽屏滑动抽屉详解（首页任务流程列表总览 / 流程极简双栏详情与起点需求节点 / 产物人工调优定稿 / 专家间打回熔断 / 模块资产透明继承 / 单专家直连抽屉 / AGY 一句话建角 / 面试融合孵化） | 产品使用 / 团队编排者 |
| [architecture.md](./architecture.md) | 前后端分层代码架构、统一文本协议解析器（`protocolParser`）、可插拔执行引擎接口（`IEngineAdapter` + `EngineRegistry`）、DAG 状态机与完整 REST API / SSE 事件清单 | 架构师 / 研发维护者 |
| [storage-and-evolution.md](./storage-and-evolution.md) | SQLite WAL + FTS5 + 永久归档目录（`data/archives/`）双存储设计、全专家最终产物永久档案（`specialist_artifacts`）、`moduleKey` 模块级透明继承、三段式纠偏进化流程与 L3 确定性硬门禁 | 数据治理 / 工程稳定性 |
| [feishu-bot-design.md](./feishu-bot-design.md) | 飞书长连接（`WSClient`）架构、群聊 `@角色` 点名与自由讨论模式、移动端交互与即时等待反馈设计 | 机器人集成 / IM 接入 |
| [wechat-1v1-bot-design.md](./wechat-1v1-bot-design.md) | 个人微信 iLink 扫码登录方案、粘性角色与 `/roles`、`/use`、`/discuss` 指令设计，以及企业微信互通群双形态路由 | 机器人集成 / IM 接入 |

### 演进规划与 RFC

| 文档 | 核心内容 | 适用人群 |
| --- | --- | --- |
| [roadmap-rust-desktop.md](./roadmap-rust-desktop.md) | Rust (Tauri 2) 桌面套壳演进规划（原生目录选择、托盘常驻定时任务、系统通知与零重写渐进方案） | 桌面端演进 |
| [rfc-scoped-hybrid-storage.md](./rfc-scoped-hybrid-storage.md) | 未来演进 RFC：全局 / 项目 / 个人多作用域混合存储方案 | 架构演进规划 |

### 历史归档与参考（`archive/`）

| 文档 | 核心内容 | 说明 |
| --- | --- | --- |
| [archive/v3.1-technical-design.md](./archive/v3.1-technical-design.md) | v3.1 综合产品与技术蓝图（设计决策与状态机参考） | 历史架构追溯 |
| [archive/upgrade-plan-v3.md](./archive/upgrade-plan-v3.md) | v3 架构升级基础蓝图 | 历史决策追溯 |
| [archive/robot-module-proposal.md](./archive/robot-module-proposal.md) | 机器人网关模块早期设计提案 | 已被飞书/微信设计文档替代 |
| [archive/reference-evolve-workflow-analysis.md](./archive/reference-evolve-workflow-analysis.md) | 参考工作流与自主进化机制调研分析 | 早期调研参考 |

## 核心设计铁律

1. **引擎与角色彻底解耦**：本地设备引擎（AGY / Codex / OCR / Deterministic）独立维护永不删除；**新建角色时不选引擎**，建完进入「待面试」后再绑定引擎并面试上岗。
2. **自主执行优先 + 标准资源请求协议**：能自己做的必须直接做完交付标准结果；仅缺外部硬资源时才通过 `<resource_request>` 标准表单向用户提问。
3. **全员双受众目标结果契约**：每一位专家均有「面向用户的目标结果」与「面向下一位专家的 `<handoff>` 交接包」。
4. **人工调优定稿 + 互审打回熔断**：支持直接编辑/AI 整理产物与交接包后再放行流转；支持下游/评审专家按 `<peer_reject>` 写明原因自动打回上游返工，超限自动熔断交给人工仲裁。
5. **资产双归属与永久留档**：每个专家的最终产物（含 AI 原版 `.raw.md` 与人工调优定稿 `.md`）永久落库 `specialist_artifacts`（FTS5 可检索），按 `moduleKey` 对接任同一模块的新专家透明开放学习。
6. **纠偏三段式受控进化**：任何人工纠错/调优/打回均先进入收件箱 → 总结为 `draft` 草案（**严禁自动注入**）→ 由用户显式决定是否注入 L1（`soft`）或晋升 L3 硬门禁。

## 快速启动与验证

```powershell
# 在项目根目录执行
pnpm typecheck && pnpm test && pnpm build
pnpm start   # 访问 http://127.0.0.1:4310
```
