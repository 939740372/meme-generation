# 详细实现文档：现代化桌面客户端 UI 重构 (modern-desktop-ui)

- 状态：implementing
- Feature slug：modern-desktop-ui
- 分支：feature/modern-desktop-ui
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 文件和模块计划

| 路径 | 变更 | 目的 |
| --- | --- | --- |
| `package.json` / `pnpm-lock.yaml` | 新增 `@lucide/vue@^1.94.0` | 线性图标 |
| `vite.config.ts` / `tsconfig.json` | 新增 `@` → `src` 别名 | 组件统一导入路径 |
| `src-tauri/tauri.conf.json` | 窗口 `resizable: true`，`minWidth 1120 / minHeight 720`，移除 `maxWidth/maxHeight` | 可缩放窗口 |
| `index.html` | `theme-color` 改为暗色 `#0b0c0f` | 与主题一致 |
| `src/styles/tokens.css`、`src/styles/base.css` | 新增 | 设计令牌与基础样式 |
| `src/styles.css` | 删除（全部迁移至组件 `scoped` 样式与 base.css） | 清理 5780 行旧样式 |
| `src/components/ui/*.vue`、`src/components/ui/tooltip.ts`、`src/components/ui/usePopover.ts` | 新增约 20 个基础控件 | 统一控件语言 |
| `src/dev/UiGallery.vue` | 新增（仅开发模式 `#ui-gallery` 挂载） | 控件视觉自测 |
| `src/lib/catalog.ts`、`src/lib/format.ts` | 新增（由 App.vue 迁出常量/纯函数） | 去除 `<script setup>` 中的导出类型与常量 |
| `src/state/*.ts` | 新增（由 App.vue 迁出全部状态与逻辑） | 模块级状态 |
| `src/components/layout/*` | 新增：`AppTopbar`、`AppStatusBar`、`ExportResultCard`、`AppToast` | 骨架 |
| `src/components/stage/*` | 新增：`StageToolbar`、`PreviewStage`、`TimelineBar` | 画布 |
| `src/components/inspector/*` | 新增：`InspectorPanel`、`CanvasInspector`、`TextInspector`、`MediaInspector`、`ExportInspector` | 检查器 |
| `src/components/assets/*` | 新增：`AssetRail`、`AssetPanel`、`HistoryPanel`、`TemplatesPanel`、`StickersPanel`、`SfxPanel`、`QueuePanel` | 素材面板 |
| `src/components/dialogs/*` | 新增：`SaveTemplateDialog`、`UpdateDialog` | 弹窗 |
| `src/App.vue` | 重写为布局壳 + 生命周期 | 去巨石 |
| `src/main.ts` | 引入 tokens/base 样式；开发模式 gallery 入口 | — |

Rust 源码不变。

## 2. 实现步骤

1. 提交五份文档（本提交）。
2. 脚手架：安装 `@lucide/vue`，配置 `@` 别名。
3. 并行：
   - A1 状态迁移：App.vue 脚本 → `src/lib/{catalog,format}.ts` + `src/state/*.ts`，App.vue 模板暂不改动，类型检查与构建通过，界面与基线截图一致。
   - A2 设计系统：tokens/base + `src/components/ui/*` + tooltip/popover + 开发模式 gallery。
4. 合并 A1/A2 后并行实现区域组件（7 组，互不修改共享文件）。
5. 集成：App.vue 改为布局壳并挂载全部组件；删除旧 `styles.css`；修正类型与运行时问题；窗口配置。
6. 视觉验收：Playwright + IPC 模拟在 1120×720 / 1280×820 / 1920×1080 截图核对并修正。
7. 行为一致性审查：逐区域对照旧模板（`git show main:src/App.vue`）核对绑定、事件、条件渲染、动态类；修复差异。
8. 自测（build、cargo check、tauri:dev 冒烟）并记录；文档状态更新为 ready-to-merge。

## 3. 迁移和兼容

- 数据：localStorage 键（`meme_studio_export_history`、`meme_studio_batch_queue`、`meme_studio_custom_templates`、`meme_studio_active_draft`）与结构完全不变，旧草稿/模板/历史/队列可直接读取。
- 配置：仅窗口尺寸策略变化；无数据迁移。
- 回滚：`git revert` 本分支合并提交即可恢复旧界面；无持久化格式变化，回滚无数据风险。

## 4. 测试计划

| 场景 | 类型 | 操作/命令 | 预期结果 |
| --- | --- | --- | --- |
| 类型与构建 | 自动 | `pnpm build` | `vue-tsc` 无错误，Vite 构建成功 |
| Rust 检查 | 自动 | `cargo check --manifest-path src-tauri/Cargo.toml --locked` | 通过 |
| 状态迁移零行为变化 | 截图 | 迁移后（模板未改）与基线截图对比 | 视觉一致 |
| 控件库 | 手测/截图 | 开发模式 `#ui-gallery` | 各控件各状态正确；键盘可操作 |
| 空状态 / 导入后 / 四个 Tab / 五个面板 / 弹窗 / 导出中 / 完成 | 截图 | Playwright + IPC 模拟（模拟脚本位于 `/tmp`，不入库） | 布局无重叠、无外层滚动条 |
| 三种窗口尺寸 | 截图 | 1120×720、1280×820、1920×1080 | 自适应正确 |
| 拖拽交互 | 手测 | 时间轴手柄/区间、裁切框 8 向与移动、文字与贴纸拖拽、贴纸缩放 | 与旧版一致 |
| 下拉键盘 | 手测 | ↑↓ Enter Esc、点击外部 | 符合 FR-03 |
| 行为一致性 | 审查 | 逐区域对照旧模板 | 无遗漏 |
| 原生窗口 | 冒烟 | `pnpm tauri:dev` | 启动、可缩放、无控制台错误 |
| emoji 图标清理 | 自动 | `grep` 常见 emoji 图标字符 | 仅内容型文本保留 |

## 5. 自测记录

- 环境：macOS 27.3（Apple Silicon），Node 22.22.0，pnpm 11.17.0；浏览器冒烟使用 Playwright Chromium + Tauri IPC 模拟（模拟脚本位于 `/tmp`，不入库）
- 日期：2026-12-18（集成阶段，后续视觉验收与行为一致性审查完成后补充最终结果）
- git diff --check：通过（无输出）
- pnpm build：通过；`vue-tsc` 0 错误；产物 `index.js` 288.54 kB（gzip 91.29 kB）、`index.css` 107.37 kB（gzip 16.10 kB）
- Rust check：待执行（本阶段未改动 Rust 源码，仅改 `tauri.conf.json` 窗口尺寸策略）
- 桌面冒烟：待执行 `pnpm tauri:dev`
- 功能验收（浏览器冒烟，1280×820 / 1120×720 / 1920×1080）：
  - 空状态 → 导入视频 → 画布、时间栏、状态栏、顶栏媒体胶囊正常；四个检查器 Tab、五个素材面板均正常渲染，无外层滚动条
  - 画布工具条开启文字并拖拽文字图层，坐标按舞台缩放比例换算（屏幕 80×60px → 源像素 119×90）；裁切框 1:1、东南角缩放与整体移动正确；时间栏结束手柄拖拽正确
  - 顶栏主导出按钮触发 `render_gif`（含完整 plan），进度在顶栏与状态栏同步，完成后画布右下角显示结果卡片，可关闭
  - 导出下拉“加入批量队列”“更改保存位置…”可用；应用贴纸后素材面板保持打开；Esc 依次关闭菜单/弹窗 → 素材面板；空格在页面上切换播放、按钮获得焦点时只激活按钮、按住不重复切换
  - 存为模板弹窗自动聚焦名称输入框，回车保存；版本胶囊打开更新弹窗
  - 控制台无错误（仅浏览器环境下 GitHub Releases 接口 404）
- 未覆盖平台：Windows（WebView2）、Linux（WebKitGTK）；macOS 原生窗口待 `pnpm tauri:dev` 冒烟

## 6. 已知限制

- 暂不提供亮色主题与 macOS Overlay 标题栏。
- 预览与导出的既有差异（CSS 近似画质、文字底框内边距、弧形文字算法）保持原状，未在本次处理。

## 7. 风险和回滚

- 风险：拆分过程中遗漏绑定或事件导致功能回退；模块初始化顺序导致 TDZ 错误；自绘控件键盘/焦点问题。
- 监控信号：`vue-tsc` 报错、浏览器控制台错误、行为一致性审查发现项、截图异常。
- 回滚方式：撤销合并提交；无数据迁移。

## 8. 与设计的差异

集成阶段（App.vue 布局壳）确定的实现细节与补充调整：

| 项目 | 设计 | 实现 | 理由 |
| --- | --- | --- | --- |
| 素材面板状态 | §4 计划以 `assetPanel` 替代 `isDrawerOpen + drawerTab` | 保留 `isDrawerOpen + drawerTab` 与原函数名，导轨/面板直接读写 | 零逻辑迁移；语义与 §4 一致 |
| 舞台 ResizeObserver | §3 放在 App.vue | 由 `PreviewStage` 在自身挂载/卸载时创建与断开（全局唯一） | 舞台元素归组件所有；不再依赖启动流程中 6 个 await 全部成功 |
| 导出结果卡片位置 | 画布右下角 | App.vue 用相对定位容器包住 `PreviewStage` 与 `ExportResultCard`，卡片绝对定位于容器右下角 | 不遮挡播控时间栏，随画布尺寸变化 |
| 导出分体按钮 | 下拉含“加入批量队列”“更改保存位置…” | `UiSplitButton` 新增 `mainDisabled`：不可导出时只禁用主按钮，下拉始终可开（“加入批量队列”沿用原禁用条件） | 未设置保存路径时也能从顶栏选择保存位置 |
| Toast 语气 | §11 按语气显示 CircleCheck / CircleAlert / Info | `showToast(text, tone = "success")`，失败类提示传 `error`、说明类提示传 `info`；文案不变（去掉两处 🎉 与画质预设 emoji 前缀） | 失败提示不再显示成功图标 |
| 键盘 | §12 | `handleKeydown` 忽略 `defaultPrevented` / `isComposing`；Esc 仅在没有打开的弹出层/弹窗（`hasDismissLayer()`）时收起素材面板；空格在文本输入类元素与按钮、开关、勾选、单选、标签页、选项、滑块、菜单项等控件上让路，弹出层/弹窗打开时不触发，按住不放的重复按键只阻止默认行为不重复切换 | 键盘一致性与可访问性 |
| 数字输入提交 | §12 失焦/回车提交并钳制 | 草稿未编辑（与当前值显示文本一致）时失焦不提交 | 避免仅聚焦/失焦就把拖拽得到的非步长值（如 0.61 秒）重新对齐 |
