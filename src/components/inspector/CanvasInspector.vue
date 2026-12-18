<script setup lang="ts">
// 检查器 · 画面分栏（原 App.vue R8，L3483–3716）：画面区域裁切、全局画风与变速、全帧画质与色彩精修。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 是否渲染本分栏（activeInspectorTab === 'canvas'）由 InspectorPanel 决定。
// 逐帧模式锁定裁切与视频预设（决定帧号与逐帧画面，frame-editor design §2.1）：控件禁用，分组标题右侧显示锁图标；
// 全帧画质不锁定（逐帧模式中同样作用于未单独调整画质的帧）。
import { useId } from "vue";
import {
  Aperture,
  Ban,
  Blend,
  ChevronRight,
  CloudFog,
  Contrast,
  Crop,
  Crosshair,
  Droplet,
  Eclipse,
  Film,
  Flame,
  Focus,
  Gem,
  Lock,
  Maximize,
  Rabbit,
  Rainbow,
  Rewind,
  RotateCcw,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  SunMoon,
  Turtle,
  WandSparkles,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiIconButton,
  UiNumberField,
  UiSection,
  UiSlider,
  UiSwitch,
  vTooltip,
  type UiIcon,
} from "@/components/ui";
import {
  activeAdjustmentsSummary,
  ADJUSTMENT_PRESETS,
  applyAdjustmentPreset,
  crop,
  crop16x9,
  crop4x3,
  crop9x16,
  cropCenter,
  cropReset,
  cropSquare,
  currentFilterOption,
  currentVideoFilter,
  FRAME_LOCK_HINT,
  hasActiveAdjustments,
  imageAdjustments,
  isFrameModeLocked,
  resetImageAdjustments,
  setVideoFilter,
  showExactCropCoords,
  type VideoFilterKey,
  useCrop,
  VIDEO_FILTERS,
} from "@/state";

// 数据中的 emoji 图标（VIDEO_FILTERS[].icon / ADJUSTMENT_PRESETS[].icon）属于界面图标，按 design §8.3 换成 Lucide，不再渲染
const FILTER_ICONS: Record<VideoFilterKey, UiIcon> = {
  none: Ban,
  grayscale: Eclipse,
  contrast: SunMoon,
  vintage: Film,
  invert: Blend,
  fast2x: Rabbit,
  slow05x: Turtle,
  reverse: Rewind,
};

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

// 原标题与开关同在 <label class="toggle-row"> 内，点击标题即切换裁切：标题渲染为开关的 <label for>
const cropSwitchId = useId();

/** 逐帧模式锁定项的统一提示（design §2.1“逐帧模式锁定”）。 */
</script>

<template>
  <div class="inspector-pane">
    <!-- 画面区域裁切（原 L3484–3521） -->
    <UiSection title="画面区域裁切" :icon="Crop" :title-for="cropSwitchId">
      <template #badge>
        <span
          v-if="isFrameModeLocked"
          v-tooltip="FRAME_LOCK_HINT"
          class="lock-mark"
          role="img"
          :aria-label="FRAME_LOCK_HINT"
        >
          <Lock :size="12" :stroke-width="1.75" aria-hidden="true" />
        </span>
      </template>
      <template #actions>
        <UiBadge v-if="useCrop" size="sm" class="header-badge">{{ crop.width }} × {{ crop.height }}</UiBadge>
        <UiSwitch
          :id="cropSwitchId"
          v-model="useCrop"
          size="sm"
          :disabled="isFrameModeLocked"
          aria-label="画面区域裁切"
        />
      </template>

      <template v-if="useCrop">
        <p class="pane-note">
          {{ isFrameModeLocked ? `${FRAME_LOCK_HINT}。` : "可在左侧画布直接拖拽九宫格选框，或选用常用比例：" }}
        </p>

        <div class="crop-presets">
          <div class="crop-button-grid" role="group" aria-label="常用裁切比例">
            <UiButton size="sm" block :disabled="isFrameModeLocked" @click="cropSquare">
              <template #icon><span class="ratio-glyph ratio-glyph--1x1" aria-hidden="true" /></template>
              1:1 方形
            </UiButton>
            <UiButton size="sm" block :disabled="isFrameModeLocked" @click="crop4x3">
              <template #icon><span class="ratio-glyph ratio-glyph--4x3" aria-hidden="true" /></template>
              4:3 经典
            </UiButton>
            <UiButton size="sm" block :disabled="isFrameModeLocked" @click="crop16x9">
              <template #icon><span class="ratio-glyph ratio-glyph--16x9" aria-hidden="true" /></template>
              16:9 横屏
            </UiButton>
            <UiButton size="sm" block :disabled="isFrameModeLocked" @click="crop9x16">
              <template #icon><span class="ratio-glyph ratio-glyph--9x16" aria-hidden="true" /></template>
              9:16 竖屏
            </UiButton>
          </div>
          <div class="crop-button-grid">
            <UiButton size="sm" block :icon="Focus" :disabled="isFrameModeLocked" @click="cropCenter">居中对齐</UiButton>
            <UiButton size="sm" block :icon="Maximize" :disabled="isFrameModeLocked" @click="cropReset">
              铺满原画
            </UiButton>
          </div>
        </div>

        <div class="coords">
          <UiButton
            variant="ghost"
            size="sm"
            block
            class="coords__toggle"
            :icon="Crosshair"
            :aria-expanded="showExactCropCoords"
            @click="showExactCropCoords = !showExactCropCoords"
          >
            精确像素坐标
            <template #trailing>
              <span class="coords__readout">X / Y / 宽 / 高</span>
              <ChevronRight
                class="coords__chevron"
                :class="{ 'is-open': showExactCropCoords }"
                :size="14"
                :stroke-width="1.75"
              />
            </template>
          </UiButton>
          <div v-if="showExactCropCoords" class="coords__grid">
            <UiNumberField
              v-model="crop.x"
              prefix="X"
              suffix="px"
              :min="0"
              :step="1"
              size="sm"
              :disabled="isFrameModeLocked"
              aria-label="裁切区域 X 坐标"
            />
            <UiNumberField
              v-model="crop.y"
              prefix="Y"
              suffix="px"
              :min="0"
              :step="1"
              size="sm"
              :disabled="isFrameModeLocked"
              aria-label="裁切区域 Y 坐标"
            />
            <UiNumberField
              v-model="crop.width"
              prefix="W"
              suffix="px"
              :min="20"
              :step="1"
              size="sm"
              :disabled="isFrameModeLocked"
              aria-label="裁切宽度 W"
            />
            <UiNumberField
              v-model="crop.height"
              prefix="H"
              suffix="px"
              :min="20"
              :step="1"
              size="sm"
              :disabled="isFrameModeLocked"
              aria-label="裁切高度 H"
            />
          </div>
        </div>
      </template>
      <p v-else class="pane-note">
        {{ isFrameModeLocked ? `${FRAME_LOCK_HINT}。` : "保持源视频完整构图，开启后可自由框选局部画面。" }}
      </p>
    </UiSection>

    <!-- 全局画风与变速（原 L3523–3544） -->
    <UiSection title="全局画风与变速" :icon="WandSparkles">
      <template #badge>
        <span
          v-if="isFrameModeLocked"
          v-tooltip="FRAME_LOCK_HINT"
          class="lock-mark"
          role="img"
          :aria-label="FRAME_LOCK_HINT"
        >
          <Lock :size="12" :stroke-width="1.75" aria-hidden="true" />
        </span>
      </template>
      <template #actions>
        <!-- 原 .filter-current-tag :class="currentVideoFilter"：原色无样式，其余特效高亮 → neutral / accent -->
        <UiBadge size="sm" :tone="currentVideoFilter === 'none' ? 'neutral' : 'accent'" class="header-badge">
          <component
            :is="FILTER_ICONS[currentFilterOption.key]"
            class="header-badge__icon"
            :size="12"
            :stroke-width="1.75"
            aria-hidden="true"
          />
          <span class="header-badge__text">{{ currentFilterOption.label }} · {{ currentFilterOption.badge }}</span>
        </UiBadge>
      </template>

      <div class="filter-grid" role="group" aria-label="画风与变速特效">
        <button
          v-for="f in VIDEO_FILTERS"
          :key="f.key"
          v-tooltip="`${f.label} (${f.badge})`"
          type="button"
          class="filter-tile"
          :class="{ 'is-active': currentVideoFilter === f.key }"
          :aria-pressed="currentVideoFilter === f.key"
          :disabled="isFrameModeLocked"
          @click="setVideoFilter(f.key)"
        >
          <component :is="FILTER_ICONS[f.key]" class="filter-tile__icon" :size="16" :stroke-width="1.75" aria-hidden="true" />
          <span class="filter-tile__label">{{ f.label }}</span>
        </button>
      </div>
    </UiSection>

    <!-- 全帧画质与色彩精修（原 L3547–3715） -->
    <UiSection title="全帧画质与色彩精修" :icon="SlidersHorizontal">
      <template #actions>
        <UiBadge
          v-tooltip="activeAdjustmentsSummary"
          size="sm"
          :tone="hasActiveAdjustments ? 'accent' : 'neutral'"
          class="header-badge header-badge--summary"
        >
          <span class="header-badge__text">{{ activeAdjustmentsSummary }}</span>
        </UiBadge>
        <UiIconButton
          v-if="hasActiveAdjustments"
          :icon="RotateCcw"
          label="重置全部画质与色彩参数"
          size="sm"
          @click="resetImageAdjustments()"
        />
      </template>

      <p class="pane-note">一键套用画质增强预设，或拖动滑块逐项微调（双击滑块可单项归零）：</p>
      <div class="preset-row" role="group" aria-label="画质增强预设">
        <UiButton
          v-for="preset in ADJUSTMENT_PRESETS"
          :key="preset.id"
          v-tooltip="`一键应用：${preset.label}`"
          size="sm"
          :icon="presetIcon(preset.id)"
          @click="applyAdjustmentPreset(preset)"
        >
          {{ preset.label }}
        </UiButton>
      </div>

      <div class="adjust-sliders">
        <UiSlider
          v-model="imageAdjustments.brightness"
          v-tooltip="'双击归零'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.brightness !== 0 }"
          :min="-100"
          :max="100"
          :step="1"
          label="亮度"
          :icon="Sun"
          bipolar
          :default-value="0"
        />
        <UiSlider
          v-model="imageAdjustments.contrast"
          v-tooltip="'双击归零'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.contrast !== 0 }"
          :min="-100"
          :max="100"
          :step="1"
          label="对比度"
          :icon="Contrast"
          bipolar
          :default-value="0"
        />
        <UiSlider
          v-model="imageAdjustments.saturation"
          v-tooltip="'双击归零'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.saturation !== 0 }"
          :min="-100"
          :max="100"
          :step="1"
          label="饱和度"
          :icon="Droplet"
          bipolar
          :default-value="0"
        />
        <UiSlider
          v-model="imageAdjustments.sharpen"
          v-tooltip="'双击归零 (FFmpeg unsharp 5×5 矩阵锐化)'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.sharpen > 0 }"
          :min="0"
          :max="100"
          :step="1"
          label="画面锐化"
          :icon="Gem"
          unit="%"
          :default-value="0"
        />
        <UiSlider
          v-model="imageAdjustments.blur"
          v-tooltip="'双击归零 (FFmpeg gblur 柔焦模糊)'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.blur > 0 }"
          :min="0"
          :max="100"
          :step="1"
          label="高斯模糊"
          :icon="CloudFog"
          unit="%"
          :default-value="0"
        />
        <UiSlider
          v-model="imageAdjustments.hue"
          v-tooltip="'双击归零 (FFmpeg hue 色相旋转)'"
          class="adjust-slider"
          :class="{ 'is-modified': imageAdjustments.hue !== 0 }"
          :min="-180"
          :max="180"
          :step="5"
          label="色相偏移"
          :icon="Rainbow"
          unit="°"
          bipolar
          :default-value="0"
        />
      </div>

      <!-- 电影感暗角开关（原 L3707–3714） -->
      <div class="vignette-row">
        <UiSwitch
          v-model="imageAdjustments.vignette"
          size="sm"
          label-position="start"
          description="Vignette 四周柔化聚光"
        >
          <span class="switch-label">
            <Aperture class="switch-label__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
            电影感光学暗角
          </span>
        </UiSwitch>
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

.pane-note {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

/* ---------- 逐帧模式锁定标记（分组标题右侧） ---------- */

.lock-mark {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  color: var(--text-3);
  border-radius: var(--radius-xs);
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.lock-mark:hover {
  color: var(--text-2);
  background: var(--surface-3);
}

/* ---------- 标题行徽标：限宽截断，完整内容见悬停提示 ---------- */

.header-badge.header-badge {
  flex-shrink: 1;
  min-width: 0;
  max-width: 132px;
}

.header-badge--summary.header-badge--summary {
  max-width: 112px;
}

.header-badge__icon {
  flex-shrink: 0;
}

.header-badge__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 画面区域裁切 ---------- */

.crop-presets {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.crop-button-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-1-5);
}

/* 比例示意框：14px 图标位内按比例绘制的描边矩形 */
.ratio-glyph {
  display: block;
  color: var(--text-2);
  border: 1.5px solid currentColor;
  border-radius: 2px;
}

.ratio-glyph--1x1 {
  width: 12px;
  height: 12px;
}

.ratio-glyph--4x3 {
  width: 14px;
  height: 11px;
}

.ratio-glyph--16x9 {
  width: 14px;
  height: 8px;
}

.ratio-glyph--9x16 {
  width: 8px;
  height: 14px;
}

.coords {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

/* 幽灵按钮做成整行披露触发器：左对齐，说明与箭头靠右；外扩到与内容左缘对齐 */
.coords__toggle.coords__toggle {
  width: auto;
  margin-inline: calc(var(--space-2) * -1);
  padding-left: var(--space-2);
  padding-right: var(--space-2);
  justify-content: flex-start;
}

.coords__toggle :deep(.ui-btn__trailing) {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  margin-left: auto;
}

.coords__readout {
  font-size: var(--fs-sm);
  font-weight: var(--fw-regular);
  color: var(--text-3);
}

.coords__chevron {
  color: var(--text-3);
  transition: transform var(--dur-2) var(--ease-out);
}

.coords__chevron.is-open {
  transform: rotate(90deg);
}

.coords__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

/* ---------- 全局画风与变速 ---------- */

.filter-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-1-5);
}

.filter-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 0;
  height: 52px;
  padding: var(--space-1-5) var(--space-1);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-2);
  background: var(--surface-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  outline: none;
  box-shadow: var(--highlight-top);
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.filter-tile:hover:not(:disabled) {
  color: var(--text-1);
  background: var(--surface-4);
}

.filter-tile:active:not(:disabled) {
  background: var(--surface-5);
  box-shadow: none;
}

/* 逐帧模式锁定：与控件库禁用样式一致 */
.filter-tile:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.filter-tile.filter-tile:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.filter-tile.is-active {
  color: var(--accent-text);
  background: var(--accent-soft);
  border-color: var(--accent-ring);
  box-shadow: none;
}

.filter-tile.is-active.is-active:focus-visible {
  box-shadow: var(--focus-ring);
}

.filter-tile__icon {
  flex-shrink: 0;
  color: var(--text-3);
  transition: color var(--dur-1) var(--ease-out);
}

.filter-tile:hover:not(:disabled) .filter-tile__icon {
  color: var(--text-2);
}

.filter-tile.is-active .filter-tile__icon {
  color: var(--accent-text);
}

.filter-tile__label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 全帧画质与色彩精修 ---------- */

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

/* 原 .adjust-slider-label em.is-modified：默认值读数弱化，偏离默认值时高亮 */
.adjust-slider :deep(.ui-slider__value) {
  color: var(--text-3);
  transition: color var(--dur-1) var(--ease-out);
}

.adjust-slider.is-modified :deep(.ui-slider__value) {
  color: var(--accent-text);
}

.vignette-row {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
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
</style>
