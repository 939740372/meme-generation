# 通用文件导入（图片 / GIF / WebP 直入逐帧模式）与统一品牌图标 — 需求调研

状态：`ready-to-merge`

## 1. 背景与目标

当前 Meme Studio 仅允许在导入弹窗中选择视频文件（`mp4/mov/mkv/webm/avi/m4v`），按钮文案为“导入视频”；静态图片（PNG/JPG/WebP/BMP）和动图（GIF/WebP/APNG/AVIF）无法导入创作，而桌面安装包图标仍是 Tauri 默认模板图标，与应用左上角紫色方块“M”不统一。

本次迭代聚焦两个核心改进：
1. 将“导入视频”升级为“导入文件”，新增支持静态图片与常见动图格式；视频文件仍进入剪辑模式，图片与动图导入后直接进入逐帧模式。
2. 重新生成简洁明快的专属应用图标，同时用于桌面端安装包图标（`.icns`/`.ico`/各尺寸 PNG）和应用左上角顶栏品牌图标，实现视觉统一。

## 2. 已确认事实（基于本机捆绑 FFmpeg 9.0.2 实测）

使用 `src-tauri/binaries/ffmpeg-aarch64-apple-darwin` 与 `ffprobe-aarch64-apple-darwin`（FFmpeg 9.0.2）实测结果：

1. **ffprobe 时长与流结构差异**：
   - `static.png`（`png_pipe`）、`static.webp`（`webp_pipe`）、`static.bmp`（`bmp_pipe`）、`static.avif`：`ffprobe` 不返回 `duration`，现行 `probe_media()` 会报错 `MEDIA_PROBE_INVALID`。
   - `anim.webp`（`webp_anim`）、`anim.apng`（`apng`）：`ffprobe` 不返回 `duration`，但逐包读取 `packet=pts_time,duration_time` 可在毫秒级获得精确帧数与总时长（`last_pts + last_duration`）。
   - `anim.avif`（`mov,mp4,...`）：包含两条视频流，流 0 为单帧封面（`nb_frames=1`、无时长），流 1 为真正的动画轨道（`nb_frames=15`、`duration=1.5s`）。
   - `static.jpg`（`image2`）：返回 `duration=0.04s`（25fps 单帧），若按视频逻辑接 `fps=10` 会被丢帧导致 0 帧输出。
2. **FFmpeg 解码与抽帧差异**：
   - `webp_anim` 解复用器不支持 `-i` 前置 `-ss` 寻址（前置 `-ss 0` 会输出 0 帧）；改为滤镜内 `trim=start=S:end=E,setpts=PTS-STARTPTS` 后，`anim.gif`、`anim.webp`、`anim.apng`、`anim.avif`（流 `0:v:1`）均能精确抽取全部帧。
   - FFmpeg 9 的 `mjpeg` 编码器默认拒绝非全范围 YUV（RGB/RGBA 源如 PNG/WebP/BMP 转 JPEG 时报 `Non full-range YUV is non-standard`）；抽帧命令显式指定 `-pix_fmt yuvj420p` 后所有格式正常出图。
   - 静态单帧图片使用 `trim=end_frame=1,[crop,]scale=...,settb=1/{fps},setpts=0[,color]` 稳定输出精确 1 帧，兼容单帧预览、文字/贴纸叠加、色彩精修、定格倍增以及 GIF/WebP/AVIF/MP4 全格式导出。
3. **现有图标现状**：
   - `src-tauri/icons/` 仍为 Tauri 默认蓝黄图标；
   - `src/components/layout/AppTopbar.vue` 左上角使用纯 CSS 渐变方块字母 `M`；
   - 品牌主色为 `tokens.css` 中的 `--brand-gradient: linear-gradient(135deg, #9a8cff 0%, #7c6cff 45%, #d66bff 100%)`。

## 3. 决策及理由

- **媒体分类字段**：在 `MediaInfo` 中增加向后兼容的 `mediaKind: "video" | "animated-image" | "image"` 和 `frameCount?: number`，由 Rust `probe_media` 统一判定，前端不靠扩展名重复猜测。
- **不破坏现有视频链路**：`RenderPlan` 内部使用 `#[serde(skip)]` 保存由 `probe_media` 解析出的 `SourceKind` 与视频流序号（默认 `Video` / `None`），普通视频的 FFmpeg 命令与既有 100% 一致，无性能回退。
- **图标统一来源**：生成一份 1024×1024 原创 PNG 源图（无第三方版权风险），前端直接引用同源图标文件，桌面端各尺寸与 `.icns`/`.ico` 全部由该源图派生。
