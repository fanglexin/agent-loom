# 个人微信 1v1 私聊接入与机器人产品形态升级方案

> 版本：v1.1 · 状态：待确认实现 · 协议基础：腾讯官方 iLink Bot 协议（`https://ilinkai.weixin.qq.com`）

---

## 1. 产品形态调整（群聊 + 1v1 私聊双形态兼容）

现有的机器人模块以「群聊（`@点名` + `自由讨论`）」为中心设计。接入**个人微信 1v1 私聊**后，产品形态仅需做**轻量聚焦微调**，即可同时兼顾「团队群聊」与「个人随身工作台」两种场景：

| 维度 | 群聊形态（飞书群 / 企微群） | 1v1 私聊形态（个人微信 / 飞书私聊 / 企微私聊） |
| :--- | :--- | :--- |
| **接入方式** | 填写凭证（`App ID` / `Bot ID` + `Secret`） | 个人微信支持 **手机扫码登录（QR Code）**，零开发者后台配置 |
| **默认路由** | `@角色名` 精准点名 + 引用回复续聊 | **粘性角色模式**：选定默认角色后，直接发消息连续对话，无需 `@` |
| **切角交互** | 群内 `@其他角色` 或点击卡片按钮 | 发送 `/roles` 查看角色，发送 **`/use <角色名>`** 一键切换当前对话专家 |
| **讨论模式** | 群内开启后全员免 `@` 接力发言 | 升级为 **「专家会诊」**：发送 `/discuss <话题>`，多名专家依次给出观点并汇总，支持 `/stop` 急停 |
| **等待反馈** | 飞书：`🤔` 表情回应 → `✅` 完成 | 个人微信：调用 `sendtyping` 同步 **「对方正在输入…」** 状态，零气泡刷屏 |
| **UI 配置项** | 展示：模式切换、群角色池、轮次上限、管理员白名单 | **精简隐藏**群轮次与管理员白名单，突出 **「当前粘性角色」** 与常用指令提示 |

---

## 2. 技术方案：个人微信 iLink Bot 适配器

### 2.1 协议概览（免公网 IP，纯 HTTPS 长轮询）
- **基础域名**：`https://ilinkai.weixin.qq.com`
- **鉴权 Header**：
  - `AuthorizationType: ilink_bot_token`
  - `Authorization: Bearer <bot_token>`
  - `X-WECHAT-UIN: <base64(random uint32)>`

### 2.2 扫码登录流程
1. 前端选择「个人微信（1v1 私聊 · 扫码接入）」，调用后端 `POST /api/bots/weixin/qrcode`。
2. 后端请求 `GET /ilink/bot/get_bot_qrcode?bot_type=3`，返回 `qrcode` 与二维码内容（`qrcode_img_content`）。
3. 前端弹窗直接渲染二维码（本地生成 SVG/Canvas 二维码，不依赖外部图片外链），并每 `2s` 轮询 `GET /api/bots/weixin/qrcode-status?qrcode=xxx`（对应官方 `GET /ilink/bot/get_qrcode_status`）。
4. 状态流转：`wait`（等待扫码）→ `scaned`（已扫码待确认）→ `confirmed`（已确认，返回 `bot_token`、`ilink_bot_id`、`ilink_user_id`）。
5. 登录确认后，后端自动保存 `platform: 'weixin'` 的渠道记录（`appId = ilink_bot_id`，`appSecret = bot_token`）并立即启动长轮询上线。

### 2.3 消息收发与“正在输入”等待反馈
1. **单实例长轮询（`getupdates`）**：
   - `WeixinIlinkAdapter` 在 `connect()` 后启动后台 `POST /ilink/bot/getupdates` 循环（严格保证同一渠道仅有一个活跃轮询实例，避免独占锁冲突）。
   - 解析入站消息（文本、语音转写文本等），并缓存该用户的最新 `context_token`。
2. **即时等待反馈（`sendtyping`）**：
   - 收到消息后立即调用 `POST /ilink/bot/sendtyping`，让用户手机微信顶部实时显示 **「对方正在输入…」**。
3. **回发结果（`sendmessage`）**：
   - 专家推理完成后，调用 `POST /ilink/bot/sendmessage`（携带缓存的 `context_token`），将格式化后的专家回答推回给用户。

---

## 3. 详细改动清单

| 层级 | 文件 | 改动内容 |
| :--- | :--- | :--- |
| **共享类型** | [shared/types.ts](../shared/types.ts) | `BotPlatform` 扩展为 `'feishu' \| 'wecom' \| 'weixin'` |
| **微信适配器** | `server/channels/weixinAdapter.ts` | 新增 `WeixinIlinkAdapter`（扫码接口封装、`getupdates` 长轮询、`sendtyping`、`sendmessage`） |
| **核心调度** | [server/domains/botService.ts](../server/domains/botService.ts) | 1. 适配 `'weixin'` 渠道创建与连接；<br>2. 新增 1v1 指令 `/use <角色名>` 切换粘性角色；<br>3. 支持 1v1 场景下 `/discuss <话题>` 触发一次多专家会诊 |
| **HTTP 路由** | [server/http/routes/botRoutes.ts](../server/http/routes/botRoutes.ts) | 新增 `POST /api/bots/weixin/qrcode` 与 `GET /api/bots/weixin/qrcode-status` |
| **前端界面** | [src/api/botsApi.ts](../src/api/botsApi.ts)<br>[src/views/BotsView.tsx](../src/views/BotsView.tsx) | 1. Tab「群聊与角色」更名为「会话与角色」，区分 `群聊` / `1v1 私聊` 标签；<br>2. 「接入机器人」弹窗支持「个人微信（扫码登录）」及二维码实时轮询态；<br>3. 1v1 会话配置弹窗精简为粘性角色与安全工作区配置 |
| **自动化测试** | [tests/botService.test.ts](../tests/botService.test.ts) | 补充 `weixin` 渠道、1v1 `/use <角色>` 切角、1v1 `/discuss <话题>` 会诊单元测试 |

---

## 4. 验收标准

1. 点击「接入机器人 → 个人微信（1v1 扫码）」可正常拉取并渲染登录二维码，扫码确认后自动保存并上线。
2. 1v1 私聊中支持直接连续提问（走粘性默认角色）、发送 `/use <角色>` 切换专家、发送 `/discuss <话题>` 进行多专家会诊。
3. 「会话与角色」页面能清晰区分 `群聊` 与 `1v1 私聊`，配置表单按会话类型展示对应字段。
4. `pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm build:server` 全部通过。
