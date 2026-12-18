# 详细实现文档：现代化桌面客户端 UI 重构 (modern-desktop-ui)

- 状态：ready-to-merge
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

- 环境：macOS 27.3（Apple Silicon arm64），Node 22.22.0，pnpm 11.17.0，Rust 1.100（stable）；浏览器冒烟使用 Playwright Chromium + Tauri IPC 模拟（模拟脚本位于 `/tmp`，不入库）；桌面冒烟使用原生 WKWebView（`pnpm tauri:dev`）
- 日期：2026-12-18（最终结果，HEAD 为本节提交前的分支末端）
- `git diff --check`：通过（无输出）
- `pnpm install`：通过（Already up to date，无新增依赖变化）
- `pnpm build`：通过；`vue-tsc` 0 错误；产物 `index.js` 289.87 kB（gzip 91.82 kB）、`index.css` 107.63 kB（gzip 16.15 kB）
- `cargo check --manifest-path src-tauri/Cargo.toml --locked`：通过（本分支未改 Rust 源码，仅 `tauri.conf.json` 窗口策略）
- 桌面冒烟 `pnpm tauri:dev`（macOS 原生窗口）：
  - 预期：应用编译启动，窗口 1280×820（最小 1120×720、可缩放），自动还原本地已有草稿并以新布局渲染，无 Rust 报错
  - 实际：符合预期。还原的草稿含裁切、全帧画质（含锐化 SVG 滤镜）与自定义导出参数，顶栏/导轨/画布/时间栏/检查器/状态栏渲染正常，视频预览带滤镜正确显示；日志无 panic/错误（仅 macOS 输入法框架的 `IMKCFRunLoopWakeUpReliable` 提示）
  - 与 `main` 构建对照（同一草稿、同一原生 WebKit）：画面内容一致
  - 观察：窗口被完全遮挡时（`document.visibilityState === "hidden"`）WebKit 暂停绘制，此时窗口截图为过期的后备缓冲（视频显示为黑色、部分区域未绘制）；窗口可见后恢复。属引擎行为，与本次改动无关（同条件下注入诊断确认视频已加载 `readyState=4`）
  - 未自动化：原生窗口内的点击交互（交互均在 Chromium 冒烟中覆盖）
- 视觉验收（Chromium，1120×720 / 1280×820 / 1920×1080）：空状态、四个检查器 Tab、五个素材面板、导出菜单、两类弹窗、渲染中/完成状态；修复 Toast 遮挡画布工具条、空状态导入按钮禁用条件、无视频时导出分体按钮半禁用观感、最小窗口打开素材面板时舞台宽度（412 → 436px）
- 非桌面运行（无 Tauri 模拟的浏览器）：空状态与状态栏显示“需要桌面端”提示；两个导入按钮均可点击，点击后提示需使用桌面模式（与旧版一致）
- 脚本逻辑一致性（TypeScript AST 机械比对 `main:src/App.vue` 脚本与 `src/state` / `src/lib`）：265 个顶层声明中 231 个去空白/注释后完全一致；32 个差异均为有意调整（Toast 语气、`restoreGuard`、键盘、贴纸面板保持打开、`startRender` 重置结果卡片、模板输入 ref 类型、`resetWorkspace` 抽取的两个等价辅助函数）；2 个迁移（`isRestoringDraft` → `restoreGuard`，`resizeObserver` → `PreviewStage`）；6 个 `watch` 完全一致且安装顺序不变
- 行为一致性审查（6 个区域审查 + 1 个复核修复）：13 项发现，12 项修复（`b6940eb`、`e73d39f`、`31af678`、`df80423`），1 项驳回（套用模板收起面板与旧版一致，见 §8）
- 功能验收（浏览器冒烟）：
  - 空状态 → 导入视频 → 画布、时间栏、状态栏、顶栏媒体胶囊正常；四个检查器 Tab、五个素材面板均正常渲染，无外层滚动条
  - 画布工具条开启文字并拖拽文字图层，坐标按舞台缩放比例换算（屏幕 80×60px → 源像素 119×90）；裁切框 1:1、东南角缩放与整体移动正确；时间栏结束手柄拖拽正确
  - 顶栏主导出按钮触发 `render_gif`（含完整 plan），进度在顶栏与状态栏同步，完成后画布右下角显示结果卡片，可关闭
  - 导出下拉“加入批量队列”“更改保存位置…”可用；应用贴纸后素材面板保持打开；Esc 依次关闭菜单/弹窗 → 素材面板；空格在页面上切换播放、按住不重复切换；按钮经 Tab/方向键获得焦点时只激活按钮，鼠标点击按钮（Chromium 点击即聚焦）、导出菜单鼠标选择或弹窗回车保存后焦点回到触发按钮时，空格仍切换播放
  - 行为一致性审查修复（Playwright Chromium + IPC 模拟）：导出菜单“加入批量队列”后连按两次空格 → 播放/暂停，队列仍为 1 个任务（修复前第一次空格重新打开菜单、第二次重复加入任务）；时间字段键入未提交时拖拽手柄 → 先应用键入值再拖拽，失焦不回退；键入 1.23 秒保留 1.23；0.61 按 ↓/↑ 得 0.60 / 0.70；裁切 W 键入 1500 回车或 Tab、连按 ↑ 均显示收拢后的 1280；裁切 X 键入未提交时拖拽裁切框、T1 键入字号未提交时拖拽 T2、导出宽度键入未提交时拖拽画布切换分栏，键入值均作用于原对象；点击“画面区域裁切”“文字字幕叠加”标题切换开关；再次点击已选格式规范保存路径扩展名；素材面板切换分栏后从顶部开始
  - 存为模板弹窗自动聚焦名称输入框，回车保存；版本胶囊打开更新弹窗
  - 控制台无错误（仅浏览器环境下 GitHub Releases 接口 404）
- 未覆盖平台：Windows（WebView2）、Linux（WebKitGTK）——依赖 CI 构建与后续人工冒烟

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
| 键盘 | §12 | `handleKeydown` 忽略 `defaultPrevented` / `isComposing`；Esc 仅在没有打开的弹出层/弹窗（`hasDismissLayer()`）时收起素材面板；空格在文本输入类元素上让路，弹出层/弹窗打开时不触发，按住不放的重复按键只阻止默认行为不重复切换；开关/分段/下拉/标签页/菜单项/色板自行处理空格（`preventDefault`）；按钮、链接等原生激活的控件只在经键盘导航（Tab、方向键）获得焦点时让路（`installFocusOriginTracking` 记录焦点来源），鼠标点击后留下的焦点、指针操作后由脚本还给触发按钮的焦点仍切换播放并阻止按钮激活 | 键盘一致性与可访问性；Chromium / WebView2 点击即聚焦按钮、菜单与弹窗关闭后焦点回到触发按钮，若一律让路，空格会重复触发刚用鼠标点过的操作（如重复加入队列、重新套用贴纸）；`:focus-visible` 在 Chromium 的 keydown 期间对鼠标聚焦的按钮也成立，不能用来区分 |
| 数字输入提交 | §12 失焦/回车提交并钳制 | 草稿未编辑（与当前值显示文本一致）时失焦不提交；父组件修正或拒绝提交值（如裁切越界收拢）后草稿对齐父组件的值；↑↓/步进按钮与原生 `stepUp/stepDown` 一致，不在网格上的值先对齐相邻刻度；聚焦时被卸载先提交 | 避免仅聚焦/失焦就把拖拽得到的非步长值（如 0.61 秒）重新对齐；避免输入框与实际值不一致、步进跳过相邻刻度；WebKit 移除焦点元素时不派发 blur |
| 拖拽前提交草稿 | §12 数字输入失焦/回车提交 | 画布 5 个、时间轴 3 个拖拽处理器开始时调用 `commitFocusedDraft()`，先让焦点所在的数字框/HEX 框失焦提交 | 原版输入每次按键即写入；拖拽在 pointerdown 上 `preventDefault()`，焦点不会离开输入框，旧草稿会在之后失焦时覆盖拖拽结果、写到拖拽后选中的另一图层，或随分栏卸载丢失 |
| 起止时间取整 | §12 数字输入按 step 取整 | 时间轴“起/止”字段 `:snap="false"`：提交时只按 0.01 秒取整，↑↓/步进按钮仍按 0.1 秒 | 原版 `v-model.number` 保留键入值，可键入 0.01 秒精度的截取点；长视频上拖拽每像素超过 0.1 秒，无法替代键入 |
| 套用模板后素材面板 | §12 仅调整“应用贴纸后面板保持打开” | 套用模板仍收起素材面板（原行为） | 套用模板会整体改写文字样式与位置、可能切换预设与格式，并切换到文字分栏，收起面板把注意力交给检查器；贴纸、音效等可连续尝试的素材保持打开 |
| 素材面板滚动 | §8.5 素材面板主体内部滚动 | 滚动容器按分栏重建（切换分栏后从顶部开始）；贴纸/音效分类与队列开始/暂停按钮位于各分栏顶部，随内容滚动、不吸顶 | 与原版每个分栏独立滚动、进入即位于开头一致；纵向面板滚回顶部即可操作 |
