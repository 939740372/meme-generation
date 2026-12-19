# 详细实现文档：逐帧预览与精修 (frame-editor)

- 状态：ready-to-merge
- Feature slug：frame-editor
- 分支：feature/frame-editor（基于 feature/modern-desktop-ui 堆叠，见 §3.1）
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 文件和模块计划

### 1.1 Rust（`src-tauri/`）

| 路径 | 变更 | 目的 |
| --- | --- | --- |
| `src/frame_edits.rs` | 新增 | 见下方“frame_edits.rs 内容” |
| `src/frames.rs` | 新增 | 见下方“frames.rs 内容” |
| `src/lib.rs` | 修改 | 见下方“lib.rs 修改” |

`frame_edits.rs` 内容：
- `FrameRange` / `FrameOverride` / `FrameHold` / `FrameEdits` 结构体；
- `NormalizedFrameEdits`：去重、排序、分组后的内部表示；
- `validate_frame_edits`；
- `merge_runs`（连续帧号合并为区间）；
- `enable_expr` / `not_enable_expr`；
- `timing_chain(F, M, N, skipped, holds)`；
- `effect_filter`（四种单帧特效）；
- `frame_signature`（源文件大小 + 修改时间 + 起止 + 帧率 + 速度类型）；
- `speed_class`；
- 单元测试。

`frames.rs` 内容：
- 实例根目录 `instance_root()`，内含 `.lock` 排他锁；`sweep_stale_instances()`、`cleanup_instance_root()`；
- `TempDirGuard`（RAII）；
- `validate_task_id`；
- 三条 async 命令：`extract_frames`、`release_frames`、`render_frame_preview`；
- 单元测试 + `#[ignore]` 集成测试。

`lib.rs` 修改：
- 结构体：
  - `mod frame_edits; mod frames;`；
  - `RenderPlan.frame_edits`、`TextOverlay.frame_range`（`#[serde(default)]`）；
  - `ImageAdjustments` 派生 `Hash`；
  - `scale_text_overlay` 改为结构体更新语法 `..text.clone()`。
- 滤镜图构建：
  - 抽取 `base_chain(plan)`；
  - 抽取 `drawtext_filter(style, content, fontfile, anchor, enable)`，合并 5 份重复 drawtext 代码；
  - `build_image_adjustments_filter` 拆为返回 `Vec<String>` 的 `image_adjustment_parts`；
  - `build_filter_graph` 按 design §4.5 重排，注入逐帧 `enable`、时序链、`reverse`。
- 缺陷修复：
  - B1：2x 提速移到 `fps` 之前；
  - B4：调色板尾部补帧；
  - B5：`escape_drawtext` 重写（`expansion=none`）；
  - B6：WebP 尾部 `null[vout]`。
- 校验：`validate_render_plan` 中文字图层上限改为 16，增加逐帧校验与签名校验。
- 进程与参数：
  - `build_ffmpeg_args_with_hw` 支持 `-/filter_complex <file>`（存在逐帧修改或 > 8 KiB）；
  - `task_id` 在 spawn 前生成；
  - `run_render` 持有 `TempDirGuard`，进度改按 `frame=` 计算（回退 `out_time`/速度系数）。
- 注册与生命周期：
  - 注册新命令；
  - `run()` 改为 `.build()?.run(|_, e| …)`：`RunEvent::Exit` 时终止全部子进程并删除实例根目录；
  - `setup` 中执行 `sweep_stale_instances()`。

### 1.2 前端（`src/`）

| 路径 | 变更 | 目的 |
| --- | --- | --- |
| `lib/desktop.ts` | 修改 | 新类型；`extractFrames`、`releaseFrames`、`renderFramePreview`、`onFramesProgress` 包装；浏览器回退 |
| `lib/frameMath.ts` | 新增 | 纯函数，只使用 `import type`，便于 Node 直接运行测试，见下方列表 |
| `state/frames.ts` | 新增 | 见下方列表 |
| `state/textLayers.ts` | 修改 | `frameSpan`；图层上限 16；`addTextLayerForFrames(range)`；`isLayerVisibleAt(layer, ms)`；`setLayerFrameSpan` |
| `state/workspace.ts` | 修改 | `buildRenderPlan`：`frameEdits` + 图层 `frameRange`，剔除范围外图层；`resetWorkspace` 清理逐帧状态 |
| `state/playback.ts` | 修改 | `playheadMs` 跟踪；`pausePreview()`（进入逐帧模式时停止视频）。换视频时释放帧集在 `workspace.chooseVideo` |
| `state/drafts.ts` | 修改 | 草稿保存/恢复 `frameEditsBySource` 与图层 `frameSpan`（自动保存 watch 增加来源） |
| `state/history.ts` / `state/queue.ts` | 修改 | 载入计划时恢复逐帧编辑；历史记录保存实际渲染的计划 |
| `state/templates.ts` | 修改 | 存为模板时排除带 `frameSpan` 的图层 |
| `state/render.ts` | 修改 | 导出前调用 `workspace.prepareFrameExport()`（必要时 `ensureFreshFrameSet()` 校准；全部跳过 / 超过 3600 帧时阻止；MP4 原声 + 时序修改时确认提示）；`FRAME_EDITS_STALE` 时重新校准并重试一次；校准中“取消”取消抽帧；历史记录实际渲染的计划。加入队列（`state/queue.ts`）同样调用 `prepareFrameExport()` |
| `components/frames/FrameStage.vue` | 新增 | 当前帧图像 + 叠加层（文字/贴纸，复用舞台拖拽坐标换算）+ CSS 近似画质/特效 + 精确渲染图层 + 抽帧进度/失败占位 |
| `components/frames/FrameTimeline.vue` | 新增 | 逐帧模式底部卡片：第一行 `FrameTransport`，第二行 `FilmStrip`（design §2.1） |
| `components/frames/FilmStrip.vue` | 新增 | 缩略图条（按显示顺序）、标记、点击/Shift 选择、自动滚动 |
| `components/frames/FrameTransport.vue` | 新增 | 首/上/播放/下/末帧、循环、帧计数、输出帧数与时长 |
| `components/frames/FrameInspector.vue` | 新增 | 所选帧信息、跳过、定格（UiSelect）、单帧特效（UiSegmented）、画质覆盖（滑块组 + 预设 + 恢复全局）、该帧文字列表与“添加文字”、精确渲染、清除修改 |
| `components/stage/StageToolbar.vue` | 修改 | “剪辑 / 逐帧”分段切换 |
| `components/inspector/InspectorPanel.vue` | 修改 | 逐帧模式增加“帧”Tab 并默认选中 |
| `components/inspector/TextInspector.vue` | 修改 | 图层“显示范围”（全部帧 / 指定帧），图层列表范围标记 |
| `components/inspector/CanvasInspector.vue`、`ExportInspector.vue`、`components/stage/TimelineBar.vue` | 修改 | 逐帧模式锁定截取/帧率/裁切/尺寸/预设并提示 |
| `components/stage/PreviewStage.vue` | 修改 | 剪辑模式仅显示播放头处于范围内的逐帧文字 |
| `components/dialogs/ConfirmDialog.vue` | 新增 | 通用二次确认弹窗（`UiModal`），由 `state/ui.ts` 的 `confirmAction({ title, message, confirmLabel, danger })` 驱动 |
| `state/ui.ts` | 修改 | `confirmAction()` 状态与 Promise 结果 |
| `state/keyboard.ts` | 修改 | 逐帧模式快捷键路由（← → Shift+← → Home End 空格 Esc，输入框聚焦时不拦截，沿用焦点来源规则） |
| `App.vue` | 修改 | 逐帧模式下舞台区域切换为 `FrameStage + FilmStrip + FrameTransport`；键盘快捷键路由 |
| `tests/frameMath.test.ts` | 新增 | `node --test` 单元测试（Node 22 原生类型剥离，无新依赖） |
| `package.json` | 修改 | 新增脚本 `"test:unit": "node --test \"tests/**/*.test.ts\""`（不新增依赖；Node 22 的 `node --test tests/` 把目录当作模块入口，报 `MODULE_NOT_FOUND`） |

`lib/frameMath.ts` 提供的纯函数：
- `sampleFps`、`frameDurationMs`；
- `sourceMsForFrame`、`frameForSourceMs`、`spanToRange`、`rangeToSpan`；
- `displayIndex`、`estimateFrameCount`；
- `mergeRuns`、`playbackSequence`；
- `cssFilterForAdjustments`、`cssFilterForEffect`；
- `outputToSourcePoint`。

`state/frames.ts` 提供：
- 状态：模式、帧集、抽帧任务、选区、`frameEditsBySource`、播放、精确渲染；
- 方法：`enterFrameMode`、`exitFrameMode`、`ensureFreshFrameSet`、`buildFrameEditsForPlan`、`restoreFrameEditsFromPlan`、`clearFrameEdits`、`releaseCurrentFrameSet`。
- 完整清单与语义见 `src/state/frames.ts` 各导出的注释（组件只通过 `@/state` 调用）。

状态模块分层（在 modern-desktop-ui design §10 的基础上）：`frames` 位于第 5 层（依赖 ui、session、media、timeline、crop、exportSettings、textLayers、effects、playback）；`keyboard`、`drafts` 升为第 6 层，`workspace` 第 7 层，`history` 第 8 层，`queue` 第 9 层，`render` 第 10 层。精确渲染需要完整导出计划，而 `buildRenderPlan` 在更高层：`workspace.ts` 在模块加载时调用 `registerFramePlanBuilder(buildRenderPlan)`。导出前检查 `prepareFrameExport()` 放在 `workspace.ts`，供 `queue` 与 `render` 共用。

### 1.3 文档

| 路径 | 变更 |
| --- | --- |
| `docs/features/frame-editor/*.md` | 五份文档 |
| `TODO.md` | P4 增加逐帧编辑条目 |

## 2. 实现步骤

1. 文档：五份 feature 文档 + `TODO.md`，单独提交（`docs: plan frame editor`）。
2. Rust 纯逻辑（`frame_edits.rs`）与单元测试：
   - 区间合并、enable 表达式、时序链字符串；
   - 校验错误码、签名格式、特效映射。
3. Rust 滤镜图重构：
   - `base_chain`、`drawtext_filter`、`image_adjustment_parts`；
   - 先保证无逐帧修改时输出与旧实现一致（既有 41 个测试全绿，修改仅限有意修复的断言）；
   - 再注入逐帧能力与 B1/B4/B5/B6 修复。
4. Rust 任务基础设施：
   - 实例根目录与锁、`TempDirGuard`、`-/filter_complex` 文件、按帧进度；
   - `extract_frames` / `release_frames` / `render_frame_preview`、退出清理。
5. Rust `#[ignore]` 集成测试，使用亮度编码样片 + 1×1 回读：
   - 速度预设 × 格式帧数；
   - 删除/定格帧序；
   - enable 只影响目标帧；
   - 转义与 `textfile` 渲染一致；
   - GIF 末帧颜色；
   - WebP + 旋转文字；
   - 抽帧数 = 导出数；
   - 单帧 PNG。
6. 前端：
   - `desktop.ts` 类型与包装；
   - `frameMath.ts` + `tests/frameMath.test.ts`；
   - `state/frames.ts`；
   - 既有状态模块接入（计划、草稿、历史、队列、模板、重置、换视频）。
7. 前端组件：
   - 逐帧舞台、胶片条、播控、帧检查器；
   - 模式切换、文字显示范围、锁定提示；
   - 键盘路由。
8. 浏览器验证：Playwright + Tauri mock。
   - mock 的 `extract_frames` 通过 harness `/extract` 调用真实 sidecar；
   - 截图覆盖抽帧中、胶片条、选区、文字范围、精确渲染；
   - 捕获 `render_gif` 计划 JSON 作为 Rust 测试夹具。
9. 对抗式审查（滤镜图正确性、状态/持久化一致性、安全与清理），修复问题。
10. 自测：`git diff --check`、`pnpm install`、`pnpm build`、`pnpm test:unit`、`cargo check --locked`、`cargo test`、`cargo test -- --ignored`、`pnpm tauri:dev` 冒烟；记录到 §5。

## 3. 迁移和兼容

### 3.1 分支堆叠

本分支基于 `feature/modern-desktop-ui`（UI 重构完成后的组件/状态结构）。合并顺序：先合并 modern-desktop-ui，再将本分支 rebase 到最新 main 后合并。这是对 AGENTS.md“分支从最新 main 创建”规则的有意偏离，原因如下：
- 逐帧编辑器的界面直接建立在新控件库与新布局之上；
- 若基于旧 App.vue 开发，需要在 4900 行单文件上实现再迁移一次，冲突与返工成本更高。

### 3.2 数据兼容

- RenderPlan / TextOverlay 新字段全部可选（`#[serde(default)]` / TS `?:`）：
  - 旧草稿、历史、队列、模板可直接读取；
  - 新数据被旧版本读取时，未知字段被忽略。
- 草稿版本号保持 `version: 1`，新增字段 `frameEditsBySource`、图层 `frameSpan` 均可缺省。
- 文字图层上限 4 → 16：旧数据不受影响；降级到旧版本时，超过 4 个图层的草稿仍可加载（旧版仅限制新增），但旧 Rust 校验上限 6 会拒绝导出 > 6 个图层的计划。
- 帧集签名格式在实现中由 `v1` 改为 `v2`（加入帧数，design §4.4）。前端尚未发布，不存在持久化的 `v1` 签名；即便存在，也只会得到 `FRAME_EDITS_STALE`，前端按既定流程重新抽帧校准。

### 3.3 有意的全局行为变化（无逐帧修改时也生效）

| 变化 | 旧行为 | 新行为 |
| --- | --- | --- |
| 2x 提速 | 2 秒 10fps 输出 11 帧，丢帧不均匀 | 输出 10 帧，均匀取源帧 |
| GIF 调色板 | 末帧独有颜色被映射为近似色 | 末帧颜色进入调色板 |
| drawtext 文字 | `'` 截断后续样式，`%` 导出失败，`\` 丢失 | 原样渲染；`%{...}` 不再被展开 |
| WebP + 旋转/斜体/弧形文字 | 导出失败 | 正常导出 |
| 倒放 | 倒放在画质/文字之前 | 倒放在叠加之后；全片段叠加的结果不变 |
| 0.5x 慢放 | 只有 `setpts=2.0*PTS`，流仍声明 F fps：AVIF 按正常速度播放（2 秒片段输出 2.0 s），其他格式末帧只显示 1/F（共 3.9 s） | 叠加之后追加 `fps=F/2`（滤镜图多一个滤镜）：每帧 2/F，各格式均为 4.0 s |
| WebP 导出 | 输出校验要求时长，动画 WebP 不声明时长：编码完成后被判 `OUTPUT_NOT_READABLE` 并删除，所有 WebP 导出失败 | 只要求输出可读且有视频流 |
| 旋转/斜体/弧形文字 | 文字 pad 时长为两位小数的片段时长：片段时长之后的末帧没有文字（如 0–1.003 s @ 15fps 的第 16 帧） | pad 时长 = 片段时长 + 60 s（`eof_action=pass` 下不增加帧），每帧都有文字 |
| 导出进度 | 2x 约停在 50%，0.5x 提前封顶 | 按输出帧数或速度系数计算 |

### 3.4 回滚

- 代码回滚：`git revert` 本分支合并提交即可，无数据迁移。
- 回滚后已保存数据的表现：
  - 带逐帧字段的草稿/队列项仍能被旧版读取，逐帧字段被忽略：全片段生效的文字会显示在所有帧，跳过/定格失效；
  - 超过 6 个文字图层的计划导出会被旧版校验拒绝。
- 临时目录：回滚后旧版不再清理 `temp_dir/meme-studio-{uid}`（Unix，含异常时新建的 `meme-studio-{uid}-{pid}-{nanos}`）或 `%TEMP%\meme-studio`（Windows），可手动删除，或由系统临时目录清理处理。

## 4. 测试计划

| 场景 | 类型 | 操作/命令 | 预期结果 |
| --- | --- | --- | --- |
| 区间合并 / enable 表达式 / 时序链字符串 | Rust 单元 | `cargo test frame_edits` | 字符串与设计一致；空输入不生成滤镜 |
| 校验 | Rust 单元 | 越界帧号、重复帧、跳过+定格、全部跳过、repeat 超界、未知特效、签名不一致、图层 > 16 | 对应错误码 |
| 无逐帧修改时滤镜图不变 | Rust 单元 | 既有 41 个测试 | 全绿（有意修复的断言同步更新并在提交说明） |
| drawtext 转义 | Rust 单元 + 集成 | `it's 100% a\b: c, d` 等 | 单元断言字面量；集成中与 `textfile=` 渲染的帧哈希一致 |
| 逐帧画质/特效/文字落点 | Rust 集成（ignored） | 亮度编码样片，enable 第 k 帧 | 只有第 k 帧亮度变化 |
| 删除/定格 × 速度预设 × 格式 | Rust 集成（ignored） | none/fast2x/slow05x/reverse × gif/webp/mp4/avif | 帧序与时长精确；AVIF 计数取第 2 路流 |
| 抽帧数 = 导出数 | Rust 集成（ignored） | 每种速度预设 | 相等 |
| GIF 末帧颜色 | Rust 集成（ignored） | 末帧红块 | 输出末帧红色保留 |
| WebP + 旋转文字 | Rust 集成（ignored） | 旋转 15° 文字 | 导出成功 |
| 长滤镜图走文件 | Rust 单元 + 集成 | 构造 > 8 KiB 图 | 参数含 `-/filter_complex <path>`；任务结束文件删除 |
| 实例锁与清理 | Rust 单元 | 伪造“已退出实例”目录；`release_frames` 传根外路径或 `..` | 已退出实例目录被删除，运行中实例保留；非法路径被拒绝 |
| 单帧精确渲染 | Rust 集成（ignored） | 第 K 帧 | 返回有效 PNG data URL |
| 长编辑列表 | Rust 单元 + 集成（ignored） | 120 段删除、180 个定格、150 段反色与 75 段亮度覆盖；单元覆盖至 40000 项 | 任何平铺 `+` 链 ≤ 32 项；导出帧序与每帧内容正确 |
| 逐帧画质/特效只改目标帧 | Rust 集成（ignored） | 彩色纹理样片缩放；GIF（调色板前）/MP4/WebP × 无/复古/高反差 × 有无全局画质 × 无/文字+贴纸/旋转文字，每个画质键与特效 | 未修改帧与无逐帧修改时逐位一致 |
| 末帧文字 | Rust 集成（ignored） | 0–1.003 s @ 15fps（16 帧），旋转/斜体/弧形文字，MP4/WebP/GIF | 16 帧均有文字；范围 [15,15] 只在末帧 |
| 帧数边界与签名 | Rust 集成（ignored） | 0.5–1.54 s @ 10fps（预计 10，实际 11）；帧数与签名不符；20 s @ 30fps 与 0–60.04 s @ 10fps | 末帧可预览；`FRAME_EDITS_STALE`；600 帧通过，601 帧 `TOO_MANY_FRAMES` |
| 抽帧目录、`%` 路径与提前取消 | Rust 单元 + 集成（ignored） | 根路径含 `50%off/a%dz`；taskId `clip`、`CLIP`、再次 `clip`；先取消后抽帧 | 三个帧集互不影响；提前取消返回 `CANCELLED` 且不启动 FFmpeg |
| 退出清理 | Rust 单元 + 集成（ignored） | 导出进行中调用退出钩子；待启动的抽帧 | 钩子返回时输出已删除；之后不再启动任何任务 |
| 私有临时目录 | Rust 单元（Unix） | 新建、复用、权限放宽、符号链接 | 0700；不可信时改用新目录 |
| frameMath | Node 单元 | `pnpm test:unit` | 换算、显示顺序、播放序列、区间与坐标换算正确 |
| 逐帧状态流程 | Node 单元（`tests/frameState.test.ts`，IPC 替身 `tests/support/tauriMock.ts`） | `pnpm test:unit` | 抽帧复用/取代/释放、播放后选区、失败帧集不可编辑、取消跳过的帧数上限、预计帧数下的范围提示、精确渲染取消、STALE 重试、载入参数与模板、无逐帧内容时计划与 UI 分支逐字节一致 |
| 前端载荷可被 Rust 接收 | Rust 单元 | Playwright 捕获的 plan JSON 夹具反序列化 + 构图 | 成功；字段齐全 |
| 逐帧交互 | Playwright | 进入逐帧、抽帧进度、选择/Shift 选择、键盘导航、添加文字、画质覆盖、特效、跳过/定格、播放、精确渲染、导出 | 截图与 mock 日志符合预期 |
| 持久化 | Playwright | 编辑后刷新恢复草稿；历史载入；队列加入 | 逐帧修改完整恢复 |
| 构建 | 命令 | `pnpm build`、`cargo check --locked` | 通过 |
| 桌面冒烟 | 手工 | `pnpm tauri:dev`：导入视频 → 逐帧 → 编辑 → 导出 GIF | 输出符合预期，临时目录在退出后删除 |

## 5. 自测记录

- 环境：macOS 27.3 arm64（Apple Silicon），Node 22.22.0，pnpm 11.17.0，rustc/cargo 1.100.0，sidecar FFmpeg 9.0.2。
- 日期：2026-12-18（分支 `feature/frame-editor`，已变基到 `feature/modern-desktop-ui`）。
- git diff --check：无输出；git status --short：干净。
- pnpm install --frozen-lockfile：Already up to date。
- pnpm build（vue-tsc + vite）：通过。
- 前端单元测试 `pnpm test:unit`：66 passed，0 failed。
- Rust check `cargo check --locked`：通过，无警告。
- Rust 单元/集成测试：`cargo test` 94 passed，23 ignored；`cargo test -- --ignored --test-threads=2` 23 passed（真实 sidecar FFmpeg）。
- 桌面冒烟（`pnpm tauri:dev`，原生 WebView + 真实 IPC）：用临时脚本（未提交，运行后已移除）驱动状态 API。运行前快照 localStorage，结束后原样恢复。步骤与结果：
  - 导入 `sample.mp4`（3 s 片段，12 fps）→ 进入逐帧：真实 `extract_frames` 抽出 36 帧，签名 `v2:…:36`，帧目录位于 `$TMPDIR/meme-studio-501/instances/{pid}-{nanos}/frames/{taskId}-1`。
  - 胶片条缩略图经 asset 协议加载：可见的 22 张全部加载成功（`naturalWidth > 0`）。
  - 跳过第 4 帧、第 11 帧定格 ×3、第 16 帧反色、为第 21 帧添加文字；精确渲染返回 PNG data URL。
  - 导出 GIF：状态 completed；ffprobe 计得 37 帧（36 − 1 跳过 + 2 定格），320×180，与预期一致。
  - 日志无 panic、无错误。用信号结束进程时不会触发退出钩子，残留的实例目录由下次启动的过期实例清理处理。正常退出时的清理已由 Rust 测试覆盖。
- 功能验收：浏览器验收共 42 项，38 项通过；发现的 1 项失败和 2 项部分通过均已修复或在 design §2.1 中说明；“Rust 反序列化实际计划”改由提交 `723a05b` 中的 fixture 测试覆盖。详见下方“前端自测”。
- 未覆盖平台：Windows、Linux（无可用主机；Unix 临时目录权限逻辑已有单元测试，Windows 文件锁行为未实测）。

### 前端数据层自测（数据层阶段）

- 日期：2026-12-18
- 范围：`src/lib/desktop.ts`、`src/lib/frameMath.ts`、`tests/frameMath.test.ts`、`src/state/*`（不含新组件）。
- 平台：macOS 27.3，arm64（Apple Silicon）；Node 22.22（原生类型剥离）；pnpm；`node_modules` 已安装，未重跑 `pnpm install`。
- 结果：
  - `pnpm typecheck`（vue-tsc）：通过；
  - `pnpm build`：通过（vite 6.4.3）；
  - `pnpm test:unit`：51 项 / 8 组全部通过（时间↔帧号往返、跨度换算与边界容差、显示顺序与文案、播放序列（变速/倒放/定格/跳过）、编辑解析与冲突、计划往返、CSS 与旧实现逐字一致、坐标换算）；
  - `git diff --check`：无输出。
- 未覆盖：界面组件、`pnpm tauri:dev` 冒烟与真实抽帧/导出（界面阶段完成后执行）。

### 前端自测（界面与修复阶段）

- 日期：2026-12-18
- 范围：前端界面、E2E 与审查修复，代码至提交 `96eb127`（另含 Rust 精确渲染取消 `7569c18`）。
- 平台：macOS 27.3，arm64（Apple Silicon）；Node 22.22；pnpm 11.17；rustc / cargo 1.100.0；浏览器验证用 Playwright 驱动的 Chromium，开发服务器端口 1422，Tauri IPC 由 mock 替代，其中 `extract_frames` / `render_frame_preview` 调用真实 sidecar FFmpeg 9.0.2 的基础链。
- 命令与结果：

| 命令 | 预期 | 实际 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 依赖一致 | Already up to date |
| `pnpm typecheck` | 无错误 | 通过 |
| `pnpm build` | 构建成功 | 通过（vite，约 2.1 s） |
| `pnpm test:unit` | 全部通过 | 66 项全部通过（frameMath 51 项 + 状态流程 15 项） |
| `cargo test`（`CARGO_TARGET_DIR` 同上） | 全部通过 | lib：94 passed，0 failed，23 ignored；main 与 doc-tests 各 0 个 |
| `cargo test -- --ignored --test-threads=2` | sidecar 测试全部通过 | 23 passed，0 failed，约 22 s（含 5 个以 E2E 捕获计划为夹具的导出测试） |
| `cargo check --locked` | 无警告 | 通过，无警告 |
| `git diff --check` | 无输出 | 无输出 |

- 状态流程测试在修复前的代码上运行（暂存 `src/` 修改，模板测试当时尚未加入）：9 项按原缺陷失败（播放后选区、失败帧集仍可编辑 ×2、取消跳过超限、预计帧数误报、精确渲染未取消、STALE 后卡在“正在渲染”、换视频残留显示范围、逐帧模式载入参数），其余 5 项通过；修复后全部通过。
- E2E（Chromium 浏览器验证）：上一轮 37 项通过；3 项失败/部分通过已处理（见 §8 前端修复阶段）。修复后重走：
  - 点“逐帧”后直接按空格开始播放，暂停时当前帧与选区均为第 11 帧，“导出时跳过”作用于该帧；
  - 选中 9–11 帧、拖动“亮度”滑块后按 →：翻到第 12 帧，9–11 帧亮度仍为 0；在滑块上按 Esc 收拢选区；经键盘聚焦的滑块仍用方向键调值；
  - 精确渲染请求后立即 Esc：mock 日志中 `render_frame_preview` 的 taskId 与随后的 `cancel_render` 一致；
  - 帧图片加载失败：检查器显示“抽帧失败 / 重新抽帧”，空格不播放；重新抽帧后恢复编辑；
  - 控制台只有预期的 api.github.com 404。
- 桌面冒烟（`pnpm tauri:dev`）：（待编排方单独执行后填写）
- 未覆盖：Windows、Linux；浏览器验证中精确渲染只跑基础链（完整滤镜链由 Rust `frame_preview_equals_the_exported_frame` 覆盖）。

### Rust 自测（后端阶段）

- 日期：2026-12-18
- 范围：后端阶段（`src-tauri/`），代码至提交 `2543de0`（变基到 `feature/modern-desktop-ui` 后的 SHA）；前端、`pnpm build` 与 `pnpm tauri:dev` 冒烟属于前端阶段，未在此记录。
- 平台：macOS 27.3，arm64（Apple Silicon）；rustc / cargo 1.100.0；sidecar FFmpeg 9.0.2（`src-tauri/binaries/ffmpeg-aarch64-apple-darwin` 与 `ffprobe-aarch64-apple-darwin`，未提交）。
- 命令（在仓库根目录执行；`CARGO_TARGET_DIR` 指向共享的 target 目录，只影响编译缓存位置）：

  ~~~bash
  PATH=/Users/ryantorres/.cargo/bin:$PATH CARGO_TARGET_DIR=/Volumes/M2SSD/GitHub/meme-generation/src-tauri/target cargo check --manifest-path src-tauri/Cargo.toml --locked
  PATH=/Users/ryantorres/.cargo/bin:$PATH CARGO_TARGET_DIR=/Volumes/M2SSD/GitHub/meme-generation/src-tauri/target cargo test --manifest-path src-tauri/Cargo.toml
  PATH=/Users/ryantorres/.cargo/bin:$PATH CARGO_TARGET_DIR=/Volumes/M2SSD/GitHub/meme-generation/src-tauri/target cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=2
  git diff --check
  ~~~

| 命令 | 预期 | 实际 |
| --- | --- | --- |
| `cargo check --locked` | 通过，无警告 | 通过，无警告 |
| `cargo test` | 单元测试全部通过 | lib：92 passed，0 failed，18 ignored（sidecar 测试）；main 与 doc-tests 各 0 个 |
| `cargo test -- --ignored --test-threads=2` | 18 个 sidecar 集成测试全部通过 | 18 passed，0 failed，约 13 s |
| `git diff --check` | 无输出 | 无输出 |

- 缺少 FFmpeg 时：sidecar 测试失败并提示设置 `MEME_SKIP_FFMPEG_TESTS=1`；设置后打印 “skipped: …” 并通过（已用不存在的 `FFMPEG_BINARY` 验证两种情况）。
- 修复前对照：把新的 sidecar 测试放到修复前的提交 `b681b7d`（变基前为 `802923f`）上运行（临时 worktree，已删除），全部按原缺陷失败：
  - 长编辑列表：FFmpeg 报错，导出失败；
  - 彩色矩阵：GIF 无预设时 20 帧全部变化；逐帧覆盖 + 全局暗角：第 10–19 帧变化；
  - 末帧文字：第 16 帧没有文字；
  - 无帧集预览第 10 帧：`FRAME_OUT_OF_RANGE`；帧数 10 配 11 帧的签名：校验通过；
  - `%` 路径：`FFMPEG_FAILED`；`clip`/`CLIP`/再次 `clip` 共用 `frames/clip`；提前取消：抽帧照常完成；
  - 退出钩子返回时导出输出仍在。
- 0–60.04 s @ 10fps（预计 600、实际 601）在修复前后都是解码后才返回 `TOO_MANY_FRAMES`：该行为未改（§6、§8）。
- 未覆盖：
  - Windows、Linux 未运行；Windows 专用代码（`cfg(not(unix))` 的临时基目录）在 macOS 上既不编译也不运行；
  - GPU 硬件加速路径（测试固定 `hwAccel: disabled`）。

## 6. 已知限制

- 逐帧贴纸、画笔、关键帧动画、撤销/重做不在本次范围。
- 既有缺陷（不在本分支范围）：内置模板的 `suggestedPresetId`（`large`、`hd`）与 `PRESETS` 的 id 不匹配，套用内置模板从不改变导出预设；自定义模板保存的是正确的预设 id。
- MP4 原声不随删除/定格剪辑：导出前提示，由用户确认。
- 精确渲染为调色板量化前的画面（GIF 最终颜色受 256 色调色板影响）。
- 抽帧上限 600 帧；超过时需缩短片段或降低帧率。
- 抽帧前的 600 帧判断使用预计帧数：真实帧数比预计多 1 帧并因此超过 600 时（如 0–60.04 s @ 10fps、20fps 源：预计 600，实际 601），抽帧完成后才返回 `TOO_MANY_FRAMES`。不知道源帧位置的上界会误拒恰好 600 帧的片段（20 s @ 30fps、30fps 源），精确判断需要先读取源帧时间戳（§8）。
- 提前到达的抽帧取消保留 10 秒：10 秒内用同一 taskId 再次抽帧会被直接取消，前端每次抽帧必须使用新的 taskId。
- Unix 上若 `meme-studio-{uid}` 被他人占用或不是私有目录，每次启动改用新的 `meme-studio-{uid}-{pid}-{nanos}`；这些目录中崩溃残留的实例不会被后续启动清扫，由系统临时目录清理处理。
- Windows sidecar（yt-dlp master 构建）上的 `-/filter_complex` 与时序链未实机验证；Linux 未实机验证。

## 7. 风险和回滚

- 风险：
  - 滤镜图重排影响既有导出；
  - drawtext 转义变化影响特殊字符文字；
  - 2x 提速输出帧数变化；
  - 临时目录清理误删。
- 监控信号：
  - 既有 Rust 测试与新增集成测试；
  - 导出失败率（错误码 `FFMPEG_FAILED`）；
  - 用户反馈“文字消失/错位”；
  - 临时目录残留。
- 回滚方式：见 §3.4。

## 8. 与设计的差异

以下差异均已同步到 design.md（§4.1、§4.2、§4.4、§4.5、§5、§6）。

后端实现阶段：
- 文字图层上限：Rust 原上限为 6（不是 4），改为 16；前端常量在前端阶段同步为 16。
- 带 `frameRange` 的文字需要帧集：计划没有 `frameEdits` 时返回 `INVALID_FRAME_EDITS`（`render_gif` 与 `render_frame_preview` 共用校验）。
- 错误码补充：
  - `extract_frames` 还会返回 `INVALID_TIME_RANGE`、`TEMP_DIR_UNAVAILABLE`；`INVALID_TASK_ID` 也表示 taskId 正在使用；
  - `render_frame_preview` 还会返回与 `render_gif` 相同的计划校验错误；
  - 应用退出过程中启动的任务返回 `CANCELLED`。
- `render_gif` / `cancel_render` 改为 `start_render` / `cancel_task` 的薄封装，事件经 `RenderEmitter` 发出，事件名与载荷不变（便于用真实 FFmpeg 测试导出路径）。
- 超出设计的全局修复（§3.3）：WebP 输出校验改用 `probe_video`（原先所有 WebP 导出都失败）；slow05x 无时序链时在叠加之后追加 `fps=F/2`。

审查修复阶段：
- 求和表达式每 32 项分组，同倍数且连续的定格合并为 `clip(N-a,0,b-a+1)*(R-1)`：设计中的平铺 `+` 链在约 100 项时被 FFmpeg 9.0.2 拒绝。
- 逐帧画质/特效改走旁路分支（`split` / `interleave` / `select`），不再在主链上内联 `enable`：内联会改变所有帧的像素格式转换（逐帧复古使整段 MP4 改变），并使全局暗角的抖动噪声在被覆盖帧之后错位。
- 高级文字 pad 时长改为片段时长 + 60 s：设计沿用的“片段时长（两位小数）”会让末帧丢失文字（既有缺陷）。
- 帧集签名改为 `v2`，加入帧数：设计要求导出携带与帧集一致的签名和帧数，但原实现从未检查 `frameCount`。
- 无帧集时单帧渲染的帧号上限改为 `⌈(时长 + 1/源帧率) × sampleFps⌉ + 1`，不再用预计帧数（常少 1 帧，末帧无法预览）。
- 抽帧前的 600 帧判断仍用预计帧数，未改为上界：不知道源帧位置的上界会误拒恰好 600 帧的片段（20 s @ 30fps、30fps 源，FFmpeg 实测 600 帧，上界为 601）。预计 600、实际 601 的片段仍在抽帧后被拒绝；精确的前置判断需要用 ffprobe 读取源帧时间戳并模拟 trim/fps 的取整，留待后续。
- 抽帧目录改为 `frames/{taskId}-{seq}/`，不再删除同名目录；路径中的 `%` 写作 `%%`。
- 临时基目录改为按用户私有：Unix `meme-studio-{uid}`（0700，不可信时改用新目录），Windows 仍为 `%TEMP%\meme-studio`。
- 取消与退出：
  - 抽帧登记前到达的取消保留 10 秒（最多 64 个）；抽帧在返回结果前都可被取消；
  - 退出钩子禁止新任务、标记待启动的抽帧、删除仍在登记中的导出的输出；
  - 导出先确定结果（失败时删除输出）再注销任务，注销后才报告完成；输出校验期间到达的取消也会生效（`render_cancelled`，删除输出）。
- sidecar 集成测试在找不到 FFmpeg 或字体时失败，除非设置 `MEME_SKIP_FFMPEG_TESTS=1`。

前端数据层阶段：
- `test:unit` 改为 `node --test "tests/**/*.test.ts"`（见 §1.2）。
- `spanToRange` 容差由 `1e-6` 改为 `0.0005·sampleFps + 1e-6`（已同步 design §4.2）。
- 冲突规则、跳过+定格同帧、超出范围修改的处理已写入 design §4.3。
- 需要帧集的条件：只有作用于当前片段的逐帧修改或逐帧文字才触发导出前校准（前后各留 1.5 帧余量按预计值判断）；全部超出范围时导出不含 `frameEdits`、不受 600 帧上限影响。没有帧号有效的帧集时，逐帧文字图层不进入 RenderPlan。
- 帧集有两级新鲜度：完整基准键（输入、起止、帧率、速度类型、裁切、输出宽度、颜色预设）决定逐帧模式能否直接复用；帧号键（输入、起止、帧率、速度类型，与 Rust 签名一致）决定导出能否直接换算帧号。裁切/宽度/颜色预设变化后导出不必重新抽帧。
- 抽帧取消：逐帧模式中没有可用帧集时回到剪辑模式；退出逐帧模式会取消仅为逐帧模式进行的抽帧（导出等待中的抽帧不取消）。
- 更换视频：选择不同文件时清空逐帧修改、释放帧集，并把逐帧文字转为全部帧图层（清除 `frameSpan`）；重新选择同一文件只释放帧集（文件可能已修改），保留修改。
- 历史/队列“载入参数”：只有计划的源视频成为当前视频时才恢复逐帧修改与显示范围；源视频无法读取时保留当前视频的逐帧修改。
- 存为模板：当前图层带显示范围时切换到第一个普通图层并提示；没有普通图层时不打开弹窗。
- 精确渲染要求帧集对当前全部基准参数新鲜；`FRAME_EDITS_STALE` 时作废帧集并在逐帧模式中重新抽帧。
- 历史记录：单个导出与队列项都保存实际提交的计划（`outputPath` 改为实际输出文件）；原实现在队列完成时保存的是当时工作区的计划。

前端界面与修复阶段（E2E 与审查后）：
- 播放中选区随当前帧收拢（设计未规定；原实现暂停后选区仍停在开始播放时的帧，编辑作用于看不见的帧）。
- 抽帧中、抽帧失败或帧文件丢失时旧帧集不可浏览、不可编辑：`selectionInfo` 为空、导航/播放/编辑无效，抽帧开始与失败时停止逐帧播放与精确渲染。
- 指针聚焦的控件：滑块上 ←/→/Home/End 翻帧、Esc 收拢选区；分段、标签页与滑块上空格切换逐帧播放（点“逐帧”后可直接按空格）。经键盘聚焦的控件行为不变。
- 取消跳过会让暂不生效的定格恢复：超过 3600 输出帧时与定格一样拒绝并提示。
- 只有预计帧数时（帧号键过期），“超出范围”提示与范围徽标按 N + 1 换算，与导出前校准的判断一致。
- 导出遇到 `FRAME_EDITS_STALE` 重新校准后若因全部跳过或超过帧数上限无法导出，状态置为“导出失败”（原先卡在“正在渲染”）。
- 历史/队列“载入参数”：逐帧模式中先返回剪辑模式；换到另一个视频时清除保留图层的 `frameSpan`（与导入视频一致）。
- 逐帧模式中套用模板不套用模板的导出预设（锁定项），只套用文字样式与格式；`applyTemplate(tpl, { keepExportPreset })` 由组件传入锁定状态（templates.ts 层级低于 frames.ts）。
- `render_frame_preview` 新增可选 `taskId`，前端退出/取代精确渲染时 `cancel_render`（已同步 design §5）；不传时行为不变。
- 胶片条 `v-memo` 改为按原始值（帧号、URL、可读名称、跳过、当前/选中/视口），编辑时只重渲染内容变化的缩略图。
- MP4 原声确认文案改为在“素材”中关闭“保留原视频声音”（检查器 Tab 名为“素材”）。
- “已修改 K 帧”不计逐帧文字（已写入 design §2.1）。
- 新增 Node 状态测试基础设施：`tests/support/alias-hooks.mjs`（`@/` 与无扩展名导入解析钩子）与 `tests/support/tauriMock.ts`（IPC 替身），无新依赖。
