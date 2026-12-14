# AgentLoom 飞书机器人模块方案与接入实现指南

> 版本：v1.0 · 状态：待实施 · 首期范围：聚焦 **飞书（Feishu/Lark）长连接单通道**，覆盖 PC 端与手机客户端全场景，底层保留扩展抽象以备后续拓展其他 IM 渠道。

---

## 1. 背景与核心设计原则

AgentLoom是本地优先的多智能体工作台（Node.js Runner 监听 `127.0.0.1:4310`，搭配 Vue 3 / Tauri 2 桌面端）。为了让用户在**无需购买云服务器、无需配置域名与内网穿透**的前提下，随时随地（包括外出使用**飞书手机客户端**）调用本地专家团队，本方案确立以下原则：

1. **免公网极速接入**：采用飞书官方 **WebSocket 长连接模式（`WSClient`）**，由本地 Runner 主动向外建连。用户只需填写 `App ID` 和 `App Secret` 即可一键上线。
2. **默认“单网关多角色”，兼容“一角一 Bot”**：
   - 默认只需在飞书创建 **1 个总机器人应用**（如 `AgentLoom`），在 AgentLoom 中将任意多个专家角色拉入同一群聊，通过 `@AgentLoom @角色名`、引用回复或手机端选角卡片路由，1 分钟即可用起来。
   - 架构上同时预留为单个角色绑定独立飞书 Bot 凭证的能力，满足高阶用户的原生 `@` 需求。
3. **零刷屏的等待反馈**：收到消息后 `< 300ms` 内对用户原消息贴 **`🤔`（思考中）表情回应**，正式结果生成后替换为 **`✅`（已完成）**，避免占位文本在群里刷屏。
4. **安全沙箱默认只读**：外部群聊触发的推理默认强制锁定 `read-only` 沙箱，仅管理员白名单可授权写操作或触发工作流。

---

## 2. 一级菜单与信息架构

在 [src/App.tsx](../src/App.tsx) 的侧边栏导航（`TabKey`）中新增一级菜单 **「机器人（Bots）」**，图标旁带绿/红状态点，实时指示当前飞书长连接是否在线。

页面内划分为 3 个子视图：

| 子视图 | 核心职责 |
| :--- | :--- |
| **渠道接入（Channels）** | 飞书 `App ID` / `App Secret` 配置、一键复制权限 JSON、长连接启停、连通性测试、在线状态与重连日志。 |
| **群聊与角色（Rooms）** | 自动发现的飞书群/单聊列表；绑定进入该群的专家角色池、默认主角色、对话模式（点名模式 / 自由讨论模式）、讨论轮次上限、绑定工作区（`cwd`）及安全白名单。 |
| **实时调度日志（Activity）** | 查看来自飞书的消息流水、路由命中的角色、等待耗时、报错详情，支持一键将优质回答送入「经验进化收件箱」。 |

---

## 3. 全场景使用设计（PC 端 + 手机端）

### 场景 A：首次配置与极速接入
1. 用户打开 AgentLoom「机器人 → 渠道接入」，点击「接入飞书」。
2. 弹窗内置 **3 步引导 + 一键复制权限 JSON**，用户在飞书开放平台建好应用后，只需粘贴 `App ID`、`App Secret`。
3. 点击「保存并连接」，本地 Runner 立即建立 `WSClient` 长连接，前端通过 `SseHub` 实时将状态灯更新为「已在线」。
4. 用户在飞书把机器人拉入任意群或直接私聊发第一句话，AgentLoom 自动将该会话登记到「群聊与角色」列表中。

### 场景 B：群聊 — 精准点名问答（`@角色` 模式，默认）
- **明确点名**：群里发送 `@AgentLoom @鲁班 这个接口怎么拆分？` 或 `@AgentLoom 鲁班：帮我评审下方案`（路由器按角色花名、角色名及群内别名自动匹配）。
- **引用回复续聊（手机端高频）**：长按/引用某位角色发出的卡片回复并继续提问，**无需再次输入角色名**，系统根据消息 `parent_id` / `root_id` 自动路由回原角色并继承上下文。
- **同时点名多个角色**：发送 `@AgentLoom @鲁班 @严衡 评审这个方案`，系统按点名顺序依次让多位角色分别作答。
- **仅 `@AgentLoom` 未指定角色**：可按群配置路由给「群默认主角色」，或弹出一个轻量选角卡片让用户点选。

### 场景 C：群聊 — 自由讨论模式（圆桌畅聊）
- **开启/切换**：在 AgentLoom 界面切换，或在飞书群发送 `/discuss`（或点击卡片按钮 `[🔥 转入自由讨论]`）。
- **调度机制（畅所欲言 + 防刷屏）**：
  - 群友抛出话题后（讨论模式下无需 `@` 即可触发），群内所有绑定角色基于上下文展开讨论。
  - **意愿静默机制**：每轮询问各角色是否需要补充、追问或反驳；无实质观点时角色内部输出 `[PASS]` 保持沉默，不强行水字数。
  - **人类随时插话**：讨论过程中只要群友发新消息，立即取消尚未发出的 AI 排队回复，将群友新指令注入上下文并开启新一轮讨论。
  - **可停可控**：群内发 `/stop`、`暂停` 或点击卡片上的 `[🛑 暂停讨论]` 立即中止后续发言；达到轮次上限（默认 8 轮，可自定义）时，由主持人角色发一条阶段总结卡片并附带 `[继续讨论 5 轮]` 按钮。

### 场景 D：单聊（P2P）与手机端远程遥控工作台
- **1v1 随身专家**：手机/电脑私聊机器人，默认启用「粘性角色」（选定角色后连续对话无需反复 `@`）。
- **手机端免打字交互**：
  - **机器人底部菜单**：利用飞书自定义菜单在手机输入框上方固定常用按钮（`🎭 点名角色`、`🔥 切换讨论模式`、`🛑 暂停讨论`、`📊 查看状态`）。
  - **交互式卡片按钮**：每条回复卡片底部附带单手可点按钮（`[继续追问]`、`[请其他角色评审]`、`[🛑 暂停]`）。
- **远程查状态与审批**：
  - 手机发 `/status` 查看本地总控看板排队与运行状态。
  - AgentLoom DAG 工作流走到人工把关节点时，可向管理员飞书私聊推送审校卡片，直接在手机上点击 **`[✅ 批准放行]`** 或回复修改意见打回重跑。

### 场景 E：手机端多模态输入与特殊消息
- **语音消息（`audio`）**：手机端发语音时，后端通过飞书接口拉取音频并转文字，转写结果附在回复开头或卡片摘要中，再按文本规则路由。
- **图片/文件（`image` / `file`）**：下载截图/文档后传给支持视觉或文件读取的引擎；若当前角色引擎不支持识图，友好提示并建议切换角色。
- **不支持类型**：表情包、合并转发等非支持消息静默忽略，不报错。

### 场景 F：安全边界与离线兜底
- **沙箱隔离**：飞书群聊默认强制使用 `read-only` 模式，禁止修改本地代码仓库；仅当群配置中绑定了 `cwd` 且发起者在管理员 `open_id` 白名单内时，才允许触发高权限操作。
- **桌面端保活**：Tauri 桌面端需支持关闭窗口最小化到系统托盘（System Tray）保活，避免电脑运行但窗口关闭导致手机端无法调用；PC 休眠或离线期间，飞书端无法响应属物理限制，恢复网络后 `WSClient` 自动重连。

---

## 4. 用户等待时间反馈设计

由于本地编程 Agent（Claude Code、Codex、Gemini CLI 等）单次推理通常耗时 10~90 秒，等待反馈必须做到**即时感知、零刷屏、长耗时有兜底**：

| 阶段 | 时间节点 | 飞书端表现 | 技术实现 |
| :--- | :--- | :--- | :--- |
| **1. 瞬时确认** | 收到消息 `< 300ms` | 立即对用户原消息贴上 **`🤔`（思考中）** 表情回应 | 调用 `client.im.v1.messageReaction.create`，`reaction_type: { emoji_type: 'THINKING' }`，保存返回的 `reaction_id` |
| **2. 排队/长耗时兜底（可选）** | 仅当排队或超过 `15s` 仍未完成时 | 发一条轻量引用回复：`🤔 [鲁班] 正在深度分析中，请稍候…`（或带 `[🛑 取消]` 按钮） | 避免正常 3~10 秒的快速问答产生多余消息气泡；仅慢任务给安抚提示，完成后可自动撤回该提示 |
| **3. 完成态** | 引擎输出完成 | 1. 发送角色格式化回复（Markdown / 交互卡片）<br>2. 撤回原消息的 `🤔`，贴上 **`✅`（`DONE`）** | `messageReaction.delete` + `messageReaction.create(DONE)` + `message.create`（`root_id` 关联原消息） |
| **4. 异常/取消态** | 超时、报错或被 `/stop` | 1. 撤回 `🤔`，贴上 **`⚠️`（`WARNING`）** 或 `❌`<br>2. 回复简短错误说明及 `[🔄 重试]` 按钮 | 绝不让用户对着一直不动的 `🤔` 干等 |

> **多角色自由讨论时的反馈**：A 角色发言发出后，若紧接着调度 B 角色思考，可将 `🤔` 贴在 A 角色刚发出的消息上（或当前最新人类消息上），让群成员直观看到“还有角色正在组织语言”，全部结束或暂停后统一撤回 `🤔`。

---

## 5. 飞书机器人接入与实现步骤

### 第一部分：飞书开放平台后台配置（用户操作指南）

> 以下步骤将做成图文引导内嵌在 AgentLoom「机器人 → 渠道接入」向导中：

1. **创建应用**：登录 [飞书开放平台](https://open.feishu.cn/app) → 点击「创建企业自建应用」→ 填写名称（如 `AgentLoom`）与图标。
2. **启用机器人能力**：左侧菜单进入「应用能力 → 机器人」→ 开启机器人能力。
3. **批量导入权限**（AgentLoom 页面提供一键复制以下 JSON，在飞书「权限管理 → 批量导入/导出权限」直接粘贴）：
   ```json
   {
     "scopes": {
       "tenant": [
         "im:message",
         "im:message.group_at_msg:readonly",
         "im:message.group_msg",
         "im:message.p2p_msg:readonly",
         "im:message:send_as_bot",
         "im:message.reactions:write_only",
         "im:message.reactions:read",
         "im:resource",
         "im:chat:readonly"
       ],
       "user": []
     }
   }
   ```
   > 说明：若仅用「点名模式」可不勾选 `im:message.group_msg`；若要开启「自由讨论模式」（接收群内未 `@` 的普通消息），则必须开通 `im:message.group_msg`。
4. **配置长连接与事件订阅**：
   - 进入「事件与回调 → 事件配置」→ 订阅方式选择 **「使用长连接接收事件」**（注意：需先在 AgentLoom 启动一次 `WSClient` 连接，飞书后台才能保存此选项）。
   - 添加事件：搜索并勾选 **「接收消息 `im.message.receive_v1`」**。
   - （可选，用于卡片按钮）在「回调配置」同样选择长连接模式，添加 **「卡片回传交互 `card.action.trigger`」**。
5. **配置手机端底部快捷菜单**（可选，提升手机端体验）：
   - 进入「应用能力 → 机器人 → 机器人菜单」，开启菜单并添加快捷指令按钮（如 `选择角色`、`自由讨论`、`暂停讨论`、`工作台状态`）。
6. **发布应用**：进入「版本管理与发布 → 创建版本」，设置可用范围（建议初期设为自己或试点团队）并提交发布/审核。
7. **获取凭证**：在「凭证与基础信息」复制 `App ID` 和 `App Secret`，填入 AgentLoom 即可。

---

### 第二部分：AgentLoom 后端实现步骤

#### Step 1：安装官方 SDK
在项目根目录安装飞书官方 Node.js SDK（支持内置 `WSClient` 与 `Client`）：
```powershell
pnpm add @larksuiteoapi/node-sdk
```

#### Step 2：新增数据表与类型定义
1. 在 `shared/types.ts` 新增机器人相关类型：`BotChannelConfig`、`BotRoomConfig`、`BotMessageRecord`、`BotRoomMode`（`'mention' | 'discuss'`）。
2. 在 `server/storage/sqliteRepository.ts` 初始化 3 张表：
   - `bot_channels`：`id, platform ('feishu'), name, app_id, app_secret_encrypted, enabled, status, last_error, created_at, updated_at`
   - `bot_rooms`：`id, channel_id, chat_id, chat_type ('group' | 'p2p'), title, mode ('mention' | 'discuss'), specialist_ids_json, default_specialist_id, max_discuss_rounds, target_repo, admin_open_ids_json, active, updated_at`
   - `bot_messages`：`id, room_id, platform_msg_id (UNIQUE，用于事件去重), root_id, parent_id, sender_type ('user' | 'specialist'), sender_id, specialist_id, content, created_at`

#### Step 3：实现飞书长连接适配器（`server/channels/feishuAdapter.ts`）
核心职责：
1. **建立长连接**：
   - 使用 `new Lark.Client({ appId, appSecret })` 用于发消息、贴表情、下载媒体资源。
   - 使用 `new Lark.WSClient({ appId, appSecret })` 启动长连接，并通过 `Lark.EventDispatcher` 注册 `im.message.receive_v1` 与 `card.action.trigger`。
2. **3 秒防重推与去重**：
   - `im.message.receive_v1` 回调中**不直接等待大模型执行完成**，而是：
     1. 检查 `platform_msg_id` 是否已在 `bot_messages` 存在（幂等去重）。
     2. 忽略机器人自身发出的消息，防止自激循环。
     3. 立即将事件推入异步处理队列并返回 `void`，确保在 3 秒内响应飞书网关。
3. **表情回应封装**：
   - `addReaction(messageId, 'THINKING')` → 返回 `reactionId`。
   - `replaceReaction(messageId, oldReactionId, 'DONE' | 'WARNING')`。
4. **卡片与消息发送封装**：
   - 发送带角色铭牌（头像/角色名/引擎标签）和交互按钮的飞书卡片；支持 `root_id` 回复串联话题。

#### Step 4：实现群聊路由与自由讨论调度器（`server/domains/botService.ts`）
1. **自动发现群聊**：收到未知 `chat_id` 的消息时，调用 `client.im.v1.chat.get` 拉取群名称并自动写入 `bot_rooms`。
2. **消息解析与路由**：
   - 解析飞书 `content`（清洗 `<at user_id="...">` 标签），识别指令（`/discuss`、`/stop`、`/status`、`/roles`）。
   - **点名模式**：按 `@角色名` / 别名 / 引用消息的 `parent_id` 对应 `specialistId` / 默认角色确定目标专家列表。
   - **自由讨论模式**：维护每个 `room_id` 的 `AbortController` 与当前讨论轮次计数。当人类发新消息时，触发当前排队的 `AbortController.abort()` 中断旧调度，插入新消息后按顺序/意愿调度群内角色（提示词中明确告知“若无需补充请只输出 `[PASS]`”）。
3. **复用现有引擎执行**：
   - 参照 [consultService.ts](../server/domains/consultService.ts) 的调用方式，通过 `composeSpecialistPrompt` 组装角色人设 + 群聊最近 N 条上下文 + L1/L2 经验，调用 `engines.execute(...)`（**强制 `sandbox: 'read-only'`**）。
4. **等待反馈生命周期联动**：
   - 任务入队前立即调用 `feishuAdapter.addReaction(msgId, 'THINKING')`。
   - 启动 `15s` 慢任务定时器（若 15s 未出结果且未被中止，发送轻量提示并在结束时撤回）。
   - 拿到结果后发送角色卡片，并将 `THINKING` 替换为 `DONE`（异常或取消替换为 `WARNING`）。

#### Step 5：暴露 HTTP API 与 SSE 实时状态（`server/http/routes/botRoutes.ts`）
- 在 `server/index.ts` 注册 `registerBotRoutes(router, ctx)`，并在启动时自动拉起已启用的飞书长连接通道。
- 提供接口：
  - `GET/POST/DELETE /api/bots/channels`（渠道管理与启停连接）
  - `GET/PATCH /api/bots/rooms`（群配置、绑定角色、切换模式、白名单）
  - `GET /api/bots/messages`（调度流水查询）
- 通过 `SseHub` 广播 `bot:channel_status`、`bot:room_updated`、`bot:message`，供前端实时刷新。

---

### 第三部分：AgentLoom 前端实现步骤

1. **增加一级导航（[src/App.tsx](../src/App.tsx)）**：
   - 在 `TabKey` 加入 `'bots'`，在左侧边栏添加「机器人」菜单项（使用 `lucide-vue-next` 的 `Bot` 图标），状态角标显示在线渠道数。
   - 在 `src/i18n/` 补充中英文文案。
2. **新增 API 客户端与状态管理（`src/api/bots.ts`）**：
   - 封装渠道、群聊、日志接口，订阅 SSE 实时更新连接状态和群消息流。
3. **开发机器人视图（`src/views/BotsView.tsx`）**：
   - **渠道接入卡片 + 向导弹窗**：提供飞书权限 JSON 一键复制按钮、AppID/Secret 输入框、连接状态实时指示器。
   - **群聊配置抽屉/面板**：多选专家角色入群、设置默认角色、切换「点名模式 / 自由讨论模式」、设置轮次上限与 `read-only` 目标仓库、配置管理员 `open_id` 白名单。
   - **调度日志面板**：展示外部消息记录，支持一键「送入经验收件箱」。
4. **桌面端后台保活（Tauri 2）**：
   - 在 `src-tauri` 完善系统托盘驻留，确保用户关闭主窗口后本地 Runner 仍继续维持飞书长连接，手机端可随时调用。

---

## 6. 首版验收清单

1. **极速接入**：在空白 AgentLoom 中按向导填写飞书凭证并连接，5 分钟内实现长连接绿灯上线。
2. **即时等待反馈**：在飞书群发消息后 `< 300ms` 出现 `🤔` 表情回应；回答发出后 `🤔` 自动变为 `✅`；无多余刷屏消息。
3. **手机端可用性**：使用飞书手机端在外部网络（4G/5G）下：
   - 在群内 `@` 角色、引用卡片追问、点击底部菜单/卡片按钮均正常响应；
   - 发送手机语音消息可转写并获得角色回答。
4. **自由讨论可控性**：开启自由讨论后，多角色能围绕话题接力补充且支持 `[PASS]` 静默；人类插话或发送 `/stop` 后立即中断旧排队；达到轮次上限自动收尾不死循环。
5. **安全边界**：群聊内非白名单成员尝试要求修改本地代码或执行命令时，被 `read-only` 沙箱拦截，本地文件零改动。
