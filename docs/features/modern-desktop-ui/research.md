# 需求调研：现代化桌面客户端 UI 重构 (modern-desktop-ui)

- 状态：ready-to-merge
- Feature slug：modern-desktop-ui
- 分支：feature/modern-desktop-ui
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 背景和问题

用户原话：“帮我优化/重构下 UI 页面，现代化的桌面客户端的按钮、下拉框选项、勾选框等等格式，按你的思路优化，不要问我，完全信任你的审美。”

经过 20 余个 feature 的叠加，界面在“能用”的基础上积累了明显的视觉与工程债：

1. **控件语言不统一**：同一种“开/关”语义同时存在原生 `checkbox`、自绘 toggle、胶囊按钮三种写法；数字输入是原生 `<input type="number">`（带浏览器默认步进箭头）；颜色输入是原生 `<input type="color">`（在暗色主题里显示为突兀的白色矩形）；滑块使用浏览器默认 range 外观加局部覆写，不同平台 WebView（WKWebView / WebView2）渲染差异明显。
2. **Emoji 充当图标**：顶栏、Tab、按钮、标题大量使用 📐🔤🎨🚀🎬📑🎵📋🕒✂✨ 等 emoji。emoji 在 macOS 与 Windows 上字形、尺寸、色彩完全不同，无法统一描边粗细和对齐，也无法跟随主题色变化，是“非专业客户端”观感的最大来源。
3. **布局为固定 1280×820**：`tauri.conf.json` 将窗口锁死为不可缩放（早期 MVP 为避免布局变形的权宜之计，见 `ffmpeg-gif-mvp/design.md`）。大屏用户无法获得更大的画布，小屏笔记本（1280×800 可用区域）会被裁掉。
4. **素材抽屉为模态遮罩**：模板/贴纸/音效/队列/历史统一放在底部抽屉，打开时整页高斯模糊，用户在挑选贴纸时看不到画布效果，需要反复开关抽屉。
5. **工程层面单文件巨石**：`src/App.vue` 4911 行（脚本约 2990 行 + 模板约 1920 行），`src/styles.css` 5780 行且存在大量历次布局迭代遗留的无效样式。任何 UI 修改都要在同一个文件里跨数千行定位，后续“逐帧编辑”等新功能也难以以独立组件接入。

## 2. 用户和场景

- 目标用户：制作表情包/GIF 的普通创作者与二创爱好者，主要在 macOS 与 Windows 笔记本/台式机上使用，屏幕从 1280×800 到 2560×1440 不等。
- 高频操作：导入视频 → 拖拽时间轴截取 → 裁切 → 加字/贴纸 → 选格式与尺寸 → 导出；在多个参数之间频繁切换，需要控件清晰、反馈明确、键盘可操作。
- 期望：看起来像一款“正经的现代桌面创意工具”（参照剪映专业版、Figma、Linear、Raycast 一类产品），控件一致、层级清晰、暗色主题舒适，且不牺牲现有任何功能。

## 3. 现有方案调研

| 产品 | 可借鉴点 | 不照搬之处 |
| --- | --- | --- |
| 剪映专业版 / CapCut Desktop | 左侧图标导轨 + 可收起素材面板；右上角主导出按钮；中间画布 + 下方时间轴；右侧属性面板 | 多轨时间线对本产品过重 |
| Figma | 紧凑 13px 基准字号、可拖拽数值输入（scrub）、分组属性面板、悬停提示带快捷键 | 无限画布、协作功能 |
| Linear / Raycast | 中性灰暗色层级、低饱和描边、细腻的 hover/focus 状态、键盘优先 | — |
| macOS 原生控件 (AppKit) | Switch、Segmented Control、Popup Button（下拉）、Stepper 的交互语义 | 不追求像素级仿原生，跨平台保持一致 |
| Windows 11 Fluent | 8px 圆角、焦点环可见、动效克制 | Mica 材质依赖系统 API，暂不引入 |

共同模式：
- 图标统一使用 1.5–2px 描边的线性图标集；
- 控件高度 28–32px，正文 13px，次级信息 12px；
- 暗色主题使用 4–5 级中性灰背景表达层级，而不是大面积描边与渐变；
- 唯一强调色只用于主操作、选中态与焦点环；
- 下拉框使用自绘弹出列表（可键盘导航、带选中勾），而不是平台原生 `<select>`（WebView 中样式不可控且不同平台差异大）。

## 4. 技术调研

### 4.1 图标库

| 候选 | 许可证 | 体积/影响 | 结论 |
| --- | --- | --- | --- |
| `@lucide/vue` 1.94.0 | ISC | 每个图标为独立 ESM 组件，可 tree-shaking；本项目约使用 60 个图标，构建后增量约 15–25 KB（未压缩） | **采用** |
| `lucide-vue-next` 1.0.0 | ISC | npm 已标记 deprecated，官方指引迁移到 `@lucide/vue` | 不采用 |
| 手写 SVG path | — | 无依赖，但需要自行设计 60+ 图标且难保证一致性 | 不采用 |

`@lucide/vue` 仅依赖 `vue >=3.0.1`（peer），纯前端渲染内联 SVG，不涉及原生能力，因此无跨平台风险，不影响 Rust/Tauri 侧和 sidecar 分发。

### 4.2 状态拆分方案

| 方案 | 说明 | 结论 |
| --- | --- | --- |
| Pinia | 官方状态库，需新增依赖与 store 定义样板 | 不采用：现有逻辑已是 Composition API，模块级 ref 即可满足 |
| provide/inject 巨型上下文 | App.vue 提供一个包含 300+ 成员的对象 | 不采用：类型推导与可读性差 |
| **模块级状态 (`src/state/*.ts`)** | 把 `ref/reactive/computed/watch/函数` 原样移入按领域划分的 ES 模块，组件按需 `import`；生命周期钩子留在 `App.vue` | **采用**：零依赖、类型自然、对模板改动最小 |

Vue `<script setup>` 中对导入的 ref 使用字符串模板 ref（`ref="stageRef"`）会被编译为 `ref_key`+ref 对象绑定，运行时直接写入 `.value`，因此 `stageRef / timelineTrackRef / previewVideoRef` 等模板 ref 可以安全地成为模块级 ref。

### 4.3 窗口

- Tauri 2 支持 `resizable` + `minWidth/minHeight`；画布尺寸已通过 `ResizeObserver` 计算（`updateStageSize`），布局改为 CSS Grid 弹性分栏后可自然适配。
- macOS `titleBarStyle: "Overlay"` 可实现一体化标题栏，但需要 `core:window:allow-start-dragging` 权限与 `data-tauri-drag-region`，且 Windows 不生效、无法在本机自动化验证两端效果，本次不做（记录为后续事项）。

### 4.4 WebView 兼容

- 目标 WebView：macOS WKWebView (Safari 17+ 内核)、Windows WebView2 (Chromium)。两者均支持 CSS 自定义属性、`:focus-visible`、`color-mix()`（Safari 16.2+ / Chromium 111+）、`inset`、`aspect-ratio`、`backdrop-filter`（WKWebView 需 `-webkit-` 前缀）。
- 自绘 range 滑块需同时提供 `::-webkit-slider-thumb`（两端均为 WebKit/Blink 内核，不需要 `::-moz-*`）。
- 滚动条使用 `::-webkit-scrollbar` 细滚动条，WebView2 与 WKWebView 均支持。

## 5. 已确认事实

- 现有前端依赖：`vue 3.5`、`@tauri-apps/api 2.11`、`plugin-dialog`、`plugin-opener`；无 UI 组件库与图标库。
- 现有 `App.vue` 模板中有 37 处原生 `checkbox/color/range/number` 输入，未使用任何 `<select>`。
- 全部业务逻辑（导入、裁切、文字、贴纸、滤镜、画质、音频、导出、队列、历史、模板、草稿、更新）都在 `App.vue` 的单个 `<script setup>` 中，通过模块级 ref 迁移不改变行为。
- 浏览器（非 Tauri）环境下 `isDesktopRuntime()` 为 false，可通过注入 `window.__TAURI_INTERNALS__` 模拟 IPC，在 Playwright 中对真实界面截图回归（本次自测使用该方式，模拟脚本不进入仓库）。
- npm registry 可访问，`@lucide/vue` 最新版 1.94.0（ISC）。

## 6. 当前假设

- 用户偏好暗色主题（现有界面为暗色，媒体创作工具普遍为暗色）；本次不做亮色主题切换。
- 1120×720 是可接受的最小窗口；默认窗口保持 1280×820，与历史体验一致。
- 现有中文文案总体保留，仅精简冗长标签（例如“全帧画质与色彩精修” → 分组标题“画质与色彩”）。

## 7. 未决问题

- macOS 一体化标题栏（Overlay titlebar）与 Windows Mica 背景是否值得在后续版本引入。
- 是否需要亮色主题；若需要，tokens 已按语义命名，可新增一组变量覆盖。

## 8. 调研结论和决策

| 结论/决策 | 理由 | 影响 |
| --- | --- | --- |
| 引入 `@lucide/vue` 替换全部 emoji 图标 | 一致的线性图标、跨平台像素一致、可随主题着色 | 新增 1 个前端依赖（ISC） |
| 建立设计令牌 (tokens) + 自研 UI 基础组件库 | 统一按钮/下拉/勾选/开关/分段/滑块/数字/颜色/弹窗等控件语言；避免引入重量级组件库 | 新增 `src/components/ui/*` |
| 状态迁移到 `src/state/*.ts`，模板拆分为布局/画布/时间轴/检查器/素材面板组件 | 消除 4911 行巨石文件，为逐帧编辑等新功能提供接入点 | `App.vue` 变为布局壳 + 生命周期 |
| 左侧图标导轨 + 非模态素材面板取代底部模态抽屉 | 选贴纸/模板时可同时看到画布；顶栏腾出空间给主导出按钮 | 修订 clean-studio-layout 的“去侧边栏”决策：导轨仅 48px，面板默认收起 |
| 主导出按钮移至顶栏右侧（分体按钮：导出 + 下拉“加入批量队列”）；底部改为 28px 状态栏 | 对齐剪映/Figma 心智；状态与进度集中在状态栏 | 删除底部大操作栏 |
| 窗口改为可缩放，最小 1120×720 | 现代桌面客户端基本要求；布局已改为弹性网格 | 修改 `tauri.conf.json` |
| 不做 Overlay 标题栏与亮色主题 | 无法在本机验证 Windows 效果；不在本次范围 | 记录为后续事项 |

## 9. 参考资料和实验记录

- `@lucide/vue` npm：`pnpm view @lucide/vue version license` → `1.94.0`, `ISC`（2026-12-17 查询）；`lucide-vue-next` 标记 deprecated。
- 旧界面基线截图（Playwright + IPC 模拟，1280×820）：空状态、画面 Tab、文字 Tab、导出 Tab、模板抽屉，存放于本地 `.playwright-mcp/`（不入库）。
- 历史决策：`docs/features/ffmpeg-gif-mvp/design.md`（固定窗口）、`docs/features/clean-studio-layout/`（顶栏 + 四分栏检查器 + 底部抽屉）。
