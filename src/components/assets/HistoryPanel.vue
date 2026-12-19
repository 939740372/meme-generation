<script setup lang="ts">
// 导出历史（原 App.vue R13 Tab 1，L4410–4491）：横向卡片带 → 288px 面板内的紧凑行卡片。
// 清空历史按钮在 AssetPanel 头部（原抽屉头部 L4336–4345）。
import { Copy, FolderOpen, History, Import, Trash2 } from "@lucide/vue";
import { UiBadge, UiButton, UiEmptyState, UiIconButton, vTooltip, type UiTone } from "@/components/ui";
import {
  copyExportFile,
  formatBytes,
  formatRelativeTime,
  historyList,
  loadHistoryPlan,
  removeHistoryItem,
  revealExportFile,
} from "@/state";

/** 原模板按扩展名判断格式的三元链（L4430 / L4441–4443），判断顺序不变：mp4 → avif → webp → 其余为 GIF。 */
function formatLabel(fileName: string): string {
  const name = fileName.toLowerCase();
  return name.endsWith(".mp4") ? "MP4" : name.endsWith(".avif") ? "AVIF" : name.endsWith(".webp") ? "WEBP" : "GIF";
}

/** 原 .history-format-badge 的动态类（L4439），判断顺序同上。 */
function formatBadgeClass(fileName: string): string {
  const name = fileName.toLowerCase();
  return name.endsWith(".mp4")
    ? "badge-mp4"
    : name.endsWith(".avif")
      ? "badge-avif"
      : name.endsWith(".webp")
        ? "badge-webp"
        : "badge-gif";
}

/** badge-* → 令牌语气（原：GIF 品牌色、WebP 青、AVIF 紫、MP4 橙）。 */
const FORMAT_TONES: Record<string, UiTone> = {
  "badge-gif": "accent",
  "badge-webp": "info",
  "badge-avif": "neutral",
  "badge-mp4": "warning",
};

// 系统开启“减弱动态效果”时，MP4 缩略图不自动循环播放（template-inventory §7.22）。
const prefersReducedMotion =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
</script>

<template>
  <div class="asset-pane">
    <ul v-if="historyList.length > 0" class="history-list" aria-label="导出历史">
      <li v-for="item in historyList" :key="item.id" class="history-card">
        <div class="history-card__main">
          <div class="history-card__thumb">
            <video
              v-if="item.previewUrl && item.fileName.toLowerCase().endsWith('.mp4')"
              :src="item.previewUrl"
              :autoplay="!prefersReducedMotion"
              loop
              muted
              playsinline
              class="history-card__media"
            ></video>
            <img v-else-if="item.previewUrl" :src="item.previewUrl" :alt="item.fileName" class="history-card__media" />
            <div v-else class="history-card__fallback">
              <span>{{ formatLabel(item.fileName) }}</span>
            </div>
          </div>

          <div class="history-card__info">
            <strong v-tooltip="item.fileName" class="history-card__name">{{ item.fileName }}</strong>
            <div class="history-card__meta">
              <span>{{ item.plan.outputWidth }}px · {{ item.plan.fps }} FPS</span>
              <span v-if="item.plan.quality">· {{ item.plan.quality }}</span>
            </div>
            <div class="history-card__meta">
              <UiBadge
                size="sm"
                shape="rounded"
                class="history-format-badge"
                :class="formatBadgeClass(item.fileName)"
                :tone="FORMAT_TONES[formatBadgeClass(item.fileName)]"
              >
                {{ formatLabel(item.fileName) }}
              </UiBadge>
              <span>{{ formatBytes(item.outputBytes) }}</span>
              <span aria-hidden="true">·</span>
              <span>{{ formatRelativeTime(item.timestamp) }}</span>
            </div>
          </div>
        </div>

        <div class="history-card__actions">
          <UiIconButton
            :icon="FolderOpen"
            label="在访达/资源管理器中定位"
            size="sm"
            @click="revealExportFile(item.filePath)"
          />
          <UiIconButton :icon="Copy" label="复制文件到剪贴板" size="sm" @click="copyExportFile(item.filePath)" />
          <UiButton
            v-tooltip="'载入此条历史制作参数'"
            size="sm"
            variant="ghost"
            :icon="Import"
            @click="loadHistoryPlan(item)"
          >
            载入参数
          </UiButton>
          <span class="history-card__spacer" aria-hidden="true" />
          <UiIconButton
            :icon="Trash2"
            label="从历史记录删除"
            size="sm"
            variant="danger-ghost"
            @click="removeHistoryItem(item.id)"
          />
        </div>
      </li>
    </ul>

    <UiEmptyState
      v-else
      size="sm"
      :icon="History"
      title="暂无导出历史"
      description="在此完成的动图将保存在这里，支持一键定位、复制与参数回溯。"
    />
  </div>
</template>

<style scoped>
.asset-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.history-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
  padding: var(--space-2);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  transition: border-color var(--dur-1) var(--ease-out);
}

.history-card:hover {
  border-color: var(--border-default);
}

.history-card__main {
  display: flex;
  gap: var(--space-2-5);
  min-width: 0;
}

/* ---------- 缩略图 ---------- */

.history-card__thumb {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 52px;
  overflow: hidden;
  background: var(--surface-stage);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.history-card__media {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.history-card__fallback {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  letter-spacing: 0.04em;
  color: var(--text-3);
}

/* ---------- 文件信息 ---------- */

.history-card__info {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: var(--space-1);
  min-width: 0;
}

.history-card__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.history-format-badge {
  font-family: var(--font-mono);
  letter-spacing: 0.02em;
}

/* ---------- 操作 ---------- */

.history-card__actions {
  display: flex;
  align-items: center;
  gap: var(--space-0-5);
  padding-top: var(--space-1-5);
  border-top: 1px solid var(--border-subtle);
}

.history-card__spacer {
  flex: 1 1 auto;
}
</style>
