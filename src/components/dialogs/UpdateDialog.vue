<script setup lang="ts">
// 版本与远程更新检查弹窗（原 App.vue R15，L4850–4909），基于 UiModal 重建。
// 遮罩点击 / 右上角关闭 → isUpdateModalOpen = false（v-model:open），Esc 关闭为 design §12 的有意调整。
import { ArrowRight, Download, ExternalLink, RotateCw } from "@lucide/vue";
import { UiButton, UiModal } from "@/components/ui";
import {
  appVersion,
  desktopInfo,
  handleCheckUpdate,
  handleDownloadUpdate,
  handleOpenReleasesPage,
  hasNewVersion,
  isCheckingUpdate,
  isUpdateModalOpen,
  updateInfo,
} from "@/state";
</script>

<template>
  <UiModal v-model:open="isUpdateModalOpen" :title="hasNewVersion ? '发现新版本' : '版本与更新检查'" :width="440">
    <div class="version-compare">
      <div class="version-card">
        <span class="version-card__label">当前版本</span>
        <strong class="version-card__value">v{{ appVersion }}</strong>
        <small class="version-card__hint">{{ desktopInfo?.platform || "Desktop" }}</small>
      </div>
      <ArrowRight class="version-compare__arrow" :size="16" :stroke-width="1.75" aria-hidden="true" />
      <div class="version-card" :class="{ 'is-latest': hasNewVersion }">
        <span class="version-card__label">GitHub 最新版本</span>
        <strong class="version-card__value">v{{ updateInfo?.latestVersion || appVersion }}</strong>
        <small class="version-card__hint">{{ hasNewVersion ? "可立即更新" : "已是最新" }}</small>
      </div>
    </div>

    <div v-if="hasNewVersion && updateInfo" class="update-notes">
      <div class="update-notes__title">
        <span class="update-notes__name">{{ updateInfo.releaseName }}</span>
        <small v-if="updateInfo.assetName" class="update-notes__asset">{{ updateInfo.assetName }}</small>
      </div>
      <pre class="update-notes__content">{{ updateInfo.releaseNotes }}</pre>
    </div>
    <p v-else class="update-hint">
      当前安装的 <strong>表情工坊 v{{ appVersion }}</strong> 已是最新版本（内置免配置 FFmpeg / FFprobe 引擎）。你也可以前往 GitHub Releases 页面查看历史版本或下载 Windows / macOS 安装包。
    </p>

    <template #footer>
      <UiButton :icon="ExternalLink" @click="handleOpenReleasesPage">查看 GitHub Releases</UiButton>
      <UiButton v-if="hasNewVersion" variant="primary" :icon="Download" @click="handleDownloadUpdate">
        下载最新安装包
      </UiButton>
      <UiButton
        v-else
        variant="primary"
        :icon="RotateCw"
        :disabled="isCheckingUpdate"
        :loading="isCheckingUpdate"
        @click="handleCheckUpdate(false)"
      >
        {{ isCheckingUpdate ? "正在检查…" : "重新检查" }}
      </UiButton>
    </template>
  </UiModal>
</template>

<style scoped>
.version-compare {
  display: flex;
  align-items: stretch;
  gap: var(--space-2);
}

.version-compare__arrow {
  align-self: center;
  color: var(--text-3);
}

.version-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-3);
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  transition:
    background-color var(--dur-2) var(--ease-out),
    border-color var(--dur-2) var(--ease-out);
}

.version-card.is-latest {
  background: var(--accent-softer);
  border-color: var(--accent-ring);
}

.version-card__label {
  font-size: var(--fs-sm);
  color: var(--text-3);
}

.version-card__value {
  overflow: hidden;
  font-size: var(--fs-xl);
  font-weight: var(--fw-semibold);
  font-variant-numeric: tabular-nums;
  line-height: var(--lh-tight);
  color: var(--text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.version-card.is-latest .version-card__value {
  color: var(--accent-text);
}

.version-card__hint {
  overflow: hidden;
  font-size: var(--fs-xs);
  color: var(--text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-notes {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--surface-1);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
}

.update-notes__title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
}

.update-notes__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  color: var(--text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-notes__asset {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-notes__content {
  max-height: 220px;
  margin: 0;
  padding: var(--space-2-5) var(--space-3);
  overflow: auto;
  font-family: var(--font-sans);
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.update-hint {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-2);
}

.update-hint strong {
  font-weight: var(--fw-semibold);
  color: var(--text-1);
}
</style>
