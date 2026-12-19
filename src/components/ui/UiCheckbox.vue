<script setup lang="ts">
import { Check, Minus } from "@lucide/vue";

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    /** 半选状态（如“部分选中”），优先于勾选显示。 */
    indeterminate?: boolean;
    disabled?: boolean;
    /** 标签文字（也可用默认插槽）。 */
    label?: string;
    description?: string;
    /** 无可见标签时的可读名称。 */
    ariaLabel?: string;
    id?: string;
  }>(),
  {
    indeterminate: false,
    disabled: false,
    label: undefined,
    description: undefined,
    ariaLabel: undefined,
    id: undefined,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
  change: [value: boolean];
}>();

function onChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const next = input.checked;
  // 受控组件：以 props 为准，父组件不接受变化时原生状态也随之回滚
  input.checked = props.modelValue;
  input.indeterminate = props.indeterminate;
  emit("update:modelValue", next);
  emit("change", next);
}
</script>

<template>
  <label class="ui-checkbox" :class="{ 'is-checked': modelValue || indeterminate, 'is-disabled': disabled }">
    <span class="ui-checkbox__control">
      <input
        :id="id"
        class="ui-checkbox__input"
        type="checkbox"
        :checked="modelValue"
        :indeterminate="indeterminate"
        :disabled="disabled"
        :aria-label="label || $slots.default ? undefined : ariaLabel"
        @change="onChange"
      />
      <span class="ui-checkbox__box" aria-hidden="true">
        <Minus v-if="indeterminate" class="ui-checkbox__glyph" :size="12" :stroke-width="3" />
        <Check v-else-if="modelValue" class="ui-checkbox__glyph" :size="12" :stroke-width="3" />
      </span>
    </span>
    <span v-if="label || $slots.default" class="ui-checkbox__text">
      <span class="ui-checkbox__label"><slot>{{ label }}</slot></span>
      <span v-if="description" class="ui-checkbox__description">{{ description }}</span>
    </span>
  </label>
</template>

<style scoped>
.ui-checkbox {
  display: inline-flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  vertical-align: middle;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
}

.ui-checkbox__control {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  margin-top: 0.5px;
}

.ui-checkbox__input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}

.ui-checkbox__box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: var(--text-on-accent);
  background: var(--surface-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-xs);
  box-shadow: var(--highlight-top);
  pointer-events: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-checkbox:hover .ui-checkbox__input:not(:disabled) + .ui-checkbox__box {
  background: var(--surface-4);
}

.ui-checkbox.is-checked .ui-checkbox__box {
  background: var(--accent);
  border-color: var(--accent);
  box-shadow: none;
}

.ui-checkbox.is-checked:hover .ui-checkbox__input:not(:disabled) + .ui-checkbox__box {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}

.ui-checkbox__input:focus-visible {
  box-shadow: none;
}

.ui-checkbox__input:focus-visible + .ui-checkbox__box {
  box-shadow: var(--focus-ring);
}

.ui-checkbox__glyph {
  animation: ui-checkbox-in var(--dur-2) var(--ease-out);
}

@keyframes ui-checkbox-in {
  from {
    opacity: 0;
    transform: scale(0.5);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.ui-checkbox__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ui-checkbox__label {
  font-size: var(--fs-md);
  line-height: 17px;
  color: var(--text-1);
}

.ui-checkbox__description {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-checkbox.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
