<script setup lang="ts">
import type { Component } from "vue";

withDefaults(
  defineProps<{
    icon?: Component;
    title: string;
    description?: string;
    /** sm：用于面板内的小型空状态。 */
    size?: "sm" | "md";
  }>(),
  { icon: undefined, description: undefined, size: "md" },
);
</script>

<template>
  <div class="ui-empty" :class="`ui-empty--${size}`">
    <div v-if="icon || $slots.icon" class="ui-empty__icon" aria-hidden="true">
      <slot name="icon">
        <component :is="icon" :size="size === 'sm' ? 20 : 28" :stroke-width="1.75" />
      </slot>
    </div>
    <p class="ui-empty__title">{{ title }}</p>
    <p v-if="description || $slots.description" class="ui-empty__description">
      <slot name="description">{{ description }}</slot>
    </p>
    <slot />
    <div v-if="$slots.actions" class="ui-empty__actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.ui-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1-5);
  min-width: 0;
  padding: var(--space-8) var(--space-6);
  text-align: center;
}

.ui-empty--sm {
  gap: var(--space-1);
  padding: var(--space-5) var(--space-4);
}

.ui-empty__icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  margin-bottom: var(--space-2-5);
  color: var(--text-2);
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow:
    var(--highlight-top),
    var(--shadow-sm);
}

.ui-empty--sm .ui-empty__icon {
  width: 40px;
  height: 40px;
  margin-bottom: var(--space-1-5);
  border-radius: var(--radius-md);
}

.ui-empty__title {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
}

.ui-empty--sm .ui-empty__title {
  font-size: var(--fs-md);
}

.ui-empty__description {
  max-width: 320px;
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-empty__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-3);
}
</style>
