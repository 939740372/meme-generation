<script setup lang="ts">
withDefaults(
  defineProps<{
    /** 组合键逐个渲染，如 ['⌘', 'E']；不传则渲染默认插槽。 */
    keys?: string[];
    size?: "sm" | "md";
  }>(),
  { keys: undefined, size: "sm" },
);
</script>

<template>
  <span v-if="keys && keys.length" class="ui-kbd-group">
    <kbd v-for="(key, index) in keys" :key="`${index}-${key}`" class="ui-kbd" :class="`ui-kbd--${size}`">{{
      key
    }}</kbd>
  </span>
  <kbd v-else class="ui-kbd" :class="`ui-kbd--${size}`"><slot /></kbd>
</template>

<style scoped>
.ui-kbd-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.ui-kbd {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  font-weight: var(--fw-medium);
  line-height: 1;
  color: var(--text-2);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-bottom-color: var(--border-strong);
  border-radius: var(--radius-xs);
  box-shadow: var(--highlight-top);
}

.ui-kbd--md {
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  font-size: var(--fs-sm);
}
</style>
