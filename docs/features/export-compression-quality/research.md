# 导出压缩画质控制 — 需求调研

状态：`ready-to-merge`

## 1. 背景与现状

此前前端 `exportSettings.ts` 与 Rust `RenderPlan` 虽已存在 `quality`（`low` / `medium` / `high`），但导出面板 `ExportInspector.vue` 未提供独立的压缩画质控件，用户只能通过切换 4 个“尺寸与帧率预设”间接改变画质，且在自定义尺寸或逐帧模式下无法单独权衡“文件体积”与“画质”。

此外，Rust 侧 `gif_palette_tail` 在 `low` 档位仅将抖动算法从 `sierra2_4a` 改为 `bayer:bayer_scale=3`，未缩减调色板色数（默认 256 色），导致 GIF 的高压缩档位体积降幅有限。

## 2. 技术事实与设计决策

- **四格式均支持有意义的压缩参数**：
  - **GIF**：调色板 `max_colors`（32~256）+ 抖动策略（`bayer:bayer_scale=2/3`、`sierra2_4a`）。
  - **WebP**：`libwebp` `-quality`（10~100）。
  - **AVIF**：`libsvtav1` `-crf`（48~18）。
  - **MP4**：`libx264` `-crf` / `nvenc` `-cq` / `qsv` `-global_quality`（34~16），`h264_videotoolbox` `-q:v`（35~85）。
- **交互形式**：采用“三档快捷切换（高压缩 / 标准 / 高清）+ 精细画质滑块（10%~100%）+ 当前格式实时编码参数说明”，兼具一键上手的简洁性与精细控体积的能力，且与既有 `UiSection` / `UiSegmented` / `UiSlider` 控件库完全一致。
- **逐帧模式免锁定**：压缩画质只影响最终编码，不改变抽帧与帧号，因此在逐帧模式下随时可调。
- **向后兼容**：`RenderPlan` 仅在用户拖动滑块偏离档位默认百分比时附带可选 `qualityLevel?: number`；默认档位下 `buildRenderPlan()` 结构保持向后兼容，既有单测与草稿不受影响。
