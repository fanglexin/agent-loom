# Rust (Tauri) 桌面套壳演进规划

> **背景记录**：当前纯浏览器 Web 形态下，调用本机 PowerShell 弹窗存在启动慢、样式老旧、前台焦点不稳定等问题；且定时任务依赖终端进程常驻。后续计划引入 **Rust（Tauri v2）桌面套壳**，一次性根治本机交互体验与后台常驻问题。

---

## 一、引入 Rust (Tauri) 桌面壳解决的 4 大核心痛点

| 痛点（当前 Web 形态） | Rust / Tauri 套壳后的原生能力 | 业务收益 |
| --- | --- | --- |
| **1. 本机目录选择慢 / 体验差 / 焦点不稳** | `tauri-plugin-dialog`（直接调用操作系统原生现代资源管理器 `IFileOpenDialog`） | 毫秒级弹出、现代资源管理器体验、100% 拿到精确绝对路径，彻底下线服务端 `/api/fs/pick-directory` PowerShell 脚本 |
| **2. 定时任务依赖终端窗口存活** | 系统托盘常驻（`TrayIcon`）+ 可选开机自启（`tauri-plugin-autostart`） | 关闭主窗口后最小化到托盘，每天/每周定时巡检与前置起草稳定触发 |
| **3. 关键节点等待把关容易错过** | 系统原生桌面通知（`tauri-plugin-notification`） | 专家完成关键节点、请求补充外部资源或互审打回达上限时，系统右下角主动弹出通知，点击直达对应流程卡片 |
| **4. 产物目录与文件打开不便** | `tauri-plugin-opener` | 在产物审阅区或归档列表一键「在资源管理器中打开」或直接用 VS Code / Cursor 打开目标仓库 |

---

## 二、平滑迁移架构（零推倒重写现有 Vue 3 + Node 代码）

采用 **渐进式双阶段方案**，完全复用现有 `src/` 前端与 SQLite 永久数据（`data/db/guild.db` + `data/archives/`）：

### 阶段 A：轻量 Tauri 壳 + 现有 Node Sidecar（✅ 已落地）
1. 已在 `d:\edgeros\agent-guild\src-tauri\` 初始化 Tauri v2 工程（`tauri = "2"` + `tauri-plugin-dialog = "2"`），配置 `capabilities/default.json` 授权 `dialog:allow-open`，直接加载 `dist/` 静态资源；
2. 已在前端抽离统一薄适配层 [nativeBridge.ts](../src/utils/nativeBridge.ts)：
   - 检测 `window.__TAURI_INTERNALS__`：
     - **Tauri 桌面模式**：`pickDirectoryNativeBridge()` 直接调用 Rust `tauri-plugin-dialog` `open({ directory: true })`，毫秒级弹出系统原生现代资源管理器，并自动同步写入 `/api/fs/recent`；所有 `/api/*` 与 `/api/events` 自动路由至 `http://127.0.0.1:4310`；
     - **浏览器调试模式**：自动回退到 HTTP `/api/fs/pick-directory`（Python `tkinter.filedialog` + 支持取消防卡死）；
3. Rust 主进程（[lib.rs](../src-tauri/src/lib.rs)）启动时自动探测 `127.0.0.1:4310`，若未运行则静默拉起本地 Node Runner，并在窗口退出时自动清理子进程树。
4. 启动命令：
   - 开发热更新桌面端：`pnpm desktop:dev`
   - 打包桌面端：`pnpm desktop:build`
   - 直接运行编译好的桌面端：`src-tauri/target/debug/agent-guild-studio.exe`（或 release 产物）

### 阶段 B（可选深度原生化）：Rust 逐步接管进程托管与 SQLite
- 若后续有单文件分发、零 Node 依赖诉求，可逐步用 Rust (`rusqlite` + `tokio::process` + `axum`) 替代 Node Runner，底层 SQLite Schema（`guild.db`）与 `data/archives/` 目录结构 **100% 保持不变**，用户历史业务数据零迁移成本。

---

## 三、当前过渡期备注

- 现有 [DirectoryPicker.tsx](../src/components/common/DirectoryPicker.tsx) 已保持最小接口契约（仅依赖 `pickDirectoryNative` 返回 `{ cancelled, path }`），后续切换 Tauri 时只需替换这一处调用即可，业务页面零改动。
- 如过渡期内需要立刻改善 Windows 选目录速度与弹窗稳定性，可临时将 [fsService.ts](../server/domains/fsService.ts) 的 PowerShell `FolderBrowserDialog` 替换为本地 `python` (`tkinter.filedialog.askdirectory`，毫秒级弹出 Windows 11 现代资源管理器目录框)。
