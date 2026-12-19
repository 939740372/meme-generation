# 窗口拖拽导入文件 — 细化 TODO

状态：`ready-to-merge`

- [x] 在 `src/lib/desktop.ts` 封装 Tauri `onDragDropEvent` 监听与媒体扩展名判定函数，完成条件是支持 macOS/Windows 路径且非桌面端安全降级
- [x] 在 `src/state/workspace.ts` 抽取 `openMediaPath` 并实现 `handleDroppedPaths` 与 `connectFileDropEvents`，完成条件是视频进剪辑模式、图片/动图进逐帧模式、非法文件与忙碌态有保护
- [x] 在 `src/App.vue` 与 `PreviewStage.vue` 接入监听、渲染全窗口拖拽浮层并更新空画布文案，完成条件是拖入/离开/松开状态切换清晰且卸载时清理监听
- [x] 在 `tests/fileImport.test.ts` 补充拖拽导入单元测试并跑通 `pnpm test:unit`、`pnpm build`、`cargo check --locked` 与 `git diff --check`
