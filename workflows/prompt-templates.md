# Agent Guild Prompt 模板与建角流程总览

本文档汇总了 `agent-guild` 中「基于 AGY 一句话快速新建专家角色」的端到端执行流程，以及全仓库所有 AI Prompt 模板、公共协议注入片段与本地兜底模板的完整清单，便于后续统一审阅、治理与优化。

---

## 一、基于 AGY 一句话快速新建专家角色流程

### 1. 端到端流程图

```mermaid
flowchart TD
  A["RoleLibraryView 点击「AGY 一句话新建角色」"] --> B["QuickGenerateRoleModal 输入一句话需求 (>=3字)"]
  B --> C{"点击按钮"}
  C -- "秒速模板生成 (dryRun=true)" --> F["buildFallbackRoleDraft 本地规则模板"]
  C -- "AGY 智能生成 (dryRun=false)" --> D["POST /api/specialists/generate -> generateRoleDraftWithAgy"]
  D --> E["discoverInstalledSkills() 取前 35 个 Skill 拼入 Prompt"]
  E --> G["AntigravityAdapter 执行 agy --output-format stream-json --effort medium --mode plan --print"]
  G --> H{"extractJsonObject 解析成功且含 name?"}
  H -- "是" --> I["白名单过滤 boundSkills + 缺失字段用 fallback 补齐"]
  H -- "否 / 超时(90s) / 异常" --> F
  F --> J["前端 4 块预览与微调 (不含引擎选择)"]
  I --> J
  J --> K["点击确认创建 -> POST /api/specialists (engineConfigured=false, hireStatus=candidate)"]
  K --> L["自动打开完整编辑抽屉，引导绑定引擎并进入面试"]
```

### 2. 关键链路文件

- 前端入口：`src/views/RoleLibraryView.tsx`（`openQuickCreate` / `handleQuickCreated`）
- 前端弹窗：`src/components/role/QuickGenerateRoleModal.tsx`
- 前端 API：`src/api/specialistsApi.ts`（`generateWithAgy`）
- 后端路由：`server/http/routes/specialistRoutes.ts`（`POST /api/specialists/generate`）
- 后端服务：`server/domains/roleGeneratorService.ts`（`generateRoleDraftWithAgy` / `buildFallbackRoleDraft`）
- 引擎适配：`server/engines/antigravityAdapter.ts`（`AntigravityAdapter.execute`）
- 落库服务：`server/domains/specialistService.ts`（`recruitNewSpecialist`）

### 3. 发给 AGY 的完整 Prompt 原文

定义位置：`server/domains/roleGeneratorService.ts`（第 138–172 行，各段以 `\n\n` 连接）

```text
你是 Agent Guild 角色架构师。请根据用户的一句话描述，为其简化优化并生成一个「引擎无关、开箱即规范」的标准专家角色档案。

用户一句话需求：${idea}

本机已安装的 Skills 目录（只能从以下精确名称中挑选 0-4 个真正相关的，不要编造）：
- <skillName>: <description前90字符>
...（最多 35 条，无则为「（无）」）

核心要求：

1. 角色必须遵守「能自己做绝不烦用户」铁律，仅缺少外部硬资源（设计稿、环境 URL、账号、核心业务二选一）时才通过 <resource_request> 向用户提问；

2. 必须定义清晰的双受众 outputContract（userGoal 给用户看 + nextSpecialistGoal 给下一位专家接力 + requiredSections + qualityChecklist）；

3. 不绑定任何底层引擎（引擎留给用户建完角色后再选并面试）。

严格输出单个 JSON 对象（不要任何多余说明文字）：

{"personaName":"中文拟人化花名·简称（如：许川 · 性能专家）","name":"岗位中文名","roleTitle":"English Role Title","tagline":"一句话定位","specialtyTags":["专长1","专长2","专长3"],"boundSkills":["精确匹配的本地skill名"],"allowedCapabilities":["允许能力1","允许能力2"],"forbiddenCapabilities":["禁区1","禁区2"],"benchmarkPolicy":"行业大厂标杆策略","outputContract":{"audience":"both","userGoal":"给用户交付的目标结果","nextSpecialistGoal":"给下一位专家交接的标准上下文","requiredSections":["章节1","章节2","章节3","下游专家交接包"],"qualityChecklist":["红线1","红线2"]},"resourceHints":[{"key":"resource_key","label":"资源名称","type":"url","whenNeeded":"何时才允许提问"}],"systemPrompt":"精炼、强约束的专家 System Prompt","interviewCaseTitle":"首轮大厂陷阱面试题标题","interviewCasePrompt":"完整大厂实战陷阱面试题","interviewRubric":["评分红线1","评分红线2","评分红线3"]}
```

### 4. 实现注意点

1. **静默兜底**：AGY 超时（90s）、未安装 `agy`、或输出非法 JSON 时，后端不会报错，而是静默返回 `fallback`（`usedFallback: true`），错误细节被吞掉。
2. **`--mode plan` 工具调用开销**：`sandbox: 'read-only'` 会转为 `agy --mode plan`，且 Prompt 未明确禁止读仓库，AGY 有概率先检索工作区文件，增加超时风险。
3. **Skills 截断上限**：仅将 `skills.slice(0, 35)` 拼入 Prompt，超过 35 个本地 Skill 时排在后面的不会被推荐。
4. **预览字段覆盖**：预览弹窗仅展示部分字段（花名、岗位名、一句话定位、`outputContract`、`resourceHints`、`boundSkills`、`systemPrompt`），其余字段会一并保存，可在创建后自动弹出的编辑抽屉中再修改。

---

## 二、全仓库 Prompt 与模板汇总表

### 1. 直接发给大模型 / 引擎的业务 Prompt 模板

| 所属模块 | 模板名称 / 用途 | 代码位置 | 调用引擎 | 输出格式要求 | 是否有兜底模板 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **角色创建** | AGY 一句话快速建角 Prompt | `server/domains/roleGeneratorService.ts` (L138-L172) | 固定 `antigravity`（`read-only` / 90s） | 严格单个 JSON（含花名、契约、Skills、System Prompt、面试题） | 有（`buildFallbackRoleDraft`，L23-L108） |
| **面试孵化** | 面试融合 / 下一代专家 Prompt 架构师 | `server/domains/synthesisService.ts` (L116-L138) | 固定 `antigravity`（`read-only` / 120s） | 严格单个 JSON（含重写后的 `nextSystemPrompt`、经验草案等） | 有（`fallbackNextPrompt`，L66-L103） |
| **工作流定稿** | 产物人工批注精炼定稿 Prompt | `server/domains/workflowService.ts` (L310-L315) | 固定 `antigravity`（`effort: low` / 90s） | `<answer>...</answer>` + `<handoff>...</handoff>` | 有（`dryRun` 或无批注时直接拼接文本，L301-L308） |
| **工作流执行** | DAG 节点专家任务 `taskPrompt` | `server/domains/workflowService.ts` (L562-L572) | 节点绑定专家的引擎 | 正文 + `<handoff>`（可触发 `<resource_request>` / `<peer_reject>`） | 仅 `dry_run` 演练模式有模拟输出 |
| **单专家咨询** | 多轮单聊咨询 `taskPrompt` | `server/domains/consultService.ts` (L113-L117) | 当前专家的引擎 | 直接交付正文 + `<handoff>`（缺硬资源时 `<resource_request>`） | 仅 `dryRun` 有模拟输出（L132-L141） |
| **首席面试官** | 自动生成大厂实战陷阱面试题 | `server/domains/interviewService.ts` (L400-L406) | `chief-interviewer` 的引擎（90s） | 严格单个 JSON（`title` / `prompt` / `rubric`） | 有（L387-L398） |
| **首席面试官** | 候选人面试作答毒舌初评 | `server/domains/interviewService.ts` (L507-L515) | `chief-interviewer` 的引擎（100s） | 严格单个 JSON（`suggestedScore` / `recommendation` / `flaws` 等） | 有（基于关键词的规则打分，L472-L505） |

### 2. 公共 Prompt 组装层与协议注入片段

| 模板名称 | 代码位置 | 作用说明 | 适用范围 |
| :--- | :--- | :--- | :--- |
| **专家统一 Prompt 组装器**（`composeSpecialistPrompt`） | `server/domains/promptBuilder.ts` (L13-L100) | 按固定顺序拼接：身份与 `systemPrompt` → 专长 → 标杆策略 → 双受众 `outputContract` → `resourceHints` → 允许/禁止能力 → Skills → 历史经验 → 同模块历史产物 → 执行协议 → 本次任务 | 工作流、咨询、面试、首席面试官 |
| **统一执行与交付协议**（`buildExecutionProtocolInstructions`） | `server/engines/protocolParser.ts` (L140-L172) | 注入「自主优先铁律」、`<resource_request>` JSON 协议、`<handoff>` 交接协议，以及可选的 `<peer_reject>` 打回协议 | 默认注入所有 `composeSpecialistPrompt` 调用 |
| **已绑定 Skills 注入块**（`loadBoundSkillsPromptBlock`） | `server/domains/skillsCatalog.ts` (L80-L105) | 读取绑定 Skill 的 `SKILL.md` 正文（单个截断 2600 字符），包在 `## 已绑定的专属 Skills（执行时必须遵循）` 中 | 角色绑定了 `boundSkills` 时自动注入 |
| **面试透明化思考协议**（`THINKING_PROTOCOL_INSTRUCTION`） | `server/domains/interviewService.ts` (L29-L34) | 强制要求候选专家按 `<thinking>` + `<answer>` 分块输出，便于审阅推理链 | 仅专家面试与 PK（`runSpecialistInterview`） |

### 3. 角色默认模板与自动追加指令（不调大模型）

| 模板名称 | 代码位置 | 触发时机 | 内容概要 |
| :--- | :--- | :--- | :--- |
| **快速建角兜底模板**（`buildFallbackRoleDraft`） | `server/domains/roleGeneratorService.ts` (L23-L108) | 点击「秒速模板生成」或 AGY 生成失败/超时回退 | 正则抽取岗位名、随机拼花名、关键词匹配本地 Skills，填充默认 `systemPrompt`、`outputContract`、`resourceHints` 和首轮面试题 |
| **手动建角默认模板**（`recruitNewSpecialist`） | `server/domains/specialistService.ts` (L58-L116) | 手动新建角色时若未填 `systemPrompt` / `benchmarkPolicy` / 面试题等字段 | 补齐默认大厂标杆策略、默认 `systemPrompt`、允许/禁止能力及默认首轮大厂陷阱面试题 |
| **面试淘汰升级追加指令**（`upgradeClause`） | `server/domains/interviewService.ts` (L303-L320) | 面试裁决选择「淘汰并升级 (`reject_and_upgrade`)」 | 直接向原 `systemPrompt` 末尾拼接 `[vN 面试淘汰升级强化指令] ...` |
| **内置角色默认产出契约**（`buildDefaultOutputContract`） | `server/storage/sqliteRepository.ts` (L70-L100) | 初始化或缺少 `outputContract` 时 | 为 `chief-interviewer` / `researcher` / `architect` / `codex-redteam` 等内置角色提供预设双受众契约 |
| **内置专家静态档案** | `specialists/registry.json` | 系统初始化导入 | 预置专家的完整 `systemPrompt`、`benchmarkPolicy` 与初始 `interviewCases` |
