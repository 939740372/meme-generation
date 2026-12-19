<script setup lang="ts">
// 检查器 · 帧分栏（frame-editor design §2.1“帧”检查器）：选区、帧时序（跳过 / 定格）、单帧特效、
// 单独调整画质、本帧文字、FFmpeg 精确渲染与清除修改。
// 不接收 props、不发出事件，直接读写 @/state（唯一数据源）；逐帧编辑只经 state/frames.ts 的写入函数修改，
// 每次修改都写入所选每一帧。是否渲染本分栏（activeInspectorTab === 'frames'）由 InspectorPanel 决定。
//
// 多帧取值不同（selectionInfo 中的 "mixed"）时：
// - 开关：UiSwitch 没有中间态，显示为关并附“多个值”徽标；点击即对所选每一帧开启（与勾选框中间态一致）。
// - 下拉：显示占位“多个值”；分段控件：不选中任何一项并附“多个值”徽标。
// - 滑块：读数（含 aria-valuetext）显示“多个值”，滑块位置为当前帧（或第一个单独调整的帧）的取值。
import { computed, useId } from "vue";
import {
  Aperture,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CloudFog,
  Contrast,
  Droplet,
  Eraser,
  EyeOff,
  Flame,
  GalleryHorizontalEnd,
  Gem,
  Info,
  Plus,
  Rainbow,
  RefreshCw,
  RotateCcw,
  ScanEye,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  SquareDashedMousePointer,
  Sun,
  Timer,
  Trash2,
  Type,
  WandSparkles,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiEmptyState,
  UiField,
  UiProgress,
  UiSection,
  UiSegmented,
  UiSelect,
  UiSlider,
  UiSwitch,
  vTooltip,
  type UiIcon,
  type UiSegmentedOption,
  type UiSelectOption,
} from "@/components/ui";
import {
  ADJUSTMENT_PRESETS,
  ADJUSTMENT_RANGES,
  FRAME_EFFECT_OPTIONS,
  FRAME_HOLD_OPTIONS,
  MAX_TEXT_LAYERS,
  activeInspectorTab,
  activeLayerId,
  addTextForSelection,
  applyAdjustmentPresetToSelection,
  clearFrameEdits,
  confirmClearAllFrameEdits,
  currentFrame,
  dismissExactPreview,
  exactPreview,
  formatFrameRangeLabel,
  frameDisplayNumber,
  frameExtraction,
  hasCustomSequence,
  hasFrameEdits,
  keptFrameCount,
  layerFrameNumbers,
  layersVisibleOnFrame,
  outOfRangeEditCount,
  outputDurationMs,
  outputFrameCount,
  requestExactPreview,
  resetSelectionAdjustmentsToGlobal,
  retryFrameExtraction,
  selectionInfo,
  setSelectionAdjustment,
  setSelectionEffect,
  setSelectionHold,
  setSelectionOverrideEnabled,
  setSelectionSkipped,
  showToast,
  textLayers,
  useText,
  type AdjustmentKey,
  type FrameEffectChoice,
} from "@/state";

/* ---------- 帧时序 ---------- */

/** 定格下拉：固定档位；载入的草稿/计划可能带其他倍数（2–60），此时补一个“×R”选项，避免显示成空值。 */
const holdOptions = computed<UiSelectOption<number>[]>(() => {
  const options: UiSelectOption<number>[] = FRAME_HOLD_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
  }));
  const current = selectionInfo.value?.hold;
  if (typeof current === "number" && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: `×${current}` });
    options.sort((a, b) => a.value - b.value);
  }
  return options;
});

/** 取值不同时为 null：UiSelect 显示占位“多个值”。 */
const holdValue = computed(() => {
  const hold = selectionInfo.value?.hold;
  return typeof hold === "number" ? hold : null;
});

const holdHint = computed(() => {
  const info = selectionInfo.value;
  if (!info) return "";
  if (info.holdDisabled) return info.count > 1 ? "所选帧都已跳过，不能定格。" : "该帧已跳过，不能定格。";
  if (info.skip === "mixed") return "定格只作用于所选帧中未跳过的帧。";
  return "×R 表示该帧在导出中连续显示 R 次。";
});

const skipDescription = computed(() =>
  selectionInfo.value?.skip === "mixed" ? "部分所选帧已跳过，开启后全部跳过" : "跳过的帧不会出现在导出结果中",
);

/** 输出时长（秒，两位小数）。 */
const outputSeconds = computed(() => (outputDurationMs.value / 1000).toFixed(2));

function onSkipChange(skipped: boolean): void {
  setSelectionSkipped(skipped);
}

function onHoldChange(repeat: number): void {
  setSelectionHold(repeat);
}

/* ---------- 单帧特效 ---------- */

type EffectValue = FrameEffectChoice | "mixed";

const effectOptions: UiSegmentedOption<EffectValue>[] = FRAME_EFFECT_OPTIONS.map((option) => ({
  value: option.key,
  label: option.label,
}));

function onEffectChange(effect: EffectValue): void {
  if (effect !== "mixed") setSelectionEffect(effect);
}

/* ---------- 单独调整画质（与“画面”Tab 的全帧画质同一组滑块、预设与图标） ---------- */

const overrideSwitchId = useId();

type SliderKey = Exclude<AdjustmentKey, "vignette">;

interface AdjustmentSlider {
  key: SliderKey;
  label: string;
  icon: UiIcon;
  step: number;
  unit?: string;
  bipolar: boolean;
  tooltip: string;
}

// 顺序、文案、步长、单位与 CanvasInspector 的全帧画质滑块一致；范围取自 ADJUSTMENT_RANGES（与 Rust 校验一致）
const ADJUSTMENT_SLIDERS: AdjustmentSlider[] = [
  { key: "brightness", label: "亮度", icon: Sun, step: 1, bipolar: true, tooltip: "双击归零" },
  { key: "contrast", label: "对比度", icon: Contrast, step: 1, bipolar: true, tooltip: "双击归零" },
  { key: "saturation", label: "饱和度", icon: Droplet, step: 1, bipolar: true, tooltip: "双击归零" },
  {
    key: "sharpen",
    label: "画面锐化",
    icon: Gem,
    step: 1,
    unit: "%",
    bipolar: false,
    tooltip: "双击归零 (FFmpeg unsharp 5×5 矩阵锐化)",
  },
  {
    key: "blur",
    label: "高斯模糊",
    icon: CloudFog,
    step: 1,
    unit: "%",
    bipolar: false,
    tooltip: "双击归零 (FFmpeg gblur 柔焦模糊)",
  },
  {
    key: "hue",
    label: "色相偏移",
    icon: Rainbow,
    step: 5,
    unit: "°",
    bipolar: true,
    tooltip: "双击归零 (FFmpeg hue 色相旋转)",
  },
];

// 与 CanvasInspector 的预设图标一致（数据中的 emoji 不渲染，design §8.3）
const PRESET_ICONS: Record<string, UiIcon> = {
  "hd-sharpen": Sparkles,
  brighten: Sun,
  vivid: Flame,
  "cyber-cool": Snowflake,
  "soft-blur": CloudFog,
};

function presetIcon(id: string): UiIcon {
  return PRESET_ICONS[id] ?? WandSparkles;
}

function isAdjustmentMixed(key: AdjustmentKey): boolean {
  return selectionInfo.value?.adjustmentsMixed.includes(key) ?? false;
}

/** 偏离中性值时读数高亮（与全帧画质滑块相同的规则）。 */
function isAdjustmentModified(key: SliderKey): boolean {
  const value = selectionInfo.value?.adjustments[key] ?? 0;
  return key === "sharpen" || key === "blur" ? value > 0 : value !== 0;
}

function formatMixed(): string {
  return "多个值";
}

const overrideNote = computed(() =>
  selectionInfo.value?.override === "mixed"
    ? "只有部分所选帧单独调整；拖动滑块或套用预设会写入所选每一帧。"
    : "所选帧使用这里的画质参数，导出时不再叠加全局画质。",
);

function onOverrideChange(enabled: boolean): void {
  setSelectionOverrideEnabled(enabled);
}

function onAdjustmentInput(key: SliderKey, value: number): void {
  setSelectionAdjustment(key, value);
}

function onVignetteChange(enabled: boolean): void {
  setSelectionAdjustment("vignette", enabled);
}

/* ---------- 选区与清除 ---------- */

const selectionNote = computed(() => {
  const info = selectionInfo.value;
  if (!info) return "";
  return info.count > 1
    ? `以下修改会写入所选 ${info.count} 帧；可在胶片条直接复制、粘贴、拖动或按 Delete 删除。`
    : "点击选帧 · Shift 连选 · ⌘/Ctrl 跳选 · 拖拽排序 · 右键更多操作。";
});

function clearSelectionEdits(): void {
  const label = selectionInfo.value?.label;
  clearFrameEdits("selection");
  showToast(label ? `已清除${label}的逐帧修改` : "已清除所选帧的逐帧修改");
}

function clearAllEdits(): void {
  void confirmClearAllFrameEdits();
}

/* ---------- 本帧文字 ---------- */

const currentFrameNumber = computed(() => frameDisplayNumber(currentFrame.value));

const frameTextLayers = computed(() =>
  layersVisibleOnFrame(currentFrame.value).map((layer) => {
    const range = layerFrameNumbers(layer);
    const number = textLayers.value.findIndex((item) => item.id === layer.id) + 1;
    const rangeLabel = range ? (range.from === range.to ? `${range.from}` : `${range.from}–${range.to}`) : "全部帧";
    const rangeText = range ? formatFrameRangeLabel(range.from, range.to) : "全部帧";
    return {
      id: layer.id,
      number,
      text: layer.text,
      ranged: Boolean(range),
      rangeLabel,
      ariaLabel: `T${number}「${layer.text}」，显示范围：${rangeText}`,
    };
  }),
);

const isTextLayerLimitReached = computed(() => textLayers.value.length >= MAX_TEXT_LAYERS);

const textEmptyNote = computed(() =>
  useText.value ? "当前帧没有显示文字。" : "文字叠加未开启：添加文字会自动开启，也可在“文字”Tab 打开。",
);

/** 点击图层：设为当前图层并切到“文字”Tab 编辑。 */
function editTextLayer(id: string): void {
  activeLayerId.value = id;
  useText.value = true;
  activeInspectorTab.value = "text";
}

function addText(): void {
  addTextForSelection();
}

/* ---------- 精确渲染 ---------- */

const isExtracting = computed(() => frameExtraction.value.status === "extracting");

function renderExactFrame(): void {
  requestExactPreview();
}

function exitExactPreview(): void {
  dismissExactPreview();
}

function retryExtraction(): void {
  void retryFrameExtraction();
}
</script>

<template>
  <div class="inspector-pane">
    <template v-if="selectionInfo">
      <!-- 选区：显示序号区间 + 源时间范围；清除所选帧的逐帧修改 -->
      <UiSection title="选区" :icon="SquareDashedMousePointer">
        <template #actions>
          <UiButton
            v-tooltip="'清除所选帧的跳过、定格、特效与单独画质（不影响文字图层）'"
            variant="ghost"
            size="sm"
            :icon="Eraser"
            :disabled="!selectionInfo.hasEdits"
            @click="clearSelectionEdits"
          >
            清除所选修改
          </UiButton>
        </template>

        <div class="selection-summary">
          <span class="selection-summary__label">{{ selectionInfo.label }}</span>
          <span class="selection-summary__time">源时间 {{ selectionInfo.timeLabel }}</span>
        </div>
        <p class="pane-note">{{ selectionNote }}</p>
      </UiSection>

      <!-- 帧时序：导出时跳过、定格倍数、输出摘要 -->
      <UiSection title="帧时序" :icon="Timer">
        <UiSwitch
          v-if="!hasCustomSequence"
          :model-value="selectionInfo.skip === 'on'"
          size="sm"
          label-position="start"
          :description="skipDescription"
          @update:model-value="onSkipChange"
        >
          <span class="switch-label">
            <EyeOff class="switch-label__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
            导出时跳过
            <UiBadge v-if="selectionInfo.skip === 'mixed'" size="sm" tone="info">多个值</UiBadge>
          </span>
        </UiSwitch>
        <p v-else class="pane-note">
          当前使用胶片条自定义帧序列，可直接在下方胶片条删除、复制粘贴或拖拽排序。
        </p>

        <UiField label="定格" inline label-width="56px" :hint="holdHint">
          <template #default="{ id, hintId }">
            <UiSelect
              :id="id"
              :model-value="holdValue"
              :options="holdOptions"
              placeholder="多个值"
              size="sm"
              block
              :disabled="selectionInfo.holdDisabled"
              :aria-describedby="hintId"
              @update:model-value="onHoldChange"
            />
          </template>
        </UiField>

        <p v-tooltip="`输出 ${outputFrameCount} 帧（含定格重复）`" class="timing-summary">
          保留 {{ keptFrameCount }} 帧 · 输出 {{ outputSeconds }} 秒
        </p>
      </UiSection>

      <!-- 单帧特效：叠加在全局画风之上 -->
      <UiSection title="单帧特效" :icon="Sparkles">
        <template v-if="selectionInfo.effect === 'mixed'" #actions>
          <UiBadge size="sm" tone="info" class="mixed-badge">多个值</UiBadge>
        </template>
        <UiSegmented
          :model-value="selectionInfo.effect"
          :options="effectOptions"
          size="sm"
          block
          :aria-label="selectionInfo.effect === 'mixed' ? '单帧特效（多个值）' : '单帧特效'"
          @update:model-value="onEffectChange"
        />
        <p class="pane-note">叠加在全局画风之上，只作用于所选帧。</p>
      </UiSection>

      <!-- 单独调整画质：关 = 跟随全局；开 = 与全局一致的预设、滑块组与暗角开关（写入所选每一帧） -->
      <UiSection title="单独调整画质" :icon="SlidersHorizontal" :title-for="overrideSwitchId">
        <template #actions>
          <UiBadge v-if="selectionInfo.override === 'mixed'" size="sm" tone="info" class="mixed-badge">多个值</UiBadge>
          <UiSwitch
            :id="overrideSwitchId"
            :model-value="selectionInfo.override === 'on'"
            size="sm"
            :aria-label="selectionInfo.override === 'mixed' ? '单独调整画质（多个值）' : '单独调整画质'"
            @update:model-value="onOverrideChange"
          />
        </template>

        <p v-if="selectionInfo.override === 'off'" class="pane-note">
          关闭时跟随全局画质（“画面”Tab · 全帧画质与色彩精修）。开启后所选帧单独调整，导出时不再叠加全局画质。
        </p>

        <template v-else>
          <div class="override-head">
            <p class="pane-note">{{ overrideNote }}</p>
            <UiButton
              v-tooltip="'所选帧的画质恢复为当前全局值（仍单独调整）'"
              variant="ghost"
              size="sm"
              :icon="RotateCcw"
              class="override-head__reset"
              @click="resetSelectionAdjustmentsToGlobal()"
            >
              恢复全局
            </UiButton>
          </div>

          <div class="preset-row" role="group" aria-label="画质增强预设（应用到所选帧）">
            <UiButton
              v-for="preset in ADJUSTMENT_PRESETS"
              :key="preset.id"
              v-tooltip="`一键应用到所选帧：${preset.label}`"
              size="sm"
              :icon="presetIcon(preset.id)"
              @click="applyAdjustmentPresetToSelection(preset)"
            >
              {{ preset.label }}
            </UiButton>
          </div>

          <div class="adjust-sliders">
            <UiSlider
              v-for="slider in ADJUSTMENT_SLIDERS"
              :key="slider.key"
              v-tooltip="slider.tooltip"
              class="adjust-slider"
              :class="{
                'is-modified': isAdjustmentModified(slider.key),
                'is-mixed': isAdjustmentMixed(slider.key),
              }"
              :model-value="selectionInfo.adjustments[slider.key]"
              :min="ADJUSTMENT_RANGES[slider.key].min"
              :max="ADJUSTMENT_RANGES[slider.key].max"
              :step="slider.step"
              :label="slider.label"
              :icon="slider.icon"
              :unit="slider.unit"
              :bipolar="slider.bipolar"
              :default-value="0"
              :format="isAdjustmentMixed(slider.key) ? formatMixed : undefined"
              @update:model-value="(value: number) => onAdjustmentInput(slider.key, value)"
            />
          </div>

          <div class="vignette-row">
            <UiSwitch
              :model-value="!isAdjustmentMixed('vignette') && selectionInfo.adjustments.vignette"
              size="sm"
              label-position="start"
              description="Vignette 四周柔化聚光"
              @update:model-value="onVignetteChange"
            >
              <span class="switch-label">
                <Aperture class="switch-label__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
                电影感光学暗角
                <UiBadge v-if="isAdjustmentMixed('vignette')" size="sm" tone="info">多个值</UiBadge>
              </span>
            </UiSwitch>
          </div>
        </template>
      </UiSection>

      <!-- 本帧文字：当前帧可见的文字图层（点击切到“文字”Tab 编辑）+ 为所选帧添加文字 -->
      <UiSection title="本帧文字" :icon="Type">
        <template #actions>
          <span class="section-meta">第 {{ currentFrameNumber }} 帧</span>
        </template>

        <ul v-if="frameTextLayers.length > 0" class="frame-layers" role="list" aria-label="当前帧显示的文字图层">
          <li v-for="item in frameTextLayers" :key="item.id">
            <button
              v-tooltip="'在“文字”Tab 编辑此图层'"
              type="button"
              class="frame-layer"
              :class="{ 'is-active': activeLayerId === item.id }"
              :aria-label="item.ariaLabel"
              :aria-current="activeLayerId === item.id ? 'true' : undefined"
              @click="editTextLayer(item.id)"
            >
              <span class="frame-layer__tag" aria-hidden="true">T{{ item.number }}</span>
              <span class="frame-layer__text">{{ item.text }}</span>
              <span class="frame-layer__range" :class="{ 'is-ranged': item.ranged }">{{ item.rangeLabel }}</span>
              <ChevronRight class="frame-layer__chevron" :size="14" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </li>
        </ul>
        <p v-else class="pane-note">{{ textEmptyNote }}</p>

        <UiButton variant="primary" block :icon="Plus" :disabled="isTextLayerLimitReached" @click="addText">
          为所选帧添加文字
        </UiButton>
        <p v-if="isTextLayerLimitReached" class="pane-note">
          文字图层已达 {{ MAX_TEXT_LAYERS }} 个上限，删除不用的图层后再添加。
        </p>
      </UiSection>

      <!-- 精确渲染：用与导出相同的滤镜链渲染当前帧 PNG，舞台显示结果；切帧或编辑后自动退出 -->
      <UiSection title="精确渲染" :icon="ScanEye">
        <UiButton
          block
          :icon="ScanEye"
          :loading="Boolean(exactPreview?.loading)"
          :disabled="isExtracting"
          @click="renderExactFrame"
        >
          FFmpeg 精确渲染当前帧
        </UiButton>

        <div v-if="exactPreview?.loading" class="exact-status" role="status">
          <span class="exact-status__text">正在用 FFmpeg 渲染第 {{ frameDisplayNumber(exactPreview.frame) }} 帧…</span>
          <UiButton variant="ghost" size="sm" aria-label="取消精确渲染" @click="exitExactPreview">取消</UiButton>
        </div>
        <div v-else-if="exactPreview?.error" class="exact-status is-error" role="alert">
          <CircleAlert class="exact-status__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
          <span class="exact-status__text">{{ exactPreview.error }}</span>
        </div>
        <div v-else-if="exactPreview?.dataUrl" class="exact-status is-ready" role="status">
          <CircleCheck class="exact-status__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
          <span class="exact-status__text">舞台正显示第 {{ frameDisplayNumber(exactPreview.frame) }} 帧的 FFmpeg 渲染结果</span>
          <UiButton
            v-tooltip="{ text: '退出精确渲染', shortcut: 'Esc' }"
            variant="ghost"
            size="sm"
            aria-label="退出精确渲染"
            @click="exitExactPreview"
          >
            退出
          </UiButton>
        </div>
        <p v-else-if="isExtracting" class="pane-note">抽帧完成后可精确渲染。</p>

        <p class="pane-note">
          <Info class="pane-note__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
          <span>预览为近似效果；精确渲染与导出同一滤镜链（未做 GIF 调色板量化）</span>
        </p>
      </UiSection>

      <!-- 底部：超出截取范围的修改提示（“清除全部”也会清除它们，故在此说明）+ 清除全部逐帧修改（二次确认） -->
      <div class="pane-footer">
        <p v-if="outOfRangeEditCount > 0" class="pane-note">
          <Info class="pane-note__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
          <span>另有 {{ outOfRangeEditCount }} 处逐帧修改超出当前截取范围，暂不生效；恢复截取范围后自动生效。</span>
        </p>
        <UiButton variant="danger-ghost" block :icon="Trash2" :disabled="!hasFrameEdits" @click="clearAllEdits">
          清除全部逐帧修改
        </UiButton>
      </div>
    </template>

    <!-- 还没有帧集：抽帧中 / 抽帧失败 / 未抽帧 -->
    <UiEmptyState
      v-else-if="frameExtraction.status === 'extracting'"
      size="sm"
      :icon="GalleryHorizontalEnd"
      title="正在抽取画面帧…"
      description="抽帧完成后，可在这里编辑所选帧。"
    >
      <UiProgress :value="frameExtraction.progress" label="抽帧进度" class="empty-progress" />
    </UiEmptyState>
    <UiEmptyState
      v-else-if="frameExtraction.status === 'failed'"
      size="sm"
      :icon="CircleAlert"
      title="抽帧失败"
      :description="frameExtraction.error || '抽帧失败，请重试。'"
    >
      <template #actions>
        <UiButton size="sm" :icon="RefreshCw" @click="retryExtraction">重新抽帧</UiButton>
      </template>
    </UiEmptyState>
    <UiEmptyState
      v-else
      size="sm"
      :icon="GalleryHorizontalEnd"
      title="还没有画面帧"
      description="在舞台工具栏切换到“逐帧”后，会自动抽取当前片段的画面帧。"
    />
  </div>
</template>

<style scoped>
.inspector-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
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

/* 分组标题行右侧的只读说明（补回 actions 区为图标按钮预留的负边距） */
.section-meta {
  padding-right: var(--space-1);
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.mixed-badge {
  flex-shrink: 0;
}

.switch-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
}

.switch-label__icon {
  flex-shrink: 0;
  color: var(--text-3);
}

/* ---------- 选区 ---------- */

.selection-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-0-5);
  min-width: 0;
  padding: var(--space-2) var(--space-2-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.selection-summary__label {
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
}

.selection-summary__time {
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

/* ---------- 帧时序 ---------- */

/* 分隔线上方为编辑控件，下方为整段输出摘要 */
.timing-summary {
  padding-top: var(--space-2-5);
  margin: 0;
  border-top: 1px solid var(--border-subtle);
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

/* ---------- 单独调整画质 ---------- */

.override-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.override-head .pane-note {
  flex: 1;
  min-width: 0;
}

.override-head__reset {
  flex-shrink: 0;
  margin-top: calc(var(--space-1) * -1);
  margin-right: calc(var(--space-1-5) * -1);
}

.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
}

.adjust-sliders {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* 读数：中性值弱化，偏离中性值时高亮；多帧取值不同时显示“多个值” */
.adjust-slider :deep(.ui-slider__value) {
  color: var(--text-3);
  transition: color var(--dur-1) var(--ease-out);
}

.adjust-slider.is-modified :deep(.ui-slider__value) {
  color: var(--accent-text);
}

.adjust-slider.is-mixed :deep(.ui-slider__value) {
  color: var(--info);
}

.vignette-row {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

/* ---------- 本帧文字 ---------- */

.frame-layers {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.frame-layer {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  height: var(--control-h-md);
  padding: 0 var(--space-1-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  line-height: var(--lh-tight);
  color: var(--text-2);
  text-align: left;
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.frame-layer:hover {
  color: var(--text-1);
  background: var(--surface-3);
  border-color: var(--border-default);
}

.frame-layer.is-active {
  color: var(--text-1);
  background: var(--accent-softer);
  border-color: var(--accent);
}

.frame-layer.frame-layer:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.frame-layer__tag {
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

.frame-layer.is-active .frame-layer__tag {
  color: var(--text-on-accent);
  background: var(--accent);
}

.frame-layer__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 显示范围标记：指定帧用强调色，全部帧弱化 */
.frame-layer__range {
  flex-shrink: 0;
  padding: 1px var(--space-1-5);
  font-size: var(--fs-xs);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
  background: var(--surface-3);
  border-radius: var(--radius-full);
  font-variant-numeric: tabular-nums;
}

.frame-layer__range.is-ranged {
  color: var(--accent-text);
  background: var(--accent-soft);
}

.frame-layer__chevron {
  flex-shrink: 0;
  color: var(--text-3);
}

/* ---------- 精确渲染 ---------- */

.exact-status {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  min-height: var(--control-h-sm);
  padding: var(--space-1) var(--space-1) var(--space-1) var(--space-2);
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-2);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.exact-status.is-ready {
  border-color: var(--success-soft);
}

.exact-status.is-error {
  align-items: flex-start;
  padding-right: var(--space-2);
  color: var(--danger);
  background: var(--danger-soft);
  border-color: transparent;
}

.exact-status__icon {
  flex-shrink: 0;
}

.exact-status.is-ready .exact-status__icon {
  color: var(--success);
}

.exact-status.is-error .exact-status__icon {
  margin-top: 2px;
}

.exact-status__text {
  flex: 1;
  min-width: 0;
}

/* ---------- 底部与空状态 ---------- */

.pane-footer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.empty-progress {
  width: 160px;
  margin-top: var(--space-1);
}
</style>
