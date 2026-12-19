# 窗口拖拽导入文件 — 实现与自测文档

状态：`ready-to-merge`

## 1. 变更文件计划

- `src/lib/desktop.ts`：新增 `ALL_MEDIA_EXTENSIONS`、`isSupportedMediaPath`、`FileDropEvent`、`listenForFileDrop`。
- `src/state/workspace.ts`：抽取 `openMediaPath`，新增 `isFileDragActive`、`isFileDragSupported`、`handleDroppedPaths`、`connectFileDropEvents`。
- `src/App.vue`：接入拖拽事件生命周期并渲染拖拽提示浮层。
- `src/components/stage/PreviewStage.vue`：空画布文案补充支持拖拽导入。
- `tests/fileImport.test.ts`：补充 `isSupportedMediaPath` 与 `handleDroppedPaths` 单元测试。
- `TODO.md`：记录拖拽导入完成项。

## 2. 兼容与回滚策略

纯增量前端与 Tauri Webview 事件接入，不涉及 Rust 命令或草稿格式变更；如需回滚直接 revert 对应提交即可。

## 3. 自测记录

- **平台环境**：macOS arm64（Apple Silicon），pnpm，Node `--test`，Rust Cargo（`--locked`）。
- **验证命令与实际结果**：
  1. `pnpm test:unit` → 81 / 81 通过（含 `tests/fileImport.test.ts` 新增 5 项拖拽导入用例：跨平台路径扩展名校验、视频拖入保持剪辑模式、混合拖入选取首个图片/动图并直入逐帧模式、不支持文件报错不破坏原状态、忙碌态忽略拖入）。
  2. `pnpm build`（`vue-tsc --noEmit && vite build`）→ 通过（2.33s）。
  3. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo check --manifest-path src-tauri/Cargo.toml --locked` → 通过（1.76s）。
  4. `git diff --check` → 无错误。
- **已知限制 / 未覆盖项**：
  - Tauri 原生窗口拖放事件（Finder / Windows Explorer 实际拖放）需在桌面端 `pnpm tauri:dev` 或打包后手工确认。
