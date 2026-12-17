# 设计文档：逐帧预览与精修 (frame-editor)

- 状态：designed
- Feature slug：frame-editor
- 分支：feature/frame-editor
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 方案摘要

- **一条管线，三种用途**：Rust 侧把滤镜图拆成可复用阶段：
  - `基础链`：裁切 / 缩放 / 2x 提速 / 采样帧率 / 颜色预设 / 0.5x 慢放；
  - `画质`：全局 + 逐帧覆盖；
  - `单帧特效`、`文字`、`贴纸`；
  - `帧时序`：删除 / 定格；
  - `倒放`；
  - `格式尾部`：调色板 / 像素格式。

  三种用途共用这些阶段的同一份代码，保证“看到的帧 = 导出的帧”：

  | 用途 | 使用的阶段 |
  | --- | --- |
  | 抽帧 | 基础链 + JPEG 序列 |
  | 单帧精确渲染 | 基础链 … 贴纸 + `select=eq(n,K)` + 单张 PNG |
  | 导出 | 全部阶段 |

- **逐帧能力用 FFmpeg timeline `enable` 实现**：使用 `between(n,a,b)` 表达式，单次编码，不拆图片序列。
- **帧号固定为基础链输出的源顺序帧号 n**：
  - 与抽帧文件编号一一对应；
  - 倒放移到叠加与时序之后，因此帧号与倒放、总帧数无关；
  - 界面按输出顺序展示胶片条（倒放时反向展示），内部始终用源顺序帧号。
- **前端编辑锚定源时间（毫秒）**：构建 RenderPlan 时换算为帧号，修改帧率或截取范围后编辑仍附着在同一画面。
- **帧集签名**：Rust 抽帧时返回帧集签名（源文件大小 + 修改时间 + 起止 + 帧率 + 速度类型）。
  - 带逐帧修改的导出必须携带与当前参数一致的签名和帧数；
  - 不一致时 Rust 拒绝（`FRAME_EDITS_STALE`），前端在导出前自动重新抽帧校准。
- **顺带修复会直接破坏逐帧功能的既有缺陷**（均已用 sidecar FFmpeg 9.0.2 实测，见 research.md 与 §9）：
  - 2x 提速在图后丢帧；
  - drawtext 转义错误（`'`、`%`、`\`）；
  - GIF 调色板忽略最后一帧新颜色；
  - WebP + 高级文字生成非法滤镜图；
  - 进度按时长计算在变速/定格时失真。

不采用：
- 图片序列逐帧多次调用 FFmpeg：慢，临时文件多。
- 用 `loop` 滤镜实现定格：`start` 存在差一问题且版本间表现不一。
- 按帧号锚定编辑：修改帧率后编辑会错位。
- 倒放保留在基础链：帧号会依赖总帧数，导出前无法独立确定。

## 2. 用户流程

1. 在“剪辑”模式完成截取、裁切、尺寸、帧率、预设。
2. 点击舞台工具栏“逐帧”：
   - 舞台显示抽帧进度（可取消）；
   - 完成后舞台显示第 1 帧，底部为胶片条与播控，右侧检查器自动切到“帧”Tab。
3. 在胶片条点选第 9 帧，Shift 点第 11 帧形成区间：
   - “帧”Tab 显示“第 9–11 帧（3 帧）”；
   - 点“为所选帧添加文字” → 新文字图层（显示范围 9–11）出现在舞台中央，可拖拽，并在“文字”Tab 编辑样式。
4. 选第 12 帧 → “单独调整画质” → 提亮；选第 15 帧 → 单帧特效“反色”。
5. 选末帧 → 定格“×5”；选第 1–2 帧 → “导出时跳过”。
6. 点播放按钮，按输出节奏循环预览；点“精确渲染”查看 FFmpeg 真实效果。
7. 点“导出 GIF”，输出包含全部逐帧修改。
8. 回到“剪辑”模式修改帧率：逐帧编辑按源时间自动重新映射；再次进入“逐帧”或直接导出时自动重新抽帧。

## 3. 模块边界

| 模块 | 职责 | 输入 | 输出 | 不负责 |
| --- | --- | --- | --- | --- |
| `src-tauri/src/frame_edits.rs`（新） | 逐帧结构体、校验、区间合并、enable 表达式、时序链、特效映射、帧集签名 | `RenderPlan` | 滤镜字符串 / 校验错误 | 进程管理 |
| `src-tauri/src/frames.rs`（新） | 受管临时根目录（实例锁）、`extract_frames` / `release_frames` / `render_frame_preview`、启动清理与退出清理 | plan、taskId、帧号 | `FrameSetResult` / PNG data URL | 前端状态 |
| `src-tauri/src/lib.rs`（改） | 基础链与 drawtext 抽取、滤镜图重排、`escape_drawtext` 修复、调色板/WebP/2x 修复、滤镜图文件、按帧进度、命令注册 | `RenderPlan` | 既有事件与输出 | — |
| `src/lib/desktop.ts`（改） | 新类型与 IPC 包装 | — | Promise | 业务状态 |
| `src/lib/frameMath.ts`（新） | 源时间 ↔ 帧号、采样帧率、显示顺序、区间合并、播放序列、CSS 滤镜合成 | 纯数据 | 纯数据 | 响应式 |
| `src/state/frames.ts`（新） | 模式、帧集、选区、逐帧编辑（源时间键）、播放、精确渲染、抽帧任务、导出前校准 | 用户操作 | 响应式状态 | DOM |
| `src/state/*`（改） | RenderPlan、草稿、历史、队列、模板、重置、媒体切换中的逐帧字段 | — | — | — |
| `src/components/frames/*`（新） | 逐帧舞台、胶片条、播控、帧检查器 | state | 视图 | 业务计算 |

## 4. 数据和状态

### 4.1 前端类型（`src/lib/desktop.ts`）

~~~ts
export interface FrameRange { start: number; end: number }      // 源顺序帧号，闭区间
export interface FrameSpan { startMs: number; endMs: number }   // 源视频时间（毫秒），闭区间；仅前端
// TextOverlay 新增：frameRange?: FrameRange | null（发给 Rust）；frameSpan?: FrameSpan | null（前端锚点，Rust 忽略）
export type FrameEffect = "grayscale" | "invert" | "vintage" | "contrast";
export interface FrameOverride { frame: number; adjustments?: ImageAdjustments | null; effect?: FrameEffect | null }
export interface FrameHold { frame: number; repeat: number }      // repeat：该帧总显示次数，2..=60
export interface FrameEdits {
  frameCount: number;            // 抽帧得到的真实帧数 N
  signature: string;             // 抽帧返回的帧集签名
  overrides: FrameOverride[];
  skippedFrames: number[];
  holds: FrameHold[];
}
// RenderPlan 新增：frameEdits?: FrameEdits | null
export interface ExtractedFrame { index: number; path: string; sourceMs: number }
export interface FrameSetResult {
  taskId: string; dir: string; width: number; height: number;
  fps: number; sampleFps: number; startSecs: number;
  frameCount: number; signature: string; frames: ExtractedFrame[];
}
export interface FramesProgress { taskId: string; progress: number; message: string }
~~~

### 4.2 采样帧率与换算（`src/lib/frameMath.ts`，Rust 用同一公式）

- `sampleFps(fps, videoFilter)`：帧在源视频中的采样率。`fast2x` → `fps / 2`；其余 → `fps`。
- `frameDurationMs(fps, videoFilter)`：输出中每帧的时长。`slow05x` → `2000 / fps`；其余 → `1000 / fps`。
- `sourceMs(k) = round((startSecs + k / sampleFps) * 1000)`。
- `frameIndex(ms) = round((ms / 1000 − startSecs) * sampleFps)`。
- 预计帧数 `estimateFrameCount = max(1, round((endSecs − startSecs) * sampleFps))`：仅用于“是否超过 600 帧”的前置判断，导出以抽帧真实帧数为准。
- 文字 `frameSpan → frameRange`：
  - `start = ceil((startMs/1000 − startSecs)·sampleFps − 1e-6)`；
  - `end = floor((endMs/1000 − startSecs)·sampleFps + 1e-6)`；
  - 结果与 `[0, N−1]` 求交，交集为空的图层不进入 RenderPlan。
- 显示顺序：
  - `displayIndex(k) = reverse ? N−1−k : k`；
  - 界面上“第 i 帧”的 i = `displayIndex(k) + 1`；
  - Shift 区间选择在显示顺序上连续，等价于源顺序上连续。
- 坐标：
  - 舞台显示的是输出像素帧；文字坐标/字号仍存源像素；
  - `x_src = crop.x + x_out / s`，`y_src = crop.y + y_out / s`，`size_src = size_out / s`，其中 `s = outputWidth / cropWidth`；
  - 与剪辑模式共用同一套源像素坐标。

### 4.3 前端状态（`src/state/frames.ts`）

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `frameMode` | `'clip' \| 'frames'` | 模式 |
| `frameSet` | `FrameSetResult \| null` | 当前帧集 |
| `frameSetParamsKey` | string | 前端可见的基准参数键（输入、起止、帧率、速度类型、裁切、宽度、颜色预设）；变化即视为过期 |
| `frameExtraction` | `{ status: idle\|extracting\|ready\|failed, progress, message, taskId, error }` | 抽帧任务 |
| `currentFrame` / `selection {start,end}` / `selectionAnchor` | number | 当前帧与区间选择（源顺序帧号） |
| `frameEditsBySource` | `{ overrides: Record<ms, {adjustments?, effect?}>, skipped: Record<ms, true>, holds: Record<ms, number> }` | 逐帧编辑（源时间键，持久化） |
| `isFramePlaying` / `frameLoop` | boolean | 播放 |
| `exactPreview` | `{ frame, dataUrl, loading, error } \| null` | 精确渲染结果 |
| `playheadMs` | number | 剪辑模式播放头（`timeupdate`/seek 更新），用于在剪辑画布上只显示落在范围内的逐帧文字 |

派生：
- `effectiveAdjustments(k)`：有覆盖则用覆盖，否则用全局。
- `frameBadges(k)`：文字 / 画质 / 特效 / 跳过 / 定格。
- `playbackSequence`：输出顺序。排除跳过、按定格重复，倒放时整体反序；帧时长为 `frameDurationMs`。
- `hasFrameEdits`、`keptFrameCount`、`outputFrameCount`、`outOfRangeEditCount`（源时间超出当前截取范围的编辑数）。

持久化：
- 草稿保存 `frameEditsBySource` 与图层 `frameSpan`（深拷贝）。
- RenderPlan 保存帧号形式与签名。
- 历史/队列“载入参数”用计划内 `startSecs`、`fps`、`videoFilter` 反算源时间。

清理：
- 更换视频、重置工作区：清空编辑并释放帧目录。
- 基准参数变化：下次进入逐帧模式或导出前重新抽帧，旧目录释放。

### 4.4 Rust 结构（serde 默认值保证旧数据兼容）

~~~rust
#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)] #[serde(rename_all = "camelCase")]
struct FrameRange { start: u32, end: u32 }
TextOverlay { …, #[serde(default)] frame_range: Option<FrameRange> }
struct FrameOverride { frame: u32, #[serde(default)] adjustments: Option<ImageAdjustments>, #[serde(default)] effect: Option<String> }
struct FrameHold { frame: u32, repeat: u32 }
struct FrameEdits {
  frame_count: u32, signature: String,
  #[serde(default)] overrides: Vec<FrameOverride>,
  #[serde(default)] skipped_frames: Vec<u32>,
  #[serde(default)] holds: Vec<FrameHold>,
}
RenderPlan { …, #[serde(default)] frame_edits: Option<FrameEdits> }
// ImageAdjustments 增加 Hash 派生，用于按相同参数分组覆盖帧
~~~

### 4.5 规范滤镜顺序（导出）

~~~text
[0:v] crop? , scale=W:{-1|-2}:flags=lanczos , [fast2x: setpts=0.5*PTS ,] fps=F , 颜色预设? , [slow05x: setpts=2.0*PTS]   ← 基础链（抽帧同此）
    , 全局画质各滤镜[:enable='not(覆盖帧集合)'] , 每组覆盖画质各滤镜[:enable='between(n,a,b)+…']   ← 画质
    , 单帧特效[:enable=…]                                                             ← 特效（叠加语义）
    , drawtext[:enable=…] / 高级文字 pad 的 overlay[:enable=…]（逐字 overlay 全部带 enable）   ← 文字
    , 贴纸 overlay                                                                    ← 贴纸
    , select='not(between(n,a,b)+…)' , settb=1/F , setpts='(N+gte(N,K1+1)*(R1-1)+…)*M' , fps=F/M , tpad=stop_mode=clone:stop=R_last-1   ← 帧时序（仅有删除/定格时）
    , reverse                                                                         ← 仅倒放预设
    , GIF：split[g][p];[p]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[pl];[g][pl]paletteuse=dither=D
      WebP：null ； AVIF/MP4：format=yuv420p
~~~

说明：
- 无逐帧修改、且预设不是 `fast2x`/`reverse` 时，滤镜图与现状逐字节一致。调色板尾部修复与 drawtext 转义修复属于全局改动，测试同步更新。
- 时序链的帧号含义：
  - `K` 为删除后的新序号：`K' = K − |{跳过帧 < K}|`；
  - `M = 2`（slow05x）否则 `1`；
  - `settb=1/F` 使 `setpts` 不受上游 overlay 改变时间基的影响；
  - 最后一个保留帧的定格用 `tpad`，其余用 `setpts` 平移 + `fps` 补帧。
- 颜色预设（黑白/高反差/复古/反色）仍在画质之前，与现状一致。
- 高级文字 pad 时长公式不变（叠加仍在倒放与时序之前）。
- 单帧精确渲染链：基础链 → 画质 → 特效 → 文字 → 贴纸 → `select='eq(n,K)'`。不含时序、倒放与 GIF 调色板量化，界面标注“FFmpeg 渲染（未量化）”。

### 4.6 单帧特效映射

| 键 | 滤镜 |
| --- | --- |
| `grayscale` | `hue=s=0` |
| `invert` | `negate` |
| `vintage` | `colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131` |
| `contrast` | `eq=contrast=1.6:saturation=1.4` |

## 5. Command / API / Event 契约

| 名称 | 方向 | 输入 | 输出/事件 | 错误 |
| --- | --- | --- | --- | --- |
| `extract_frames`（async） | 前端→Rust | `plan: RenderPlan`、`taskId: string`（`[A-Za-z0-9_-]{1,64}`） | `FrameSetResult`；过程中发 `frames_progress {taskId, progress, message}` | `INVALID_TASK_ID`、`INPUT_NOT_FOUND`、`TOO_MANY_FRAMES`、`FFMPEG_UNAVAILABLE`、`FFMPEG_FAILED`、`CANCELLED`、`NO_FRAMES` |
| `cancel_render`（既有） | 前端→Rust | `taskId` | — | 既有 |
| `release_frames`（async） | 前端→Rust | `dir` | `()` | `INVALID_FRAMES_DIR`（不在本实例受管 frames 目录内） |
| `render_frame_preview`（async） | 前端→Rust | `plan`、`frameIndex` | `data:image/png;base64,…` | `FRAME_OUT_OF_RANGE`、`FFMPEG_FAILED`、`TIMEOUT`（30s） |
| `render_gif`（扩展） | 前端→Rust | plan（含 `frameEdits`、`textLayers[].frameRange`） | 既有 `render_*` 事件 | 新增 `INVALID_FRAME_EDITS`、`ALL_FRAMES_SKIPPED`、`FRAME_EDITS_STALE` |

- 抽帧输出：`{instanceRoot}/frames/{taskId}/frame_%05d.jpg`，使用 `-fps_mode passthrough -start_number 0 -q:v 2`，文件序号 = 帧号。
- `render_gif` 有 `frameEdits` 时：
  - 重新计算签名，与 `frameEdits.signature` 比对；
  - 校验帧号 < `frameCount`、无重复、跳过与定格不冲突、至少保留 1 帧、`repeat ∈ [2,60]`、输出总帧数 ≤ 3600、文字图层 ≤ 16。

## 6. 安全和权限

- 所有 FFmpeg 参数为结构化 `Vec<String>`；滤镜图中的数字由 Rust 整数生成，用户文字经修正后的 `escape_drawtext` 转义（`expansion=none` + 选项级转义 + 图级引号）。
- 受管根目录：`std::env::temp_dir()/meme-studio/instances/{pid}-{startNanos}/`，内含：
  - `.lock`：本实例持有排他锁（`std::fs::File::lock`）；
  - `frames/{taskId}/`、`graphs/{taskId}.txt`。
- 启动清理：对其他实例目录尝试 `try_lock`，成功（原实例已退出）则删除；失败（仍在运行）则跳过。
- `release_frames` 先 `canonicalize` 再校验位于本实例 `frames/` 之下，防止路径穿越删除任意目录。
- taskId 白名单字符，避免拼接出目录穿越。
- asset 协议沿用既有 `**` scope 读取临时 JPEG，不新增 capability。

## 7. 跨平台差异

- macOS：sidecar FFmpeg 9.0.2，已实测 `-/filter_complex`、timeline enable、`select/settb/setpts/fps/tpad`、调色板修复与转义修复。
- Windows：
  - 路径经 `PathBuf`；
  - 长滤镜图（> 8 KiB）或存在逐帧修改时用 `-/filter_complex <file>`，规避 32767 字符命令行上限；
  - 取消只杀进程，临时文件在进程退出后删除，避免文件占用；
  - asset URL 由 `convertFileSrc` 生成；
  - 新进程统一用 `new_hidden_command`；
  - yt-dlp master 构建未实机验证，记录为已知限制。
- Linux：同 macOS 路径；未实机验证。

## 8. 性能和可观测性

- 抽帧：基础链 + `-q:v 2` JPEG；实测 240 帧 0.24s。上限 600 帧。
- 胶片条：`<img loading="lazy" decoding="async">`，缩略图 CSS 缩放；当前帧自动滚动可见。
- 导出进度：
  - 解析 `-progress` 的 `frame=`，除以预计输出帧数（保留帧 + Σ(定格−1)）；
  - 无逐帧修改时按 `out_time` 和“时长 ÷ 速度系数”计算（同时修正 2x/0.5x 进度失真）。
- 单帧渲染：从片段开头解码到 K，短片段 < 1s；前端防抖并丢弃过期响应。

## 9. 关键决策

| 决策 | 备选方案 | 选择理由 | 影响 |
| --- | --- | --- | --- |
| `enable` 表达式单次编码 | 图片序列逐帧处理 | 实验验证精确，性能与现有一致 | 重构 `build_filter_graph` |
| 定格用 `setpts` 平移 + `fps` 补帧 + `tpad` | `loop` 滤镜 | 实测 `loop` 的 `start` 差一（start=K 重复第 K−1 帧）；平移方案在 20 帧、删 2 帧、定格 2 处的实验中帧序与时长精确（21 帧 / 2.1s） | 时序链 5 个滤镜 |
| 2x 提速改为在 `fps` 之前 `setpts=0.5*PTS` | 保持在 `fps` 之后 | 旧实现 PTS 截断导致图后丢帧（20 帧仅输出 11 帧），逐帧编辑会错位或消失 | 2 秒 10fps 输出由 11 帧变为 10 帧，均匀取源帧 0,2,4… |
| 倒放移到时序之后 | 保留在基础链 | 帧号与总帧数无关，导出前无需预知 N；实测 `overlay enable=2` + `reverse` 落在输出第 7 帧 | 胶片条按输出顺序反向展示 |
| GIF 调色板流尾部补 1 帧黑帧 | `stats_mode=full` | `diff` 模式只统计“前一帧”变化像素，最后一帧新颜色永远不进调色板；补帧后保留 `diff` 画质特性并修复末帧（逐帧“包袱”常在末帧） | 所有 GIF 导出受益 |
| 修正 `escape_drawtext` | 保持 | 现实现遇到 `'` 吞掉后续参数、遇到 `%` 导出失败、`\` 丢失 | 文字导出更稳 |
| 编辑按源时间锚定 + 帧集签名 | 按帧号 | 改帧率/起点不错位；签名防止过期帧号被导出 | 需要换算层与导出前校准 |
| 单帧画质为“覆盖”、单帧特效为“叠加” | 都叠加 / 都覆盖 | 画质是一组参数，覆盖更可预期；特效是一次性效果，叠加更自然 | — |
| 文字图层上限 4 → 16（前后端一致） | 保持 4 / 6 | 逐帧文字需要更多图层 | 模板/草稿兼容 |
| 实例锁 + 启动清理 | 按目录时间清理 | 崩溃残留可在下次启动立即清理，且不误删并行实例 | 依赖 Rust ≥ 1.89 的 `File::lock` |
