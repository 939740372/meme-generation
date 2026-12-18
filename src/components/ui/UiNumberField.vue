<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useAttrs, watch, type StyleValue } from "vue";
import { ChevronDown, ChevronUp } from "@lucide/vue";
import { decimalsOf, isComposingEvent, roundTo } from "./dom";
import type { UiSize } from "./types";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    modelValue: number | null | undefined;
    min?: number;
    max?: number;
    /** 步长：键盘/步进按钮的增量，也是提交时取整的粒度（以 min 为基准，见 snap）。 */
    step?: number;
    /** 提交时是否按 step 取整，默认 true；false 时只按 precision 取整，step 仅作键盘/步进按钮的增量。 */
    snap?: boolean;
    /** 显示与提交的小数位；未设置时随 step。 */
    precision?: number;
    /** 前缀（如 "X"、"W"），也可用 #prefix 插槽放图标。 */
    prefix?: string;
    /** 单位后缀（如 "px"、"s"、"fps"），也可用 #suffix 插槽。 */
    suffix?: string;
    size?: UiSize;
    disabled?: boolean;
    placeholder?: string;
    ariaLabel?: string;
    id?: string;
    /** 聚焦时全选，默认 true。 */
    selectOnFocus?: boolean;
    /** 悬停/聚焦时显示步进按钮，默认 true。 */
    steppers?: boolean;
  }>(),
  {
    min: undefined,
    max: undefined,
    step: 1,
    snap: true,
    precision: undefined,
    prefix: undefined,
    suffix: undefined,
    size: "md",
    disabled: false,
    placeholder: undefined,
    ariaLabel: undefined,
    id: undefined,
    selectOnFocus: true,
    steppers: true,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: number];
  change: [value: number];
}>();

const attrs = useAttrs();
const inputRef = ref<HTMLInputElement | null>(null);
const focused = ref(false);

const stepDecimals = computed(() => decimalsOf(props.step));
const atMin = computed(
  () => props.min !== undefined && props.modelValue !== null && props.modelValue !== undefined && props.modelValue <= props.min,
);
const atMax = computed(
  () => props.max !== undefined && props.modelValue !== null && props.modelValue !== undefined && props.modelValue >= props.max,
);

function format(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  if (props.precision !== undefined) return roundTo(value, props.precision).toFixed(props.precision);
  return String(roundTo(value, Math.max(stepDecimals.value, 6)));
}

const draft = ref(format(props.modelValue));

/** 宽松解析：去掉空格、千分位逗号与单位，兼容全角数字/符号。 */
function parse(text: string): number | null {
  const normalized = text
    .replace(/[\uFF10-\uFF19]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\uFF0E|\u3002/g, ".")
    .replace(/\uFF0D|\u2212/g, "-")
    .replace(/[\s,，]/g, "");
  const match = /[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(normalized);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

/** 按 step 取整（以 min 为基准；snap 为 false 时跳过）并钳制到 [min, max]。 */
function normalize(value: number): number {
  let next = value;
  if (props.step > 0 && props.snap) {
    const base = props.min ?? 0;
    next = base + Math.round((next - base) / props.step) * props.step;
  }
  next = roundTo(next, Math.max(stepDecimals.value, props.precision ?? 0));
  if (props.min !== undefined) next = Math.max(next, props.min);
  if (props.max !== undefined) next = Math.min(next, props.max);
  if (props.precision !== undefined) next = roundTo(next, props.precision);
  return next;
}

function emitValue(next: number): void {
  draft.value = format(next);
  if (next === props.modelValue) return;
  emit("update:modelValue", next);
  emit("change", next);
  // 父组件可能修正该值（如裁切区域越界时收拢到视频尺寸内）或不接受变化：
  // 此时 modelValue 不变或变化被上面的监听器视为“编辑中”而跳过，更新后把草稿对齐到父组件的值
  void nextTick(() => {
    if (draft.value === format(next)) draft.value = format(props.modelValue);
  });
}

/** 提交草稿：非法文本回退到当前值；草稿未被编辑（与当前值的显示文本一致）时不提交，避免仅聚焦/失焦就把值重新对齐到步长。 */
function commit(): void {
  if (draft.value === format(props.modelValue)) return;
  const parsed = parse(draft.value);
  if (parsed === null) {
    draft.value = format(props.modelValue);
    return;
  }
  emitValue(normalize(parsed));
}

/** 与原生 stepUp()/stepDown() 一致：当前值不在步长网格上（如拖拽得到的 0.61）时，第一步先对齐到该方向上相邻的刻度。 */
function stepBy(multiplier: number): void {
  if (props.disabled) return;
  const current = parse(draft.value) ?? props.modelValue ?? props.min ?? 0;
  let next = current + props.step * multiplier;
  if (props.step > 0) {
    const base = props.min ?? 0;
    const steps = (current - base) / props.step;
    if (Math.abs(steps - Math.round(steps)) > 1e-6) {
      next = base + ((multiplier > 0 ? Math.floor(steps) : Math.ceil(steps)) + multiplier) * props.step;
    }
  }
  emitValue(normalize(next));
}

watch(
  () => props.modelValue,
  (value, previous) => {
    // 用户正在编辑（草稿已偏离旧值）时不覆盖输入内容
    if (focused.value && draft.value !== format(previous)) return;
    draft.value = format(value);
  },
);

watch(
  () => [props.precision, props.step],
  () => {
    if (!focused.value) draft.value = format(props.modelValue);
  },
);

/* ---------- 输入框事件 ---------- */

let focusFromPointer = false;

function onInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value;
}

function onInputPointerDown(): void {
  focusFromPointer = document.activeElement !== inputRef.value;
}

function onFocus(): void {
  focused.value = true;
  if (props.selectOnFocus && !focusFromPointer) inputRef.value?.select();
}

function onMouseUp(event: MouseEvent): void {
  if (!focusFromPointer) return;
  focusFromPointer = false;
  const input = inputRef.value;
  // 单击进入时全选；拖选了部分文字则保留用户选区
  if (props.selectOnFocus && input && input.selectionStart === input.selectionEnd) {
    event.preventDefault();
    input.select();
  }
}

function onBlur(): void {
  focused.value = false;
  focusFromPointer = false;
  commit();
}

function onKeydown(event: KeyboardEvent): void {
  if (isComposingEvent(event)) return;
  switch (event.key) {
    case "Enter":
      event.preventDefault();
      commit();
      inputRef.value?.select();
      break;
    case "Escape":
      if (draft.value !== format(props.modelValue)) {
        // 有未提交的修改：只撤销编辑，不让 Esc 继续关闭弹窗/面板
        event.preventDefault();
        event.stopPropagation();
        draft.value = format(props.modelValue);
        requestAnimationFrame(() => inputRef.value?.select());
      } else {
        inputRef.value?.blur();
      }
      break;
    case "ArrowUp":
    case "ArrowDown":
      event.preventDefault();
      stepBy((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1));
      requestAnimationFrame(() => inputRef.value?.select());
      break;
    default:
      break;
  }
}

/** 点击前缀/后缀/内边距区域也聚焦输入框。 */
function onRootPointerDown(event: PointerEvent): void {
  const target = event.target as Element | null;
  if (props.disabled || !inputRef.value || target === inputRef.value || target?.closest(".ui-number__steppers")) return;
  event.preventDefault();
  inputRef.value.focus();
}

/* ---------- 步进按钮（按住连续步进） ---------- */

let repeatTimer: ReturnType<typeof setTimeout> | undefined;

function stopRepeat(): void {
  clearTimeout(repeatTimer);
  repeatTimer = undefined;
  window.removeEventListener("pointerup", stopRepeat);
  window.removeEventListener("pointercancel", stopRepeat);
}

function startRepeat(direction: 1 | -1, event: PointerEvent): void {
  if (props.disabled || event.button !== 0) return;
  event.preventDefault();
  stopRepeat();
  stepBy(direction * (event.shiftKey ? 10 : 1));
  const tick = () => {
    stepBy(direction);
    repeatTimer = setTimeout(tick, 60);
  };
  repeatTimer = setTimeout(tick, 400);
  window.addEventListener("pointerup", stopRepeat);
  window.addEventListener("pointercancel", stopRepeat);
}

onBeforeUnmount(() => {
  stopRepeat();
  // 聚焦时被卸载（如拖拽画布切换了检查器分栏）：WebKit 移除焦点元素时不派发 blur，这里补一次提交
  if (focused.value) commit();
});

/** inheritAttrs: false —— class / style 落在外框，其余属性与监听器（如 @focus、title）落在 input 上。 */
function rootStyle(): StyleValue {
  return attrs.style as StyleValue;
}

function inputAttrs(): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key !== "class" && key !== "style") result[key] = value;
  }
  return result;
}

defineExpose({
  focus: () => inputRef.value?.focus(),
  blur: () => inputRef.value?.blur(),
  select: () => inputRef.value?.select(),
  inputEl: inputRef,
});
</script>

<template>
  <div
    class="ui-number"
    :class="[
      `ui-number--${size}`,
      { 'is-focused': focused, 'is-disabled': disabled, 'has-steppers': steppers && !disabled },
      attrs.class,
    ]"
    :style="rootStyle()"
    @pointerdown="onRootPointerDown"
  >
    <span v-if="prefix || $slots.prefix" class="ui-number__affix">
      <slot name="prefix">{{ prefix }}</slot>
    </span>
    <input
      v-bind="inputAttrs()"
      :id="id"
      ref="inputRef"
      class="ui-number__input"
      type="text"
      inputmode="decimal"
      autocomplete="off"
      spellcheck="false"
      role="spinbutton"
      :aria-label="ariaLabel"
      :aria-valuenow="modelValue ?? undefined"
      :aria-valuemin="min"
      :aria-valuemax="max"
      :aria-valuetext="draft ? `${draft}${suffix ?? ''}` : undefined"
      :placeholder="placeholder"
      :disabled="disabled"
      :value="draft"
      @input="onInput"
      @pointerdown="onInputPointerDown"
      @mouseup="onMouseUp"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <span v-if="suffix || $slots.suffix" class="ui-number__affix ui-number__affix--suffix">
      <slot name="suffix">{{ suffix }}</slot>
    </span>
    <span v-if="steppers && !disabled" class="ui-number__steppers" aria-hidden="true">
      <button
        type="button"
        tabindex="-1"
        class="ui-number__step"
        :disabled="atMax"
        @mousedown.prevent
        @pointerdown="startRepeat(1, $event)"
        @pointerleave="stopRepeat"
      >
        <ChevronUp :size="12" :stroke-width="2" />
      </button>
      <button
        type="button"
        tabindex="-1"
        class="ui-number__step"
        :disabled="atMin"
        @mousedown.prevent
        @pointerdown="startRepeat(-1, $event)"
        @pointerleave="stopRepeat"
      >
        <ChevronDown :size="12" :stroke-width="2" />
      </button>
    </span>
  </div>
</template>

<style scoped>
.ui-number {
  --_h: var(--control-h-md);
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  width: 100%;
  min-width: 0;
  height: var(--_h);
  padding: 0 var(--space-2-5);
  font-size: var(--fs-md);
  color: var(--text-1);
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  cursor: text;
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-number--sm {
  --_h: var(--control-h-sm);
  padding: 0 var(--space-2);
  font-size: var(--fs-sm);
}

.ui-number--lg {
  --_h: var(--control-h-lg);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
}

.ui-number.has-steppers {
  padding-right: 3px;
}

.ui-number:hover:not(.is-disabled):not(.is-focused) {
  border-color: var(--border-strong);
}

.ui-number.is-focused {
  background: var(--surface-3);
  box-shadow: var(--focus-ring);
}

.ui-number__input {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0;
  margin: 0;
  font: inherit;
  color: inherit;
  font-variant-numeric: tabular-nums;
  background: transparent;
  border: 0;
  outline: none;
  box-shadow: none;
}

.ui-number__input.ui-number__input:focus-visible {
  outline: none;
  box-shadow: none;
}

.ui-number__affix {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  font-size: var(--fs-sm);
  color: var(--text-3);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  cursor: text;
}

.ui-number__steppers {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  align-self: stretch;
  justify-content: center;
  width: 16px;
  padding: 2px 0;
  opacity: 0;
  transition: opacity var(--dur-1) var(--ease-out);
}

.ui-number:hover .ui-number__steppers,
.ui-number.is-focused .ui-number__steppers {
  opacity: 1;
}

.ui-number__step {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  width: 16px;
  min-height: 0;
  padding: 0;
  margin: 0;
  color: var(--text-3);
  background: transparent;
  border: 0;
  border-radius: var(--radius-xs);
  cursor: default;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.ui-number__step:hover:not(:disabled) {
  color: var(--text-1);
  background: var(--surface-5);
}

.ui-number__step:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ui-number.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-number.is-disabled .ui-number__input,
.ui-number.is-disabled .ui-number__affix {
  cursor: not-allowed;
}
</style>
