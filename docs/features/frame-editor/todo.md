# 细化 TODO：逐帧预览与精修 (frame-editor)

- 状态：merged
- Feature slug：frame-editor
- 分支：feature/frame-editor
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

每项任务都写清动作、对象和完成条件。开发中发现范围变化时，先同步需求/设计文档。

## 1. 文档准备

- [x] 完成 research.md：时间线编辑、删除/定格、抽帧、命令行长度、既有缺陷的实测记录
- [x] 完成 requirements.md：FR-01 ~ FR-17、非功能需求、验收标准
- [x] 完成 design.md：滤镜顺序、数据模型、命令契约、临时目录与安全
- [x] 完成 implementation.md：文件计划、迁移与全局行为变化、测试计划
- [x] 在 feature 分支提交五份文档与 TODO.md（`docs: plan frame editor`）

## 2. Rust 纯逻辑（`src-tauri/src/frame_edits.rs`）

- [x] 定义 `FrameRange`、`FrameOverride`、`FrameHold`、`FrameEdits`（camelCase，可选字段带默认值）；完成条件：旧计划 JSON 反序列化不变
- [x] 实现 `merge_runs`、`enable_expr`、`not_enable_expr`；完成条件：`[3,4,5,9]` → `'between(n,3,5)+between(n,9,9)'`
- [x] 实现 `timing_chain`（删后序号、`settb=1/F`、`setpts`、`fps=F/M`、`tpad`）；完成条件：与 research 实验 4/5 的链逐字一致
- [x] 实现 `effect_filter` 四种特效与 `speed_class`、`frame_signature`
- [x] 实现 `validate_frame_edits`：越界、重复、跳过且定格、全部跳过、repeat ∉ [2,60]、输出 > 3600 帧、未知特效、画质越界、签名不一致；完成条件：每种错误有单元测试

## 3. Rust 滤镜图与导出

- [x] `RenderPlan.frame_edits`、`TextOverlay.frame_range`、`ImageAdjustments: Hash`；`scale_text_overlay` 改为结构体更新语法
- [x] 抽取 `base_chain`、`drawtext_filter`（合并 5 份副本）、`image_adjustment_parts`；完成条件：既有测试在仅修改有意修复断言的前提下全绿
- [x] 修复 B1：`setpts=0.5*PTS` 移到 `fps` 之前
- [x] 修复 B4：GIF 调色板支路 `tpad=stop=1:stop_mode=add:color=black`
- [x] 修复 B5：`escape_drawtext` + `expansion=none`；更新相关断言
- [x] 修复 B6：WebP 高级文字尾部 `null[vout]`
- [x] 注入全局画质 `not(覆盖)`、覆盖组、单帧特效、文字 `enable`（含逐字 overlay）、时序链、尾部 `reverse`
- [x] 文字图层上限 6 → 16；新增逐帧校验与签名校验
- [x] `-/filter_complex <file>`：存在逐帧修改或 > 8 KiB 时启用；`TempDirGuard` 在进程退出后删除；`task_id` 在 spawn 前生成
- [x] 进度：解析 `frame=`，用预计输出帧数计算；无逐帧修改时按速度系数修正时长

## 4. Rust 任务与命令（`src-tauri/src/frames.rs`）

- [x] 实例根目录 + `.lock` 排他锁；`sweep_stale_instances` 在 setup 中执行；退出时删除本实例目录
- [x] `extract_frames`（async + spawn_blocking）：基础链抽帧、登记进程以支持 `cancel_render`、`frames_progress` 事件、统计文件数、返回签名
- [x] `release_frames`：canonicalize + 前缀校验；非法路径返回 `INVALID_FRAMES_DIR`
- [x] `render_frame_preview`：`select='eq(n,K)'` + PNG 管道输出 + 30s 超时
- [x] `run()` 改为 `.build()?.run()`，`RunEvent::Exit` 终止全部子进程
- [x] 注册三条新命令

## 5. Rust 测试

- [x] 单元测试：表达式、时序链、校验、转义字面量、长图走文件、实例锁清理、路径校验、前端载荷夹具反序列化
- [x] `#[ignore]` 集成测试，使用亮度编码样片 + 1×1 回读：
  - [x] 速度预设 × 格式帧数
  - [x] 删除/定格帧序
  - [x] enable 只改目标帧
  - [x] 转义与 `textfile` 一致
  - [x] GIF 末帧颜色
  - [x] WebP + 旋转文字
  - [x] 抽帧数 = 导出数
  - [x] 单帧 PNG

## 6. 前端基础

- [x] `desktop.ts`：类型与 `extractFrames` / `releaseFrames` / `renderFramePreview` / `onFramesProgress`
- [x] `lib/frameMath.ts`（只用 `import type`）+ `tests/frameMath.test.ts` + `test:unit` 脚本
- [x] `state/frames.ts`：模式、帧集、抽帧任务（进度/取消/失败）、选区、编辑（源时间键）、播放、精确渲染（防抖、丢弃过期响应）、`ensureFreshFrameSet`
- [x] 接入 `textLayers`：`frameSpan`、上限 16、`addTextLayerForFrames`、播放头可见性
- [x] 接入 `workspace.buildRenderPlan`：`frameEdits`、`frameRange`、剔除范围外图层；`resetWorkspace` 清理
- [x] 接入草稿、历史（保存实际渲染计划）、队列、模板（排除逐帧文字）、换视频释放帧集
- [x] 接入导出：导出前校准、全部跳过阻止、MP4 原声提示

## 7. 前端界面

- [x] `StageToolbar` 模式切换（禁用原因提示：无媒体 / 非桌面端 / 超过 600 帧）
- [x] `FrameStage`：当前帧、叠加层拖拽（源像素换算）、CSS 近似、精确渲染层、抽帧进度/失败/目录丢失占位（浏览器 smoke 已验证除叠加层拖拽外的各项；拖拽待桌面端验证）
- [x] `FilmStrip`：显示顺序、标记、点击/Shift 选择、自动滚动、懒加载
- [x] `FrameTransport`：导航、播放、循环、帧计数、输出帧数/时长
- [x] `FrameInspector`：跳过、定格、特效、画质覆盖、该帧文字、精确渲染、清除所选/全部（二次确认）
- [x] `TextInspector` 显示范围；`InspectorPanel` “帧”Tab；锁定剪辑参数并提示
- [x] 键盘：← → Shift+← → Home End 空格 Esc（输入框聚焦时不拦截）——路由在 `state/keyboard.ts`；胶片条随当前帧自动滚动由 `FilmStrip` 负责

## 8. 测试和验证

- [x] Playwright：逐帧全流程截图 + mock 日志核对；捕获 `render_gif` 计划 JSON 作为 Rust 夹具
- [x] 对抗式审查并修复
- [x] 执行 `git diff --check`
- [x] 执行 `pnpm install`、`pnpm build`、`pnpm test:unit`
- [x] 执行 `cargo check --locked`、`cargo test`、`cargo test -- --ignored`
- [x] 完成 `pnpm tauri:dev` 冒烟（见 implementation.md §5）
- [x] 将真实结果写入 implementation.md §5

## 9. 合并准备

- [x] 同步五份 feature 文档状态和内容（已统一为 verifying；冒烟后再更新）
- [x] 同步根目录 TODO.md
- [x] 检查敏感文件、用户媒体和生成物未进入提交
- [x] 确认工作区和 diff 范围清晰
- [x] 推送与 PR：#4（modern-desktop-ui）合并后 rebase，本分支经 #5 合并到 main（2026-12-19）
