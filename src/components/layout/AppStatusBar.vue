<script setup lang="ts">
// 底部状态栏：原 App.vue R12 的状态/进度/规格摘要/硬件加速部分（L4213–4242），
// 以及 R3 非桌面端提示（L3119–3122）。导出主操作在 AppTopbar，完成结果在 ExportResultCard。
import { CircleAlert, CircleCheck, TriangleAlert, Zap } from "@lucide/vue";
import { UiButton, UiProgress, UiSpinner, vTooltip } from "@/components/ui";
import {
  activeInspectorTab,
  errorMessage,
  exportFormat,
  formatBytes,
  fps,
  hwAccelInfo,
  hwAccelPolicy,
  isBusy,
  isDesktop,
  media,
  outputBytes,
  outputWidth,
  progress,
  status,
  statusLabel,
  statusMessage,
} from "@/state";
</script>

<template>
  <footer class="app-statusbar">
    <div class="app-statusbar__main">
      <span class="status-indicator" :class="`status-${status}`" aria-hidden="true">
        <UiSpinner v-if="isBusy" :size="12" />
        <CircleCheck v-else-if="status === 'completed'" :size="14" :stroke-width="1.75" />
        <CircleAlert v-else-if="status === 'failed'" :size="14" :stroke-width="1.75" />
        <span v-else class="status-indicator__dot" />
      </span>

      <div class="status-text" role="status">
        <strong class="status-text__label">{{ statusLabel }}</strong>
        <span
          v-tooltip="errorMessage || statusMessage"
          class="status-text__message"
          :class="{ 'is-error': !!errorMessage }"
        >
          {{ errorMessage || statusMessage }}
        </span>
      </div>

      <!-- 进度区始终占位（visibility 切换），避免状态切换时布局跳动（design §12 第 5 条） -->
      <div class="status-progress" :class="{ 'is-hidden': !isBusy && status !== 'completed' }">
        <UiProgress
          class="status-progress__bar"
          :value="progress"
          size="sm"
          :tone="status === 'completed' ? 'success' : 'accent'"
          label="导出进度"
        />
        <span class="status-progress__value">{{ Math.round(progress) }}%</span>
      </div>
    </div>

    <div class="app-statusbar__aside">
      <span v-if="!isDesktop" class="desktop-notice">
        <TriangleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span class="desktop-notice__text">需要桌面端 · 运行 <code>pnpm tauri:dev</code> 后才能导入本地文件</span>
      </span>

      <span v-if="status === 'completed'" class="output-size">{{ formatBytes(outputBytes) }}</span>

      <UiButton
        v-if="media"
        v-tooltip="'点击前往「导出」设置修改格式与分辨率'"
        class="spec-badge"
        variant="ghost"
        size="sm"
        @click="activeInspectorTab = 'export'"
      >
        {{ exportFormat.toUpperCase() }} · {{ outputWidth }}px · {{ fps }}FPS
      </UiButton>

      <span v-if="hwAccelPolicy === 'auto' && hwAccelInfo?.supported" v-tooltip="'已启用 GPU 硬件加速'" class="hw-badge">
        <Zap :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span class="hw-badge__engine">{{ hwAccelInfo.engine }}</span>
      </span>
    </div>
  </footer>
</template>

<style scoped>
.app-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  height: 100%;
  min-width: 0;
  padding: 0 var(--space-3);
  overflow: hidden;
  font-size: var(--fs-sm);
  line-height: 1;
  color: var(--text-2);
  white-space: nowrap;
  background: var(--surface-1);
  border-top: 1px solid var(--border-subtle);
}

.app-statusbar__main {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.app-statusbar__aside {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  min-width: 0;
}

/* ---------- 状态指示 ---------- */

.status-indicator {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  color: var(--text-3);
  transition: color var(--dur-2) var(--ease-out);
}

.status-indicator__dot {
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: var(--radius-full);
}

.status-indicator.status-probing,
.status-indicator.status-rendering,
.status-indicator.status-ready {
  color: var(--accent);
}

.status-indicator.status-completed {
  color: var(--success);
}

.status-indicator.status-failed {
  color: var(--danger);
}

.status-indicator.status-cancelled {
  color: var(--warning);
}

.status-text {
  display: flex;
  flex: 0 1 auto;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.status-text__label {
  flex-shrink: 0;
  font-weight: var(--fw-medium);
  color: var(--text-1);
}

.status-text__message {
  min-width: 0;
  overflow: hidden;
  color: var(--text-3);
  text-overflow: ellipsis;
}

.status-text__message.is-error {
  color: var(--danger);
}

/* ---------- 进度 ---------- */

.status-progress {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-2);
  margin-left: var(--space-1);
}

.status-progress.is-hidden {
  visibility: hidden;
}

.status-progress__bar {
  width: 120px;
}

.status-progress__value {
  min-width: 4ch;
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
  text-align: right;
}

/* ---------- 右侧：非桌面提示、产物大小、规格摘要、硬件加速 ---------- */

.desktop-notice {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  height: 20px;
  padding: 0 var(--space-2);
  color: var(--warning);
  background: var(--warning-soft);
  border-radius: var(--radius-full);
}

.desktop-notice__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.desktop-notice code {
  font-size: var(--fs-xs);
}

.output-size {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}

.spec-badge {
  height: 22px;
  font-variant-numeric: tabular-nums;
}

.hw-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1);
  color: var(--text-2);
}

.hw-badge__engine {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
}
</style>
