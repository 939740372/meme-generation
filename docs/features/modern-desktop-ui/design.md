# 设计文档：现代化桌面客户端 UI 重构 (modern-desktop-ui)

- 状态：ready-to-merge
- Feature slug：modern-desktop-ui
- 分支：feature/modern-desktop-ui
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

## 1. 方案摘要

三层改造，**行为零变化**：

1. **设计系统**：`src/styles/tokens.css`（语义化令牌）+ `src/styles/base.css`（重置、排版、滚动条、焦点、过渡）+ `src/components/ui/*`（20 个基础控件，自绘下拉/开关/勾选/分段/滑块/数字/颜色等）+ `@lucide/vue` 图标。
2. **状态与组件拆分**：`App.vue` 的 `<script setup>` 原样迁入 `src/state/*.ts` 模块级状态（同名导出，不改逻辑）；模板按区域拆成 `layout / stage / inspector / assets / dialogs` 组件，每个组件只 `import` 自己用到的状态；`App.vue` 只剩布局与生命周期。
3. **布局与视觉**：顶栏（含主导出分体按钮）+ 左侧 52px 图标导轨 + 可收起的非模态素材面板 + 画布（工具条/舞台/播控时间栏）+ 右侧 344px 检查器 + 28px 状态栏；窗口可缩放（最小 1120×720）。

不采用的备选：Pinia（新增依赖且无收益）、Element Plus / Naive UI 等组件库（体积大、风格难以定制到桌面客户端质感、与现有手写交互冲突）、平台原生 `<select>`（WebView 中不可定制且双平台差异大）。

## 2. 用户流程

1. 启动：空画布显示引导卡（导入视频主按钮 + 支持格式说明）；左侧导轨可直接打开模板/贴纸/音效/队列/历史面板。
2. 导入：顶栏显示媒体信息胶囊（文件名、分辨率、时长、帧率、更换按钮）；画布显示视频，时间栏可播放与拖拽截取。
3. 编辑：画布工具条切换裁切/文字/贴纸图层；右侧检查器四个 Tab 编辑参数；素材面板点击贴纸/模板/音效立即作用到画布（面板不遮挡画布）。
4. 导出：顶栏右侧“导出 GIF”主按钮（格式随设置变化），下拉菜单可“加入批量队列”“更改保存位置…”；导出中按钮变为“取消导出”，状态栏显示进度条与阶段文案；完成后画布右下角弹出结果卡片（在文件夹中显示 / 复制文件 / 关闭）。

## 3. 模块边界

| 模块 | 职责 | 输入 | 输出 | 不负责 |
| --- | --- | --- | --- | --- |
| `src/styles/tokens.css` | 全部设计令牌（CSS 变量） | — | `:root` 变量 | 组件样式 |
| `src/styles/base.css` | 重置、字体、滚动条、焦点环、`sr-only`、通用过渡类、减少动效 | tokens | 全局基础样式 | 区域布局 |
| `src/components/ui/*` | 通用控件，仅通过 props/emit/slot 通信 | props | `update:modelValue` 等事件 | 业务状态（禁止 import `src/state`） |
| `src/state/*.ts` | 原 `App.vue` 脚本逻辑（ref/computed/watch/函数），按领域拆分 | 用户操作、Tauri 事件 | 响应式状态 | DOM 生命周期（留在 `App.vue`） |
| `src/components/layout/*` | 应用骨架、顶栏、状态栏、导出结果卡片、Toast | state | 视图 | 业务计算 |
| `src/components/stage/*` | 画布工具条、预览舞台（视频/叠加层/裁切框）、播控时间栏 | state | 视图 + 拖拽交互 | 导出 |
| `src/components/inspector/*` | 检查器外壳与四个 Tab | state | 视图 | — |
| `src/components/assets/*` | 图标导轨与五个素材面板 | state | 视图 | — |
| `src/components/dialogs/*` | 存为模板、版本更新弹窗 | state | 视图 | — |
| `App.vue` | 组装布局；`onMounted/onBeforeUnmount`（事件监听、草稿恢复、ResizeObserver、键盘） | — | — | 业务逻辑 |

依赖方向：`ui` ← `layout/stage/inspector/assets/dialogs` → `state` → `lib`。`ui` 不依赖 `state`，`state` 不依赖任何 `.vue`。

## 4. 数据和状态

- 不新增业务数据结构；草稿、模板、历史、队列的 localStorage 键名与字段**保持不变**，旧数据完全兼容。
- 新增纯 UI 状态（模块 `src/state/ui.ts` 或并入现有 UI 领域）：
  - `assetPanel: 'templates' | 'stickers' | 'sfx' | 'queue' | 'history' | null`（替代 `isDrawerOpen + drawerTab`，保留原函数名 `toggleDrawerTab/openStickersDrawer/openSfxDrawer/openTemplatesDrawer` 的语义：打开对应面板）。
  - `exportResultVisible: boolean`（导出完成卡片，新导出开始或手动关闭时隐藏）。
- 模板 ref（`stageRef`、`timelineTrackRef`、`previewVideoRef`、`templateNameInputRef`）作为模块级 ref 导出，由对应组件用 `ref="..."` 绑定。

## 5. Command / API / Event 契约

无变化。所有 Tauri command 与事件（`render_progress / render_completed / render_failed / render_cancelled`）保持原样。

## 6. 安全和权限

- 不新增 Tauri capability、不新增网络请求。
- `@lucide/vue` 为纯前端 SVG 组件（ISC），不执行任何外部代码。

## 7. 跨平台差异

- macOS：WKWebView；`backdrop-filter` 同时写 `-webkit-backdrop-filter`；字体优先 `-apple-system / PingFang SC`。
- Windows：WebView2；字体优先 `Segoe UI Variable / Microsoft YaHei UI`；滚动条使用 `::-webkit-scrollbar` 细样式（WebView2 支持）。
- Linux：WebKitGTK，同 WebKit 路径；未在本次验证。
- 窗口：三平台均为可缩放，最小 1120×720。

## 8. 视觉设计规范

### 8.1 设计令牌（`src/styles/tokens.css`，实现须与此一致）

~~~css
:root {
  color-scheme: dark;

  /* 表面层级：由深到浅 */
  --surface-0: #0b0c0f;      /* 窗口底色 */
  --surface-1: #121418;      /* 面板：顶栏、导轨、检查器、素材面板、状态栏 */
  --surface-2: #181b20;      /* 面板内卡片/分组、弹出层 */
  --surface-3: #20242b;      /* 控件底色：输入框、次级按钮 */
  --surface-4: #282d35;      /* 控件 hover */
  --surface-5: #30353f;      /* 控件 active / 按下 */
  --surface-stage: #08090b;  /* 画布凹槽 */
  --scrim: rgba(5, 6, 8, 0.62);

  /* 描边 */
  --border-subtle: rgba(255, 255, 255, 0.05);
  --border-default: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.14);

  /* 文本 */
  --text-1: #eceef2;   /* 主要 */
  --text-2: #a4aab6;   /* 次要 */
  --text-3: #6e7581;   /* 辅助/占位 */
  --text-4: #4a505b;   /* 禁用 */
  --text-on-accent: #ffffff;

  /* 强调色（唯一品牌色：靛紫） */
  --accent: #7c6cff;
  --accent-hover: #8d7fff;
  --accent-active: #6a5af0;
  --accent-text: #b4abff;
  --accent-soft: rgba(124, 108, 255, 0.16);
  --accent-softer: rgba(124, 108, 255, 0.09);
  --accent-ring: rgba(124, 108, 255, 0.5);
  --brand-gradient: linear-gradient(135deg, #9a8cff 0%, #7c6cff 45%, #d66bff 100%);

  /* 语义色 */
  --success: #3ecf8e;  --success-soft: rgba(62, 207, 142, 0.14);
  --warning: #f5b840;  --warning-soft: rgba(245, 184, 64, 0.14);
  --danger: #f2555a;   --danger-hover: #ff6a6f; --danger-soft: rgba(242, 85, 90, 0.14);
  --info: #4fa3ff;     --info-soft: rgba(79, 163, 255, 0.14);

  /* 字体 */
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI",
    "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC",
    "Source Han Sans SC", sans-serif;
  --font-mono: "SF Mono", ui-monospace, "Cascadia Mono", "JetBrains Mono", Menlo, Consolas, monospace;
  --fs-xs: 11px;  --fs-sm: 12px;  --fs-md: 13px;  --fs-lg: 14px;  --fs-xl: 16px;  --fs-2xl: 20px;
  --fw-regular: 400;  --fw-medium: 500;  --fw-semibold: 600;
  --lh-tight: 1.25;  --lh-normal: 1.45;

  /* 间距（4px 栅格） */
  --space-0-5: 2px; --space-1: 4px; --space-1-5: 6px; --space-2: 8px; --space-2-5: 10px;
  --space-3: 12px;  --space-4: 16px; --space-5: 20px;  --space-6: 24px; --space-8: 32px;

  /* 圆角 */
  --radius-xs: 4px; --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px; --radius-full: 999px;

  /* 控件高度 */
  --control-h-sm: 26px; --control-h-md: 30px; --control-h-lg: 36px;

  /* 阴影 */
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4);
  --shadow-md: 0 8px 24px -6px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--border-default);
  --shadow-lg: 0 24px 64px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px var(--border-strong);
  --highlight-top: inset 0 1px 0 rgba(255, 255, 255, 0.05);
  --focus-ring: 0 0 0 2px var(--surface-1), 0 0 0 4px var(--accent-ring);

  /* 动效 */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
  --dur-1: 100ms; --dur-2: 160ms; --dur-3: 240ms;

  /* 布局尺寸 */
  --topbar-h: 48px; --statusbar-h: 28px; --rail-w: 52px; --asset-panel-w: 288px; --inspector-w: 344px;

  /* 层级 */
  --z-canvas-overlay: 5; --z-panel: 10; --z-popover: 1000; --z-modal: 1100; --z-toast: 1200; --z-tooltip: 1300;
}
~~~

规则：组件样式中**禁止**出现裸色值（画布内用户内容颜色、棋盘格等功能性颜色除外），统一引用令牌。

### 8.2 排版

- 正文/控件 13px（`--fs-md`），次级说明 12px，徽标/快捷键 11px，分组标题 12px 半粗 + `--text-2`，面板标题 14px 半粗。
- 数字（时间、尺寸、帧率、百分比、坐标）使用 `font-variant-numeric: tabular-nums`；技术参数（编码器名、文件大小）可用 `--font-mono`。

### 8.3 图标

- `@lucide/vue`，默认 `size=16`、`stroke-width=1.75`；小号场景（徽标内、导轨标签）`size=14`；空状态插图 `size=28`。
- 图标颜色继承 `currentColor`；不在图标上使用彩色。
- emoji → 图标映射示例：模板 `LayoutTemplate`、贴纸 `Sticker`、音效 `AudioLines`、队列 `ListVideo`、历史 `History`、裁切 `Crop`、文字 `Type`、画面 `Frame`/`Image`、导出 `Download`、播放 `Play`/`Pause`、静音 `Volume2`/`VolumeX`、画质 `SlidersHorizontal`、预设 `WandSparkles`、GPU `Zap`、重置 `RotateCcw`、删除 `Trash2`、显隐 `Eye`/`EyeOff`、坐标 `Crosshair`、提示 `Info`、成功 `CircleCheck`、警告 `TriangleAlert`、错误 `CircleAlert`、更新 `CircleArrowUp`、文件夹 `FolderOpen`、复制 `Copy`、加入队列 `ListPlus`、重试 `RotateCw`、外链 `ExternalLink`、加载 `LoaderCircle`。
- 内容型 emoji（模板示例台词、用户输入文本）保持原样。

### 8.4 控件规格（`src/components/ui`）

| 组件 | Props（要点） | 交互/可访问性 |
| --- | --- | --- |
| `UiButton` | `variant: primary\|secondary\|ghost\|tonal\|danger`（默认 secondary）、`size: sm\|md\|lg`、`block`、`loading`、`pressed`、`type` | 原生 `<button>`；`pressed` → `aria-pressed`；`loading` 时禁用并显示 Spinner；插槽 `icon`（前置）/默认/`trailing` |
| `UiIconButton` | `label`（必填）、`size`、`variant`（默认 ghost）、`pressed` | `aria-label=label` + `v-tooltip=label`；方形命中区 ≥ 26px |
| `UiSwitch` | `modelValue: boolean`、`size: sm\|md`、`disabled`；默认插槽为标签、`description` | `role="switch"` + `aria-checked`；点击标签切换；Space/Enter |
| `UiCheckbox` | `modelValue: boolean`、`indeterminate`、`disabled` | 隐藏原生 checkbox（保留可访问性）+ 自绘方框与 `Check` 图标 |
| `UiSegmented` | `modelValue`、`options: {value,label?,icon?,hint?,badge?,disabled?,title?}[]`、`size`、`block`、`ariaLabel` | `role="radiogroup"`；←→ 切换；选中块滑动指示器 |
| `UiSelect` | `modelValue`、`options: {value,label,description?,icon?,disabled?}[]`、`placeholder`、`size`、`block`、`disabled`、`ariaLabel` | 触发器 `aria-haspopup="listbox"`；弹出层 Teleport 到 body、匹配触发器宽度、视口内翻转；↑↓ Home End Enter Esc、Tab 关闭；选中项带 `Check` |
| `UiMenu` | 触发插槽 + `items: {key,label,icon?,shortcut?,danger?,disabled?}[]`，`@select(key)` | `role="menu"`；键盘导航同上；用于导出分体按钮 |
| `UiSlider` | `modelValue: number`、`min/max/step`、`label?`、`icon?`、`format?`、`defaultValue?`、`bipolar?` | 原生 `input[type=range]` 自绘；填充轨道（bipolar 从默认值向两侧填充）；双击恢复 `defaultValue`；读数在标签行右侧 |
| `UiNumberField` | `modelValue: number`、`min/max/step`、`precision?`、`prefix?`、`suffix?`、`size`、`disabled` | 失焦/回车提交并钳制；↑↓ 步进（Shift ×10）；悬停显示步进按钮；`emit('change')` 于每次提交后 |
| `UiColorField` | `modelValue: string(#rrggbb)`、`swatches?`、`disabled` | 色块 + HEX 文本；点击色块弹出色板 + “自定义…”（隐藏原生取色器） |
| `UiTextField` | `modelValue: string`、`placeholder`、`size`、`multiline?`、`maxlength?`、`clearable?`；插槽 `prefix/suffix` | 实时 `update:modelValue`（文字内容实时预览） |
| `UiTabs` | `modelValue`、`tabs: {value,label,icon?,badge?,dot?}[]` | `role="tablist"`；←→ 切换 |
| `UiSection` | `title`、`icon?`、`collapsible?`、`v-model:open`、`description?`；插槽 `actions` | 可折叠分组卡片，标题行右侧放操作 |
| `UiField` | `label`、`hint?`、`inline?`；插槽 `aside` | 统一的“标签 + 控件”行 |
| `UiBadge` | `tone: neutral\|accent\|success\|warning\|danger\|info`、`size`、`dot?` | — |
| `UiKbd` | — | 快捷键提示 |
| `UiProgress` | `value?`、`indeterminate?`、`tone?`、`size` | `role="progressbar"` |
| `UiSpinner` | `size` | `aria-hidden` |
| `UiModal` | `v-model:open`、`title`、`description?`、`width?`、`closeOnBackdrop?` ；插槽 默认/`footer` | Teleport；Esc 关闭；打开时聚焦首个可聚焦元素，关闭后焦点归还 |
| `UiEmptyState` | `icon`、`title`、`description?`；插槽 `actions` | — |
| `v-tooltip` 指令 | 字符串或 `{text, shortcut?, placement?}` | 悬停 450ms / 键盘聚焦显示；按下、离开、滚动隐藏；单例节点挂在 body |

控件状态统一：默认 / hover（`--surface-4`）/ active（`--surface-5`）/ focus-visible（`--focus-ring`）/ disabled（`opacity .45` + `cursor: not-allowed`）/ 选中（`--accent-soft` 底 + `--accent-text` 字或实心 `--accent`）。

### 8.5 布局

~~~text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 顶栏 48px：[品牌] [媒体胶囊/导入]            [重置] [版本] [导出 GIF ▾]        │
├────┬─────────────┬──────────────────────────────────────────┬────────────────┤
│导轨│ 素材面板     │ 画布工具条 40px：状态徽标 …… 裁切/文字/贴纸 │ 检查器 344px   │
│52px│ 288px       ├──────────────────────────────────────────┤ Tabs 44px      │
│模板│ (默认收起,   │                                          │ 画面/文字/     │
│贴纸│  非模态)     │              预览舞台（自适应）           │ 素材/导出      │
│音效│             │                                          │ 分组卡片滚动区 │
│队列│             ├──────────────────────────────────────────┤                │
│历史│             │ 播控时间栏：播放 静音 时间 起止 截取时长 轨道 │                │
├────┴─────────────┴──────────────────────────────────────────┴────────────────┤
│ 状态栏 28px：● 状态文案 · [进度条] ………… GIF · 320px · 12fps · ⚡VideoToolbox │
└──────────────────────────────────────────────────────────────────────────────┘
~~~

- 根容器 CSS Grid：`grid-template-rows: var(--topbar-h) minmax(0,1fr) var(--statusbar-h)`，`grid-template-columns: var(--rail-w) auto minmax(0,1fr) var(--inspector-w)`；外层 `overflow: hidden`，只有检查器主体、素材面板主体、长列表内部滚动。
- 素材面板宽度 0 ↔ 288px 过渡（`--dur-3`），收起时不可聚焦（`inert`/`v-show`）。
- 画布舞台最小宽度 420px；窗口 < 1280px 且素材面板打开时，检查器保持 344px，画布收缩；窗口 < 1200px 时素材面板收窄为 264px（`tokens.css` 媒体查询），保证最小窗口 1120×720 下舞台约 436px。
- 画布凹槽 `--surface-stage`，媒体区域投影 `--shadow-md`；透明区域棋盘格保持。

### 8.6 画布交互保持项（功能性样式）

拖拽/缩放手柄的 `cursor`、`pointer-events`、`touch-action: none`、`user-select: none`、叠加层 `z-index` 次序（视频 < 暗角 < 文字 < 贴纸 < 裁切遮罩/框 < 手柄 < 标签）、绝对定位几何（与脚本坐标换算一致）必须逐项保留；视觉上改用令牌颜色（选中描边为 `--accent`，裁切框为白色 + 半透明遮罩）。

## 9. 关键决策

| 决策 | 备选方案 | 选择理由 | 影响 |
| --- | --- | --- | --- |
| 靛紫 `#7c6cff` 作为唯一强调色 | 保留旧荧光绿 `#d7f46a` | 荧光绿配深色字在暗色界面中刺眼且偏“开发工具”；靛紫在暗底上对比度充足（按钮白字 4.6:1），符合创意工具气质 | 全局视觉更新 |
| 自研 20 个 UI 控件 | Element Plus / Naive UI | 体积、风格可控、无额外运行时 | 需要自测键盘与焦点 |
| 模块级状态 `src/state/*.ts` | Pinia / provide-inject | 零依赖、改动最小、类型自然 | 模块初始化顺序需无环 |
| 左侧导轨 + 非模态素材面板 | 维持顶栏按钮 + 底部模态抽屉 | 选素材时可见画布；顶栏腾出主导出位置 | 修订 clean-studio-layout 决策 |
| 顶栏主导出分体按钮 + 底部状态栏 | 维持底部大操作栏 | 对齐主流桌面创意工具；纵向多出约 30px 画布 | 导出入口位置变化 |
| 窗口可缩放 | 维持固定 1280×820 | 现代桌面客户端基本要求 | `tauri.conf.json` 变更 |
| NumberField 失焦/回车提交 | 每次按键实时写入 | 避免输入 “12” 时中途写入 “1” 触发预览与校验抖动 | 与旧 `@input` 实时写入不同，已在 implementation 中列出受影响字段 |

## 10. 状态模块拆分（`src/state/*.ts`）

原则：**逻辑原样迁移、同名导出、行为不变**；仅为满足 ES 模块语义做最小改造（`let` 单例改为模块私有 + 函数/对象访问；跨模块被重新赋值的 `isRestoringDraft` 改为 `restoreGuard.active`）。导入关系自下而上、无环：

| 层 | 模块 | 内容（原 App.vue 领域） |
| --- | --- | --- |
| 0 | `src/lib/catalog.ts` | 纯常量与类型：`TaskStatus`、`InspectorTab`、`DrawerTab`、`ExportPreset/PRESETS`、`VideoFilterKey/VIDEO_FILTERS`、`AdjustmentPreset/ADJUSTMENT_PRESETS` |
| 0 | `src/lib/format.ts` | 纯函数：`hexToRgba`、`formatBytes`、`formatRelativeTime`、`basenameWithoutExtension`、`readableError`、`getSfxCategoryLabel`、`getCategoryLabel` 等 |
| 1 | `state/ui.ts` | toast（含语气 `toastTone`）、素材面板（`isDrawerOpen/drawerTab/toggleDrawerTab/open*Drawer`）、检查器 Tab、折叠开关、弹窗开关、`exportResultDismissed` |
| 1 | `state/session.ts` | `restoreGuard`、`status/progress/statusMessage/errorMessage/taskId/outputBytes`、`isBusy`、`statusLabel`、`isDesktop` |
| 1 | `state/media.ts` | 媒体信息 |
| 2 | `state/appInfo.ts`、`state/exportSettings.ts`、`state/crop.ts`、`state/timeline.ts`、`state/textLayers.ts`、`state/sticker.ts` | 版本与更新检查；格式/预设/尺寸/帧率/路径/硬件加速与 `chooseOutput`；裁切；截取范围与时间轴拖拽；文字图层及代理 computed；贴纸（含 `chooseImage/clearImage`） |
| 3 | `state/effects.ts`、`state/audio.ts`、`state/templates.ts` | 滤镜与画质；BGM/音效；模板 |
| 4 | `state/playback.ts`、`state/stage.ts` | 视频播放/抽帧降级；舞台几何、裁切框显示换算与画布拖拽 |
| 5 | `state/keyboard.ts`、`state/drafts.ts` | 全局快捷键（Esc / 空格）与焦点来源跟踪；草稿自动保存/恢复，`installDraftAutosave()` 在 App setup 中调用（避免导入期求值 36 个 watch 源） |
| 6 | `state/workspace.ts` | `buildRenderPlan`、`canRender`、`applyMediaDefaults`、`chooseVideo`、`resetWorkspace`、草稿/计划快照编解码 |
| 7 | `state/history.ts` | 导出历史（存储键与上限为模块私有常量） |
| 8 | `state/queue.ts` | 批量队列 |
| 9 | `state/render.ts` | `startRender/stopRender`、桌面事件订阅 |
| — | `state/index.ts` | 桶文件，组件统一 `import { … } from "@/state"` |

层号表示依赖深度：每个模块只依赖层号更小的模块，导入关系无环。状态层仅从控件库导入不依赖 `.vue` 的纯 TS 工具：`keyboard.ts` 使用 `usePopover.hasDismissLayer()`，`stage.ts` / `timeline.ts` 使用 `dom.commitFocusedDraft()`。

模板 ref：`stageRef / previewVideoRef / templateNameInputRef` 为模块级 ref，组件以字符串 ref 绑定到导入的同名 ref（`<script setup>` 中导入的 ref 可直接作为字符串 ref 目标，开发与生产构建均已验证）；`timelineTrackRef` 由 `TimelineBar` 通过函数 ref 赋值。`templateNameInputRef` 类型为 `{ focus(): void }`，可指向 `UiTextField` 组件实例。

## 11. 区域 → 组件映射

| 旧模板区域（App.vue 行号） | 新组件 |
| --- | --- |
| R1 Toast (2995–3000) | `layout/AppToast.vue`（按语气显示 `CircleCheck/CircleAlert/Info` 图标） |
| R2 顶栏 (3004–3116) | `layout/AppTopbar.vue`（品牌、媒体胶囊/导入、重置、版本胶囊）+ `assets/AssetRail.vue`（原抽屉按钮 → 导轨） |
| R3 非桌面提示 (3119–3122) | `stage/PreviewStage.vue` 空状态内提示 + 状态栏警示 |
| R4 画布头部 (3127–3176) | `stage/StageToolbar.vue` |
| R5 预览舞台 (3178–3356) | `stage/PreviewStage.vue` |
| R6 播控时间栏 (3359–3437) | `stage/TimelineBar.vue` |
| R7 检查器 Tab (3442–3479) | `inspector/InspectorPanel.vue` |
| R8 画面 Tab (3483–3716) | `inspector/CanvasInspector.vue` |
| R9 文字 Tab (3719–3926) | `inspector/TextInspector.vue` |
| R10 素材 Tab (3929–4075) | `inspector/MediaInspector.vue` |
| R11 导出 Tab (4078–4206) | `inspector/ExportInspector.vue` |
| R12 底部操作栏 (4212–4277) | 拆为 `layout/AppTopbar.vue`（导出分体按钮/取消）+ `layout/AppStatusBar.vue`（状态、进度、摘要、硬件加速）+ `layout/ExportResultCard.vue`（完成结果） |
| R13 抽屉 (4281–4801) | `assets/AssetPanel.vue` + `HistoryPanel / TemplatesPanel / StickersPanel / SfxPanel / QueuePanel.vue` |
| R14 存为模板弹窗 (4805–4847) | `dialogs/SaveTemplateDialog.vue` |
| R15 更新弹窗 (4850–4909) | `dialogs/UpdateDialog.vue` |

## 12. 行为一致性与有意的交互调整

必须逐项保持（组件实现与审查依据）：

1. 所有指针拖拽处理器及其修饰符（`@pointerdown.stop.prevent` 等）、内联多语句处理器（如 `useCrop = !useCrop; if (useCrop) activeInspectorTab = 'canvas'`）、`@dblclick` 归零、`@keydown.enter` 提交，按原语义迁移。
2. 画布坐标空间：`.preview-stage` 相对定位、`overflow:hidden`、**无内边距**；`.preview-art` 绝对定位并裁剪；叠加层次序与 `pointer-events/cursor/touch-action/user-select` 保持；拖拽元素不得对 left/top/width/height 做过渡。
3. 画布文字预览字体**固定为旧字体栈**（`Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`，`font-weight: 800; letter-spacing: -0.04em; line-height: 1.05`），不得随界面字体变化，避免预览/导出差异扩大。
4. SVG 锐化滤镜 `id="studio-sharpen-filter"` 在舞台中仅存在一份。
5. 进度条占位不跳动；队列徽章 `badge-*`、格式徽章、状态类名等动态类对应的视觉状态全部有样式。
6. localStorage 键名与数据结构不变；导出/队列/历史/模板/草稿逻辑不变。

有意调整（属于本次设计的一部分）：

| 调整 | 原行为 | 新行为 | 理由 |
| --- | --- | --- | --- |
| 素材面板非模态 | 底部抽屉 + 全屏模糊遮罩 | 左侧面板，画布可交互 | 选素材时可见画布 |
| 应用贴纸后面板 | 自动关闭抽屉 | 面板保持打开 | 非模态面板无需关闭，便于连续尝试 |
| Esc | 仅关闭抽屉 | 依次关闭：下拉/弹出层 → 弹窗 → 素材面板 | 键盘一致性 |
| 空格播放 | 焦点不在 INPUT/TEXTAREA 时切换播放 | 同左，另外忽略 `e.repeat` 与已被控件 `preventDefault` 的事件（开关/分段/下拉/标签页自行处理空格） | 防止长按反复切换；可访问性 |
| 数字输入 | 每次按键写入，可写入小数/负数/空串 | 失焦/回车提交，按 min/max 钳制并按 step 取整 | 避免中间值与非法值 |
| 导出入口 | 底部操作栏 | 顶栏分体按钮 + 状态栏 + 结果卡片 | 见 §9 |
