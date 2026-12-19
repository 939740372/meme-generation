# 窗口拖拽导入文件 — 设计文档

状态：`ready-to-merge`

## 1. 模块边界

- `src/lib/desktop.ts`：
  - 新增 `ALL_MEDIA_EXTENSIONS` 与 `isSupportedMediaPath(path: string): boolean`（大小写不敏感，兼容 `/` 与 `\`）。
  - 新增 `FileDropEvent` 类型和 `listenForFileDrop(handler)`，封装 `getCurrentWebview().onDragDropEvent(...)`，非桌面运行时返回空清理函数。
- `src/state/workspace.ts`：
  - 从 `chooseFile()` 抽取共享的 `openMediaPath(selected: string)`，统一处理重置帧编辑器、探测媒体、应用默认参数、设置预览与模式路由。
  - 导出响应式拖拽状态 `isFileDragActive`、`isFileDragSupported`。
  - 导出 `handleDroppedPaths(paths: string[])` 与 `connectFileDropEvents()`。
- `src/App.vue`：
  - 在 `onMounted` 中调用 `connectFileDropEvents()`，在 `onBeforeUnmount` 中注销监听。
  - 渲染 `pointer-events: none` 的全窗口拖拽浮层（遵循 `tokens.css` 令牌）。
- `src/components/stage/PreviewStage.vue`：
  - 空画布说明文案补充“支持点击或直接拖入视频、图片与动图”。

## 2. 错误与边界处理

- 拖入空路径列表：静默忽略。
- 拖入不支持的文件或目录：弹出错误 Toast，保留当前 `media`、时间轴与逐帧修改。
- 忙碌态拖入：弹出 info Toast，不干扰进行中的探测或导出任务。
- `media_probe` 失败（如伪造后缀的损坏文件）：由 `openMediaPath` 统一捕获并展示可读错误。
