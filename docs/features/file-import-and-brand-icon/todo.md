# 通用文件导入与统一品牌图标 — 细化 TODO

状态：`ready-to-merge`

- [x] 生成原创品牌图标源图并同步派生桌面全套图标与顶栏图标，完成条件是 `src/assets/app-icon.png` 与 `src-tauri/icons/*` 视觉统一且在 24px/1024px 清晰可辨
- [x] 升级 Rust `probe_media` 支持静图与动图（PNG/JPG/BMP/GIF/WebP/APNG/AVIF）探测并返回 `mediaKind`、`frameCount` 与主视频流序数，完成条件是所有格式均能正确探测出宽高、类型与有效时长
- [x] 适配 Rust `input_args`、`base_chain`、`extract_args`、`extract_video_frame` 支持静图单帧、动图滤镜裁剪与 RGB 源 JPEG 输出（`-pix_fmt yuvj420p`），完成条件是抽帧、单帧预览与导出全格式可用且既有视频单测不回归
- [x] 升级前端文件选择、默认参数、自动进入逐帧模式路由与“导入文件”文案，完成条件是视频停留在剪辑模式、图片与动图导入后自动进入逐帧模式
- [x] 补充前端单元测试与 Rust 真实 FFmpeg 集成测试，完成条件是 `pnpm test:unit` 与 `cargo test` 全部通过
- [x] 升级版本号至 `0.2.2` 并完成全量自测（`pnpm build`、`cargo check --locked`、`git diff --check`），更新文档与根目录 `TODO.md`
- [ ] 提交 PR 合并至 `main`，推送 `v0.2.2` 标签并确认 GitHub Actions 打包工作流已触发
