<script setup lang="ts">
// 顶栏：原 App.vue R2（L3004–3116，抽屉按钮组 L3039–3091 已迁至 AssetRail）
// + 原 R12 底部操作栏的导出入口（L4262–4275：加入队列 / 取消 / 导出）。
import { computed } from "vue";
import { Clapperboard, Download, FolderOpen, Image, ListPlus, RotateCcw, Upload, X } from "@lucide/vue";
import appIconUrl from "@/assets/app-icon.png";
import { UiBadge, UiButton, UiSpinner, UiSplitButton, vTooltip, type UiMenuItem } from "@/components/ui";
import {
  addToQueue,
  appVersion,
  canRender,
  chooseFile,
  chooseOutput,
  exportFormat,
  handleCheckUpdate,
  hasActiveDraftOrMedia,
  hasNewVersion,
  isBusy,
  isCheckingUpdate,
  isDesktop,
  isDirectFrameMediaKind,
  isUpdateModalOpen,
  media,
  mediaDurationLabel,
  mediaFpsLabel,
  progress,
  resetWorkspace,
  runtimeLabel,
  startRender,
  status,
  statusLabel,
  stopRender,
  updateInfo,
} from "@/state";

// 导出分体按钮的下拉菜单。“加入批量队列”沿用原底部栏按钮的禁用条件与说明；
// “更改保存位置…”对应原导出 Tab 中始终可用的“浏览保存位置”按钮，因此只禁用主按钮（mainDisabled），
// 下拉菜单始终可打开。
const exportMenuItems = computed<UiMenuItem[]>(() => [
  {
    key: "queue",
    label: "加入批量队列",
    icon: ListPlus,
    description: "将当前片段与排版加入批量导出队列",
    disabled: !canRender.value || !isDesktop.value,
  },
  {
    key: "output",
    label: "更改保存位置…",
    icon: FolderOpen,
  },
]);

function onExportMenuSelect(key: string): void {
  if (key === "queue") {
    addToQueue();
  } else if (key === "output") {
    void chooseOutput();
  }
}
</script>

<template>
  <header class="app-topbar">
    <div class="app-topbar__left">
      <div class="brand">
        <img class="brand__icon" :src="appIconUrl" alt="" aria-hidden="true" />
        <strong class="brand__name">表情工坊</strong>
      </div>

      <span class="app-topbar__divider" aria-hidden="true" />

      <div v-if="media" class="media-pill">
        <Image
          v-if="isDirectFrameMediaKind(media.mediaKind)"
          class="media-pill__icon"
          :size="14"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <Clapperboard v-else class="media-pill__icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span v-tooltip="media.fileName" class="media-pill__name">{{ media.fileName }}</span>
        <span class="media-pill__meta">{{ media.width }}×{{ media.height }} · {{ mediaDurationLabel }} · {{ mediaFpsLabel }}</span>
        <UiButton
          v-tooltip="'更换其他视频、图片或动图文件'"
          class="media-pill__replace"
          variant="ghost"
          size="sm"
          :disabled="isBusy"
          @click="chooseFile"
        >
          更换
        </UiButton>
      </div>
      <UiButton v-else variant="tonal" :icon="Upload" :disabled="isBusy" @click="chooseFile">导入文件</UiButton>
    </div>

    <div class="app-topbar__right">
      <UiButton
        v-if="hasActiveDraftOrMedia"
        v-tooltip="'清空当前草稿并重置所有编辑参数'"
        variant="ghost"
        size="sm"
        :icon="RotateCcw"
        @click="resetWorkspace"
      >
        重置
      </UiButton>

      <UiButton
        v-tooltip="
          hasNewVersion
            ? `发现新版本 v${updateInfo?.latestVersion}，点击查看更新`
            : `${runtimeLabel} · 点击检查 GitHub Releases 更新`
        "
        class="version-pill"
        :class="{ 'has-update': hasNewVersion }"
        :variant="hasNewVersion ? 'tonal' : 'ghost'"
        size="sm"
        @click="hasNewVersion ? (isUpdateModalOpen = true) : handleCheckUpdate(false)"
      >
        <template #icon>
          <span class="runtime-dot" :class="{ offline: !isDesktop, 'update-dot': hasNewVersion }" />
        </template>
        v{{ appVersion }}
        <template v-if="hasNewVersion || isCheckingUpdate" #trailing>
          <UiBadge v-if="hasNewVersion" tone="accent" size="sm">新版本</UiBadge>
          <span v-else class="version-pill__checking">检查中…</span>
        </template>
      </UiButton>

      <span class="app-topbar__divider" aria-hidden="true" />

      <div class="export-slot">
        <UiSplitButton
          v-if="!isBusy"
          variant="primary"
          :icon="Download"
          :items="exportMenuItems"
          :disabled="!media"
          :main-disabled="!canRender || !isDesktop"
          menu-label="更多导出选项"
          @click="startRender"
          @select="onExportMenuSelect"
        >
          {{ status === "completed" ? "再次导出" : `导出 ${exportFormat.toUpperCase()}` }}
        </UiSplitButton>
        <div v-else class="export-busy">
          <span class="export-busy__readout">
            <UiSpinner :size="14" />
            <span class="export-busy__value">{{ status === "rendering" ? `${Math.round(progress)}%` : statusLabel }}</span>
          </span>
          <UiButton :icon="X" @click="stopRender">取消</UiButton>
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.app-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  height: 100%;
  min-width: 0;
  padding: 0 var(--space-3);
  background: var(--surface-1);
  border-bottom: 1px solid var(--border-subtle);
}

.app-topbar__left,
.app-topbar__right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.app-topbar__left {
  flex: 1 1 auto;
  gap: var(--space-3);
}

.app-topbar__right {
  flex: 0 0 auto;
}

.app-topbar__divider {
  flex-shrink: 0;
  width: 1px;
  height: 20px;
  background: var(--border-default);
}

/* ---------- 品牌 ---------- */

.brand {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-2);
}

.brand__icon {
  display: block;
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: var(--radius-sm);
  object-fit: contain;
  user-select: none;
}

.brand__name {
  font-size: var(--fs-lg);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
}

/* ---------- 媒体胶囊 ---------- */

.media-pill {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 560px;
  height: var(--control-h-md);
  padding: 0 2px 0 var(--space-2-5);
  background: var(--surface-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
}

.media-pill__icon {
  color: var(--text-3);
}

.media-pill__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  color: var(--text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-pill__meta {
  flex-shrink: 0;
  font-size: var(--fs-sm);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  white-space: nowrap;
}

.media-pill__replace {
  margin-left: var(--space-0-5);
}

/* ---------- 版本胶囊 ---------- */

.version-pill {
  font-variant-numeric: tabular-nums;
}

/* 有新版本：tonal 底色之外再加强调描边（对应原 .version-update-btn.has-update 的高亮边框） */
.version-pill.has-update {
  border-color: var(--accent-ring);
}

.runtime-dot {
  display: block;
  width: 6px;
  height: 6px;
  background: var(--success);
  border-radius: var(--radius-full);
  box-shadow: 0 0 0 3px var(--success-soft);
  transition:
    background-color var(--dur-2) var(--ease-out),
    box-shadow var(--dur-2) var(--ease-out);
}

.runtime-dot.offline {
  background: var(--warning);
  box-shadow: 0 0 0 3px var(--warning-soft);
}

.runtime-dot.update-dot {
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.version-pill__checking {
  font-size: var(--fs-xs);
  color: var(--text-3);
}

/* ---------- 导出 ---------- */

/* 导出区固定最小宽度：分体按钮与“进度 + 取消”切换时，左侧控件不左右跳动 */
.export-slot {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  min-width: 148px;
}

.export-busy {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.export-busy__readout {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  font-size: var(--fs-sm);
  color: var(--accent-text);
}

.export-busy__value {
  min-width: 4ch;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
