<script setup lang="ts">
// 检查器 · 导出分栏（原 App.vue R11，L4078–4206）：导出格式、尺寸与帧率预设、保存路径与编码引擎。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 是否渲染本分栏（activeInspectorTab === 'export'）由 InspectorPanel 决定。
// 逐帧模式锁定尺寸与帧率预设、输出宽度与帧率（决定帧号与逐帧画面，frame-editor design §2.1）：控件禁用，
// 分组标题右侧显示锁图标；导出格式不影响帧号，照常可切换。
import { computed } from "vue";
import { Cpu, FileOutput, FolderOpen, Gauge, HardDrive, Lock, WandSparkles, Zap } from "@lucide/vue";
import {
  UiButton,
  UiField,
  UiNumberField,
  UiSection,
  UiSegmented,
  UiSlider,
  UiSwitch,
  UiTextField,
  vTooltip,
  type UiSegmentedOption,
} from "@/components/ui";
import type { PresetQuality } from "@/lib/catalog";
import type { ExportFormat } from "@/lib/desktop";
import {
  applyPreset,
  chooseOutput,
  currentPresetInfo,
  currentQuality,
  customQualityLevel,
  effectiveQualityLevel,
  exportFormat,
  fps,
  FRAME_LOCK_HINT,
  hwAccelInfo,
  hwAccelPolicy,
  isFrameModeLocked,
  onManualParameterChange,
  outputPath,
  outputWidth,
  PRESETS,
  selectedPresetId,
  setExportFormat,
  setQualityLevel,
  setQualityTier,
} from "@/state";

// 原 L4083：格式说明（三元链顺序不变）
const formatHint = computed(() =>
  exportFormat.value === "mp4"
    ? "有声短视频"
    : exportFormat.value === "avif"
      ? "超高压缩比"
      : exportFormat.value === "webp"
        ? "高清小体积"
        : "全平台通用",
);

// 原 L4086–4121：四个格式胶囊（名称 + 副标签），点击统一走 setExportFormat
const formatOptions: UiSegmentedOption<ExportFormat>[] = [
  { value: "gif", label: "GIF", hint: "经典通用" },
  { value: "webp", label: "WebP", hint: "小体积" },
  { value: "avif", label: "AVIF", hint: "超压缩" },
  { value: "mp4", label: "MP4", hint: "带原声" },
];

const qualityOptions: UiSegmentedOption<PresetQuality>[] = [
  { value: "low", label: "高压缩", hint: "小体积" },
  { value: "medium", label: "标准", hint: "均衡" },
  { value: "high", label: "高清", hint: "高画质" },
];

const qualityMetaLabel = computed(() => {
  const level = effectiveQualityLevel.value;
  if (customQualityLevel.value !== null) {
    return `自定义 · ${level}%`;
  }
  const tierName =
    currentQuality.value === "low" ? "高压缩" : currentQuality.value === "high" ? "高清" : "标准";
  return `${tierName} · ${level}%`;
});

const qualityDetailNote = computed(() => {
  const custom = customQualityLevel.value;
  const fmt = exportFormat.value;
  if (fmt === "gif") {
    if (custom !== null) {
      const colors = Math.min(256, Math.max(32, Math.round(32 + ((custom - 10) * 224) / 90)));
      const dither = custom <= 35 ? "强压缩抖动" : custom <= 65 ? "轻量抖动" : "细腻抖动";
      return `GIF 约 ${colors} 色调色板 · ${dither}（数值越低体积越小）`;
    }
    if (currentQuality.value === "low") return "GIF 128 色调色板 · 轻量抖动，显著缩小体积";
    if (currentQuality.value === "high") return "GIF 256 全色调色板 · 细腻抖动，保留色彩过渡";
    return "GIF 256 色调色板 · 均衡抖动，画质与体积平衡";
  }
  if (fmt === "webp") {
    const q = custom ?? (currentQuality.value === "low" ? 55 : currentQuality.value === "high" ? 90 : 75);
    return `WebP 编码质量 ${q}/100（数值越低体积越小）`;
  }
  if (fmt === "avif") {
    const crf =
      custom !== null
        ? Math.round(48 - ((custom - 10) * 30) / 90)
        : currentQuality.value === "low"
          ? 38
          : currentQuality.value === "high"
            ? 26
            : 32;
    return `AVIF 压缩强度 CRF ${crf}（数值越低画质越高）`;
  }
  const crf =
    custom !== null
      ? Math.round(34 - ((custom - 10) * 18) / 90)
      : currentQuality.value === "low"
        ? 28
        : currentQuality.value === "high"
          ? 18
          : 23;
  return `MP4 编码质量 ${effectiveQualityLevel.value}%（等效 CRF ${crf}）`;
});

// 原 L4184/4185/4189/4192 共用的条件：策略为 auto 且检测到可用硬件编码器
const gpuActive = computed(() => hwAccelPolicy.value === "auto" && Boolean(hwAccelInfo.value?.supported));
const engineTitle = computed(() =>
  gpuActive.value && hwAccelInfo.value ? `GPU 加速 · ${hwAccelInfo.value.engine}` : "CPU 软件编码",
);
const engineDescription = computed(() =>
  gpuActive.value && hwAccelInfo.value ? hwAccelInfo.value.description : "纯软件逐帧运算，兼容性高",
);

/** 逐帧模式锁定项的统一提示（design §2.1“逐帧模式锁定”）。 */
</script>

<template>
  <div class="inspector-pane">
    <!-- 导出格式（原 L4080–4123） -->
    <UiSection title="导出格式" :icon="FileOutput">
      <template #actions>
        <span class="section-meta">{{ formatHint }}</span>
      </template>

      <!--
        原每次点击格式胶囊都调用 setExportFormat（含已选中项），会把路径框里的扩展名重新规范化。
        UiSegmented 点击已选中项不发出 update，故另以 @click（透传到根元素，在选项处理之后冒泡触发）补调一次；
        setExportFormat 幂等，切换到新格式时重复调用无副作用。
      -->
      <UiSegmented
        :model-value="exportFormat"
        :options="formatOptions"
        block
        aria-label="导出格式"
        @update:model-value="setExportFormat"
        @click="setExportFormat(exportFormat)"
      />
    </UiSection>

    <!-- 尺寸与帧率预设（原 L4126–4165） -->
    <UiSection title="尺寸与帧率预设" :icon="WandSparkles">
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
        <span class="section-meta">{{ currentPresetInfo.name }} · {{ currentPresetInfo.badge }}</span>
      </template>

      <!-- 按钮组而非单选：点击已选中的预设仍会重新套用其宽度/帧率/画质（与原胶囊一致） -->
      <div class="preset-grid" role="group" aria-label="尺寸与帧率预设">
        <button
          v-for="p in PRESETS"
          :key="p.id"
          v-tooltip="p.description"
          type="button"
          class="preset-card"
          :class="{ 'is-active': selectedPresetId === p.id }"
          :aria-pressed="selectedPresetId === p.id"
          :disabled="isFrameModeLocked"
          @click="applyPreset(p)"
        >
          <span class="preset-card__name">{{ p.name }}</span>
          <span class="preset-card__badge">{{ p.badge }}</span>
        </button>
        <button
          v-tooltip="'手动调整输出参数'"
          type="button"
          class="preset-card preset-card--wide"
          :class="{ 'is-active': selectedPresetId === 'custom' }"
          :aria-pressed="selectedPresetId === 'custom'"
          :disabled="isFrameModeLocked"
          @click="selectedPresetId = 'custom'"
        >
          <span class="preset-card__name">自定义</span>
          <span class="preset-card__badge">自定</span>
        </button>
      </div>
      <p class="pane-note">{{ currentPresetInfo.description }}</p>

      <!-- 原 @input="onManualParameterChange"：UiNumberField 先发 update:modelValue 再发 change，处理器读到的是新值 -->
      <div class="field-pair">
        <UiField label="输出宽度">
          <template #default="{ id }">
            <UiNumberField
              :id="id"
              v-model="outputWidth"
              suffix="px"
              size="sm"
              :min="32"
              :max="1920"
              :step="1"
              :disabled="isFrameModeLocked"
              @change="onManualParameterChange"
            />
          </template>
        </UiField>
        <UiField label="帧率">
          <template #default="{ id }">
            <UiNumberField
              :id="id"
              v-model="fps"
              suffix="fps"
              size="sm"
              :min="1"
              :max="60"
              :step="1"
              :disabled="isFrameModeLocked"
              @change="onManualParameterChange"
            />
          </template>
        </UiField>
      </div>
    </UiSection>

    <!-- 压缩画质（不影响帧号，逐帧模式中照常可调） -->
    <UiSection title="压缩画质" :icon="Gauge">
      <template #actions>
        <span class="section-meta">{{ qualityMetaLabel }}</span>
      </template>

      <UiSegmented
        :model-value="currentQuality"
        :options="qualityOptions"
        block
        aria-label="压缩画质档位"
        @update:model-value="setQualityTier"
        @click="customQualityLevel !== null && setQualityTier(currentQuality)"
      />

      <UiSlider
        :model-value="effectiveQualityLevel"
        label="画质精细度"
        :min="10"
        :max="100"
        :step="1"
        unit="%"
        :default-value="75"
        aria-label="压缩画质精细度"
        @update:model-value="setQualityLevel"
      />

      <p class="pane-note">{{ qualityDetailNote }}</p>
    </UiSection>

    <!-- 保存路径与编码引擎（原 L4168–4205） -->
    <UiSection title="保存路径与编码引擎" :icon="HardDrive">
      <UiField hint="同名自动顺延序号">
        <template #default="{ id, hintId }">
          <div class="path-row">
            <UiTextField
              :id="id"
              v-model="outputPath"
              class="path-row__input"
              size="sm"
              mono
              aria-label="输出保存路径"
              :aria-describedby="hintId"
              :placeholder="`${exportFormat.toUpperCase()} 输出保存路径`"
            />
            <UiButton
              v-tooltip="'浏览保存位置'"
              square
              size="sm"
              :icon="FolderOpen"
              aria-label="选择输出路径"
              @click="chooseOutput"
            />
          </div>
        </template>
      </UiField>

      <div class="engine" :class="{ 'is-off': hwAccelPolicy === 'disabled' }">
        <span class="engine__icon" :class="{ 'is-active': gpuActive }" aria-hidden="true">
          <Zap v-if="gpuActive" :size="16" :stroke-width="1.75" />
          <Cpu v-else :size="16" :stroke-width="1.75" />
        </span>
        <div class="engine__text">
          <span class="engine__title">{{ engineTitle }}</span>
          <span class="engine__desc">{{ engineDescription }}</span>
        </div>
        <UiSwitch
          :model-value="hwAccelPolicy === 'auto'"
          size="sm"
          aria-label="GPU 硬件加速"
          @update:model-value="hwAccelPolicy = hwAccelPolicy === 'auto' ? 'disabled' : 'auto'"
        />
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

/* 逐帧模式锁定标记（分组标题右侧） */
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

/* 分组标题行右侧的只读说明（补回 actions 区为图标按钮预留的负边距） */
.section-meta {
  max-width: 168px;
  padding-right: var(--space-1);
  overflow: hidden;
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.pane-note {
  margin: calc(var(--space-1) * -1) 0 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

/* ---------- 预设（与分段控件同一视觉语言：凹槽 + 选中软底） ---------- */

.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.preset-card {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
  height: var(--control-h-md);
  padding: 0 var(--space-2-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-2);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.preset-card--wide {
  grid-column: 1 / -1;
}

.preset-card:hover:not(.is-active):not(:disabled) {
  color: var(--text-1);
  background: var(--surface-3);
}

.preset-card:active:not(.is-active):not(:disabled) {
  background: var(--surface-4);
}

/* 逐帧模式锁定：与控件库禁用样式一致 */
.preset-card:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.preset-card.is-active {
  color: var(--accent-text);
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-softer);
}

.preset-card.preset-card:focus-visible {
  z-index: 1;
  outline: none;
  box-shadow: var(--focus-ring);
}

.preset-card__name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.preset-card__badge {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  font-weight: var(--fw-regular);
  color: var(--text-3);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  transition: color var(--dur-1) var(--ease-out);
}

.preset-card.is-active .preset-card__badge {
  color: var(--accent-text);
}

.field-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

/* ---------- 保存路径 ---------- */

.path-row {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
}

.path-row__input {
  flex: 1;
  min-width: 0;
}

/* ---------- 编码引擎 ---------- */

.engine {
  display: flex;
  align-items: center;
  gap: var(--space-2-5);
  min-width: 0;
  padding: var(--space-2) var(--space-2-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.engine__icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--text-3);
  background: var(--surface-3);
  border-radius: var(--radius-sm);
  transition:
    color var(--dur-2) var(--ease-out),
    background-color var(--dur-2) var(--ease-out);
}

.engine__icon.is-active {
  color: var(--accent-text);
  background: var(--accent-soft);
}

.engine__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.engine__title {
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color var(--dur-1) var(--ease-out);
}

.engine__desc {
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  overflow-wrap: anywhere;
}

/* 原 .hw-accel-row.is-disabled：策略关闭时整行转为中性弱化 */
.engine.is-off .engine__title {
  color: var(--text-2);
}
</style>
