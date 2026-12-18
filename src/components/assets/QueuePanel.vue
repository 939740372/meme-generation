<script setup lang="ts">
// 批量导出队列（原 App.vue R13 Tab 4，L4616–4722；以及原抽屉头部的队列操作 L4362–4398）。
// 288px 面板头部放不下四个按钮：开始/暂停移到列表顶部（主操作），清空已完成/清空全部放在概况卡片底部，显示条件逐项不变。
import {
  Ban,
  Check,
  Clock,
  Copy,
  FolderOpen,
  Import,
  ListChecks,
  ListVideo,
  LoaderCircle,
  Pause,
  Play,
  RotateCw,
  Trash2,
  X,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiEmptyState,
  UiIconButton,
  UiProgress,
  vTooltip,
  type UiIcon,
  type UiTone,
} from "@/components/ui";
import type { QueueFormat, QueueItemStatus } from "@/lib/queue";
import {
  activeQueueItemId,
  clearAllQueue,
  clearCompletedQueue,
  completedQueueCount,
  copyExportFile,
  failedQueueCount,
  formatBytes,
  getQueueStatusBadge,
  hasPendingQueueItems,
  isQueueRunning,
  loadQueuePlan,
  pauseBatchQueue,
  pendingQueueCount,
  queueItems,
  removeQueueItem,
  renderingQueueCount,
  retryQueueItem,
  revealExportFile,
  startBatchQueue,
} from "@/state";

/** 原 .format-badge.{gif,webp,avif,mp4} → 令牌语气（原：GIF 黄、WebP 青、AVIF 紫、MP4 橙）。 */
const FORMAT_TONES: Record<QueueFormat, UiTone> = {
  gif: "accent",
  webp: "info",
  avif: "neutral",
  mp4: "warning",
};

/**
 * getQueueStatusBadge(status) 的 badgeClass（badge-pending|rendering|completed|failed|cancelled）各自对应一种语气；
 * 原数据中的 emoji 图标（⏳ ⚙️ ✓ ✗ ⊘）按 design §8.3 换成 Lucide 图标，文案仍取 getQueueStatusBadge().label。
 */
const STATUS_TONES: Record<QueueItemStatus, UiTone> = {
  pending: "neutral",
  rendering: "info",
  completed: "success",
  failed: "danger",
  cancelled: "warning",
};

const STATUS_ICONS: Record<QueueItemStatus, UiIcon> = {
  pending: Clock,
  rendering: LoaderCircle,
  completed: Check,
  failed: X,
  cancelled: Ban,
};
</script>

<template>
  <div class="asset-pane">
    <!-- 原抽屉头部：开始批量导出 / 暂停队列（L4363–4380） -->
    <UiButton
      v-if="!isQueueRunning && hasPendingQueueItems"
      v-tooltip="'依序串行转码所有排队任务'"
      variant="primary"
      block
      :icon="Play"
      @click="startBatchQueue"
    >
      开始批量导出 ({{ pendingQueueCount }})
    </UiButton>
    <UiButton
      v-else-if="isQueueRunning"
      v-tooltip="'暂停队列转码'"
      block
      :icon="Pause"
      @click="pauseBatchQueue"
    >
      暂停队列
    </UiButton>

    <!-- 概况（原 .queue-summary-bar，L4617–4626） -->
    <section v-if="queueItems.length > 0" class="queue-summary" aria-label="队列概况">
      <p class="queue-summary__total">
        总计 <strong>{{ queueItems.length }}</strong> 个任务
      </p>
      <div class="queue-summary__stats">
        <UiBadge size="sm" class="stat-pending">
          <Clock :size="12" :stroke-width="2" aria-hidden="true" />
          待处理 {{ pendingQueueCount }}
        </UiBadge>
        <UiBadge v-if="renderingQueueCount > 0" size="sm" tone="info" class="stat-rendering">
          <LoaderCircle class="is-spinning" :size="12" :stroke-width="2" aria-hidden="true" />
          转码中 {{ renderingQueueCount }}
        </UiBadge>
        <UiBadge size="sm" tone="success" class="stat-completed">
          <Check :size="12" :stroke-width="2" aria-hidden="true" />
          已完成 {{ completedQueueCount }}
        </UiBadge>
        <UiBadge v-if="failedQueueCount > 0" size="sm" tone="danger" class="stat-failed">
          <X :size="12" :stroke-width="2" aria-hidden="true" />
          失败 {{ failedQueueCount }}
        </UiBadge>
      </div>
      <p class="queue-summary__tip">串行调度 · 防止卡顿 · 防同名自动递增</p>
      <!-- 原抽屉头部：清空已完成 / 清空全部（L4381–4397） -->
      <div class="queue-summary__actions">
        <UiButton
          v-if="completedQueueCount > 0"
          size="sm"
          variant="ghost"
          :icon="ListChecks"
          @click="clearCompletedQueue"
        >
          清空已完成
        </UiButton>
        <UiButton
          v-if="queueItems.length > 0"
          size="sm"
          variant="danger-ghost"
          :icon="Trash2"
          @click="clearAllQueue"
        >
          清空全部
        </UiButton>
      </div>
    </section>

    <!-- 任务卡片（原 .queue-cards-strip，L4628–4713） -->
    <ul v-if="queueItems.length > 0" class="queue-list" aria-label="导出队列任务">
      <li
        v-for="item in queueItems"
        :key="item.id"
        class="queue-card"
        :class="[`card-status-${item.status}`, { 'is-active': item.id === activeQueueItemId }]"
      >
        <div class="queue-card__title-row">
          <strong v-tooltip="item.title" class="queue-card__title">{{ item.title }}</strong>
          <div class="queue-card__badges">
            <UiBadge
              size="sm"
              shape="rounded"
              class="format-badge"
              :class="item.format"
              :tone="FORMAT_TONES[item.format]"
            >
              {{ item.format.toUpperCase() }}
            </UiBadge>
            <UiBadge
              size="sm"
              class="queue-status-chip"
              :class="getQueueStatusBadge(item.status).badgeClass"
              :tone="STATUS_TONES[item.status]"
            >
              <component
                :is="STATUS_ICONS[item.status]"
                :class="{ 'is-spinning': item.status === 'rendering' }"
                :size="12"
                :stroke-width="2"
                aria-hidden="true"
              />
              {{ getQueueStatusBadge(item.status).label }}
            </UiBadge>
          </div>
        </div>

        <div class="queue-card__sub">
          <span class="queue-card__range">{{ item.timeRangeLabel }}</span>
          <span v-if="item.outputBytes" class="queue-card__size">{{ formatBytes(item.outputBytes) }}</span>
          <span v-else class="queue-card__dest">{{ item.outputPath.split(/[\\/]/).pop() }}</span>
        </div>

        <!-- 进度指示（原 .queue-progress-track，L4653–4655） -->
        <UiProgress
          v-if="item.status === 'rendering' || item.status === 'completed'"
          :value="item.progress"
          :tone="item.status === 'completed' ? 'success' : 'info'"
          size="sm"
          :label="`${item.title} 转码进度`"
        />

        <!-- 阶段信息 / 错误信息（L4658–4663） -->
        <div class="queue-card__msg-row">
          <span class="queue-card__msg" :class="{ 'msg-error': item.status === 'failed' }">
            {{ item.errorMessage || item.stageMessage || (item.status === 'pending' ? '排队等待转码' : '') }}
          </span>
          <span v-if="item.status === 'rendering'" class="queue-card__percent">{{ Math.round(item.progress) }}%</span>
        </div>

        <!-- 操作（L4666–4711），顺序不变 -->
        <div class="queue-card__actions">
          <template v-if="item.status === 'completed'">
            <UiIconButton
              :icon="FolderOpen"
              label="在访达/资源管理器中查看"
              size="sm"
              @click="revealExportFile(item.outputPath)"
            />
            <UiIconButton
              :icon="Copy"
              label="复制文件到剪贴板"
              size="sm"
              @click="copyExportFile(item.outputPath)"
            />
          </template>
          <template v-else-if="item.status === 'failed' || item.status === 'cancelled'">
            <UiButton
              v-tooltip="'重新加入待处理并执行'"
              size="sm"
              variant="tonal"
              :icon="RotateCw"
              @click="retryQueueItem(item.id)"
            >
              重试
            </UiButton>
          </template>
          <UiButton
            v-tooltip="'将此任务的所有参数恢复到当前画布与面板'"
            size="sm"
            variant="ghost"
            :icon="Import"
            @click="loadQueuePlan(item)"
          >
            恢复参数
          </UiButton>
          <span class="queue-card__spacer" aria-hidden="true" />
          <UiIconButton
            :icon="Trash2"
            label="从队列中删除"
            size="sm"
            variant="danger-ghost"
            @click="removeQueueItem(item.id)"
          />
        </div>
      </li>
    </ul>

    <UiEmptyState
      v-else
      size="sm"
      :icon="ListVideo"
      title="导出队列为空"
      description="调整好视频片段截取时间、字幕、贴纸后，在顶栏导出按钮的下拉菜单中选择「加入批量队列」，即可将任务添加至此处，稍后一键串行批量导出！"
    />
  </div>
</template>

<style scoped>
.asset-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* ---------- 概况卡片 ---------- */

.queue-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2-5);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.queue-summary__total {
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.queue-summary__total strong {
  font-weight: var(--fw-semibold);
  color: var(--text-1);
}

.queue-summary__stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.queue-summary__tip {
  font-size: var(--fs-xs);
  line-height: var(--lh-tight);
  color: var(--text-3);
}

.queue-summary__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-1);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-subtle);
}

/* ---------- 任务卡片 ---------- */

.queue-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.queue-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
  padding: var(--space-2) var(--space-2) var(--space-1-5) var(--space-2-5);
  overflow: hidden;
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  transition:
    border-color var(--dur-2) var(--ease-out),
    background-color var(--dur-2) var(--ease-out),
    box-shadow var(--dur-2) var(--ease-out);
}

/* 左缘状态条：每种状态（card-status-*）都有对应颜色 */
.queue-card::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 2px;
  content: "";
  background: var(--border-strong);
  transition: background-color var(--dur-2) var(--ease-out);
}

.queue-card.card-status-pending::before {
  background: var(--border-strong);
}

.queue-card.card-status-rendering {
  background: var(--info-soft);
  border-color: var(--info-soft);
}

.queue-card.card-status-rendering::before {
  background: var(--info);
}

.queue-card.card-status-completed::before {
  background: var(--success);
}

.queue-card.card-status-failed {
  border-color: var(--danger-soft);
}

.queue-card.card-status-failed::before {
  background: var(--danger);
}

.queue-card.card-status-cancelled::before {
  background: var(--warning);
}

/* 当前正在调度的任务（原 .is-active，无样式 → 强调描边） */
.queue-card.is-active {
  box-shadow: 0 0 0 1px var(--info);
}

.queue-card__title-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.queue-card__title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.queue-card__badges {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1);
}

.format-badge {
  font-family: var(--font-mono);
  letter-spacing: 0.02em;
}

.queue-card__sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.queue-card__range {
  flex-shrink: 0;
}

.queue-card__size,
.queue-card__dest {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.queue-card__dest {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
}

.queue-card__msg-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.queue-card__msg {
  min-width: 0;
  font-size: var(--fs-xs);
  line-height: var(--lh-normal);
  color: var(--text-3);
  overflow-wrap: anywhere;
}

.queue-card__msg.msg-error {
  color: var(--danger);
}

.queue-card__percent {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  color: var(--info);
  font-variant-numeric: tabular-nums;
}

.queue-card__actions {
  display: flex;
  align-items: center;
  gap: var(--space-0-5);
}

.queue-card__spacer {
  flex: 1 1 auto;
}

.is-spinning {
  animation: ui-spin 1s linear infinite;
}
</style>
