# 导出压缩画质控制 — 实现与自测文档

状态：`ready-to-merge`

## 1. 变更文件计划

- `src-tauri/src/lib.rs`：`RenderPlan` 增加 `quality_level: Option<u32>` 及 `10..=100` 校验；升级 `gif_palette_tail` 与 WebP/AVIF/MP4 编码参数映射；补充单元测试。
- `src-tauri/src/ffmpeg_tests.rs`：补充真实 FFmpeg 压缩画质对比测试（验证低画质与高画质 GIF/WebP 导出成功且低画质体积更小）。
- `src/lib/catalog.ts`、`src/lib/desktop.ts`、`src/lib/templates.ts`：定义 `QUALITY_TIER_LEVEL` 与可选 `qualityLevel` 字段。
- `src/state/exportSettings.ts`、`src/state/workspace.ts`、`src/state/drafts.ts`、`src/state/history.ts`：实现画质状态联动、导出计划组装与草稿/历史持久化。
- `src/components/inspector/ExportInspector.vue`：新增“压缩画质”分组（三档分段 + 精细滑块 + 当前格式编码说明）。
- `tests/exportQuality.test.ts`：覆盖画质档位/滑块联动、预设同步、`buildRenderPlan` 序列化与逐帧模式不锁定。

## 2. 兼容与回滚策略

新增字段全为可选且带安全默认值，兼容旧草稿与既有测试；回滚直接 revert 对应提交即可。

## 3. 自测记录

- **平台环境**：macOS arm64（Apple Silicon），pnpm，Node `--test`，Rust Cargo（`--locked`），捆绑 FFmpeg 9.0.2。
- **验证命令与实际结果**：
  1. `pnpm test:unit` → 85 / 85 通过（含 `tests/exportQuality.test.ts` 4 项：预设联动、三档切换、精细滑块同步与钳制、默认档位向后兼容序列化）。
  2. `pnpm build`（`vue-tsc --noEmit && vite build`）→ 通过。
  3. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo check --manifest-path src-tauri/Cargo.toml --locked` → 通过（`meme-studio v0.2.3`）。
  4. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib -- --skip ffmpeg_tests` → 94 / 94 通过（含 `maps_custom_quality_level_across_formats_and_validates_bounds`）。
  5. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml --lib quality_level_controls_gif_and_webp_file_size` → 通过（真实 FFmpeg 验证 `qualityLevel=20` 导出的 GIF 与 WebP 体积均显著小于 `qualityLevel=95`）。
  6. `git diff --check` → 无错误。
