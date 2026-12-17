<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue";

withDefaults(
  defineProps<{
    /** 像素尺寸，默认 16。 */
    size?: number;
    strokeWidth?: number;
  }>(),
  { size: 16, strokeWidth: 2 },
);
</script>

<template>
  <span class="ui-spinner" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <LoaderCircle :size="size" :stroke-width="strokeWidth" />
  </span>
</template>

<style scoped>
.ui-spinner {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  color: currentColor;
  animation: ui-spin 0.8s linear infinite;
}

/* 加载指示属于必要反馈：减少动态效果时放慢而不是停止 */
@media (prefers-reduced-motion: reduce) {
  .ui-spinner {
    animation-duration: 1.6s !important;
    animation-iteration-count: infinite !important;
  }
}
</style>
