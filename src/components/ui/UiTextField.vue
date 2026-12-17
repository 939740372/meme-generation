<script setup lang="ts">
import { computed, ref, useAttrs, type StyleValue } from "vue";
import { X } from "@lucide/vue";
import type { UiSize } from "./types";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    modelValue: string | null | undefined;
    placeholder?: string;
    size?: UiSize;
    /** 多行文本（textarea）。 */
    multiline?: boolean;
    /** 多行时的可见行数，默认 3。 */
    rows?: number;
    maxlength?: number;
    /** 显示“已输入/上限”计数（需同时设置 maxlength）。 */
    showCount?: boolean;
    /** 有内容时显示清空按钮。 */
    clearable?: boolean;
    disabled?: boolean;
    readonly?: boolean;
    /** 校验失败样式。 */
    invalid?: boolean;
    /** 等宽字体（路径、编码器名等技术参数）。 */
    mono?: boolean;
    type?: "text" | "search" | "url" | "email" | "password";
    ariaLabel?: string;
    id?: string;
  }>(),
  {
    placeholder: undefined,
    size: "md",
    multiline: false,
    rows: 3,
    maxlength: undefined,
    showCount: false,
    clearable: false,
    disabled: false,
    readonly: false,
    invalid: false,
    mono: false,
    type: "text",
    ariaLabel: undefined,
    id: undefined,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  change: [value: string];
  clear: [];
}>();

const attrs = useAttrs();
const inputRef = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const focused = ref(false);
/** 输入法组合期间不回写（与原生 v-model 一致，避免拼音字母进入实时预览）。 */
let composing = false;

const length = computed(() => [...(props.modelValue ?? "")].length);
const showClear = computed(() => props.clearable && !props.disabled && !props.readonly && Boolean(props.modelValue));

function readValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

function onInput(event: Event): void {
  if (composing) return;
  emit("update:modelValue", readValue(event));
}

function onCompositionStart(): void {
  composing = true;
}

function onCompositionEnd(event: CompositionEvent): void {
  composing = false;
  emit("update:modelValue", readValue(event));
}

function onChange(event: Event): void {
  emit("change", readValue(event));
}

function clear(): void {
  emit("update:modelValue", "");
  emit("change", "");
  emit("clear");
  inputRef.value?.focus();
}

/** 点击前缀/后缀/内边距区域也聚焦输入框。 */
function onRootPointerDown(event: PointerEvent): void {
  const target = event.target as Element | null;
  if (props.disabled || !inputRef.value || target === inputRef.value || target?.closest("button")) return;
  event.preventDefault();
  inputRef.value.focus();
}

/** inheritAttrs: false —— class / style 落在外框，其余属性与监听器（如 @keydown.enter、@focus）落在输入框上。 */
function rootStyle(): StyleValue {
  return attrs.style as StyleValue;
}

function controlAttrs(): Record<string, unknown> {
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
    class="ui-input"
    :class="[
      `ui-input--${size}`,
      {
        'ui-input--multiline': multiline,
        'ui-input--mono': mono,
        'is-focused': focused,
        'is-disabled': disabled,
        'is-readonly': readonly,
        'is-invalid': invalid,
        'has-end': showClear || (showCount && maxlength),
      },
      attrs.class,
    ]"
    :style="rootStyle()"
    @pointerdown="onRootPointerDown"
  >
    <span v-if="$slots.prefix" class="ui-input__affix"><slot name="prefix" /></span>
    <textarea
      v-if="multiline"
      v-bind="controlAttrs()"
      :id="id"
      ref="inputRef"
      class="ui-input__control"
      :rows="rows"
      :value="modelValue ?? ''"
      :placeholder="placeholder"
      :maxlength="maxlength"
      :disabled="disabled"
      :readonly="readonly"
      :aria-label="ariaLabel"
      :aria-invalid="invalid || undefined"
      @input="onInput"
      @change="onChange"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @focus="focused = true"
      @blur="focused = false"
    />
    <input
      v-else
      v-bind="controlAttrs()"
      :id="id"
      ref="inputRef"
      class="ui-input__control"
      :type="type"
      :value="modelValue ?? ''"
      :placeholder="placeholder"
      :maxlength="maxlength"
      :disabled="disabled"
      :readonly="readonly"
      :aria-label="ariaLabel"
      :aria-invalid="invalid || undefined"
      autocomplete="off"
      @input="onInput"
      @change="onChange"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @focus="focused = true"
      @blur="focused = false"
    />
    <span v-if="showClear || (showCount && maxlength) || $slots.suffix" class="ui-input__end">
      <button
        v-if="showClear"
        type="button"
        tabindex="-1"
        class="ui-input__clear"
        aria-label="清空"
        @mousedown.prevent
        @click="clear"
      >
        <X :size="12" :stroke-width="2" />
      </button>
      <span
        v-if="showCount && maxlength"
        class="ui-input__count"
        :class="{ 'is-full': length >= maxlength }"
        aria-hidden="true"
      >
        {{ length }}/{{ maxlength }}
      </span>
      <span v-if="$slots.suffix" class="ui-input__affix"><slot name="suffix" /></span>
    </span>
  </div>
</template>

<style scoped>
.ui-input {
  --_h: var(--control-h-md);
  position: relative;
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

.ui-input--sm {
  --_h: var(--control-h-sm);
  padding: 0 var(--space-2);
  font-size: var(--fs-sm);
}

.ui-input--lg {
  --_h: var(--control-h-lg);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
}

.ui-input:hover:not(.is-disabled):not(.is-focused) {
  border-color: var(--border-strong);
}

.ui-input.is-focused {
  box-shadow: var(--focus-ring);
}

.ui-input.is-invalid {
  border-color: var(--danger);
}

.ui-input.is-invalid.is-focused {
  box-shadow:
    0 0 0 2px var(--surface-1),
    0 0 0 4px var(--danger-soft);
}

.ui-input.is-readonly {
  background: var(--surface-2);
}

.ui-input__control {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0;
  margin: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  outline: none;
  box-shadow: none;
}

.ui-input__control.ui-input__control:focus-visible {
  outline: none;
  box-shadow: none;
}

.ui-input__control::-webkit-search-cancel-button,
.ui-input__control::-webkit-search-decoration {
  -webkit-appearance: none;
  appearance: none;
}

.ui-input--mono .ui-input__control {
  font-family: var(--font-mono);
  font-size: var(--fs-sm);
}

/* ---------- 多行 ---------- */

.ui-input--multiline {
  align-items: stretch;
  height: auto;
  padding: 0;
}

.ui-input--multiline .ui-input__control {
  min-height: calc(var(--_h) - 2px);
  padding: var(--space-1-5) var(--space-2-5);
  line-height: var(--lh-normal);
  resize: none;
}

.ui-input--multiline.has-end .ui-input__control {
  padding-bottom: calc(var(--space-1-5) + 18px);
}

.ui-input--multiline .ui-input__end {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-1-5);
  pointer-events: none;
}

.ui-input--multiline .ui-input__end > * {
  pointer-events: auto;
}

/* ---------- 前后缀 ---------- */

.ui-input__affix {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  font-size: var(--fs-sm);
  color: var(--text-3);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
}

.ui-input__end {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1-5);
}

.ui-input__clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  margin: 0;
  color: var(--text-3);
  background: transparent;
  border: 0;
  border-radius: var(--radius-full);
  cursor: default;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.ui-input__clear:hover {
  color: var(--text-1);
  background: var(--surface-5);
}

.ui-input__count {
  font-size: var(--fs-xs);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  user-select: none;
  -webkit-user-select: none;
}

.ui-input__count.is-full {
  color: var(--warning);
}

.ui-input.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-input.is-disabled .ui-input__control {
  cursor: not-allowed;
}
</style>
