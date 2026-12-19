# 需求调研：逐帧预览与精修 (frame-editor)

- 状态：ready-to-merge
- Feature slug：frame-editor
- 分支：feature/frame-editor
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 背景和问题

用户原话：“增加一个预览功能，GIF 不是可以每帧都能抽出来吗？然后再增加一个每帧画面，预览可以切换每帧，每帧都能 P 文字这些、修改画质这些，尺寸就不行了，反正按这个思路增加具体需求你定。”

现状：

1. 画布预览的是**源视频**（原生 `<video>` 循环播放或抽帧降级），不是最终动图。用户无法在导出前看到“按目标帧率抽完之后到底有哪些帧”，也无法确认文字、画质在某一帧上的最终样子。
2. 文字图层、贴纸、画质调节都是**全片段统一生效**。表情包常见的玩法（某一帧突然出现“？？？”、关键一帧反色闪烁、定格在最后一帧、删掉几帧做卡顿/鬼畜节奏）都无法实现。
3. 尺寸、裁切、帧率属于全局输出参数，用户明确表示“尺寸就不行了”（不需要逐帧改尺寸），这与 GIF 的“所有帧共享逻辑画布尺寸”一致。

## 2. 用户和场景

- 场景 A（逐帧检查）：截取 2 秒 @ 12fps 的片段 → 进入逐帧模式 → 左右键逐帧查看 24 帧真实输出画面，确认关键表情落在哪一帧。
- 场景 B（单帧加字）：在第 9 帧（人物瞪眼）加一行“？？？”，只在第 9–11 帧显示。
- 场景 C（单帧画质/特效）：第 12 帧单独提亮、提高对比；第 15 帧反色闪一下。
- 场景 D（节奏）：删除开头 2 帧废帧；最后一帧停留 ×5 形成定格；中间某帧停留 ×2 制造卡顿。
- 场景 E（核对）：对当前帧执行“精确渲染”，看到 FFmpeg 真实输出效果（与导出同一条滤镜链）。

典型规模：1–6 秒、8–30fps → 8–180 帧；上限按 600 帧设计。

## 3. 现有方案调研

| 工具 | 逐帧能力 | 借鉴/取舍 |
| --- | --- | --- |
| ezgif.com Frame Editor | 拆帧列表、逐帧跳过、逐帧延迟、逐帧加字 | 借鉴“跳过帧 + 帧延迟”的心智；其逐帧加字需要逐帧重复操作，本方案用“显示范围”一次覆盖多帧 |
| ScreenToGif（Windows，开源） | 帧胶片条、删除/复制帧、帧延迟、逐帧叠加文字/画笔、播放预览 | 借鉴底部胶片条 + 多选 + 批量应用；不做画笔 |
| Photoshop 时间轴“帧动画” | 每帧图层可见性、帧延迟 | 借鉴“图层在某些帧可见”的模型（文字图层 + 显示范围） |
| 剪映 / CapCut | 关键帧动画 | 关键帧插值超出本次范围 |

结论：最贴合用户描述的是 ScreenToGif/ezgif 式“胶片条 + 当前帧属性”的帧编辑器，但文字采用“图层 + 帧范围”模型以减少重复劳动。

## 4. 技术调研

### 4.1 FFmpeg 时间线编辑（timeline editing）

- `drawtext`、`eq`、`hue`、`unsharp`、`gblur`、`vignette`、`negate`、`colorchannelmixer`、`overlay` 均支持 `enable` 表达式（sidecar FFmpeg 9.0.2 `-filters` 中带 `T` 标记，2026-12-17 实测）。
- `enable='between(n\,a\,b)'` 中的 `n` 为进入该滤镜的帧序号（从 0 开始）。在 `crop → scale → fps → 颜色预设 → 画质 → 文字 → 贴纸` 链路中不存在丢帧/插帧滤镜，因此 `n` 恒等于 `fps` 输出的帧序号。
- **实验 1**（`/tmp` 下临时样片，`-ss 1 -t 1`，`fps=10`）：全局 `eq=brightness=0.3:enable='not(between(n,2,3))'` + 覆盖 `eq=brightness=-0.3:enable='between(n,2,3)'` + `negate=enable='between(n,5,5)'` + `drawtext=...:enable='between(n,4,6)'` + `select='not(between(n,0,0)+between(n,8,8))'` + `loop=loop=2:size=1:start=4` + `setpts=N/(10*TB)` → GIF 共 10 帧、时长 1.000s；拼图核对：第 2–3 帧变暗、第 5 帧反色、第 4–6 帧有字、第 0/8 帧被删除、第 5 帧重复 3 次。**全部符合预期。**
- **实验 2**：`overlay=...:enable='between(n,2,2)'` 之后再 `reverse` → 红块出现在输出第 7 帧（= 10−1−2）。说明把倒放放到叠加之后，逐帧索引可以始终按“源顺序帧号”定义，与倒放无关。
- 表达式整体用单引号包裹（`enable='between(n,3,5)+between(n,9,9)'`），或不加引号时把逗号写成 `\,`；表达式只由 Rust 整数拼出。滤镜图作为单个 argv 元素传给 FFmpeg（不经过 shell），不存在 shell 注入面。

### 4.2 删除帧与定格

- 删除：`select='not(between(n,a,b)+...)'`，相邻帧合并为区间以控制表达式长度。
- **`loop` 滤镜不可用于定格**（实验 3）：
  - 不经 `select` 时，`loop=loop=1:size=1:start=K` 重复的是第 K−1 帧；`start=0` 与 `start=1` 都重复第 0 帧；
  - 经过 `select` 后表现又不同；
  - 实验 1 中 `loop` 的结果恰好正确，属于偶然。
- **采用的定格链**（实验 4，20 帧删第 3/7 帧、定格删后第 4 帧 ×2、末帧 ×3）：
  - 链：`select='not(eq(n,3)+eq(n,7))',settb=1/F,setpts='(N+gte(N,K1'+1)*(R1-1)+…)*M',fps=F/M,tpad=stop_mode=clone:stop=R_last-1`；
  - `setpts` 把定格帧之后的帧整体后移，留出空位；`fps` 用前一帧（即定格帧）补齐空位；
  - 最后一个保留帧没有后继帧，用 `tpad` 克隆；
  - `M` 为慢放倍数（0.5x 慢放时为 2）；
  - 结果：21 帧、2.1s，帧序精确。
- **实验 5**（2026-12-17，亮度编码样片：第 i 帧亮度 = 4i+5，回读 1×1 像素还原帧号）：

  | 组合 | 输出帧数 | 时长 | 帧序 |
  | --- | --- | --- | --- |
  | 贴纸 overlay + 时序链 | 21 | 2.1s | 精确 |
  | 时序链 + `reverse`（GIF / MP4 / WebP） | 21 | 2.1s | 精确反序 |
  | 0.5x（基础链 `setpts=2.0*PTS`）+ 时序链（M=2，`fps=10/2`） | 21 | 4.2s | 精确 |
  | 2x：`setpts=0.5*PTS` 放在 `fps` 之前 | 10 | 1.0s | 均匀取源帧 |
  | 2x + 时序链 | 11 | 1.1s | 精确 |

  overlay 之后时间基在该实验中保持 1/F；仍在时序链中加入 `settb=1/F`，避免其他输入组合改变时间基。

### 4.2.1 既有缺陷（后端调研实测，均影响逐帧功能）

| 编号 | 缺陷 | 修复 |
| --- | --- | --- |
| B1 | 2x 提速 `fps=F,setpts=0.5*PTS` 使 PTS 截断，编码端丢帧：20 帧只输出 11 帧，帧号与输出序号错位 | `setpts=0.5*PTS` 移到 `fps` 之前 |
| B4 | `palettegen=stats_mode=diff` 只统计“前一帧”中变化的像素，最后一帧独有的颜色永远不进调色板：末帧红块输出为灰色 | 调色板支路末尾补 1 帧黑帧：`tpad=stop=1:stop_mode=add:color=black` |
| B5 | `escape_drawtext` 使用 shell 习惯写法：`'` 吞掉后续选项，`%` 导出失败，`\` 丢失 | `expansion=none` + 选项级转义（`\`、`'`、`:`）+ 图级单引号 |
| B6 | WebP + 高级文字生成只有标签的链 `[v_1][vout]`，FFmpeg 报 “No such filter: ''” | 改为 `[v_1]null[vout]` |
| B8 | 所有命令为同步命令，在主线程执行 | 新命令使用 `async` + `spawn_blocking` |

### 4.3 抽帧

- 与导出共用前段链路：`-ss S -t D -i input` + 基础链（`crop,scale,[2x 提速],fps,颜色预设,[0.5x 慢放]`）→ `-fps_mode passthrough -start_number 0 -q:v 2 frame_%05d.jpg`。image2 默认从 1 编号，必须 `-start_number 0` 才能让文件序号 = 帧号。
- 奇数尺寸（321×181）JPEG 输出正常。
- 性能：8 秒 @ 30fps、480px 宽 → 240 帧，耗时 0.24s（Apple M 系列，合成样片），磁盘 1.9 MB；真实视频单帧约 10–40 KB，600 帧约 6–24 MB。
- 单帧精确渲染：完整滤镜链末尾追加 `select='eq(n\,K)'` + `-frames:v 1 -f image2pipe -c:v png -` 输出到 stdout，样例 19 KB PNG。

### 4.4 命令行长度

- Windows `CreateProcess` 命令行上限 32767 字符。各部分长度：
  - 一个带样式的 10 字中文 drawtext 约 260 字符；
  - 一个 10 字弧形文字图层约 4240 字符（逐字 pad + overlay）；
  - 一组完整画质覆盖约 250 字符。
  因此数个弧形文字或上百个覆盖组即可逼近上限。现状超长时 `spawn` 失败，被误报为 `FFMPEG_UNAVAILABLE`。
- `-filter_complex_script` 在 9.0.2 中已移除（“Unrecognized option”）。`-/filter_complex <file>` 从文件读取滤镜图，sidecar 9.0.2 实测可用；Windows 使用 yt-dlp FFmpeg-Builds master（≥ 7.0），同样支持该语法，但未实机验证。
- 使用规则：存在逐帧修改或滤镜图超过 8 KiB 时写入任务临时文件；进程退出后在所有分支（成功/失败/取消）删除。

### 4.5 前端显示抽出的帧

- `tauri.conf.json` 已启用 `assetProtocol`（scope `**`），`convertFileSrc(path)` 可直接把临时目录 JPEG 显示为 `<img>`，无需 base64 传输。
- 胶片条使用 `loading="lazy"` 缩略图；播放预览通过定时切换 `src`。

## 5. 已确认事实

- 现有导出链路顺序：`crop → scale → fps → 视频预设(含 setpts 变速 / reverse) → 画质 → 文字(drawtext 或 color+overlay 高级文字) → 贴纸 overlay → 格式/调色板`。
- Rust 侧现有校验：文字图层 ≤ 6 个（前端限制 4 个）；文字字号 8–512 为源像素；画质各项范围与前端滑块一致。
- 现有进度按 `out_time / (end − start)` 计算，2x 提速约停在 50%，0.5x 提前封顶。
- 现有高级文字（旋转/斜体/弧形）通过 `color` 源 + `drawtext` + `overlay` 合成，`overlay` 支持 `enable`。
- 文字/贴纸坐标存储在**源视频像素坐标系**，导出时按裁切偏移与 `outputWidth / cropWidth` 缩放映射（`scale_text_overlay`）。
- 渲染任务基础设施：`RenderState.processes`（taskId → 子进程）+ `cancel_render` 可终止任意已登记进程。

## 6. 当前假设

- 逐帧编辑的帧集合以“当前截取范围 + 帧率 + 裁切 + 输出宽度 + 颜色预设”为基准；用户在逐帧模式中不修改这些参数（锁定），退出后修改则重新抽帧。
- 帧编辑锚定在**源视频时间**（毫秒），而不是帧序号：修改帧率或截取起点后，编辑仍附着在同一画面内容上，超出新范围的编辑暂停生效而不删除。
- 每帧画质采用“覆盖”语义（该帧使用自己的整套参数，替代全局画质）；单帧特效（黑白/反色/复古/高反差）采用“叠加”语义。

## 7. 未决问题

- 逐帧贴纸（多个贴纸各自帧范围）需要多路 `-i` 输入与链式 overlay，本次不做，记录为后续。
- 撤销/重做（Undo/Redo）全局能力缺失，本次不做。
- MP4 带音轨时删除/定格帧会改变视频时长，音轨不随之剪辑（提示用户，见 requirements）。

## 8. 调研结论和决策

| 结论/决策 | 理由 | 影响 |
| --- | --- | --- |
| 单次 FFmpeg 管线 + `enable` 表达式实现逐帧文字/画质/特效 | 实验验证可行；无需拆成图片序列多次编码，性能与现有导出一致 | 修改 `build_filter_graph` |
| 倒放移到叠加与帧时序之后；2x 提速移到 `fps` 之前；0.5x 留在基础链 | 帧索引与倒放、总帧数无关；修复 2x 丢帧；三种速度预设与时序链组合均实测精确（实验 5） | 链路顺序调整，需回归旧用例；2x 输出帧数由“丢帧后的不均匀帧”变为均匀帧 |
| 定格使用 `setpts` 平移 + `fps` 补帧 + `tpad`，不用 `loop` | `loop` 存在差一且表现随上游变化（实验 3） | 时序链需要计算删后序号 |
| 顺带修复 B1/B4/B5/B6 | 这些缺陷会让逐帧文字消失、末帧颜色丢失、特殊字符导出失败 | 全局导出行为小幅变化，记录在 implementation.md |
| 抽帧输出 JPEG 到受管临时目录，前端用 asset 协议显示 | 速度快、体积小、无需 IPC 传大图 | 需要临时目录生命周期管理 |
| 编辑按源时间锚定 | 改帧率/起点后编辑不乱序 | 前端需要换算函数 |
| 长滤镜图走 `-/filter_complex <file>` | 规避 Windows 命令行长度上限 | 需要任务级临时文件清理 |
| 上限 600 帧 | 覆盖 20s@30fps；控制磁盘与 DOM 数量 | 超限时给出明确提示 |

## 9. 参考资料和实验记录

- 实验命令与结果见第 4 节（临时样片由 `ffmpeg -f lavfi gradients + drawbox + drawtext 帧号` 生成，位于 `/tmp`，不入库）。
- FFmpeg 文档：Timeline editing（`enable` 选项）、`select`、`loop`、`setpts`、`-/option` 从文件读取参数。
- ScreenToGif 编辑器、ezgif Frame Editor 交互参考。
