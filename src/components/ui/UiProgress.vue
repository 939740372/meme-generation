<script setup lang="ts">
import { computed } from "vue";
import type { UiTone } from "./types";

const props = withDefaults(
  defineProps<{
    /** 当前值（0 ~ max）。 */
    value?: number;
    max?: number;
    indeterminate?: boolean;
    tone?: Exclude<UiTone, "neutral">;
    /** sm：3px；md：4px。 */
    size?: "sm" | "md";
    /** 可读名称（aria-label），如“导出进度”。 */
    label?: string;
  }>(),
  { value: 0, max: 100, indeterminate: false, tone: "accent", size: "md", label: undefined },
);

const safeMax = computed(() => (Number.isFinite(props.max) && props.max > 0 ? props.max : 100));
const ratio = computed(() => {
  const value = Number.isFinite(props.value) ? props.value : 0;
  return Math.min(1, Math.max(0, value / safeMax.value));
});
const valueNow = computed(() => Math.round(ratio.value * safeMax.value));
</script>

<template>
  <div
    class="ui-progress"
    :class="[`ui-progress--${tone}`, `ui-progress--${size}`, { 'is-indeterminate': indeterminate }]"
    role="progressbar"
    :aria-label="label"
    aria-valuemin="0"
    :aria-valuemax="safeMax"
    :aria-valuenow="indeterminate ? undefined : valueNow"
  >
    <span class="ui-progress__bar" :style="indeterminate ? undefined : { transform: `scaleX(${ratio})` }" />
  </div>
</template>

<style scoped>
.ui-progress {
  --_c: var(--accent);
  position: relative;
  width: 100%;
  height: 4px;
  overflow: hidden;
  background: var(--surface-4);
  border-radius: var(--radius-full);
}

.ui-progress--sm {
  height: 3px;
}

.ui-progress--success {
  --_c: var(--success);
}

.ui-progress--warning {
  --_c: var(--warning);
}

.ui-progress--danger {
  --_c: var(--danger);
}

.ui-progress--info {
  --_c: var(--info);
}

.ui-progress__bar {
  position: absolute;
  inset: 0;
  background: var(--_c);
  border-radius: inherit;
  transform-origin: left center;
  transition: transform var(--dur-3) var(--ease-out);
}

.is-indeterminate .ui-progress__bar {
  right: auto;
  width: 40%;
  transition: none;
  animation: ui-progress-slide 1.2s var(--ease-in-out) infinite;
}

@keyframes ui-progress-slide {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(250%);
  }
}

/* 不确定进度属于必要反馈：减少动态效果时放慢而不是停止 */
@media (prefers-reduced-motion: reduce) {
  .is-indeterminate .ui-progress__bar {
    animation-duration: 2.4s !important;
    animation-iteration-count: infinite !important;
  }
}
</style>
