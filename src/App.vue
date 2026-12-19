<script setup lang="ts">
// 应用外壳：状态与业务逻辑位于 src/state/*.ts 与 src/lib/*.ts，各区域视图位于 src/components/*。
// 这里只保留布局网格、监听器安装，以及挂载/卸载生命周期（启动流程、window 键盘监听）。
// 舞台尺寸的 ResizeObserver 由 PreviewStage 自行维护（全局唯一）。
import { onBeforeUnmount, onMounted } from "vue";
import {
  getBuiltinSfx,
  getBuiltinStickers,
  getDesktopInfo,
  getHardwareAccelerationInfo,
} from "@/lib/desktop";
import {
  builtinSfxList,
  builtinStickers,
  clearDraftAutoSaveTimer,
  clearToastTimer,
  connectDesktopEvents,
  desktopInfo,
  disposeSfxAudioPlayer,
  errorMessage,
  handleCheckUpdate,
  handleKeydown,
  hwAccelInfo,
  installCropWatchers,
  installDraftAutosave,
  installFocusOriginTracking,
  installPlaybackWatchers,
  installStickerWatchers,
  loadHistoryFromStorage,
  loadQueueFromStorage,
  loadTemplates,
  readableError,
  restoreDraftIfAvailable,
  stopListening,
} from "@/state";
import AppTopbar from "@/components/layout/AppTopbar.vue";
import AppStatusBar from "@/components/layout/AppStatusBar.vue";
import AppToast from "@/components/layout/AppToast.vue";
import ExportResultCard from "@/components/layout/ExportResultCard.vue";
import AssetRail from "@/components/assets/AssetRail.vue";
import AssetPanel from "@/components/assets/AssetPanel.vue";
import StageToolbar from "@/components/stage/StageToolbar.vue";
import PreviewStage from "@/components/stage/PreviewStage.vue";
import TimelineBar from "@/components/stage/TimelineBar.vue";
import InspectorPanel from "@/components/inspector/InspectorPanel.vue";
import SaveTemplateDialog from "@/components/dialogs/SaveTemplateDialog.vue";
import UpdateDialog from "@/components/dialogs/UpdateDialog.vue";

// 在组件 setup 期间按原 App.vue 中 watch() 的声明顺序安装监听器，
// 保持监听器的创建时机、组件作用域归属与调度刷新顺序不变。
installStickerWatchers(); // watch(useImage)
installCropWatchers(); // watch(crop.x/y/width/height)
installPlaybackWatchers(); // watch(startSecs)
installDraftAutosave(); // watch([36 个源]) → watch(textLayers, deep) → watch(imageAdjustments, deep)

// 空格快捷键需要知道按钮焦点来自键盘还是指针（见 state/keyboard.ts）
let stopFocusOriginTracking: (() => void) | null = null;

onMounted(async () => {
  stopFocusOriginTracking = installFocusOriginTracking();
  try {
    loadTemplates();
    loadHistoryFromStorage();
    loadQueueFromStorage();
    builtinStickers.value = await getBuiltinStickers();
    builtinSfxList.value = await getBuiltinSfx();
    window.addEventListener("keydown", handleKeydown);
    desktopInfo.value = await getDesktopInfo();
    hwAccelInfo.value = await getHardwareAccelerationInfo();
    await connectDesktopEvents();
    await restoreDraftIfAvailable();
    // 启动后静默检查远程 GitHub Releases 更新
    handleCheckUpdate(true).catch(() => {});
  } catch (error) {
    errorMessage.value = readableError(error);
  }
});

onBeforeUnmount(() => {
  clearDraftAutoSaveTimer();
  disposeSfxAudioPlayer();
  stopListening.value?.();
  window.removeEventListener("keydown", handleKeydown);
  stopFocusOriginTracking?.();
  clearToastTimer();
});
</script>

<template>
  <div class="app-shell">
    <AppTopbar class="app-shell__topbar" />
    <AssetRail class="app-shell__rail" />
    <!-- 非模态素材面板：列宽 0 ↔ var(--asset-panel-w) 过渡（根节点 is-open 类由组件自身绑定，收起时 inert） -->
    <AssetPanel class="app-shell__assets" />

    <main id="workspace" class="app-shell__workspace">
      <StageToolbar />
      <!-- 舞台容器：PreviewStage 占满；导出结果卡片绝对定位在画布右下角（不遮挡时间栏） -->
      <div class="app-shell__stage">
        <PreviewStage />
        <ExportResultCard />
      </div>
      <TimelineBar />
    </main>

    <InspectorPanel class="app-shell__inspector" />
    <AppStatusBar class="app-shell__status" />

    <!-- 浮层（各自 Teleport 到 body） -->
    <AppToast />
    <SaveTemplateDialog />
    <UpdateDialog />
  </div>
</template>

<style scoped>
.app-shell {
  display: grid;
  grid-template-areas:
    "topbar topbar topbar topbar"
    "rail assets workspace inspector"
    "status status status status";
  grid-template-rows: var(--topbar-h) minmax(0, 1fr) var(--statusbar-h);
  grid-template-columns: var(--rail-w) auto minmax(0, 1fr) var(--inspector-w);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-0);
}

.app-shell__topbar {
  grid-area: topbar;
}

.app-shell__rail {
  grid-area: rail;
}

.app-shell__assets {
  grid-area: assets;
  width: 0;
  transition: width var(--dur-3) var(--ease-out);
}

.app-shell__assets.is-open {
  width: var(--asset-panel-w);
}

.app-shell__workspace {
  display: flex;
  grid-area: workspace;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  min-height: 0;
  padding: var(--space-3);
  overflow: hidden;
  background: var(--surface-0);
}

.app-shell__stage {
  position: relative;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.app-shell__inspector {
  grid-area: inspector;
}

.app-shell__status {
  grid-area: status;
}
</style>
