<script setup lang="ts">
import { computed, useId } from "vue";

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    size?: "sm" | "md";
    disabled?: boolean;
    /** 标签文字（也可用默认插槽）。 */
    label?: string;
    /** 标签下方的说明（也可用 #description 插槽）。 */
    description?: string;
    /** end：开关在前、标签在后；start：标签在左、开关靠右（整行，适合检查器）。 */
    labelPosition?: "start" | "end";
    /** 无可见标签时的可读名称。 */
    ariaLabel?: string;
    id?: string;
  }>(),
  {
    size: "md",
    disabled: false,
    label: undefined,
    description: undefined,
    labelPosition: "end",
    ariaLabel: undefined,
    id: undefined,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
  change: [value: boolean];
}>();

const uid = useId();
const controlId = computed(() => props.id ?? `${uid}-switch`);
const labelId = `${uid}-label`;
const descriptionId = `${uid}-description`;

function toggle(): void {
  if (props.disabled) return;
  const next = !props.modelValue;
  emit("update:modelValue", next);
  emit("change", next);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== " ") return;
  // 自行处理空格：阻止默认行为，全局“空格播放”快捷键据此忽略该事件
  event.preventDefault();
  if (!event.repeat) toggle();
}
</script>

<template>
  <span
    class="ui-switch"
    :class="[
      `ui-switch--${size}`,
      `ui-switch--label-${labelPosition}`,
      { 'is-checked': modelValue, 'is-disabled': disabled },
    ]"
  >
    <button
      :id="controlId"
      type="button"
      role="switch"
      class="ui-switch__control"
      :aria-checked="modelValue"
      :aria-labelledby="label || $slots.default ? labelId : undefined"
      :aria-label="label || $slots.default ? undefined : ariaLabel"
      :aria-describedby="description || $slots.description ? descriptionId : undefined"
      :disabled="disabled"
      @click="toggle"
      @keydown="onKeydown"
    >
      <span class="ui-switch__thumb" aria-hidden="true" />
    </button>
    <label v-if="label || $slots.default" class="ui-switch__text" :for="controlId">
      <span :id="labelId" class="ui-switch__label"><slot>{{ label }}</slot></span>
      <span v-if="description || $slots.description" :id="descriptionId" class="ui-switch__description">
        <slot name="description">{{ description }}</slot>
      </span>
    </label>
  </span>
</template>

<style scoped>
.ui-switch {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2-5);
  min-width: 0;
  vertical-align: middle;
}

.ui-switch--label-start {
  display: flex;
  flex-direction: row-reverse;
  justify-content: space-between;
  width: 100%;
}

.ui-switch__control {
  --_w: 32px;
  --_h: 18px;
  --_thumb: 14px;
  --_pad: 2px;
  position: relative;
  flex-shrink: 0;
  width: var(--_w);
  height: var(--_h);
  padding: 0;
  margin: 0;
  background: var(--surface-5);
  border: 0;
  border-radius: var(--radius-full);
  outline: none;
  box-shadow: inset 0 0 0 1px var(--border-default);
  cursor: default;
  transition:
    background-color var(--dur-2) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-switch--sm .ui-switch__control {
  --_w: 26px;
  --_h: 16px;
  --_thumb: 12px;
}

.ui-switch__thumb {
  position: absolute;
  top: var(--_pad);
  left: var(--_pad);
  width: var(--_thumb);
  height: var(--_thumb);
  background: var(--text-2);
  border-radius: 50%;
  box-shadow: var(--shadow-sm);
  transition:
    transform var(--dur-2) var(--ease-out),
    background-color var(--dur-2) var(--ease-out);
}

.ui-switch__control:hover:not(:disabled) .ui-switch__thumb {
  background: var(--text-1);
}

.ui-switch__control[aria-checked="true"] {
  background: var(--accent);
  box-shadow: inset 0 0 0 1px var(--border-subtle);
}

.ui-switch__control[aria-checked="true"]:hover:not(:disabled) {
  background: var(--accent-hover);
}

.ui-switch__control[aria-checked="true"] .ui-switch__thumb {
  background: var(--text-on-accent);
  transform: translateX(calc(var(--_w) - var(--_thumb) - var(--_pad) * 2));
}

.ui-switch__control.ui-switch__control:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ui-switch__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
}

.ui-switch__label {
  font-size: var(--fs-md);
  line-height: var(--lh-tight);
  color: var(--text-1);
}

.ui-switch--sm .ui-switch__label {
  font-size: var(--fs-sm);
}

.ui-switch__description {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-switch.is-disabled {
  opacity: 0.45;
}

/* 透明度只作用在外层，避免与按钮自身的禁用样式叠加 */
.ui-switch__control:disabled {
  opacity: 1;
}

.ui-switch.is-disabled .ui-switch__control,
.ui-switch.is-disabled .ui-switch__text {
  cursor: not-allowed;
}
</style>
