# UI 控件库 `src/components/ui`

状态：implementing（分支 `wip/ui-foundation-design-system`）。规格来源：`docs/features/modern-desktop-ui/design.md` §8（令牌、排版、图标、控件规格）与 §12（Space / Esc 行为）。本目录只依赖 `vue` 与 `@lucide/vue`，不依赖 `src/state`、`src/lib` 或任何业务模块。

## 1. 接入

1. **全局样式**：应用入口只引入一次，顺序为 tokens → base：

   ```ts
   import "./styles/tokens.css"; // design.md §8.1 令牌（逐字复制）
   import "./styles/base.css"; // reset、滚动条、焦点环、ui-fade / ui-pop 过渡、减弱动效
   ```

   目前 `src/main.ts` 只在开发预览页加载这两个文件。集成阶段需要改为全局加载，注意事项见第 6 节。

2. **导入组件**：`import { UiButton, UiSelect, vTooltip } from "@/components/ui";`。在 `<script setup>` 里导入 `vTooltip` 后，模板中的 `v-tooltip` 就能直接使用，不需要全局注册。

3. **图标**：使用 `@lucide/vue`，通过 `icon` prop 传入组件，如 `:icon="Crop"`。控件内部统一使用 `stroke-width=1.75`，尺寸随控件变化：sm 为 14px，md/lg 为 16px。自行渲染图标时写成 `<Crop :size="16" :stroke-width="1.75" />`。图标颜色继承 `currentColor`。

4. **预览页**：执行 `pnpm dev` 后打开 <http://localhost:1420/#ui-gallery>，文件为 `src/dev/UiGallery.vue`。预览页只在开发模式出现，生产构建通过 `import.meta.env.DEV` 静态剔除。

## 2. 通用约定

### 尺寸与 v-model

- **尺寸**：`size: "sm" | "md" | "lg"` 对应 26 / 30 / 36px（`--control-h-*`），默认 md。部分控件只有 sm/md。
- **v-model**：值控件都使用 `modelValue` + `update:modelValue`，另外提供 `change` 事件：

| 控件 | `update:modelValue` | `change` |
| --- | --- | --- |
| Switch / Checkbox / Segmented / Select / Tabs / ColorField | 每次变更 | 与 update 同时 |
| Slider | 拖动中持续 | 松手或键盘调整结束（原生 `change`）；双击复位时也会触发 |
| NumberField | 提交时（失焦 / 回车 / 方向键 / 步进按钮），且值确实变化 | 与 update 同时（等同原生 change 语义） |
| TextField | 实时（IME 组合输入期间不发，结束后补发） | 原生 `change`（失焦或回车且内容变化）；清空时也发 |

### 可读名称与属性透传

- **可读名称**：每个交互控件都需要可读名称，可以是可见标签（`label` prop，或用 `UiField` 关联），也可以是 `ariaLabel`。`UiField` 默认插槽提供 `{ id, hintId }`，把 `id` 传给控件的 `id` prop，`<label for>` 就会生效。
- **属性透传**：`UiTextField`、`UiNumberField`、`UiModal` 设置了 `inheritAttrs: false`：
  - `class` / `style` 落在外层容器上（Modal 落在面板上）；
  - 其余属性和监听器（如 `data-autofocus`、`autocomplete`、`@keydown.enter`）落在内部的 `<input>` / `<textarea>` 上（Modal 落在面板上）。

  其他组件按 Vue 默认行为，属性落在根元素上。

### 键盘与应用级快捷键（design §12）

- **Space**：会自行处理空格的控件都会调用 `preventDefault()`，包括 UiSwitch、UiSegmented、UiTabs、UiSelect、UiMenu 和 UiColorField 色板。其余原生 `<button>`（UiButton / UiIconButton / 可折叠 UiSection 的标题按钮等）不会 preventDefault，由浏览器在 keyup 时激活。
  - 注意：Chromium / WebView2 中鼠标点击会让按钮保持焦点；UiMenu、UiModal 关闭后也会把焦点还给触发按钮。应用级空格快捷键若一律给按钮让路，鼠标用户按空格会再次触发刚点过的按钮。本应用只在按钮经键盘导航（Tab、方向键）获得焦点时让路，见 `src/state/keyboard.ts`。不能用 `:focus-visible` 判断：Chromium 在派发 keydown 前就让焦点元素匹配它。
- **Esc**：所有弹出层和弹窗都登记在同一个“关闭层栈”里：
  - 监听挂在 `document` 冒泡阶段，Esc 只关闭最上层，并调用 `preventDefault()` + `stopPropagation()`，所以 `window` 上的监听收不到这次按键。
  - NumberField 和 ColorField 的 HEX 输入框有未提交的编辑时，Esc 先撤销编辑，同样会拦截按键。

应用级 `window` keydown 监听建议写法（`hasDismissLayer` 从本库导入）：

```ts
function onGlobalKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.repeat || e.isComposing) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
  // focusedByKeyboardNavigation：焦点是否经 Tab/方向键获得（需自行跟踪，见上方注意事项）
  if (e.key === " " && !(focusedByKeyboardNavigation(target) && target?.closest("button, [role='button'], a[href]"))) {
    e.preventDefault(); // 阻止按钮在 keyup 时被激活；经键盘导航聚焦的按钮则让路
    togglePlay();
  } else if (e.key === "Escape" && !hasDismissLayer()) {
    closeAssetPanel(); // 顺序：下拉/弹出层 → 弹窗 → 素材面板
  }
}
```

### 浮层、动效、光标与焦点

- **浮层**：UiSelect、UiMenu、UiSplitButton、UiColorField 的弹出层都 Teleport 到 body，使用 `position: fixed`：
  - z-index 为 `--z-popover`；在 UiModal 内打开时，自动提升到 `--z-modal` 之上。
  - 默认放在下方左对齐（bottom-start），空间不足时上下翻转，并与视口边缘保持 8px 间距。
  - 窗口 resize 或任意滚动时重新定位。
  - 外部 pointerdown、Esc、窗口失焦时关闭。
- **动效**：只过渡 color、background、box-shadow、transform、opacity，时长用 `--dur-*`，曲线用 `--ease-out`。`prefers-reduced-motion` 由 base.css 全局处理；Spinner 和不确定进度条在减弱动效时只放慢，不停止。
- **光标**：按钮类控件使用默认箭头光标（桌面应用惯例），禁用时为 `not-allowed`，禁用样式为 `opacity: .45`。
- **焦点**：统一使用 `:focus-visible` + `--focus-ring`（box-shadow），鼠标点击不显示焦点环。

## 3. 组件 API

类型统一从 `@/components/ui` 导出：`UiSize`、`UiValue`、`UiIcon`、`UiButtonVariant`、`UiTone`、`UiSegmentedOption<T>`、`UiSelectOption<T>`、`UiMenuItem`、`UiTabItem<T>`。UiSegmented、UiSelect、UiTabs 是泛型组件，`T` 从 `options` / `tabs` 推断，`v-model` 绑定的 ref 类型需要与之一致。

### UiButton

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `variant` | `primary \| secondary \| ghost \| tonal \| danger \| danger-ghost` | `secondary` | `danger-ghost` 用于“删除/清空”等次要危险操作 |
| `size` | `UiSize` | `md` | |
| `type` | `button \| submit \| reset` | `button` | |
| `block` | boolean | false | 占满宽度 |
| `square` | boolean | false | 方形（宽 = 高），纯图标按钮请直接用 UiIconButton |
| `loading` | boolean | false | 禁用并设置 `aria-busy`，用 Spinner 替换前置图标 |
| `disabled` | boolean | false | |
| `pressed` | boolean | undefined | 传入后渲染 `aria-pressed`（切换按钮）；为 true 时显示选中样式（secondary / ghost / tonal） |
| `icon` / `trailingIcon` | Component | — | 前置 / 后置图标 |

- 事件：`click(event: MouseEvent)`（禁用或加载中不触发）。
- 插槽：默认（文字）、`icon`、`trailing`。

```vue
<UiButton variant="primary" :icon="Download" :loading="isRendering" @click="startRender">导出 GIF</UiButton>
```

### UiIconButton

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `label` | string（**必填**） | — | 写入 `aria-label`，默认同时作为悬停提示 |
| `icon` | Component | — | 也可以用默认插槽传入 |
| `size` / `variant` | `UiSize` / `UiButtonVariant` | `md` / `ghost` | |
| `pressed`, `disabled`, `loading`, `type` | 同 UiButton | | |
| `shortcut` | string | — | 显示在提示中的快捷键，如 `"Space"` |
| `tooltip` | boolean | true | 设为 false 时不显示悬停提示 |
| `tooltipPlacement` | `top \| bottom \| left \| right` | `top` | |

- 事件：`click(event)`。
- 插槽：默认插槽，会替换 `icon`。

```vue
<UiIconButton :icon="isPlaying ? Pause : Play" label="播放/暂停" shortcut="Space" :pressed="isPlaying" @click="togglePlay" />
```

### UiSplitButton

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `items` | `UiMenuItem[]`（**必填**） | — | 下拉菜单项 |
| `variant` | `primary \| secondary \| tonal \| danger` | `primary` | |
| `size` | `UiSize` | `md` | |
| `disabled` | boolean | false | 主按钮和下拉一起禁用 |
| `mainDisabled` | boolean | false | 只禁用主按钮，下拉仍可打开（菜单项自身的 `disabled` 照常生效） |
| `loading` | boolean | false | 只影响主按钮，下拉仍可用 |
| `icon` | Component | — | 主按钮前置图标 |
| `menuLabel` | string | `更多选项` | 下拉按钮的可读名称 |
| `menuDisabled` | boolean | false | |
| `menuPlacement` | `PopoverPlacement` | `bottom-end` | |

- 事件：`click(event)`（主按钮）、`select(key)`（菜单项）。
- 插槽：默认、`icon`。

```vue
<UiSplitButton :items="exportMenu" :icon="Download" @click="startRender" @select="onExportMenu">导出 GIF</UiSplitButton>
```

### UiMenu

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `items` | `UiMenuItem[]` | — | `{ key, label, icon?, shortcut?, description?, danger?, disabled?, divided? }`；`divided` 表示在该项上方画分隔线 |
| `placement` | `PopoverPlacement` | `bottom-start` | |
| `disabled` | boolean | false | |
| `minWidth` | number | 180 | 单位 px |
| `ariaLabel` | string | — | 菜单的可读名称 |

- 事件：`select(key)`、`open`、`close`。
- 插槽：默认插槽，作用域为 `{ open: boolean, triggerProps }`。**必须**把 `triggerProps` 用 `v-bind` 绑定到触发元素上（提供 aria-haspopup、aria-expanded、aria-controls）。外层 span 负责点击切换和键盘打开（Enter / Space / ↓ 打开并聚焦第一项，↑ 聚焦最后一项）。
- 暴露：`open()`、`close()`、`isOpen`。
- 菜单内键盘：↑↓ Home End 移动（跳过禁用项），Enter / Space 选择，Esc 关闭并把焦点还给触发器，Tab 关闭。

```vue
<UiMenu :items="layerMenu" placement="bottom-end" aria-label="图层操作" @select="onLayerAction">
  <template #default="{ triggerProps }">
    <UiIconButton v-bind="triggerProps" :icon="MoreHorizontal" label="更多" />
  </template>
</UiMenu>
```

### UiSwitch

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | boolean | — | |
| `size` | `sm \| md` | `md` | |
| `disabled` | boolean | false | |
| `label` / `description` | string | — | 也可以用默认插槽 / `description` 插槽 |
| `labelPosition` | `end \| start` | `end` | `start` 表示标签在左、开关靠右，占满整行，适合检查器 |
| `ariaLabel`, `id` | string | — | |

- 事件：`update:modelValue`、`change`。
- 键盘：Space（preventDefault）/ Enter；点击标签也会切换。

```vue
<UiSwitch v-model="useCrop" size="sm" aria-label="启用裁切" />
<UiSwitch v-model="includeAudio" label="包含音频" description="仅 MP4 生效" label-position="start" />
```

### UiCheckbox

- Props：
  - `modelValue: boolean`
  - `indeterminate`：优先于勾选显示
  - `disabled`
  - `label`：也可以用默认插槽
  - `description`
  - `ariaLabel`、`id`
- 事件：`update:modelValue`、`change`。
- 实现：原生 checkbox 透明覆盖在自绘方框上，以保留可访问性。组件是受控的，以 props 为准。

```vue
<UiCheckbox v-model="showExactCoords" label="显示精确坐标" />
```

### UiSegmented&lt;T&gt;

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `T` | — | |
| `options` | `UiSegmentedOption<T>[]` | — | `{ value, label?, icon?, hint?, badge?, disabled?, title? }`。`hint` 显示为第二行，`title` 用作悬停提示；纯图标选项的 `title` 同时作为可读名称 |
| `size` | `UiSize` | `md` | |
| `block` | boolean | false | 占满宽度，各段等宽 |
| `disabled` | boolean | false | |
| `ariaLabel` | string | — | 建议必填 |

- 事件：`update:modelValue(T)`、`change(T)`。
- 结构：`role="radiogroup"`，各段为 `radio`，使用 roving tabindex；选中块有滑动指示器（`--accent-soft`）。
- 键盘：←→（循环）、Home / End、Space / Enter。

```vue
<UiSegmented
  v-model="exportFormat"
  :options="[
    { value: 'gif', label: 'GIF', hint: '兼容最好' },
    { value: 'webp', label: 'WebP', hint: '体积小' },
    { value: 'mp4', label: 'MP4', hint: '带声音' },
  ]"
  block
  aria-label="导出格式"
/>
```

### UiSelect&lt;T&gt;

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `T \| null \| undefined` | — | 为空时显示 `placeholder` |
| `options` | `UiSelectOption<T>[]` | — | `{ value, label, description?, icon?, disabled? }` |
| `placeholder` | string | `请选择` | |
| `size` | `UiSize` | `md` | |
| `block` | boolean | false | |
| `disabled` | boolean | false | |
| `ariaLabel` / `id` | string | — | `id` 用于外部 `<label for>` 关联 |
| `maxHeight` | number | 280 | 列表最大高度（px）；视口空间不足时会进一步收缩 |

- 事件：`update:modelValue(T)`、`change(T)`。
- 插槽：`option`，作用域为 `{ option, selected, active }`，用于自定义选项行。
- 结构：触发器为 `role="combobox"`（`aria-haspopup="listbox"`、`aria-activedescendant`），焦点始终留在触发器上。
- 弹出层：Teleport 到 body，最小宽度等于触发器，内容更宽时会撑开；选中项显示 `Check`。
- 键盘：
  - ↑↓ 打开或移动；
  - Home / End / PageUp / PageDown；
  - Enter / Space 选择；
  - Alt+↑ 提交；
  - Esc 关闭；
  - Tab 关闭；
  - 输入字母做首字母查找（type-ahead）。

```vue
<UiField label="预设">
  <template #default="{ id }">
    <UiSelect :id="id" v-model="selectedPresetId" :options="presetOptions" block />
  </template>
</UiField>
```

### UiSlider

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | number | — | |
| `min` / `max` / `step` | number | 0 / 100 / 1 | |
| `label` / `icon` | string / Component | — | 标签行左侧；也可以用 `label` 插槽 |
| `format` | `(v: number) => string` | — | 读数格式化；默认按 step 的小数位显示，并追加 `unit` |
| `unit` | string | `""` | 如 `%`、`°` |
| `defaultValue` | number | — | 双击恢复到该值；bipolar 模式下也是填充起点 |
| `bipolar` | boolean | false | 从 `defaultValue`（未设时为 0）向两侧填充，读数带 `+` |
| `showValue` | boolean | true | 在标签行右侧显示读数 |
| `disabled`, `ariaLabel`, `id` | | | |

- 事件：`update:modelValue`（拖动中）、`change`（提交时）。
- 实现：原生 `input[type=range]` 自绘，`aria-valuetext` 为格式化后的读数。

```vue
<UiSlider v-model="brightness" :min="-100" :max="100" label="亮度" :icon="Sun" bipolar :default-value="0" />
<UiSlider v-model="boxOpacity" :min="0" :max="1" :step="0.05" label="底框不透明度" :format="(v) => `${Math.round(v * 100)}%`" :default-value="0.6" />
```

### UiNumberField

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `number \| null \| undefined` | — | |
| `min` / `max` | number | — | 提交时钳制到该范围 |
| `step` | number | 1 | 方向键和步进按钮的增量，也是提交时对齐的粒度（以 min 为基准） |
| `snap` | boolean | true | 提交时是否按 step 取整；为 false 时只按 `precision` 取整，step 只作为步进增量（如时间字段：键入 12.34 秒保留原值，↑↓ 仍按 0.1 秒步进） |
| `precision` | number | 随 step | 显示与提交的小数位 |
| `prefix` / `suffix` | string | — | 如 `X`、`px`；也可以用同名插槽 |
| `size` | `UiSize` | `md` | |
| `disabled`, `placeholder`, `ariaLabel`, `id` | | | |
| `selectOnFocus` | boolean | true | 聚焦时全选 |
| `steppers` | boolean | true | 悬停或聚焦时显示步进按钮（支持按住连发） |

- 事件：`update:modelValue`、`change`。只在提交且值变化时触发，无效输入会回退。父组件修正或拒绝提交的值（如越界后收拢）时，输入框在更新后显示父组件的值。
- 聚焦时被卸载（如切换分栏）会先提交未提交的编辑（WebKit 移除焦点元素时不派发 blur）。
- 插槽：`prefix`、`suffix`。
- 暴露：`focus()`、`blur()`、`select()`、`inputEl`。
- 输入：`role="spinbutton"`；接受全角数字、逗号和带单位的输入。
- 拖拽：画布/时间轴等在 `pointerdown` 上 `preventDefault()` 的拖拽，焦点不会离开输入框。拖拽开始前调用 `dom.ts` 的 `commitFocusedDraft()`，先提交 NumberField 与 ColorField HEX 的草稿，否则失焦时旧草稿会覆盖拖拽结果。
- 键盘：
  - Enter 提交；
  - ↑↓ 步进（按住 Shift 时 ×10）；当前值不在步长网格上时（如拖拽得到的 0.61），第一步先对齐到该方向上相邻的刻度（0.6 / 0.7），与原生 `stepUp()` / `stepDown()` 一致；
  - Esc：有未提交的编辑时撤销编辑（拦截 Esc），否则让输入框失焦。

```vue
<UiNumberField v-model="outputWidth" prefix="W" suffix="px" :min="64" :max="1920" :step="2" size="sm" aria-label="输出宽度" @change="onManualParameterChange" />
```

### UiColorField

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `string \| null \| undefined` | — | 提交时规范为小写 `#rrggbb`；可接受 `#rgb` 写法，`#` 可省略 |
| `swatches` | string[] | 10 个表情包常用色 | 弹出色板中的颜色（5 列） |
| `size` | `sm \| md` | `md` | |
| `compact` | boolean | false | 只显示色块，HEX 输入框移到弹出层内 |
| `disabled`, `ariaLabel`, `id` | | | `ariaLabel` 如“文字颜色” |

- 事件：`update:modelValue(hex)`、`change(hex)`。
- 色板弹出层：
  - 方向键在色板中移动，Enter / Space 选择，Esc 关闭；
  - “自定义…”会打开系统取色器（隐藏的原生 `input[type=color]`），取色过程中实时更新。

```vue
<UiColorField v-model="textColor" aria-label="文字颜色" />
<UiColorField v-model="textBoxColor" compact size="sm" aria-label="底框颜色" />
```

### UiTextField

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `string \| null \| undefined` | — | |
| `placeholder`, `size`, `disabled`, `readonly`, `ariaLabel`, `id` | | `size` 默认 `md` | |
| `multiline` / `rows` | boolean / number | false / 3 | 多行（textarea） |
| `maxlength` / `showCount` | number / boolean | — / false | 显示“已输入/上限”计数，到达上限时变为警示色 |
| `clearable` | boolean | false | 有内容时显示清空按钮 |
| `invalid` | boolean | false | 校验失败样式，并设置 `aria-invalid` |
| `mono` | boolean | false | 等宽字体，适合路径、编码器名 |
| `type` | `text \| search \| url \| email \| password` | `text` | |

- 事件：`update:modelValue`（实时，IME 安全）、`change`、`clear`。
- 插槽：`prefix`、`suffix`。
- 暴露：`focus()`、`blur()`、`select()`、`inputEl`。
- 属性透传：其余属性落在 input / textarea 上，例如 `@keydown.enter`、`data-autofocus`。

```vue
<UiTextField v-model="text" multiline :rows="2" :maxlength="80" show-count placeholder="输入文字" />
<UiTextField v-model="keyword" size="sm" clearable placeholder="搜索贴纸">
  <template #prefix><Search :size="14" :stroke-width="1.75" /></template>
</UiTextField>
```

### UiTabs&lt;T&gt;

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `modelValue` | `T` | — | |
| `tabs` | `UiTabItem<T>[]` | — | `{ value, label, icon?, badge?, dot?, disabled?, title? }`。`dot` 是状态点：有图标时叠在图标右上角，否则跟在文字后 |
| `size` | `sm \| md` | `md` | |
| `block` | boolean | false | 占满宽度，内容放得下时各标签等宽；放不下时只撑开内容更宽的那个，不截断文字 |
| `ariaLabel` | string | — | |
| `idPrefix` | string | — | 设置后标签 id 为 `${idPrefix}-tab-${value}`，并加 `aria-controls=${idPrefix}-panel-${value}` |

- 事件：`update:modelValue(T)`、`change(T)`。
- 结构：`role="tablist"` / `tab`，切换即激活（automatic activation）。
- 键盘：←→、Home / End、Space / Enter。
- 面板：由调用方渲染，加上 `role="tabpanel"`、对应的 `id` 和 `aria-labelledby`。
- 宽度：检查器宽 344px，放 4 个标签时，每个标签容纳“图标 + 2 个汉字 + 状态点”，外加一个短徽标（如 `GIF`、`2`）不会截断。

```vue
<UiTabs v-model="activeInspectorTab" :tabs="inspectorTabs" block id-prefix="inspector" aria-label="编辑属性分类" />
<section id="inspector-panel-canvas" role="tabpanel" aria-labelledby="inspector-tab-canvas">…</section>
```

### UiSection

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `title` | string | — | 12px 半粗，颜色 `--text-2` |
| `icon` | Component | — | |
| `description` | string | — | 标题下方的说明 |
| `collapsible` | boolean | false | 标题行变为按钮（`aria-expanded`），左侧显示箭头 |
| `titleFor` | string | — | 非折叠时把标题渲染为该 id 控件的 `<label>`，点击标题即切换该控件（如 `actions` 里的总开关） |
| `open` | boolean | undefined | `v-model:open`；不绑定时由组件自己维护展开状态 |
| `defaultOpen` | boolean | true | 非受控时的初始展开状态 |

- 事件：`update:open`。
- 插槽：
  - 默认插槽：内容区；
  - `actions`：标题行右侧放操作；
  - `badge`：标题后的徽标，只放非交互内容，因为可折叠时它位于标题按钮内。

```vue
<UiSection title="裁切" :icon="Crop" title-for="crop-switch">
  <template #actions><UiSwitch id="crop-switch" v-model="useCrop" size="sm" aria-label="启用裁切" /></template>
  …
</UiSection>
```

### UiField

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `label` / `hint` | string | — | 也可以用 `label` / `hint` 插槽 |
| `inline` | boolean | false | 标签在左、控件在右，占一行 |
| `labelWidth` | string | — | inline 时固定标签列宽，如 `"72px"`，控件占满剩余宽度 |
| `for` | string | 自动生成 | 关联控件的 id |

插槽：

| 插槽 | 作用域 | 用途 |
| --- | --- | --- |
| 默认 | `{ id, hintId }` | 把 `id` 传给控件的 `id`，`hintId` 可用于 `aria-describedby` |
| `label` | — | 自定义标签内容 |
| `aside` | — | 标签行右侧，如读数或小按钮 |
| `hint` | — | 自定义说明内容 |

```vue
<UiField label="帧率" inline label-width="72px">
  <template #default="{ id }"><UiNumberField :id="id" v-model="fps" suffix="fps" :min="1" :max="60" /></template>
</UiField>
```

### UiBadge、UiKbd、UiProgress、UiSpinner

- **UiBadge**：默认插槽放内容；只传 `dot`、不给插槽内容时只渲染圆点。

  | Prop | 类型 | 默认 | 说明 |
  | --- | --- | --- | --- |
  | `tone` | `neutral \| accent \| success \| warning \| danger \| info` | `neutral` | |
  | `size` | `sm \| md` | `md` | sm 为 18px 高 / 11px 字；md 为 22px 高 / 12px 字 |
  | `dot` | boolean | false | 前置状态圆点 |
  | `pulse` | boolean | false | 圆点呼吸动画，表示进行中 |
  | `shape` | `pill \| rounded` | `pill` | |

- **UiKbd**：传 `keys` 时逐键渲染，否则渲染默认插槽。

  | Prop | 类型 | 默认 | 说明 |
  | --- | --- | --- | --- |
  | `keys` | string[] | — | 组合键，如 `['⌘', 'E']` |
  | `size` | `sm \| md` | `sm` | |

- **UiProgress**：`role="progressbar"`；填充用 transform 动画。

  | Prop | 类型 | 默认 | 说明 |
  | --- | --- | --- | --- |
  | `value` | number | 0 | |
  | `max` | number | 100 | |
  | `indeterminate` | boolean | false | 不确定进度 |
  | `tone` | `accent \| success \| warning \| danger \| info` | `accent` | |
  | `size` | `sm \| md` | `md` | sm 为 3px，md 为 4px |
  | `label` | string | — | 写入 `aria-label`，如“导出进度” |

- **UiSpinner**：`aria-hidden`；需要播报加载状态时，请在外层自行设置 `aria-busy` 或文字。

  | Prop | 类型 | 默认 | 说明 |
  | --- | --- | --- | --- |
  | `size` | number | 16 | 单位 px |
  | `strokeWidth` | number | 2 | |

```vue
<UiBadge tone="info" dot pulse>渲染中</UiBadge>
<UiKbd :keys="['⌘', '⇧', 'E']" />
<UiProgress :value="progress" label="导出进度" />
```

### UiModal

| Prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `open` | boolean | — | `v-model:open` |
| `title` / `description` | string | — | 也可以用 `title` / `description` 插槽 |
| `width` | number \| string | 420 | 数字单位为 px，也可以传任意 CSS 长度 |
| `closeOnBackdrop` | boolean | true | 只有在遮罩上按下并抬起才算点击遮罩 |
| `closeOnEsc` | boolean | true | 为 false 时 Esc 仍被弹窗拦截，不会穿透到页面 |
| `showClose` | boolean | true | 右上角关闭按钮 |

事件：

| 事件 | 触发时机 |
| --- | --- |
| `update:open(false)` | 请求关闭 |
| `close(reason)` | 请求关闭；`reason` 为 `escape \| backdrop \| close-button \| footer` |
| `opened` | 进入动画结束 |
| `closed` | 离开动画结束，适合在此重置表单 |

- 插槽：默认（正文）、`footer`（作用域 `{ close }`）、`title`、`description`。
- 暴露：`close()`。
- 外观：遮罩 + `blur(6px)`；面板为 `--surface-2`、`--radius-lg`、`--shadow-lg`。
- 打开时的焦点：优先聚焦 `[data-autofocus]` / `[autofocus]`，其次是第一个可聚焦元素（跳过关闭按钮），最后是面板本身。
- 焦点陷阱：Tab / Shift+Tab 在面板内循环。
- 关闭后焦点归还给打开前的元素，在下一个任务中执行。这样在输入框里按回车提交时，同一次按键不会落到触发按钮上，把弹窗再次打开。
- 弹窗内的下拉和菜单会显示在弹窗之上；按 Esc 先关闭它们，再按一次才关闭弹窗。

```vue
<UiModal v-model:open="isSaveTemplateModalOpen" title="存为我的模板" description="保存当前文字样式与排版。" @closed="newTemplateName = ''">
  <UiField label="模板名称">
    <template #default="{ id }">
      <UiTextField :id="id" v-model="newTemplateName" :maxlength="20" show-count data-autofocus @keydown.enter="confirmSaveTemplate" />
    </template>
  </UiField>
  <template #footer="{ close }">
    <UiButton variant="ghost" @click="close">取消</UiButton>
    <UiButton variant="primary" :disabled="!newTemplateName.trim()" @click="confirmSaveTemplate">保存</UiButton>
  </template>
</UiModal>
```

### UiEmptyState

- Props：
  - `icon`：图标块为 56px，图标 28px；sm 时分别为 40px 和 20px；
  - `title`；
  - `description`；
  - `size`：`sm \| md`，默认 `md`。
- 插槽：`icon`、`description`、默认（附加内容）、`actions`。

```vue
<UiEmptyState :icon="Film" title="导入一段视频开始创作" description="支持 MP4 / MOV / WebM">
  <template #actions><UiButton variant="primary" size="lg" :icon="Upload" @click="chooseVideo">导入视频</UiButton></template>
</UiEmptyState>
```

## 4. v-tooltip

```vue
<script setup lang="ts">
import { vTooltip } from "@/components/ui";
</script>

<template>
  <button v-tooltip="'裁切'">…</button>
  <button v-tooltip="{ text: '导出', shortcut: '⌘E', placement: 'bottom' }">…</button>
</template>
```

- 值的类型为 `string | { text, shortcut?, placement?: 'top'|'bottom'|'left'|'right', delay?, disabled? } | null | false`。值为假时不显示。
- 显示时机：
  - 鼠标悬停 450ms 后显示；刚关闭一个提示后的 300ms 内，移到相邻元素会立即显示；
  - 键盘聚焦（`:focus-visible`）时也会显示。
- 隐藏时机：指针离开或按下、失焦、Esc（不拦截该按键）、任意滚动、窗口失焦。
- 不显示的情况：禁用元素、触摸指针。
- 全局只有一个提示节点 `#ui-tooltip`（`role="tooltip"`）。显示期间会给宿主元素加 `aria-describedby`；如果宿主的 `aria-label` 与提示文字相同，则不加。

## 5. usePopover、关闭层栈

```ts
import { usePopover, pushDismissLayer, hasDismissLayer } from "@/components/ui";

const { isOpen, placement, open, close, toggle, update } = usePopover(triggerRef, floatingRef, {
  placement: "bottom-start", // 可为 ref / getter
  offset: 6,
  margin: 8,
  matchWidth: "min", // true = 等宽；"min" = 最小宽度等于触发器
  closeOnOutside: true,
  closeOnBlur: true,
  closeOnEscape: true,
  onOpen() {},
  onClose(reason) {}, // outside | escape | blur | select | tab | toggle | programmatic
});
```

- 调用方的职责：
  - 浮层元素自行 `<Teleport to="body">`，并用 `v-if="isOpen"` 渲染；
  - 可以包一层 `<Transition name="ui-pop">`（base.css 提供该过渡）。
- usePopover 直接写入浮层的这些内联样式：position、top、left、z-index、max-height、max-width、(min-)width、transform-origin，以及 `data-placement`。**不要**再用 `:style` 绑定这些属性，因为 Vue 每次更新都会重设它们。需要可配置的上限时请用 CSS 变量。
- `pushDismissLayer(dismiss)` 用于把自定义浮层（如非模态面板）登记到 Esc 层栈，返回注销函数。`hasDismissLayer()` 返回当前是否有打开的层。

## 6. 集成注意事项（供负责 main.ts / App / styles.css 的任务参考）

1. **全局加载令牌**：`main.ts` 需要全局引入 `styles/tokens.css` 和 `styles/base.css`。
2. **CSS 变量冲突**：旧的 `src/styles.css` 在 `:root` 中也定义了 `--accent`（#d7f46a）和 `--danger`，与令牌同名。两者优先级相同，后加载者生效。迁移期间如果两者同时存在，tokens.css 必须在 styles.css **之后**加载，否则所有控件的强调色会变成旧的荧光绿。
3. **旧的全局元素规则**：旧 styles.css 中的这些规则会影响控件，迁移时应删除或改为作用域样式：

   | 规则 | 影响 |
   | --- | --- |
   | `button:disabled { opacity: .42 }` | 禁用的分段、标签页、菜单项会叠加两次透明度 |
   | `button:focus-visible, input:focus-visible { outline: 2px solid var(--accent) }` | 与 `--focus-ring` 叠加出两层焦点环 |
   | `button { cursor: pointer }` | 与桌面默认箭头光标约定不一致 |
   | `body { font-size: 16px }` | 正文字号与控件规格（13px）不一致 |

   预览页在 gallery 模式下会移除 styles.css，所以看不到这些叠加效果。
4. **应用级 keydown 监听**：需要按第 2 节的规则忽略 `defaultPrevented`、`repeat` 和按钮焦点。
