# 通用文件导入与统一品牌图标 — 需求文档

状态：`ready-to-merge`

## 1. 功能目标

1. 扩展创作入口：用户不仅可导入视频，还可直接导入静态图片和 GIF / WebP / APNG / AVIF 等动图，图片与动图导入后直接进入逐帧模式编辑与导出。
2. 统一品牌识别：桌面应用图标与应用窗口左上角图标使用同一款简洁明快的原创图标。
3. 升级版本号至 `0.2.2`，通过 PR 合并至 `main` 并打 `v0.2.2` 标签触发打包发布工作流。

## 2. 功能需求

- **FR-1 导入入口更名与扩展**：
  - 顶栏、空画布、状态提示中的“导入视频”统一改为“导入文件”。
  - 文件选择对话框支持“全部支持的文件（视频 + 图片/动图）”、“图片与动图（`gif/webp/png/jpg/jpeg/bmp/apng/avif`）”、“视频（`mp4/mov/mkv/webm/avi/m4v`）”。
- **FR-2 图片与动图探测**：
  - `media_probe` 支持探测静态图片与多帧动图，返回准确的宽高、时长、`mediaKind`（`video` / `animated-image` / `image`）与 `frameCount`。
  - 多流动画 AVIF 自动定位动画视频流；`webp_anim` / `apng` 通过包头推算准确时长与帧数。
- **FR-3 导入后自动路由编辑模式**：
  - 导入 `video`：保持在剪辑模式（`clip`），沿用既有默认参数与预览方式。
  - 导入 `image` 或 `animated-image`：应用适配默认参数（保留原图不放大、动图保留原生帧率与完整时长且不超过逐帧上限）并自动调用 `enterFrameMode()` 直接进入逐帧模式。
  - 仍允许用户手动切回剪辑模式修改裁切/尺寸/截取范围再返回逐帧模式。
- **FR-4 全链路 FFmpeg 渲染兼容**：
  - 静图与动图在抽帧（`extract_frames`）、单帧精确渲染（`render_frame_preview`）、剪辑模式预览（`extract_video_frame`）与正式导出（GIF/WebP/AVIF/MP4）全部可用，支持文字、贴纸、画质精修、逐帧特效与定格。
- **FR-5 统一应用图标**：
  - 重新生成简洁明快的原创应用图标，更新 `src-tauri/icons/` 全部打包图标（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.png`、`icon.icns`、`icon.ico` 及 Windows Store Logo）。
  - 应用左上角顶栏（`AppTopbar.vue`）及网页标题图标（`index.html`）使用同一图标资源。

## 3. 非功能需求与边界

- **NFR-1 零回归**：普通视频（MP4/MOV/MKV/WebM/AVI/M4V）的探测性能、FFmpeg 命令和现有单测/Rust 集成测试保持全通过。
- **NFR-2 静图最小帧数**：静图抽取恒为 1 帧，不产生 0 帧失败或误复制 10 帧。
- **NFR-3 资源合规**：图标为本次原创生成，无外部许可证风险。

## 4. 验收标准

1. 界面中“导入视频”入口已改为“导入文件”，文件选择器可选 PNG/JPG/BMP/GIF/WebP/APNG/AVIF 与视频格式。
2. 导入静态 PNG/JPG/WebP 与动态 GIF/WebP/APNG/AVIF 时，`probe_media`、`extract_frames`、`render_frame_preview`、正式导出全部通过真实 FFmpeg 验证，且前端自动进入逐帧模式。
3. 导入 MP4 等视频仍停留在剪辑模式，原有全部单测与 Rust 测试通过。
4. 桌面打包图标与顶栏左上角图标视觉完全一致，在 24px 与 1024px 尺寸下均清晰可辨。
5. 版本号升级至 `0.2.2`，构建/类型检查/`cargo check --locked` 全通过，PR 合并至 `main` 并推送 `v0.2.2` 标签触发 CI 打包。
