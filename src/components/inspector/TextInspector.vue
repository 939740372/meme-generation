<script setup lang="ts">
// 检查器 · 文字分栏（原 App.vue R9，L3719–3926）：字幕总开关与模板入口、多文字图层、台词与外观、
// 高级变形与阴影、精确坐标。不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 是否渲染本分栏（activeInspectorTab === 'text'）由 InspectorPanel 决定。
import { computed, useId } from "vue";
import {
  BookmarkPlus,
  Crosshair,
  Eye,
  EyeOff,
  Info,
  Italic,
  Layers,
  LayoutTemplate,
  Palette,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiColorField,
  UiField,
  UiIconButton,
  UiNumberField,
  UiSection,
  UiSlider,
  UiSwitch,
  UiTextField,
  vTooltip,
} from "@/components/ui";
import {
  activeLayerId,
  addTextLayer,
  hasAdvancedTextActive,
  MAX_TEXT_LAYERS,
  openSaveTemplateModal,
  openTemplatesDrawer,
  removeTextLayer,
  setRotationPreset,
  showAdvancedText,
  showExactTextCoords,
  text,
  textArcRadius,
  textBoxColor,
  textBoxOpacity,
  textColor,
  textIsItalic,
  textLayers,
  textRotation,
  textShadowColor,
  textShadowOffset,
  textSize,
  textStrokeColor,
  textStrokeWidth,
  textUseBox,
  textX,
  textY,
  toggleLayerVisibility,
  useText,
} from "@/state";

/** 旋转快捷角度（原 L3843–3848 的 6 个 rot-pill，顺序与文案不变）。 */
const ROTATION_PRESETS = [
  { value: 0, label: "0°" },
  { value: -45, label: "-45°" },
  { value: -15, label: "-15°" },
  { value: 15, label: "+15°" },
  { value: 45, label: "+45°" },
  { value: 90, label: "90°" },
] as const;

const uid = useId();
const rotationId = `${uid}-rotation`;
const arcId = `${uid}-arc`;
/** 原标题与开关同在 <label class="toggle-row"> 内，点击标题即切换文字叠加：标题渲染为开关的 <label for>。 */
const textSwitchId = `${uid}-use-text`;

/**
 * 台词内容：原为单行 <input type="text">。这里用两行文本框只是为了长台词能折行显示，
 * 内容仍保持单行——回车不换行（见 onContentKeydown），粘贴进来的换行按单行输入框的做法
 * 去掉末尾换行、其余换成空格。否则画布预览（white-space: nowrap）与导出（drawtext 会换行）不一致。
 */
const contentText = computed({
  get: () => text.value,
  set: (value: string) => {
    text.value = /[\r\n]/.test(value) ? value.replace(/[\r\n]+$/, "").replace(/\r\n|[\r\n]/g, " ") : value;
  },
});

function onContentKeydown(event: KeyboardEvent): void {
  // 输入法组合中的回车用于上屏，不拦截（WebKit 中组合结束后的那次回车 keyCode 为 229）
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) event.preventDefault();
}

/** 原 L3834 读数：`{{ textRotation }}°`。 */
function formatDegrees(value: number): string {
  return `${value}°`;
}

/** 原 L3857 读数。 */
function formatArc(value: number): string {
  return value === 0 ? "平直" : value > 0 ? `上拱 ${value}` : `下凹 ${value}`;
}

/** 原 L3809 读数：`{{ Math.round(textBoxOpacity * 100) }}%`。 */
function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
</script>

<template>
  <div class="inspector-pane">
    <!-- 文字字幕叠加：总开关 + 模板入口 + 未开启提示（原 L3720–3739） -->
    <UiSection title="文字字幕叠加" :icon="Type" :title-for="textSwitchId">
      <template #actions>
        <UiSwitch :id="textSwitchId" v-model="useText" size="sm" aria-label="启用文字字幕叠加" />
      </template>

      <div class="button-pair">
        <UiButton
          v-tooltip="'浏览表情包排版模板库'"
          size="sm"
          block
          :icon="LayoutTemplate"
          @click="openTemplatesDrawer"
        >
          模板库
        </UiButton>
        <UiButton
          v-tooltip="'将当前文字样式存为模板'"
          size="sm"
          block
          :icon="BookmarkPlus"
          @click="openSaveTemplateModal"
        >
          存为模板
        </UiButton>
      </div>

      <p v-if="!useText" class="pane-note">
        <Info class="pane-note__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span>输入或修改下方台词将自动开启画布字幕，也可点击上方「模板库」一键套用经典字幕。</span>
      </p>
    </UiSection>

    <!-- 多图层切换 + 台词内容（原 L3742–3790） -->
    <UiSection title="文字图层" :icon="Layers">
      <template #actions>
        <UiButton
          v-if="textLayers.length < MAX_TEXT_LAYERS"
          v-tooltip="`添加文字图层（最多 ${MAX_TEXT_LAYERS} 个）`"
          variant="ghost"
          size="sm"
          :icon="Plus"
          @click="addTextLayer"
        >
          图层
        </UiButton>
      </template>

      <!-- 原图层按钮内嵌了 span[role=button]（无效嵌套）：拆为同级的选择按钮 + 显隐/删除图标按钮 -->
      <ul class="layer-list" role="list" aria-label="文字图层">
        <li
          v-for="(layer, index) in textLayers"
          :key="layer.id"
          class="layer-row"
          :class="{ 'is-active': activeLayerId === layer.id, 'is-hidden': !layer.visible }"
        >
          <button
            type="button"
            class="layer-row__select"
            :aria-current="activeLayerId === layer.id ? 'true' : undefined"
            @click="activeLayerId = layer.id; useText = true"
          >
            <span class="layer-row__tag">T{{ index + 1 }}</span>
            <span class="layer-row__text">{{ layer.text || '未命名' }}</span>
          </button>
          <UiIconButton
            :icon="layer.visible ? Eye : EyeOff"
            :label="layer.visible ? '隐藏此图层' : '显示此图层'"
            size="sm"
            @click.stop="toggleLayerVisibility(layer)"
          />
          <UiIconButton
            v-if="textLayers.length > 1"
            :icon="Trash2"
            label="删除图层"
            size="sm"
            variant="danger-ghost"
            @click.stop="removeTextLayer(layer.id)"
          />
        </li>
      </ul>

      <UiField label="台词内容（可在画布直接拖拽位置）">
        <template #default="{ id }">
          <UiTextField
            :id="id"
            v-model="contentText"
            multiline
            :rows="2"
            :maxlength="80"
            show-count
            placeholder="输入表情包台词…"
            @focus="useText = true"
            @keydown="onContentKeydown"
          />
        </template>
      </UiField>
    </UiSection>

    <!-- 核心外观：字号、文字色、描边宽、描边色 + 字幕背景底框（原 L3792–3811） -->
    <UiSection title="文字外观" :icon="Palette">
      <div class="field-grid">
        <UiField label="字号">
          <template #default="{ id }">
            <UiNumberField :id="id" v-model="textSize" :min="8" :max="512" :step="1" suffix="px" size="sm" />
          </template>
        </UiField>
        <UiField label="文字色">
          <template #default="{ id }">
            <UiColorField :id="id" v-model="textColor" size="sm" aria-label="文字颜色" />
          </template>
        </UiField>
        <UiField label="描边宽">
          <template #default="{ id }">
            <UiNumberField :id="id" v-model="textStrokeWidth" :min="0" :max="24" :step="1" suffix="px" size="sm" />
          </template>
        </UiField>
        <UiField label="描边色">
          <template #default="{ id }">
            <UiColorField :id="id" v-model="textStrokeColor" size="sm" aria-label="描边颜色" />
          </template>
        </UiField>
      </div>

      <div class="box-style">
        <UiSwitch v-model="textUseBox" size="sm" label="字幕背景底框" label-position="start" />
        <div v-if="textUseBox" class="field-grid">
          <UiField label="底框颜色">
            <template #default="{ id }">
              <UiColorField :id="id" v-model="textBoxColor" size="sm" aria-label="底框颜色" />
            </template>
          </UiField>
          <UiSlider
            v-model="textBoxOpacity"
            class="box-opacity"
            :min="0.1"
            :max="1"
            :step="0.05"
            label="底框不透明度"
            :format="formatPercent"
          />
        </div>
      </div>
    </UiSection>

    <!-- 折叠面板 1：高级变形与阴影（原 L3813–3911；内容保持 v-if，与原折叠语义一致） -->
    <UiSection
      v-model:open="showAdvancedText"
      title="高级变形与阴影"
      :icon="Sparkles"
      collapsible
      class="advanced-section"
      :class="{ 'has-active': hasAdvancedTextActive }"
    >
      <template #badge>
        <span class="section-hint">旋转/弧形/斜体/阴影</span>
        <UiBadge v-if="hasAdvancedTextActive" tone="accent" size="sm" class="section-badge">已启用</UiBadge>
      </template>

      <template v-if="showAdvancedText">
        <!-- 自由旋转（原无双击归零，保持不变） -->
        <div class="effect">
          <div class="effect__head">
            <label :for="rotationId" class="effect__title">自由旋转</label>
            <span class="effect__value">{{ textRotation }}°</span>
          </div>
          <UiSlider
            :id="rotationId"
            v-model="textRotation"
            :min="-180"
            :max="180"
            :step="1"
            bipolar
            :show-value="false"
            :format="formatDegrees"
          />
          <div class="rotation-presets" role="group" aria-label="旋转快捷角度">
            <UiButton
              v-for="preset in ROTATION_PRESETS"
              :key="preset.value"
              size="sm"
              class="rotation-presets__btn"
              :pressed="textRotation === preset.value"
              @click="setRotationPreset(preset.value)"
            >
              {{ preset.label }}
            </UiButton>
          </div>
        </div>

        <!-- 弧形弯曲：双击滑块归零（default-value=0）+ 非零时显示重置 -->
        <div class="effect">
          <div class="effect__head effect__head--action">
            <label :for="arcId" class="effect__title">弧形弯曲</label>
            <UiButton
              v-if="textArcRadius !== 0"
              variant="ghost"
              size="sm"
              :icon="RotateCcw"
              class="effect__reset"
              @click="textArcRadius = 0"
            >
              重置
            </UiButton>
            <span class="effect__value">{{ formatArc(textArcRadius) }}</span>
          </div>
          <UiSlider
            :id="arcId"
            v-model="textArcRadius"
            v-tooltip="'双击归零'"
            :min="-100"
            :max="100"
            :step="5"
            :default-value="0"
            bipolar
            :show-value="false"
            :format="formatArc"
          />
        </div>

        <!-- 斜体与阴影 -->
        <div class="effect">
          <div class="effect__head">
            <span class="effect__title">斜体与阴影</span>
          </div>
          <div class="style-row" role="group" aria-label="斜体与阴影">
            <UiButton size="sm" :icon="Italic" :pressed="textIsItalic" @click="textIsItalic = !textIsItalic">
              斜体
            </UiButton>
            <UiColorField
              v-model="textShadowColor"
              v-tooltip="'阴影颜色'"
              compact
              size="sm"
              aria-label="阴影颜色"
            />
            <UiNumberField
              v-model="textShadowOffset"
              v-tooltip="'阴影偏移距离'"
              class="style-row__offset"
              :min="0"
              :max="40"
              :step="1"
              placeholder="0"
              suffix="px"
              size="sm"
              aria-label="阴影偏移距离"
            />
          </div>
        </div>
      </template>
    </UiSection>

    <!-- 折叠面板 2：精确坐标（原 L3913–3923） -->
    <UiSection v-model:open="showExactTextCoords" title="精确位置坐标" :icon="Crosshair" collapsible>
      <template #badge>
        <span class="coords-readout">X: {{ textX }}, Y: {{ textY }}</span>
      </template>

      <div v-if="showExactTextCoords" class="field-grid">
        <UiField label="横坐标 X">
          <template #default="{ id }">
            <UiNumberField :id="id" v-model="textX" :min="0" :step="1" suffix="px" size="sm" />
          </template>
        </UiField>
        <UiField label="纵坐标 Y">
          <template #default="{ id }">
            <UiNumberField :id="id" v-model="textY" :min="0" :step="1" suffix="px" size="sm" />
          </template>
        </UiField>
      </div>
    </UiSection>
  </div>
</template>

<style scoped>
.inspector-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.button-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.pane-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1-5);
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.pane-note__icon {
  flex-shrink: 0;
  margin-top: 2px;
}

/* ---------- 文字图层列表 ---------- */

.layer-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.layer-row {
  display: flex;
  align-items: center;
  gap: var(--space-0-5);
  min-width: 0;
  height: var(--control-h-md);
  padding-right: var(--space-0-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out);
}

.layer-row:hover {
  background: var(--surface-3);
  border-color: var(--border-default);
}

.layer-row.is-active {
  background: var(--accent-softer);
  border-color: var(--accent);
}

.layer-row__select {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  height: 100%;
  padding: 0 var(--space-1) 0 var(--space-1-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  line-height: var(--lh-tight);
  color: var(--text-2);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: calc(var(--radius-sm) - 1px);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    color var(--dur-1) var(--ease-out),
    opacity var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.layer-row__select:hover,
.layer-row.is-active .layer-row__select {
  color: var(--text-1);
}

.layer-row__select.layer-row__select:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* 隐藏的图层：标签与文字变淡（原 .layer-tab-btn.is-hidden），显隐按钮保持正常以便恢复 */
.layer-row.is-hidden .layer-row__select {
  opacity: 0.5;
}

.layer-row__tag {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 18px;
  padding: 0 var(--space-1);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
  background: var(--surface-3);
  border-radius: var(--radius-xs);
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.layer-row.is-active .layer-row__tag {
  color: var(--text-on-accent);
  background: var(--accent);
}

.layer-row__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* ---------- 字段网格与底框 ---------- */

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2-5) var(--space-2);
  min-width: 0;
}

.box-style {
  display: flex;
  flex-direction: column;
  gap: var(--space-2-5);
  min-width: 0;
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

/* 与左侧“底框颜色”字段等高（16 + 10 + 18 + 4 = 48px）：标签行顶部对齐，
   18px 滑轨与 26px 颜色控件垂直居中对齐 */
.box-opacity.box-opacity {
  gap: var(--space-2-5);
  padding-bottom: var(--space-1);
}

/* ---------- 折叠分组标题 ---------- */

/* 空间不足时先截断提示，不挤压分组标题 */
.section-hint {
  flex: 1 100 auto;
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-xs);
  font-weight: var(--fw-regular);
  color: var(--text-3);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.section-badge {
  flex-shrink: 0;
}

.advanced-section.has-active :deep(.ui-section__icon) {
  color: var(--accent-text);
}

.coords-readout {
  flex-shrink: 0;
  margin-left: auto;
  font-size: var(--fs-sm);
  font-weight: var(--fw-regular);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---------- 高级变形与阴影 ---------- */

.effect {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.effect + .effect {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

.effect__head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: 16px;
}

/* 带“重置”按钮的标题行固定为控件高度：按钮出现/消失时滑块不跳动 */
.effect__head--action {
  min-height: var(--control-h-sm);
}

.effect__title {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-2);
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
}

.effect__value {
  flex-shrink: 0;
  margin-left: auto;
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
  user-select: none;
  -webkit-user-select: none;
}

.effect__reset {
  flex-shrink: 0;
}

.rotation-presets {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-1);
}

.rotation-presets__btn.rotation-presets__btn {
  min-width: 0;
  padding-inline: 0;
  font-variant-numeric: tabular-nums;
}

.style-row {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.style-row__offset {
  min-width: 0;
}
</style>
