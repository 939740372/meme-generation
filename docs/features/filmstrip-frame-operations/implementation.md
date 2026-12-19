# 胶片条直接操作（帧删除、复制粘贴、批量多选与拖拽排序） — 实现与自测文档

状态：`ready-to-merge`

## 1. 变更文件计划

- `src-tauri/src/frame_edits.rs`：扩展 `FrameEdits.frame_sequence`、校验逻辑、分段分解算法（`Increasing` / `Repeat`）及 FFmpeg `timing_chain` 生成与单元测试。
- `src-tauri/src/ffmpeg_tests.rs`：新增真实 FFmpeg 帧序列删除、复制粘贴到指定位置与重排的像素级验证测试（含 GIF 导出）。
- `src/lib/desktop.ts`、`src/lib/frameMath.ts`：扩展 `FrameEdits.frameSequence` 与 `FrameEditsBySource.sequence` 源时间映射/校验工具。
- `src/state/frames.ts`、`src/state/keyboard.ts`：实现槽位序列、多选（连选/跳选/全选）、删除、复制、粘贴到前/后、原地复制、拖拽移动、移到首/尾、撤销、重置及快捷键路由。
- `src/components/frames/FilmStrip.vue`、`src/components/frames/FrameTransport.vue`、`src/components/frames/FrameInspector.vue`：实现胶片条直接操作工具栏、缩略图悬浮快捷操作、右键菜单与 Pointer 拖拽排序。
- `tests/frameSequence.test.ts`：覆盖全部前端胶片序列编辑与边界用例。

## 2. 兼容与回滚策略

`frameSequence` / `sequence` 均为可选字段；未做胶片序列操作时行为与既有版本完全一致，可安全回滚。

## 3. 自测记录

- **平台信息**：macOS (Apple Silicon)，Node.js v22+，pnpm，Rust / Cargo，内置 FFmpeg 9.0.2 sidecar。
- **`pnpm test:unit`**：
  - 预期：全部前端单元测试通过（含 `tests/frameSequence.test.ts` 新增 10 条序列操作、多选、边界校验、倒放与计划序列化用例，及既有 `STATE-5` 零修改向后兼容校验）。
  - 实际：95/95 全部通过（0 失败）。
- **`pnpm build`（`vue-tsc --noEmit && vite build`）**：
  - 预期：TypeScript 严格类型检查与 Vite 生产构建零错误。
  - 实际：通过，构建耗时 2.25s，输出 `dist/` 正常。
- **`PATH=/Users/ryantorres/.cargo/bin:$PATH cargo check --manifest-path src-tauri/Cargo.toml --locked`**：
  - 预期：Rust 工作区锁定依赖编译零错误、零告警。
  - 实际：通过（0 errors, 0 warnings）。
- **`PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib -- --skip ffmpeg_tests`**：
  - 预期：全部 Rust 单元测试通过（含 `segments_and_builds_sequence_timing_chain`、`validates_frame_sequence_bounds_and_rejects_empty_or_oob`）。
  - 实际：96/96 全部通过。
- **`PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib frame_sequence_deletes_copies_pastes_and_reorders_exact_frames`**：
  - 预期：使用真实 FFmpeg 9.0.2 执行删除、复制粘贴到任意位置、原地重复与重排，验证原始滤镜图输出与实际导出 GIF 的每一帧亮度顺序像素级精确一致。
  - 实际：通过（0.44s，12 帧输出逐帧校验完全匹配）。
- **`git diff --check`**：
  - 预期：无空白字符或冲突标记问题。
  - 实际：通过（退出码 0，无输出）。
- **已知限制 / 未覆盖项**：
  - 桌面端原生交互（Pointer 拖拽缩略图与右键菜单视觉表现）已通过静态类型检查、单元测试与真实 FFmpeg 导出验证，尚未在本轮自动化中启动 `pnpm tauri:dev` GUI 手工点击，可由用户在本地启动验证。
