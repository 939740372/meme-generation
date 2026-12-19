<script setup lang="ts">
// 导出完成结果卡片（原 App.vue R12 L4244–4261 的“访达定位 / 复制文件”）。
// 显示条件 = 原 `status === 'completed' && outputPath` + 未被手动关闭（startRender 会把
// exportResultDismissed 重置为 false）。悬浮于画布右下角（design §2）：App.vue 把本组件与 PreviewStage
// 放在同一个相对定位容器中，卡片绝对定位于该容器右下角，不遮挡播控时间栏。
import { computed } from "vue";
import { CircleCheck, Copy, FolderOpen, X } from "@lucide/vue";
import { UiButton, UiIconButton, vTooltip } from "@/components/ui";
import {
  copyExportFile,
  exportResultDismissed,
  formatBytes,
  outputBytes,
  outputPath,
  revealExportFile,
  status,
} from "@/state";

const outputFileName = computed(() => outputPath.value.split(/[\\/]/).pop() || outputPath.value);
</script>

<template>
  <Transition name="export-result">
    <section
      v-if="status === 'completed' && outputPath && !exportResultDismissed"
      class="export-result"
      aria-label="导出完成"
    >
      <header class="export-result__head">
        <span class="export-result__badge" aria-hidden="true">
          <CircleCheck :size="16" :stroke-width="1.75" />
        </span>
        <div class="export-result__heading">
          <strong class="export-result__title">导出完成</strong>
          <span class="export-result__meta">
            <span v-tooltip="outputPath" class="export-result__file">{{ outputFileName }}</span>
            <span class="export-result__sep" aria-hidden="true">·</span>
            <span class="export-result__size">{{ formatBytes(outputBytes) }}</span>
          </span>
        </div>
        <UiIconButton class="export-result__close" :icon="X" label="关闭" size="sm" @click="exportResultDismissed = true" />
      </header>

      <div class="export-result__actions">
        <UiButton
          v-tooltip="'在访达/资源管理器中显示此文件'"
          size="sm"
          :icon="FolderOpen"
          block
          @click="revealExportFile(outputPath)"
        >
          访达定位
        </UiButton>
        <UiButton
          v-tooltip="'复制文件到剪贴板，支持直接在微信等软件粘贴'"
          size="sm"
          :icon="Copy"
          block
          @click="copyExportFile(outputPath)"
        >
          复制文件
        </UiButton>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.export-result {
  position: absolute;
  right: var(--space-3);
  bottom: var(--space-3);
  z-index: var(--z-panel);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  width: 320px;
  max-width: calc(100% - 2 * var(--space-3));
  padding: var(--space-3);
  color: var(--text-1);
  background: var(--surface-2);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg), var(--highlight-top);
}

.export-result__head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2-5);
}

.export-result__badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: var(--success);
  background: var(--success-soft);
  border-radius: var(--radius-md);
}

.export-result__heading {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-0-5);
  min-width: 0;
  padding-top: 1px;
}

.export-result__title {
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
}

.export-result__meta {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.export-result__file {
  min-width: 0;
  overflow: hidden;
  color: var(--text-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.export-result__sep {
  flex-shrink: 0;
}

.export-result__size {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.export-result__close {
  margin: -2px -4px 0 0;
}

.export-result__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.export-result-enter-active {
  transition:
    opacity var(--dur-3) var(--ease-out),
    transform var(--dur-3) var(--ease-out);
}

.export-result-leave-active {
  transition:
    opacity var(--dur-1) var(--ease-out),
    transform var(--dur-1) var(--ease-out);
}

.export-result-enter-from,
.export-result-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
