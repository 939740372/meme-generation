# 通用文件导入与统一品牌图标 — 设计文档

状态：`ready-to-merge`

## 1. 数据契约扩展

### 1.1 `MediaInfo`（Rust ↔ TypeScript）

新增两个向后兼容字段（默认 `"video"` 与 `None`）：

```ts
export type MediaKind = "video" | "animated-image" | "image";

export interface MediaInfo {
  path: string;
  fileName: string;
  format: string;
  durationSecs: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  mediaKind?: MediaKind;
  frameCount?: number | null;
}
```

### 1.2 `RenderPlan` 内部源信息（仅 Rust 运行时，不序列化）

```rust
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum SourceKind {
    #[default]
    Video,
    AnimatedImage,
    StillImage,
}
```

`RenderPlan` 增加 `#[serde(skip)] source_kind: SourceKind` 与 `#[serde(skip)] video_stream_ordinal: Option<usize>`，在 `start_render`、`run_extract_frames`、`run_frame_preview_task` 完成 `probe_media` 后通过共享的 `fill_media_metadata(&mut plan, &media)` 填充。

## 2. Rust 探测与 FFmpeg 管线设计

### 2.1 `probe_video` / `probe_media`

1. 首次 `ffprobe` 查询 `stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration,nb_frames:format=format_name,duration`。
2. 选择视频流：若存在多条视频流，优先选择 `nb_frames > 1` 或 `duration > 0` 的视频流（解决 `anim.avif` 流 0 为单帧封面的问题），并记录其在视频流中的序数 `video_stream_ordinal`（`0` 起）。
3. 判定是否为图片/动图候选：
   - 扩展名属于 `png/jpg/jpeg/bmp/webp/gif/apng/avif/tif/tiff`，或 `format_name` 为 `gif`/`webp_anim`/`apng`/`image2`/`*_pipe`。
4. 仅当满足“图片/动图候选且缺少有效时长或 `nb_frames`”时，执行一次轻量包头探测（`-select_streams v:<ord> -show_entries packet=pts_time,duration_time -of csv=p=0`），得到精确 `packet_count` 与总时长 `duration_secs`。
5. 分类规则：
   - 非图片/动图候选 → `media_kind = "video"`（要求 `duration_secs > 0.0`）。
   - 图片/动图候选且判定帧数 `<= 1`（或 `png_pipe`/`webp_pipe`/`bmp_pipe`/`jpeg_pipe`/`image2` 且无多帧）→ `media_kind = "image"`、`frame_count = Some(1)`、`duration_secs = 1.0`、`fps = 0.0`。
   - 图片/动图候选且帧数 `> 1` → `media_kind = "animated-image"`、`frame_count = Some(n)`、`duration_secs = max(measured, n / fps, 0.1)`、`fps = measured_fps or (n / duration_secs)`。

### 2.2 FFmpeg 参数与滤镜链

| `SourceKind` | `input_args` | 输入标签 | `base_chain` 前缀 |
| --- | --- | --- | --- |
| `Video` | `[-hwaccel auto] -ss S -t D -i input` | `[0:v]` | 原样不变 |
| `AnimatedImage` | `-i input` | `[0:v:ord]`（`ord > 0`）或 `[0:v]` | `trim=start=S:end=E,setpts=PTS-STARTPTS,` + 原链 |
| `StillImage` | `-i input` | `[0:v:ord]`（`ord > 0`）或 `[0:v]` | `trim=end_frame=1,[crop,]scale=...,settb=1/{fps},setpts=0[,color]` |

同时在以下 JPEG 输出路径显式添加 `-pix_fmt yuvj420p`：
- `frames.rs::extract_args`（逐帧抽帧）
- `lib.rs::extract_video_frame`（剪辑模式单帧降级预览；且对非视频源不前置 `-ss`）

## 3. 前端导入与模式路由设计

- `src/lib/desktop.ts`：新增 `pickMedia()`（保留 `pickVideo` 别名），提供 3 组过滤器（全部支持的文件 / 图片与动图 / 视频）。
- `src/state/workspace.ts`：`chooseFile()`（保留 `chooseVideo` 别名）：
  1. `applyMediaDefaults(nextMedia)`：统一重置 `startSecs = 0`；
     - `video`：维持 `endSecs = min(durationSecs, 3)` 与默认预设；
     - `animated-image`：优先采用源动图原生帧率（`1..=30`）、避免小图默认放大、`endSecs` 覆盖全时长（受 600 帧上限约束）；
     - `image`：避免小图默认放大、`endSecs = durationSecs`（`1` 秒）。
  2. `setupVideoPreview(selected, nextMedia.mediaKind)`：图片与动图直接走抽帧静态预览（不触发 `<video>` 报错）。
  3. 若 `mediaKind === "image" || mediaKind === "animated-image"`，自动 `await enterFrameMode()`；否则保持 `clip` 模式。
- `src/state/media.ts`：`mediaDurationLabel` / `mediaFpsLabel` 针对 `image` 展示 `"静态图片"` / `"单帧"`；`AppTopbar.vue` 根据类型显示 `Image` 或 `Clapperboard` 图标。

## 4. 统一品牌图标设计

- 原创 1024×1024 图标源图保存至 `src/assets/app-icon.png`（前端直接导入渲染于 `AppTopbar.vue` 左上角，并在 `index.html` 作为 favicon）。
- 通过 `pnpm tauri icon src/assets/app-icon.png` 生成并覆盖 `src-tauri/icons/` 下全部平台图标（macOS `.icns`、Windows `.ico`、Linux/桌面 PNG、Windows Store Logo），确保桌面图标与应用顶栏左上角完全同源。
