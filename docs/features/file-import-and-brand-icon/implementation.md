# 通用文件导入与统一品牌图标 — 实现与自测文档

状态：`ready-to-merge`

## 1. 变更文件计划

### Rust / Tauri 层
- `src-tauri/src/lib.rs`：扩展 `MediaInfo`（`media_kind`、`frame_count`、`video_stream_ordinal`），升级 `probe_video` / `probe_media` 支持静图与动图探测；增加 `SourceKind` 与 `fill_media_metadata`；适配 `input_args`、`base_chain`、`build_filter_graph_for` 与 `extract_video_frame`。
- `src-tauri/src/frames.rs`：`extract_args` 增加 `-pix_fmt yuvj420p` 与 `video_input_label`，并补充源信息填充。
- `src-tauri/src/ffmpeg_tests.rs`：补充 PNG/JPG/GIF/WebP/APNG/AVIF 真实 FFmpeg 探测、抽帧、单帧预览与导出冒烟测试。

### 前端层
- `src/lib/desktop.ts`：新增 `MediaKind`、`pickMedia()`（保留 `pickVideo` 别名）。
- `src/state/media.ts`：静图/动图标签适配（`isStaticImage`、`isAnimatedImage`）。
- `src/state/playback.ts`：`setupVideoPreview` 支持按 `mediaKind` 跳过原生 `<video>`。
- `src/state/workspace.ts`：升级 `chooseFile`（保留 `chooseVideo` 别名）与 `applyMediaDefaults`，图片/动图自动调用 `enterFrameMode()`。
- `src/state/drafts.ts`、`src/state/history.ts`：传入 `mediaKind` 到 `setupVideoPreview`。
- `src/state/frames.ts`、`src/state/render.ts`、`src/state/queue.ts`：文案更新为“导入文件 / 选择文件”。
- `src/components/layout/AppTopbar.vue`、`src/components/stage/PreviewStage.vue`、`src/components/stage/StageToolbar.vue`：文案升级为“导入文件”，顶栏左上角替换为统一品牌图标 `src/assets/app-icon.png`。
- `index.html`：关联同一应用图标。
- `tests/fileImport.test.ts`：覆盖视频保持剪辑模式、静图与动图自动进入逐帧模式、默认参数策略与文案。

### 图标与版本
- `src/assets/app-icon.png`：1024×1024 原创品牌图标源图（来源：AI 原创生成，无第三方版权限制）。
- `src-tauri/icons/*`：由 `pnpm tauri icon src/assets/app-icon.png` 统一派生。
- `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock`：版本号升级至 `0.2.2`。

## 2. 兼容与回滚策略

- `MediaInfo` 新增字段均为可选/带默认值的向后兼容扩展，旧草稿和历史记录不受影响。
- 普通视频的 FFmpeg 命令与既有实现一致，零破坏性变更；如需回滚，直接 revert 该 PR 合并提交即可。

## 3. 自测记录

- **平台环境**：macOS arm64（Apple Silicon），pnpm v11.17.0，Node `--test`，Rust Cargo（`--locked`），捆绑 sidecar FFmpeg 9.0.2（`ffmpeg-aarch64-apple-darwin` / `ffprobe-aarch64-apple-darwin`）。
- **验证命令与实际结果**：
  1. `pnpm install` → 通过（Lockfile up to date）。
  2. `pnpm test:unit` → 76 / 76 通过（含 `tests/fileImport.test.ts` 4 项：验证文件选择器过滤、视频保持剪辑模式、静态图片直入逐帧模式、GIF/WebP 动图直入逐帧模式并保留原生帧率与时长）。
  3. `pnpm build`（`vue-tsc --noEmit && vite build`）→ 通过，前端类型检查与打包成功（含统一图标 `src/assets/app-icon.png`）。
  4. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo check --manifest-path src-tauri/Cargo.toml --locked` → 通过（`meme-studio v0.2.2`）。
  5. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib -- --skip ffmpeg_tests` → 93 / 93 通过。
  6. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib image_and_animated_sources_probe_extract_preview_and_export` → 通过：使用真实 FFmpeg/ffprobe 验证静态 PNG/JPG/WebP（各 1 帧）与动态 GIF/WebP/APNG/AVIF（各 12 帧）的探测、抽帧、单帧精确渲染、剪辑模式单帧预览以及 GIF/WebP 正式导出。
  7. `git diff --check` → 无空白或格式问题。
- **已知限制 / 未覆盖项**：
  - 未在 Windows 本地执行图形界面手工点击，Windows `.exe`/`.msi` 打包与产物将由 `v0.2.2` 标签触发的 GitHub Actions `build-release.yml` 流水线构建验证。

