<script setup lang="ts">
// 应用外壳：状态与业务逻辑位于 src/state/*.ts 与 src/lib/*.ts，各区域视图位于 src/components/*。
// 这里只保留布局网格、监听器安装，以及挂载/卸载生命周期（启动流程、window 键盘监听）。
// 舞台尺寸的 ResizeObserver 由 PreviewStage 自行维护（全局唯一）。
// 逐帧模式（frame-editor design §2.1）：舞台区换成 FrameStage，时间栏换成 FrameTimeline（播控 + 胶片条）；
// PreviewStage / TimelineBar 用 v-show 隐藏并保持挂载，<video> 元素与舞台 ResizeObserver 不随模式切换重建。
// 逐帧模式的键盘路由（← → Home End 空格 Esc）在 state/keyboard.ts，随下方的 window keydown 监听生效。
import { computed, onBeforeUnmount, onMounted } from "vue";
import { CircleAlert, Upload } from "@lucide/vue";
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
  connectFileDropEvents,
  desktopInfo,
  disposeSfxAudioPlayer,
  errorMessage,
  frameMode,
  handleCheckUpdate,
  handleKeydown,
  hwAccelInfo,
  installCropWatchers,
  installDraftAutosave,
  installFocusOriginTracking,
  installPlaybackWatchers,
  installStickerWatchers,
  isFileDragActive,
  isFileDragSupported,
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
import FrameStage from "@/components/frames/FrameStage.vue";
import FrameTimeline from "@/components/frames/FrameTimeline.vue";
import ConfirmDialog from "@/components/dialogs/ConfirmDialog.vue";
import SaveTemplateDialog from "@/components/dialogs/SaveTemplateDialog.vue";
import UpdateDialog from "@/components/dialogs/UpdateDialog.vue";

const isFrameMode = computed(() => frameMode.value === "frames");

// 在组件 setup 期间按原 App.vue 中 watch() 的声明顺序安装监听器，
// 保持监听器的创建时机、组件作用域归属与调度刷新顺序不变。
installStickerWatchers(); // watch(useImage)
installCropWatchers(); // watch(crop.x/y/width/height)
installPlaybackWatchers(); // watch(startSecs)
installDraftAutosave(); // watch([36 个源]) → watch(textLayers, deep) → watch(imageAdjustments, deep)

// 空格快捷键需要知道按钮焦点来自键盘还是指针（见 state/keyboard.ts）
let stopFocusOriginTracking: (() => void) | null = null;
let stopFileDropListening: (() => void) | null = null;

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
    stopFileDropListening = await connectFileDropEvents();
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
  stopFileDropListening?.();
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
      <!-- 舞台容器：PreviewStage（剪辑）/ FrameStage（逐帧）占满；导出结果卡片绝对定位在画布右下角（不遮挡时间栏）。
           剪辑舞台与时间栏只隐藏不卸载（v-show），逐帧组件随模式挂载 / 卸载（v-if） -->
      <div class="app-shell__stage">
        <PreviewStage v-show="!isFrameMode" />
        <FrameStage v-if="isFrameMode" />
        <ExportResultCard />
      </div>
      <TimelineBar v-show="!isFrameMode" />
      <FrameTimeline v-if="isFrameMode" />
    </main>

    <InspectorPanel class="app-shell__inspector" />
    <AppStatusBar class="app-shell__status" />

    <!-- 全窗口文件拖放浮层（pointer-events: none，不拦截原生拖放） -->
    <div
      v-if="isFileDragActive"
      class="file-drop-overlay"
      :class="{ 'is-unsupported': !isFileDragSupported }"
      aria-live="polite"
    >
      <div class="file-drop-overlay__card">
        <Upload v-if="isFileDragSupported" class="file-drop-overlay__icon" :size="32" :stroke-width="1.75" />
        <CircleAlert v-else class="file-drop-overlay__icon" :size="32" :stroke-width="1.75" />
        <strong class="file-drop-overlay__title">
          {{ isFileDragSupported ? "松开即可导入文件" : "不支持的文件格式" }}
        </strong>
        <p class="file-drop-overlay__desc">
          {{
            isFileDragSupported
              ? "视频进入剪辑模式 · 图片与 GIF / WebP 直接进入逐帧模式"
              : "请拖入 MP4 / MOV / GIF / WebP / PNG / JPG 等媒体文件"
          }}
        </p>
      </div>
    </div>

    <!-- 浮层（各自 Teleport 到 body）；ConfirmDialog 是全局唯一的二次确认弹窗（state/ui.ts confirmAction） -->
    <AppToast />
    <SaveTemplateDialog />
    <UpdateDialog />
    <ConfirmDialog />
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

.file-drop-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: grid;
  place-items: center;
  padding: var(--space-6);
  pointer-events: none;
  background: var(--scrim);
  backdrop-filter: blur(4px);
}

.file-drop-overlay__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  max-width: 420px;
  padding: var(--space-6) var(--space-8);
  text-align: center;
  background: var(--surface-2);
  border: 2px dashed var(--accent);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}

.file-drop-overlay.is-unsupported .file-drop-overlay__card {
  border-color: var(--danger);
}

.file-drop-overlay__icon {
  color: var(--accent-text);
}

.file-drop-overlay.is-unsupported .file-drop-overlay__icon {
  color: var(--danger);
}

.file-drop-overlay__title {
  font-size: var(--fs-xl);
  font-weight: var(--fw-semibold);
  color: var(--text-1);
}

.file-drop-overlay__desc {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-2);
}
</style>
