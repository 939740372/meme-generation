# 设计文档：逐帧预览与精修 (frame-editor)

- 状态：ready-to-merge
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
  - 求和表达式每 32 项分组加括号：FFmpeg 9.0.2 遇到约 100 项平铺的 `+` 链即报错（见 §4.5）；
  - 逐帧画质/特效在旁路分支上渲染，再用 `interleave` + `select` 换入，未修改的帧与无逐帧修改时逐位一致（见 §4.5）。
- **帧号固定为基础链输出的源顺序帧号 n**：
  - 与抽帧文件编号一一对应；
  - 倒放移到叠加与时序之后，因此帧号与倒放、总帧数无关；
  - 界面按输出顺序展示胶片条（倒放时反向展示），内部始终用源顺序帧号。
- **前端编辑锚定源时间（毫秒）**：构建 RenderPlan 时换算为帧号，修改帧率或截取范围后编辑仍附着在同一画面。
- **帧集签名**：Rust 抽帧时返回帧集签名（源文件大小 + 修改时间 + 起止 + 帧率 + 速度类型 + 真实帧数，格式见 §4.4）。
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

### 2.1 界面规格（逐帧模式）

**模式切换**
- 位置：舞台工具栏最左侧，`UiSegmented`（size sm）`[剪辑 Scissors | 逐帧 GalleryHorizontalEnd]`。
- “逐帧”在以下情况禁用，并用 tooltip 说明原因：
  - 无媒体：“先导入视频”；
  - 非桌面端：“需要桌面端”；
  - 预计帧数 > 600：“预计 N 帧，超过 600 帧上限：请缩短截取范围或降低帧率”。
- 进入逐帧模式：停止视频播放，检查器自动切到“帧”Tab；帧集未过期时直接复用，否则开始抽帧。
- 退出逐帧模式：停止逐帧播放，检查器回到进入前的 Tab；帧集保留缓存。

**工作区（逐帧模式）**
自上而下为舞台工具栏 → `FrameStage` → `FrameTimeline`。`PreviewStage` / `TimelineBar` 用 `v-show` 隐藏，保持挂载，避免视频元素与 ResizeObserver 重建。

`FrameStage`（替代预览舞台，同样的画布凹槽样式）：
- 当前帧 `<img>` 按输出宽高比适配居中。
- 叠加层：当前帧可见的文字图层（含旋转/弧形/斜体近似）与贴纸。
  - 文字可拖拽，坐标按 design §4.2 换算回源像素；
  - 选中图层显示强调色描边。
- CSS 近似效果：
  - 画质：全局或该帧覆盖值，复用剪辑模式同一套 CSS 滤镜合成；
  - 单帧特效：`grayscale(1)` / `invert(1)` / `sepia(.9)` / `contrast(1.6) saturate(1.4)`；
  - 颜色预设已烘焙在抽出的帧里，不重复叠加。
- 状态层：

  | 状态 | 显示 |
  | --- | --- |
  | 被跳过 | 半透明遮罩 + 斜纹 + 徽标“导出时跳过” |
  | 定格 | 右上角徽标“定格 ×R” |
  | 精确渲染中 | 左上角 Spinner |
  | 精确渲染完成 | 显示 PNG，左上角徽标“FFmpeg 渲染（未量化）”；切帧或编辑后自动退出 |

- 抽帧中：居中卡片（`UiProgress` + “正在抽取画面帧… 45%” + 取消按钮）。
- 抽帧失败或帧文件丢失：`UiEmptyState`（错误信息 + “重新抽帧”）。

`FrameTimeline`（替代播控时间栏，同样的卡片样式）由 `FrameTransport`（第一行）与 `FilmStrip`（第二行）组成。第一行为播控与信息：
- 左侧：首帧 / 上一帧 / 播放·暂停 / 下一帧 / 末帧，循环开关（Repeat，`pressed`）；
- 中部：“第 i / N 帧”与源时间 `0:01.30`；
- 右侧：输出摘要“输出 M 帧 · X.XX 秒”，以及（有修改时）“已修改 K 帧”徽标。K 只计有画质覆盖、单帧特效、跳过或生效定格的帧；逐帧文字不计入（由胶片条的 T 标记与文字图层的范围徽标表示）。

第二行为胶片条：
- 横向滚动，缩略图高 64px、宽按输出比例，`loading="lazy"`；
- 按显示顺序排列（倒放时反向）；
- 当前帧：2px 强调色外框；所选区间：强调色浅底 + 1px 描边；
- 被跳过：降低不透明度 + 斜纹；
- 左下角显示帧号；右上角显示编辑标记图标（Type / SlidersHorizontal / Sparkles / EyeOff / “×R”）；
- 点击选择，Shift+点击扩展选区；当前帧自动滚动到可见区域。

**“帧”检查器（FrameInspector，逐帧模式下作为检查器第一个 Tab，Film 图标）**

| 区块 | 内容 |
| --- | --- |
| 选区 | “第 9–11 帧（3 帧）”、源时间范围；“清除所选修改” |
| 帧时序 | 开关“导出时跳过”；“定格”下拉（×1 不定格 / ×2 / ×3 / ×5 / ×10，跳过时禁用）；摘要“保留 M 帧 · 输出 X.XX 秒” |
| 单帧特效 | `UiSegmented` [无 / 黑白 / 反色 / 复古 / 高反差] |
| 单独调整画质 | 开关“单独调整画质”（关 = 跟随全局）；开启后显示与全局一致的滑块组、预设快捷项和“恢复全局” |
| 本帧文字 | 当前帧可见的文字图层列表（范围标签；点击选中图层并切到“文字”Tab）；主按钮“为所选帧添加文字” |
| 精确渲染 | 按钮“FFmpeg 精确渲染当前帧”；说明“预览为近似效果；精确渲染与导出同一滤镜链（未做 GIF 调色板量化）” |
| 底部 | “清除全部逐帧修改”（危险按钮，二次确认） |

选区包含多帧且各帧取值不同时：
- 开关显示为中间态；
- 下拉显示“多个值”；
- 修改会写入所选每一帧。

**文字检查器（新增）**
- 每个图层新增“显示范围”：`UiSegmented` [全部帧 | 指定帧]。
- 选“指定帧”时显示：
  - “从第 a 帧 / 到第 b 帧” `UiNumberField`（1 起，显示顺序）；
  - “使用当前选择”按钮；
  - 源时间提示。
- 图层标签上显示范围徽标“9–11”。
- 剪辑模式中只有播放头处于范围内时，画布才显示该图层。

**逐帧模式锁定**
- 锁定项：
  - 截取范围、帧率、裁切开关与裁切框；
  - 输出宽度 / 尺寸预设、导出预设；
  - 视频预设（含变速 / 倒放）。
- 锁定表现：控件禁用，所在分组标题右侧显示锁图标；tooltip“逐帧模式中锁定，返回剪辑模式修改”。
- 格式可切换，不影响帧号。

**键盘（逐帧模式，焦点不在输入框时）**

| 按键 | 动作 |
| --- | --- |
| ← / → | 上一帧 / 下一帧 |
| Shift + ← / → | 扩展选区 |
| Home / End | 首帧 / 末帧 |
| 空格 | 播放 / 暂停 |
| Esc | 依次：关闭弹出层 → 退出精确渲染 → 选区收拢到当前帧 |

**二次确认**
- 新增通用 `ConfirmDialog`（`UiModal`），由 `confirmAction({title, message, confirmLabel, danger}) => Promise<boolean>` 驱动。
- 使用场景：
  - 清除全部逐帧修改；
  - MP4 保留原声且存在跳过/定格时导出（提示“原声不会随跳过/定格同步”）。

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
export interface FrameRange { start: number; end: number }      // 源顺序帧号，闭区间；仅在 RenderPlan 带 frameEdits 时有效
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

契约：
- `frameRange` 依赖帧集：只有 RenderPlan 带 `frameEdits` 时才生效。任一启用的文字图层带 `frameRange` 而计划没有 `frameEdits` 时，`render_gif` 与 `render_frame_preview` 返回 `INVALID_FRAME_EDITS`。前端只在有帧号有效的帧集时发送 `frameRange`（逐帧模式中，或导出/加入队列前自动校准之后）；没有帧集时逐帧文字图层不进入 RenderPlan，绝不当作全部帧导出。
- `frameRange` 被裁剪到 `[0, N−1]`；覆盖全部帧的范围等同于没有范围（不生成 `enable`）。
- `frameEdits.frameCount` 必须是抽帧返回的 `frameCount`：签名包含帧数，帧数不同即 `FRAME_EDITS_STALE`。

### 4.2 采样帧率与换算（`src/lib/frameMath.ts`，Rust 用同一公式）

- `sampleFps(fps, videoFilter)`：帧在源视频中的采样率。`fast2x` → `fps / 2`；其余 → `fps`。
- `frameDurationMs(fps, videoFilter)`：输出中每帧的时长。`slow05x` → `2000 / fps`；其余 → `1000 / fps`。
- `sourceMs(k) = round((startSecs + k / sampleFps) * 1000)`。
- `frameIndex(ms) = round((ms / 1000 − startSecs) * sampleFps)`。
- 预计帧数 `estimateFrameCount = max(1, round((endSecs − startSecs) * sampleFps))`：仅用于“是否超过 600 帧”的前置判断，导出以抽帧真实帧数为准。
  - 真实帧数可能比预计多 1 帧（最后一个源帧会延续到 `endSecs` 之后，如 0.5–1.54 s @ 10fps、20fps 源：预计 10，实际 11）。抽帧前用预计帧数判断，抽帧后再按真实帧数判断 600 帧上限。
  - 无帧集时，单帧精确渲染的帧号上限为 `⌈(endSecs − startSecs + 1/源帧率) × sampleFps⌉ + 1`（源帧率未知时为预计帧数 + 2）；帧号超过真实末帧时 FFmpeg 选不到帧，返回 `FRAME_OUT_OF_RANGE`。
- 文字 `frameSpan → frameRange`：
  - `start = ceil((startMs/1000 − startSecs)·sampleFps − tol)`；
  - `end = floor((endMs/1000 − startSecs)·sampleFps + tol)`；
  - `tol = 0.0005·sampleFps + 1e-6`：锚点是取整后的毫秒，最多偏 0.5 ms（即 `0.0005·sampleFps` 帧）；只用 `1e-6` 会丢掉边界帧（30fps 第 2 帧锚定在 67 ms → 2.01 → `ceil` 得 3）；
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
| `frameSetParamsKey` | string | 完整基准参数键（输入、起止、帧率、速度类型、裁切、宽度、颜色预设）：与帧集抽取时一致才可在逐帧模式中直接复用，否则进入逐帧模式时重新抽帧 |
| 帧号键（内部） | string | 只含决定帧号的参数（输入、起止、帧率、速度类型，与 Rust 签名一致）：与帧集一致时导出可直接换算帧号；裁切、宽度、颜色预设变化后导出不必重新抽帧 |
| `frameExtraction` | `{ status: idle\|extracting\|ready\|failed, progress, message, taskId, error }` | 抽帧任务 |
| `currentFrame` / `selection {start,end}` / `selectionAnchor` | number | 当前帧与区间选择（源顺序帧号） |
| `frameEditsBySource` | `{ overrides: Record<ms, {adjustments?, effect?}>, skipped: Record<ms, true>, holds: Record<ms, number> }` | 逐帧编辑（源时间键，持久化） |
| `isFramePlaying` / `frameLoop` | boolean | 播放 |
| `exactPreview` | `{ frame, dataUrl, loading, error } \| null` | 精确渲染结果 |
| `playheadMs` | number | 剪辑模式播放头（`timeupdate`/seek 更新），用于在剪辑画布上只显示落在范围内的逐帧文字；位于 `state/playback.ts`（播放头属于视频预览） |

派生：
- `effectiveAdjustments(k)`：有覆盖则用覆盖，否则用全局。
- `frameBadges(k)`：文字 / 画质 / 特效 / 跳过 / 定格。
- `playbackSequence`：输出顺序。排除跳过、按定格重复，倒放时整体反序；帧时长为 `frameDurationMs`。
- `hasFrameEdits`、`keptFrameCount`、`outputFrameCount`、`outOfRangeEditCount`（源时间超出当前截取范围的编辑数）。

源时间 → 帧号的冲突与生效规则（`frameMath.resolveFrameEdits`）：
- 同一类别的多个锚点换算到同一帧时，离该帧规范源时间 `sourceMs(k)` 最近的锚点生效，距离相同取较早的毫秒，与写入顺序无关；其余锚点保留但不生效。
- 写入某帧时先删除该类别中换算到该帧的全部锚点，再写到 `sourceMs(k)`，避免删除后旧锚点“浮现”。
- 跳过与定格落在同一帧：定格保留但不生效、不发送，取消跳过后恢复。
- 超出当前截取范围的修改暂停生效：不发送，不触发导出前校准，也不受 600 帧上限限制。

持久化：
- 草稿保存 `frameEditsBySource` 与图层 `frameSpan`（深拷贝）。
- RenderPlan 保存帧号形式与签名。
- 历史/队列“载入参数”用计划内 `startSecs`、`fps`、`videoFilter` 反算源时间。

清理：
- 两级新鲜度：完整基准键变化 → 下次进入逐帧模式时重新抽帧；帧号键变化 → 导出/加入队列前（存在作用于当前片段的逐帧内容时）重新抽帧校准。新帧集被采用时释放旧目录，被取代的抽帧结果到达后立即释放。
- 更换为不同的视频（导入或历史/队列“载入参数”）：清空逐帧修改、释放帧目录，保留的文字图层转为全部帧图层（清除 `frameSpan`）；重新选择同一文件只释放帧集（文件可能已修改），保留逐帧修改与显示范围。
- 重置工作区：清空编辑并释放帧目录。
- 逐帧模式中“载入参数”先返回剪辑模式；套用模板只套用文字样式与格式，不改变被锁定的导出预设。
- 抽帧中、抽帧失败或帧文件丢失时，旧帧集不可浏览也不可编辑：停止逐帧播放与精确渲染，检查器显示对应空状态，导航键与空格不生效。
- 播放中选区随当前帧收拢，暂停后检查器与编辑作用于画面上的帧。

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

帧集签名：`v2:{文件字节数}:{mtime_ms}:{start_ms}:{end_ms}:{fps}:{速度类型}:{帧数}`。速度类型为 `fast2x` / `slow05x` / `normal`（倒放与颜色预设不改变帧集）。抽帧用实际写出的帧数签名；导出校验用 `frameEdits.frameCount` 重新计算，与 `frameEdits.signature` 比对。

### 4.5 规范滤镜顺序（导出）

~~~text
[0:v] crop? , scale=W:{-1|-2}:flags=lanczos , [fast2x: setpts=0.5*PTS ,] fps=F , 颜色预设? , [slow05x: setpts=2.0*PTS]   ← 基础链（抽帧同此）
    , 全局画质各滤镜                                                                   ← 画质（无逐帧画质/特效时）
    , split[pf_main][pf_side];[pf_main]全局画质[pf_global];                            ← 画质 + 特效（有逐帧画质/特效时）
      [pf_side]scale,全局画质:enable=仅有特效的帧,每组覆盖画质:enable=组内帧,单帧特效:enable=特效帧,scale[pf_edit];
      [pf_global][pf_edit]interleave,select='eq(mod(n,2),修改帧(floor(n/2)))',settb=1/F,setpts=N*M,fps=F/M
    , drawtext[:enable=…] / 高级文字 pad 的 overlay[:enable=…]（逐字 overlay 全部带 enable）   ← 文字
    , 贴纸 overlay                                                                    ← 贴纸
    , select='not(between(n,a,b)+…)' , settb=1/F , setpts='(N+gte(N,K1+1)*(R1-1)+clip(N-a,0,b-a+1)*(R-1)+…)*M' , fps=F/M , tpad=stop_mode=clone:stop=R_last-1   ← 帧时序（仅有删除/定格时）
    , fps=F/2                                                                         ← 仅 slow05x 且无时序链
    , reverse                                                                         ← 仅倒放预设
    , GIF：split[g][p];[p]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[pl];[g][pl]paletteuse=dither=D
      WebP：null ； AVIF/MP4：format=yuv420p
~~~

说明：
- 无逐帧修改时，滤镜图只因 implementation.md §3.3 列出的全局修复而与现状不同：`fast2x` 采样位置、`reverse` 位置、`slow05x` 末尾的 `fps=F/2`、GIF 调色板尾部、drawtext 转义、高级文字 pad 时长；其余逐字节一致。
- 求和表达式（`enable`、`select`、`setpts` 与旁路 `select` 中的 `between(…)+…`、`gte(…)*…+…`）每 32 项分组加括号并逐层嵌套：FFmpeg 9.0.2 在平铺约 100 项时报 “Cannot allocate memory”（`enable` 101 项、`select`/`not()` 100 项、`setpts` 98 项即失败）。删除后序号连续、倍数相同的定格合并为一项 `clip(N-a,0,b-a+1)*(R-1)`。
- 逐帧画质/特效走旁路分支：
  - 原因：FFmpeg 的像素格式协商作用于整条链，内联的逐帧滤镜会改变所有帧的格式转换（复古 `colorchannelmixer` 只支持 RGB，使整段 MP4 经 yuv420p→rgb24→yuv420p；`eq`/`hue`/`unsharp` 只支持 YUV，缩放后的 GIF 每帧最多差约 100 级）；内联的全局暗角在被覆盖帧上跳过后，其后所有帧的抖动噪声也会错位。
  - 主路径与无逐帧修改时完全相同；旁路两侧的 `scale` 让旁路滤镜自行协商格式；`split`、`interleave`、`select` 接受任意格式。未修改的帧与无逐帧修改时逐位一致（GIF 调色板前、MP4、WebP，含文字与贴纸，已用 sidecar 矩阵测试验证）。
  - `interleave` 对同一时间戳先输出主路径帧，`select` 在修改帧上取旁路帧、其余取主路径帧。`interleave` 把时间基改为微秒、丢失帧率，且流结束时间等于最后一帧时间戳（单独的 `fps` 会丢掉最后一帧），所以用 `settb=1/F,setpts=N*M,fps=F/M` 重建时间戳与帧率（slow05x 时 `M=2`）。
  - 覆盖帧只用覆盖参数（不叠加全局画质）；只有特效的帧在旁路上先应用全局画质再叠加特效；全部参数为 0 的覆盖帧只是去掉全局画质。
- 时序链的帧号含义：
- 时序链的帧号含义：
  - `K` 为删除后的新序号：`K' = K − |{跳过帧 < K}|`；
  - `M = 2`（slow05x）否则 `1`；
  - `settb=1/F` 使 `setpts` 不受上游 overlay 改变时间基的影响；
  - 最后一个保留帧的定格用 `tpad`，其余用 `setpts` 平移 + `fps` 补帧。
- 颜色预设（黑白/高反差/复古/反色）仍在画质之前，与现状一致。
- 高级文字 pad 时长 = 片段时长（slow05x 加倍）+ 60 s。基础链可能在片段时长之后再输出一帧（最后一个源帧延续到 `endSecs` 之后，且时长按两位小数向下取整）；`overlay=…:eof_action=pass` 让输出逐帧跟随主流，pad 更长也不会增加帧，但 pad 提前结束会让末帧丢失文字（如 0–1.003 s @ 15fps 的第 16 帧）。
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
| `extract_frames`（async） | 前端→Rust | `plan: RenderPlan`、`taskId: string`（`[A-Za-z0-9_-]{1,64}`，每次抽帧用新的 taskId） | `FrameSetResult`；过程中发 `frames_progress {taskId, progress, message}` | `INVALID_TASK_ID`（格式非法或正在使用）、`INPUT_NOT_FOUND`、`INVALID_TIME_RANGE`、`TOO_MANY_FRAMES`、`TEMP_DIR_UNAVAILABLE`、`FFMPEG_UNAVAILABLE`、`FFMPEG_FAILED`、`CANCELLED`、`NO_FRAMES` |
| `cancel_render`（既有） | 前端→Rust | `taskId` | — | 既有（`TASK_NOT_FOUND`，见下方抽帧取消语义） |
| `release_frames`（async） | 前端→Rust | `dir` | `()` | `INVALID_FRAMES_DIR`（不在本实例受管 frames 目录内） |
| `render_frame_preview`（async） | 前端→Rust | `plan`、`frameIndex`、可选 `taskId`（规则同 `extract_frames`，每次新建） | `data:image/png;base64,…` | `FRAME_OUT_OF_RANGE`、`FFMPEG_FAILED`、`TIMEOUT`（30s）、`CANCELLED`（`cancel_render(taskId)`，取消语义与抽帧相同，含提前取消）、`INVALID_TASK_ID`，以及与 `render_gif` 相同的计划校验错误（含 `INVALID_FRAME_EDITS`、`FRAME_EDITS_STALE`） |
| `render_gif`（扩展） | 前端→Rust | plan（含 `frameEdits`、`textLayers[].frameRange`） | 既有 `render_*` 事件 | 新增 `INVALID_FRAME_EDITS`、`ALL_FRAMES_SKIPPED`、`FRAME_EDITS_STALE` |

- 抽帧输出：`{instanceRoot}/frames/{taskId}-{seq}/frame_%05d.jpg`，使用 `-fps_mode passthrough -start_number 0 -q:v 2`，文件序号 = 帧号。
  - 每次抽帧新建目录（`seq` 进程内唯一），从不删除已有目录：同一 taskId 再次抽帧、或仅大小写不同的 taskId（macOS/Windows 文件系统不区分大小写）都不会破坏仍在使用的帧集；
  - 路径中的 `%` 写作 `%%`（image2 把输出路径中的每个 `%` 当作格式指令）。
- 抽帧取消语义（`cancel_render(taskId)`）：
  - 抽帧已登记该 taskId：取消生效，命令返回 `CANCELLED` 并删除帧目录；FFmpeg 已结束但命令尚未返回时同样生效；
  - 命令尚未登记该 taskId（`extract_frames` 刚发出）：`cancel_render` 返回 `TASK_NOT_FOUND`，但取消会保留 10 秒（最多 64 个），随后到达的抽帧直接返回 `CANCELLED`，不启动 FFmpeg；
  - 命令已返回：取消无效（返回 `TASK_NOT_FOUND`），前端须自行 `release_frames` 不再需要的结果。
- 退出（`RunEvent::Exit`）：先禁止新的 FFmpeg 进程与抽帧，标记所有待启动的抽帧为取消，杀死并回收所有 FFmpeg 进程，删除仍在登记中的导出的输出文件，然后删除实例根目录。
- `render_gif` 有 `frameEdits` 时：
  - 用 `frameEdits.frameCount` 重新计算签名（含帧数），与 `frameEdits.signature` 比对；
  - 校验帧号 < `frameCount`、无重复、跳过与定格不冲突、至少保留 1 帧、`repeat ∈ [2,60]`、输出总帧数 ≤ 3600、文字图层 ≤ 16。

## 6. 安全和权限

- 所有 FFmpeg 参数为结构化 `Vec<String>`；滤镜图中的数字由 Rust 整数生成，用户文字经修正后的 `escape_drawtext` 转义（`expansion=none` + 选项级转义 + 图级引号）。
- 受管根目录：`{按用户私有的基目录}/instances/{pid}-{startNanos}/`，内含：
  - `.lock`：本实例持有排他锁（`std::fs::File::lock`）；
  - `frames/{taskId}-{seq}/`、`graphs/{taskId}.txt`。
- 按用户私有的基目录：
  - Unix：`std::env::temp_dir()/meme-studio-{uid}`，权限 0700；只有当它是本用户拥有、他人无任何权限的真实目录（非符号链接）时才使用，否则（Linux 共享 `/tmp` 中被他人抢先创建、权限被放宽或是符号链接）改用新建的 `meme-studio-{uid}-{pid}-{nanos}`；其下各级目录均以 0700 创建。uid 取自新建探测目录的属主，不新增依赖；
  - Windows：`%TEMP%\meme-studio`（`%TEMP%` 本身按用户隔离）。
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
