<script setup lang="ts">
import { computed, useId, type Component } from "vue";
import { decimalsOf, roundTo } from "./dom";

const props = withDefaults(
  defineProps<{
    modelValue: number;
    min?: number;
    max?: number;
    step?: number;
    /** 标签行左侧文字。 */
    label?: string;
    /** 标签前的图标组件。 */
    icon?: Component;
    /** 读数格式化；默认按 step 的小数位显示，并追加 unit。 */
    format?: (value: number) => string;
    /** 默认读数的单位后缀，如 "%"、"°"。 */
    unit?: string;
    /** 双击恢复的默认值；bipolar 模式下也是填充起点。 */
    defaultValue?: number;
    /** 双向模式：从 defaultValue（未设置时为 0）向滑块方向填充，读数带正负号。 */
    bipolar?: boolean;
    /** 是否显示读数，默认 true。 */
    showValue?: boolean;
    disabled?: boolean;
    /** 无可见标签时的可读名称。 */
    ariaLabel?: string;
    id?: string;
  }>(),
  {
    min: 0,
    max: 100,
    step: 1,
    label: undefined,
    icon: undefined,
    format: undefined,
    unit: "",
    defaultValue: undefined,
    bipolar: false,
    showValue: true,
    disabled: false,
    ariaLabel: undefined,
    id: undefined,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: number];
  change: [value: number];
}>();

const uid = useId();
const inputId = computed(() => props.id ?? `${uid}-slider`);
const span = computed(() => (props.max > props.min ? props.max - props.min : 1));
const precision = computed(() => decimalsOf(props.step));

function fraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, (value - props.min) / span.value));
}

/** 轨道上与滑块中心对齐的位置（滑块直径 14px，见样式 --_thumb）。 */
function trackPosition(ratio: number): string {
  return `calc(var(--_thumb) / 2 + (100% - var(--_thumb)) * ${ratio.toFixed(5)})`;
}

const fillStyle = computed(() => {
  const valueRatio = fraction(props.modelValue);
  if (!props.bipolar) return { "--_fill-start": "0%", "--_fill-end": trackPosition(valueRatio) };
  const originRatio = fraction(props.defaultValue ?? 0);
  return {
    "--_fill-start": trackPosition(Math.min(originRatio, valueRatio)),
    "--_fill-end": trackPosition(Math.max(originRatio, valueRatio)),
  };
});

const formatted = computed(() => {
  const value = Number.isFinite(props.modelValue) ? props.modelValue : props.min;
  if (props.format) return props.format(value);
  const text = roundTo(value, precision.value).toFixed(precision.value);
  const sign = props.bipolar && value > 0 ? "+" : "";
  return `${sign}${text}${props.unit}`;
});

function read(event: Event): number {
  return Number((event.target as HTMLInputElement).value);
}

function onInput(event: Event): void {
  emit("update:modelValue", read(event));
}

function onChange(event: Event): void {
  emit("change", read(event));
}

function onDoubleClick(): void {
  if (props.disabled || props.defaultValue === undefined) return;
  emit("update:modelValue", props.defaultValue);
  emit("change", props.defaultValue);
}
</script>

<template>
  <div class="ui-slider" :class="{ 'is-disabled': disabled, 'is-bipolar': bipolar }">
    <div v-if="label || icon || $slots.label || showValue" class="ui-slider__header">
      <label :for="inputId" class="ui-slider__label">
        <component :is="icon" v-if="icon" class="ui-slider__icon" :size="14" :stroke-width="1.75" />
        <slot name="label">{{ label }}</slot>
      </label>
      <span v-if="showValue" class="ui-slider__value" aria-hidden="true">{{ formatted }}</span>
    </div>
    <input
      :id="inputId"
      class="ui-slider__input"
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :aria-label="label || $slots.label ? undefined : ariaLabel"
      :aria-valuetext="formatted"
      :style="fillStyle"
      @input="onInput"
      @change="onChange"
      @dblclick="onDoubleClick"
    />
  </div>
</template>

<style scoped>
.ui-slider {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
}

.ui-slider__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 16px;
}

.ui-slider__label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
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

.ui-slider__icon {
  color: var(--text-3);
}

.ui-slider__value {
  flex-shrink: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
  user-select: none;
  -webkit-user-select: none;
}

/* ---------- 原生 range 自绘（WebKit / Blink） ---------- */

.ui-slider__input {
  --_thumb: 14px;
  --_track: 4px;
  --_fill-start: 0%;
  --_fill-end: 0%;
  display: block;
  width: 100%;
  height: 18px;
  padding: 0;
  margin: 0;
  background: transparent;
  outline: none;
  cursor: default;
  -webkit-appearance: none;
  appearance: none;
}

.ui-slider__input.ui-slider__input:focus-visible {
  outline: none;
  box-shadow: none;
}

.ui-slider__input::-webkit-slider-runnable-track {
  height: var(--_track);
  background: linear-gradient(
    to right,
    var(--surface-5) var(--_fill-start),
    var(--accent) var(--_fill-start),
    var(--accent) var(--_fill-end),
    var(--surface-5) var(--_fill-end)
  );
  border-radius: var(--radius-full);
}

.ui-slider__input::-webkit-slider-thumb {
  width: var(--_thumb);
  height: var(--_thumb);
  margin-top: calc((var(--_track) - var(--_thumb)) / 2);
  background: var(--text-1);
  border: 0;
  border-radius: 50%;
  box-shadow:
    var(--shadow-sm),
    0 0 0 0 var(--accent-soft);
  transition: box-shadow var(--dur-1) var(--ease-out);
  -webkit-appearance: none;
  appearance: none;
}

.ui-slider__input:hover:not(:disabled)::-webkit-slider-thumb {
  box-shadow:
    var(--shadow-sm),
    0 0 0 4px var(--accent-softer);
}

.ui-slider__input:active:not(:disabled)::-webkit-slider-thumb {
  box-shadow:
    var(--shadow-sm),
    0 0 0 5px var(--accent-soft);
}

.ui-slider__input:focus-visible::-webkit-slider-thumb {
  box-shadow: var(--focus-ring);
}

.ui-slider.is-disabled {
  opacity: 0.45;
}

.ui-slider.is-disabled .ui-slider__input,
.ui-slider.is-disabled .ui-slider__label {
  cursor: not-allowed;
}
</style>
