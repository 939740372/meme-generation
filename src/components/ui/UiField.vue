<script setup lang="ts">
import { computed, useId } from "vue";

const props = withDefaults(
  defineProps<{
    label?: string;
    hint?: string;
    /** 同一行：标签在左、控件在右。 */
    inline?: boolean;
    /** inline 时的标签列宽（如 "72px"）；设置后控件占满剩余宽度。 */
    labelWidth?: string;
    /** 关联控件 id；不传时生成一个，经默认插槽的 `id` 传给控件。 */
    for?: string;
  }>(),
  { label: undefined, hint: undefined, inline: false, labelWidth: undefined, for: undefined },
);

const uid = useId();
const controlId = computed(() => props.for ?? `${uid}-control`);
const hintId = `${uid}-hint`;
</script>

<template>
  <div
    class="ui-field"
    :class="{ 'ui-field--inline': inline, 'ui-field--fixed-label': inline && labelWidth }"
    :style="labelWidth ? { '--ui-field-label-w': labelWidth } : undefined"
  >
    <div v-if="label || $slots.label || $slots.aside" class="ui-field__head">
      <label v-if="label || $slots.label" class="ui-field__label" :for="controlId">
        <slot name="label">{{ label }}</slot>
      </label>
      <div v-if="$slots.aside" class="ui-field__aside"><slot name="aside" /></div>
    </div>
    <div class="ui-field__control">
      <slot :id="controlId" :hintId="hint || $slots.hint ? hintId : undefined" />
    </div>
    <p v-if="hint || $slots.hint" :id="hintId" class="ui-field__hint">
      <slot name="hint">{{ hint }}</slot>
    </p>
  </div>
</template>

<style scoped>
.ui-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
}

.ui-field__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
  min-height: 16px;
}

.ui-field__label {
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

.ui-field__aside {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--fs-sm);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.ui-field__control {
  display: flex;
  align-items: center;
  min-width: 0;
}

.ui-field__hint {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

/* ---------- inline ---------- */

.ui-field--inline {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: var(--space-3);
  row-gap: var(--space-1);
  align-items: center;
}

.ui-field--inline .ui-field__control {
  justify-content: flex-end;
}

.ui-field--inline .ui-field__hint {
  grid-column: 1 / -1;
}

.ui-field--fixed-label {
  grid-template-columns: var(--ui-field-label-w) minmax(0, 1fr);
}

.ui-field--fixed-label .ui-field__control {
  justify-content: stretch;
}

.ui-field--fixed-label .ui-field__control > :deep(*) {
  flex: 1;
}
</style>
