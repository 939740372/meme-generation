<script setup lang="ts">
// 全局 Toast（原 App.vue R1，L2995–3000）。
// 可访问性：实时区域容器常驻 DOM（原实现由 v-if 创建，播报不可靠），只切换内部提示条。
// 图标随语气变化（design §11）：成功 CircleCheck / 提示 Info / 失败 CircleAlert。
import { computed } from "vue";
import { CircleAlert, CircleCheck, Info } from "@lucide/vue";
import { toastText, toastTone, toastVisible } from "@/state";

const toastIcon = computed(() => {
  if (toastTone.value === "error") return CircleAlert;
  if (toastTone.value === "info") return Info;
  return CircleCheck;
});
</script>

<template>
  <Teleport to="body">
    <div class="app-toast-region" role="status" aria-live="polite" aria-atomic="true">
      <Transition name="app-toast">
        <div v-if="toastVisible" class="app-toast">
          <component
            :is="toastIcon"
            class="app-toast__icon"
            :class="`is-${toastTone}`"
            :size="16"
            :stroke-width="1.75"
            aria-hidden="true"
          />
          <span class="app-toast__text">{{ toastText }}</span>
        </div>
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
/* 全宽定位层负责水平居中，提示条自身的 transform 只用于进出场动画 */
.app-toast-region {
  position: fixed;
  top: calc(var(--topbar-h) + var(--space-3) + var(--stage-toolbar-h) + var(--space-2) + var(--space-3));
  right: 0;
  left: 0;
  z-index: var(--z-toast);
  display: flex;
  justify-content: center;
  padding: 0 var(--space-6);
  pointer-events: none;
}

.app-toast {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 560px;
  min-height: var(--control-h-lg);
  padding: var(--space-2) var(--space-3);
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-1);
  background: var(--surface-2);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg), var(--highlight-top);
  pointer-events: none;
}

.app-toast__icon {
  color: var(--success);
}

.app-toast__icon.is-info {
  color: var(--info);
}

.app-toast__icon.is-error {
  color: var(--danger);
}

.app-toast__text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.app-toast-enter-active {
  transition:
    opacity var(--dur-2) var(--ease-out),
    transform var(--dur-2) var(--ease-out);
}

.app-toast-leave-active {
  transition:
    opacity var(--dur-1) var(--ease-out),
    transform var(--dur-1) var(--ease-out);
}

.app-toast-enter-from,
.app-toast-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
