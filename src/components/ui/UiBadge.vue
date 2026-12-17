<script setup lang="ts">
import type { UiTone } from "./types";

withDefaults(
  defineProps<{
    tone?: UiTone;
    /** sm：18px 高 / 11px 字；md：22px 高 / 12px 字。 */
    size?: "sm" | "md";
    /** 前置状态圆点；没有默认插槽内容时只渲染圆点。 */
    dot?: boolean;
    /** 圆点呼吸动画（进行中状态）。 */
    pulse?: boolean;
    shape?: "pill" | "rounded";
  }>(),
  { tone: "neutral", size: "md", dot: false, pulse: false, shape: "pill" },
);
</script>

<template>
  <span
    class="ui-badge"
    :class="[
      `ui-badge--${tone}`,
      `ui-badge--${size}`,
      `ui-badge--${shape}`,
      { 'ui-badge--dot-only': dot && !$slots.default },
    ]"
  >
    <span v-if="dot" class="ui-badge__dot" :class="{ 'is-pulsing': pulse }" aria-hidden="true" />
    <slot />
  </span>
</template>

<style scoped>
.ui-badge {
  --_fg: var(--text-2);
  --_bg: var(--surface-4);
  --_dot: var(--text-3);
  --_ring: var(--border-strong);
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 22px;
  height: 22px;
  padding: 0 var(--space-2);
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--_fg);
  background: var(--_bg);
  border-radius: var(--radius-full);
}

.ui-badge--sm {
  gap: 3px;
  min-width: 18px;
  height: 18px;
  padding: 0 var(--space-1-5);
  font-size: var(--fs-xs);
}

.ui-badge--rounded {
  border-radius: var(--radius-xs);
}

.ui-badge--accent {
  --_fg: var(--accent-text);
  --_bg: var(--accent-soft);
  --_dot: var(--accent);
  --_ring: var(--accent-soft);
}

.ui-badge--success {
  --_fg: var(--success);
  --_bg: var(--success-soft);
  --_dot: var(--success);
  --_ring: var(--success-soft);
}

.ui-badge--warning {
  --_fg: var(--warning);
  --_bg: var(--warning-soft);
  --_dot: var(--warning);
  --_ring: var(--warning-soft);
}

.ui-badge--danger {
  --_fg: var(--danger);
  --_bg: var(--danger-soft);
  --_dot: var(--danger);
  --_ring: var(--danger-soft);
}

.ui-badge--info {
  --_fg: var(--info);
  --_bg: var(--info-soft);
  --_dot: var(--info);
  --_ring: var(--info-soft);
}

.ui-badge__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  background: var(--_dot);
  border-radius: 50%;
}

.ui-badge--dot-only {
  min-width: 0;
  height: auto;
  padding: 0;
  background: transparent;
}

.ui-badge--dot-only .ui-badge__dot {
  width: 8px;
  height: 8px;
}

.is-pulsing {
  animation: ui-badge-pulse 1.6s var(--ease-in-out) infinite;
}

@keyframes ui-badge-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 var(--_ring);
  }
  50% {
    box-shadow: 0 0 0 4px var(--_ring);
  }
}
</style>
