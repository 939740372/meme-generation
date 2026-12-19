<script setup lang="ts">
// 逐帧时间栏（frame-editor design §2.1）：逐帧模式下替代 TimelineBar 的卡片，样式与之相同。
// 第一行 FrameTransport（播控、帧位置、输出摘要），第二行 FilmStrip（胶片条）。
// 不接收 props、不发出事件；两个子组件直接读写 @/state。
import FilmStrip from "./FilmStrip.vue";
import FrameTransport from "./FrameTransport.vue";
</script>

<template>
  <section class="frame-timeline" aria-label="逐帧播放与胶片条">
    <FrameTransport />
    <FilmStrip />
  </section>
</template>

<style scoped>
/* 与 TimelineBar 相同的卡片外框 */
.frame-timeline {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}
</style>
