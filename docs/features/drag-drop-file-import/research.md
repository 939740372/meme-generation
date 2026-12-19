# 窗口拖拽导入文件 — 需求调研

状态：`ready-to-merge`

## 1. 问题背景

当前 Meme Studio 仅支持通过顶栏或空画布的“导入文件”按钮打开系统文件选择框导入媒体，用户直接从访达（macOS Finder）或资源管理器（Windows Explorer）把视频、图片或 GIF/WebP 拖入应用窗口时没有任何响应。

## 2. 已确认事实

1. **Tauri 2 原生拖拽机制**：
   - 本仓库使用 `@tauri-apps/api` `2.11.1` 与 Tauri 2，`tauri.conf.json` 默认 `dragDropEnabled: true`。
   - 当 Tauri 原生拖拽启用时，系统拖拽不会向 HTML5 `drop` 事件暴露完整本地路径，而应通过 `@tauri-apps/api/webview` 的 `getCurrentWebview().onDragDropEvent(handler)` 接收操作系统绝对路径。
   - `onDragDropEvent` 统一转发 4 类事件：`enter`（含 `paths` 与 `position`）、`over`、`drop`（含 `paths`）、`leave`。
2. **权限配置**：
   - `src-tauri/capabilities/default.json` 已包含 `core:default`，涵盖 `core:event:default` 与 `core:webview:default`，无需新增高危权限。
3. **导入管线复用**：
   - `src/state/workspace.ts` 已有完整的媒体探测、默认参数应用、预览设置及“视频→剪辑模式 / 图片与动图→逐帧模式”路由逻辑，可直接抽成 `openMediaPath(selected)` 供文件选择框与拖放事件共用。

## 3. 决策与理由

- **使用 Tauri 原生 `onDragDropEvent`**：跨 macOS / Windows 稳定获取真实磁盘路径，直接对接 Rust `media_probe` 与 FFmpeg，无需通过浏览器 `FileReader` 拷贝大视频内存。
- **拖拽态即时校验与反馈**：在 `enter` 阶段即根据 `paths` 判定是否包含受支持格式，通过全窗口无遮挡浮层明确提示“松开导入”或“不支持的格式”；在渲染/探测中拖入时保护当前任务不中断。
