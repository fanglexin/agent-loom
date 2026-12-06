# RFC-001：多方向、多模块强隔离与三平面混合存储架构

- 状态：**已记录（待后续排期实施）**
- 记录日期：2026-12-04
- 适用项目：`d:\edgeros\agent-guild`

---

## 1. 背景与现行单文件 JSON 存储的局限

当前 V1 版本采用扁平 JSON 文件存储（`specialists/registry.json`、`workflows/workflows.json`、`memory/lessons.json`、`memory/hard-gates.json`），适合单人快速验证，但在**跨行业方向、跨项目、跨子模块长期演进**时会遇到三个结构性瓶颈：

1. **跨方向上下文串味与硬门禁误报**：前端（Vue/CSS/HTML）的经验、大厂标杆和 L3 硬门禁会混入后端（Go/Python/DB）或其他独立项目。
2. **声明式配置与高频运行态混写**：专家人设与面试历史/命中次数同文件写入，并行专家或双引擎 PK 同时落盘存在后写覆盖风险，且 Git diff 混杂运行态噪声。
3. **检索与进化上限**：纯 JSON 全表扫描难以按「作用域 + 标签 + 复发权重 + 全文/语义相关性」做精准 Top-K 召回与衰减治理。

---

## 2. 核心设计：四级作用域隔离模型（`scope_uri`）

所有资产（专家配置覆写、大厂标杆、DAG 流程、自主学习经验、L3 硬门禁、运行产物）统一按四级树状作用域隔离：

```text
L0  global                                 ← 全行业通用铁律（安全底线、首席面试官、协作习惯）
 │
 ├── L1  domain:<direction>                ← 按行业/技术方向隔离（横向物理不可见）
 │     ├── domain:frontend-web             ← Web 前端（AntD/Arco/Figma/Linear 标杆、CSS/UI 门禁）
 │     ├── domain:backend-distributed      ← 后端高并发（DB/缓存/一致性、后端门禁）
 │     ├── domain:ai-workflow              ← AI/Agent 编排（Dify/Coze/Eval 标杆）
 │     └── domain:product-ops              ← 产品与增长方向
 │
 ├── L2  workspace:<project>               ← 按具体项目隔离（绑定 1~N 个 domain）
 │     ├── workspace:aco-hub               ← 专属 AGENTS.md / .harness / 禁 barrel / 禁 .vue
 │     │     ├── L3  module:aco-hub/code   ← 模块级专属坑位（如 Monaco/Diff）
 │     │     └── L3  module:aco-hub/pipe   ← 模块级专属约束
 │     └── workspace:agent-guild
```

### 读写与晋升三条铁律
1. **向下继承读取**：执行某模块任务时，只读取 `module → workspace → domain → global` 单条继承链，底层可精准覆盖上层默认。
2. **横向物理隔离**：不同 `domain` / 不同 `workspace` 之间数据物理不可见，绝不串味。
3. **双轴显式晋升**：
   - **范围轴（Scope Promotion）**：默认就地写入当前 `module`；验证跨模块/跨项目通用后才显式晋升 `module → workspace → domain → global`。
   - **形态轴（Tier Promotion）**：`L1 软记忆 → L3 确定性机器硬门禁 → L4 老化归档`。

---

## 3. 核心设计：三平面混合存储引擎

按读写特征将存储拆为三个职责清晰的平面：

| 平面 | 底层引擎 | 存放内容 | 核心优势 |
| --- | --- | --- | --- |
| **Control Plane（声明式资产）** | 按作用域+专家拆分的纯文本目录（`profile.json` + 独立 `prompt.md` + `cases/*.md` + `*.dag.json`） | 专家人设/放权与禁区/标杆策略、DAG 拓扑、L3 硬门禁声明、项目绑定 | 人类易读、Git Diff 极干净、可 PR 评审与一键打包分享方向专家包 |
| **Data & Index Plane（运行态与检索）** | **SQLite（WAL 模式 + 外键 + FTS5 全文索引）**（`node:sqlite` 或 `better-sqlite3`，零外部进程） | 面试记录与 PK 历史、首席面试官评语、经验库索引与复发/拦截统计、DAG 运行实例、人工把关审批审计链 | ACID 事务彻底消除并发覆写；毫秒级 `scope_uri` + FTS5 Top-K 召回；未来可平滑扩展 `sqlite-vec` 语义检索 |
| **Blob Plane（不可变证据仓）** | 按 `<workspace>/<module>/<run-id>/` 分桶目录 + `manifest.json`（SHA-256 指纹） | 调研报告、冻结规格、Codex/OCR 原始输出、Playwright 截图、交付报告 | 大文件/二进制不撑爆 DB、不污染 Git、带哈希防篡改与 TTL 清理 |

---

## 4. 目标物理目录结构

```text
d:\edgeros\agent-guild\
└── data/
    ├── catalog/                             # [Control Plane · 入 Git]
    │   ├── global/
    │   │   ├── specialists/chief-interviewer/{profile.json,prompt.md,cases/*.md}
    │   │   └── hard-gates/*.json
    │   ├── domains/
    │   │   ├── frontend-web/{benchmarks.md,specialists/,workflows/,hard-gates/}
    │   │   ├── backend-distributed/{benchmarks.md,specialists/,workflows/,hard-gates/}
    │   │   └── product-research/{benchmarks.md,specialists/,workflows/}
    │   └── workspaces/
    │       └── aco-hub/
    │           ├── workspace.json           # 绑定本地路径 + 挂载 domains
    │           ├── hard-gates/*.json
    │           └── modules/{apps-code/,apps-pipeline/}
    ├── runtime/                             # [Data Plane · gitignore]
    │   ├── guild.db                         # SQLite WAL + FTS5
    │   └── backups/
    └── vault/                               # [Blob Plane · gitignore]
        └── <workspace>/<module>/<run-id>/{manifest.json,*.md,*.json,screenshots/}
```

---

## 5. 后续实施时的配套前端与迁移计划

1. **Studio 顶栏新增「作用域切换器」**：支持在 `Global` / `Domain` / `Workspace` / `Module` 间一键切换，画布、专家上任状态（按方向持证上岗）、硬门禁与经验库自动按继承链过滤。
2. **进化库支持「范围晋升按钮」**：一键将模块经验晋升到项目/方向/全局。
3. **无损迁移脚本**：将当前 V1 的 `specialists/registry.json`、`workflows/workflows.json`、`memory/lessons.json`、`memory/hard-gates.json` 按所属方向自动拆分导入 `data/catalog/` 与 `data/runtime/guild.db`。
4. **安全红线**：凭据仅通过环境变量 / `.env.local` 注入，绝不落盘到三平面中的任何一层。
5. **与 `aco-hub/.harness` 双向桥接**：`workspaces/aco-hub` 预留同步 `.harness/experience/` 的适配器，避免两头重复维护。
