<script setup lang="ts">
// 应用外壳：状态与业务逻辑位于 src/state/*.ts 与 src/lib/*.ts。这里只保留模板绑定所需的导入、
// 监听器安装，以及挂载/卸载生命周期（启动流程、ResizeObserver、window 键盘监听）。
import { onBeforeUnmount, onMounted } from "vue";
import {
  getBuiltinSfx,
  getBuiltinStickers,
  getDesktopInfo,
  getHardwareAccelerationInfo,
} from "@/lib/desktop";
import {
  activeAdjustmentsSummary,
  activeInspectorTab,
  activeLayerId,
  activeQueueItemId,
  addTextLayer,
  addToQueue,
  ADJUSTMENT_PRESETS,
  allTemplatesCount,
  allTemplatesList,
  applyAdjustmentPreset,
  applyPreset,
  applySfx,
  applySticker,
  applyTemplate,
  appVersion,
  bgmDuration,
  bgmName,
  bgmPath,
  bgmVolume,
  bubbleStickersCount,
  builtinSfxList,
  builtinStickers,
  canRender,
  chooseImage,
  chooseOutput,
  chooseVideo,
  classicStickersCount,
  clearAllHistory,
  clearAllQueue,
  clearBgm,
  clearCompletedQueue,
  clearDraftAutoSaveTimer,
  clearImage,
  clearToastTimer,
  combinedMediaFilterCss,
  completedQueueCount,
  confirmSaveTemplate,
  connectDesktopEvents,
  copyExportFile,
  crop,
  crop16x9,
  crop4x3,
  crop9x16,
  cropCenter,
  cropDisplayHeight,
  cropDisplayLeft,
  cropDisplayTop,
  cropDisplayWidth,
  cropReset,
  cropSquare,
  currentFilterOption,
  currentPresetInfo,
  currentVideoFilter,
  desktopInfo,
  disposeSfxAudioPlayer,
  dramaSfxCount,
  drawerTab,
  emotionStickersCount,
  endPercent,
  endSecs,
  errorMessage,
  exportFormat,
  extractedFrameUrl,
  failedQueueCount,
  filteredSfxList,
  filteredStickers,
  formatBytes,
  formatRelativeTime,
  fps,
  funnySfxCount,
  getArcCharStyle,
  getCategoryLabel,
  getQueueStatusBadge,
  getSfxCategoryLabel,
  getTextLayerStyle,
  handleCheckUpdate,
  handleDeleteTemplate,
  handleDownloadUpdate,
  handleKeydown,
  handleOpenReleasesPage,
  handlePickAudio,
  handleVideoError,
  handleVideoLoadedMetadata,
  handleVideoTimeUpdate,
  hasActiveAdjustments,
  hasActiveDraftOrMedia,
  hasAdvancedTextActive,
  hasNewVersion,
  hasPendingQueueItems,
  historyList,
  hwAccelInfo,
  hwAccelPolicy,
  imageAdjustments,
  imageDisplayLeft,
  imageDisplayTop,
  imageDisplayWidth,
  imagePath,
  imagePreviewUrl,
  imageWidth,
  imageX,
  imageY,
  includeAudio,
  installCropWatchers,
  installDraftAutosave,
  installPlaybackWatchers,
  installStickerWatchers,
  isBusy,
  isCheckingUpdate,
  isCropNearTop,
  isDesktop,
  isDraggingCrop,
  isDraggingImage,
  isDraggingText,
  isDrawerOpen,
  isNativeVideoSupported,
  isPlayingActiveBgm,
  isPreviewMuted,
  isPreviewPlaying,
  isQueueRunning,
  isResizingImage,
  isSaveTemplateModalOpen,
  isUpdateModalOpen,
  loadHistoryFromStorage,
  loadHistoryPlan,
  loadQueueFromStorage,
  loadQueuePlan,
  loadTemplates,
  media,
  mediaDuration,
  mediaDurationLabel,
  mediaFpsLabel,
  newTemplateName,
  onManualParameterChange,
  onTimelineTrackClick,
  openSaveTemplateModal,
  openSfxDrawer,
  openStickersDrawer,
  openTemplatesDrawer,
  origAudioVolume,
  outputBytes,
  outputPath,
  outputWidth,
  pauseBatchQueue,
  pendingQueueCount,
  playingSfxId,
  PRESETS,
  previewVideoRef,
  progress,
  queueItems,
  rangePercent,
  reactionSfxCount,
  readableError,
  removeHistoryItem,
  removeQueueItem,
  removeTextLayer,
  renderingQueueCount,
  resetImageAdjustments,
  resetWorkspace,
  restoreDraftIfAvailable,
  retryQueueItem,
  revealExportFile,
  runtimeLabel,
  scaleImageTo,
  selectedDurationLabel,
  selectedPresetId,
  selectedSfxCategory,
  selectedStickerCategory,
  setExportFormat,
  setRotationPreset,
  setVideoFilter,
  sharpenKernelMatrix,
  showAdvancedText,
  showExactCropCoords,
  showExactStickerCoords,
  showExactTextCoords,
  stageRef,
  startBatchQueue,
  startDragCrop,
  startDragEndHandle,
  startDragImage,
  startDragRange,
  startDragStartHandle,
  startDragText,
  startPercent,
  startRender,
  startResizeCrop,
  startResizeImage,
  startSecs,
  status,
  statusLabel,
  statusMessage,
  stopListening,
  stopRender,
  templateNameInputRef,
  text,
  textArcRadius,
  textBoxColor,
  textBoxOpacity,
  textColor,
  textIsItalic,
  textLayers,
  textRotation,
  textShadowColor,
  textShadowOffset,
  textSize,
  textStrokeColor,
  textStrokeWidth,
  textUseBox,
  textX,
  textY,
  timelineTrackRef,
  toastText,
  toastVisible,
  toggleDrawerTab,
  toggleLayerVisibility,
  togglePlayActiveBgm,
  togglePlayPreview,
  togglePlaySfx,
  togglePreviewMute,
  updateInfo,
  updateStageSize,
  useCrop,
  useImage,
  useText,
  VIDEO_FILTERS,
  videoAssetUrl,
  viewportRect,
} from "@/state";

// 在组件 setup 期间按原 App.vue 中 watch() 的声明顺序安装监听器，
// 保持监听器的创建时机、组件作用域归属与调度刷新顺序不变。
installStickerWatchers(); // watch(useImage)
installCropWatchers(); // watch(crop.x/y/width/height)
installPlaybackWatchers(); // watch(startSecs)
installDraftAutosave(); // watch([36 个源]) → watch(textLayers, deep) → watch(imageAdjustments, deep)

let resizeObserver: ResizeObserver | null = null;

onMounted(async () => {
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
    if (stageRef.value && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        updateStageSize();
      });
      resizeObserver.observe(stageRef.value);
      updateStageSize();
    }
  } catch (error) {
    errorMessage.value = readableError(error);
  }
});

onBeforeUnmount(() => {
  clearDraftAutoSaveTimer();
  disposeSfxAudioPlayer();
  stopListening.value?.();
  resizeObserver?.disconnect();
  window.removeEventListener("keydown", handleKeydown);
  clearToastTimer();
});
</script>

<template>
  <div class="studio-shell">
    <!-- 全局 Toast 提示 -->
    <Transition name="toast-fade">
      <div v-if="toastVisible" class="toast-notification" role="status">
        <span class="toast-icon">✓</span>
        <span class="toast-text">{{ toastText }}</span>
      </div>
    </Transition>

    <main id="workspace" class="studio-main">
      <!-- 1. 一体化极简顶栏 -->
      <header class="studio-topbar">
        <div class="topbar-left">
          <div class="brand-lockup">
            <div class="brand-mark">M</div>
            <strong>表情工坊</strong>
          </div>

          <span class="topbar-divider"></span>

          <div v-if="media" class="topbar-media-pill">
            <span class="media-pill-icon">🎬</span>
            <span class="media-pill-name" :title="media.fileName">{{ media.fileName }}</span>
            <span class="media-pill-meta">{{ media.width }}×{{ media.height }} · {{ mediaDurationLabel }} · {{ mediaFpsLabel }}</span>
            <button
              type="button"
              class="media-replace-btn"
              :disabled="isBusy"
              title="更换其他视频文件"
              @click="chooseVideo"
            >
              更换视频
            </button>
          </div>
          <button
            v-else
            type="button"
            class="topbar-import-btn"
            :disabled="isBusy"
            @click="chooseVideo"
          >
            <span>＋</span> 导入视频
          </button>
        </div>

        <div class="topbar-right">
          <div class="topbar-drawer-group" role="toolbar" aria-label="素材与任务抽屉">
            <button
              type="button"
              class="topbar-tool-btn"
              :class="{ active: isDrawerOpen && drawerTab === 'templates' }"
              title="打开表情包排版模板库"
              @click="toggleDrawerTab('templates')"
            >
              <span>📑 模板</span>
              <em v-if="allTemplatesCount > 0">{{ allTemplatesCount }}</em>
            </button>
            <button
              type="button"
              class="topbar-tool-btn"
              :class="{ active: isDrawerOpen && drawerTab === 'stickers' }"
              title="打开透明贴纸素材库"
              @click="toggleDrawerTab('stickers')"
            >
              <span>🎨 贴纸</span>
              <em v-if="builtinStickers.length > 0">{{ builtinStickers.length }}</em>
            </button>
            <button
              type="button"
              class="topbar-tool-btn"
              :class="{ active: isDrawerOpen && drawerTab === 'sfx' }"
              title="打开搞笑二创音效库"
              @click="toggleDrawerTab('sfx')"
            >
              <span>🎵 音效</span>
              <em v-if="builtinSfxList.length > 0">{{ builtinSfxList.length }}</em>
            </button>
            <button
              type="button"
              class="topbar-tool-btn"
              :class="{ active: isDrawerOpen && drawerTab === 'queue', 'has-running': isQueueRunning }"
              title="查看批量导出队列"
              @click="toggleDrawerTab('queue')"
            >
              <span v-if="isQueueRunning" class="queue-pulse-dot"></span>
              <span>📋 队列</span>
              <em v-if="queueItems.length > 0">{{ pendingQueueCount > 0 ? pendingQueueCount : queueItems.length }}</em>
            </button>
            <button
              type="button"
              class="topbar-tool-btn"
              :class="{ active: isDrawerOpen && drawerTab === 'history' }"
              title="查看最近导出历史"
              @click="toggleDrawerTab('history')"
            >
              <span>🕒 历史</span>
              <em v-if="historyList.length > 0">{{ historyList.length }}</em>
            </button>
          </div>

          <button
            v-if="hasActiveDraftOrMedia"
            type="button"
            class="topbar-reset-btn"
            title="清空当前草稿并重置所有编辑参数"
            @click="resetWorkspace"
          >
            ↺ 重置
          </button>

          <button
            type="button"
            class="runtime-pill version-update-btn"
            :class="{ 'has-update': hasNewVersion }"
            :title="hasNewVersion ? `发现新版本 v${updateInfo?.latestVersion}，点击查看更新` : `${runtimeLabel} · 点击检查 GitHub Releases 更新`"
            @click="hasNewVersion ? (isUpdateModalOpen = true) : handleCheckUpdate(false)"
          >
            <span class="runtime-dot" :class="{ offline: !isDesktop, 'update-dot': hasNewVersion }"></span>
            <span>v{{ appVersion }}</span>
            <em v-if="hasNewVersion" class="update-pill-tag">新版本</em>
            <small v-else-if="isCheckingUpdate" class="update-checking-text">检查中…</small>
          </button>
        </div>
      </header>

      <div class="page-content">
        <div v-if="!isDesktop" class="notice-banner">
          <span class="notice-icon">!</span>
          <div>需要桌面端 · 运行 <code>pnpm tauri:dev</code> 后才能导入本地文件。</div>
        </div>

        <!-- 2. 主工作区：左侧沉浸式画布与时间轴 + 右侧四分栏属性检查器 -->
        <section class="workspace-grid">
          <article class="preview-panel panel-card">
            <div class="stage-header-bar">
              <div class="stage-status-chips">
                <span v-if="media && isNativeVideoSupported" class="panel-chip chip-playback">
                  {{ isPreviewPlaying ? "▶ 循环播放中" : "可播放预览" }}
                </span>
                <span v-else-if="media" class="panel-chip chip-scrub">高清抽帧预览</span>
                <span v-else class="panel-chip">等待导入视频</span>

                <span v-if="media" class="panel-chip">
                  {{ useCrop ? `✂ 裁切 ${crop.width}×${crop.height}` : `${media.width}×${media.height}` }}
                </span>
                <span v-if="currentVideoFilter !== 'none'" class="panel-chip chip-filter">
                  {{ currentFilterOption.icon }} {{ currentFilterOption.label }}
                </span>
                <span v-if="hasActiveAdjustments" class="panel-chip chip-adjust" :title="activeAdjustmentsSummary">
                  ✨ {{ activeAdjustmentsSummary }}
                </span>
              </div>

              <!-- 画布快捷图层开关 -->
              <div class="stage-quick-toggles">
                <button
                  type="button"
                  class="stage-toggle-pill"
                  :class="{ 'is-on': useCrop }"
                  title="开启/关闭画面裁切框"
                  @click="useCrop = !useCrop; if (useCrop) activeInspectorTab = 'canvas'"
                >
                  ✂ 裁切
                </button>
                <button
                  type="button"
                  class="stage-toggle-pill"
                  :class="{ 'is-on': useText }"
                  title="开启/关闭文字字幕"
                  @click="useText = !useText; if (useText) activeInspectorTab = 'text'"
                >
                  🔤 文字
                </button>
                <button
                  type="button"
                  class="stage-toggle-pill"
                  :class="{ 'is-on': useImage }"
                  title="开启/关闭贴纸图案"
                  @click="useImage = !useImage; if (useImage) activeInspectorTab = 'media'"
                >
                  🎨 贴纸
                </button>
              </div>
            </div>

            <div ref="stageRef" class="preview-stage">
              <!-- 动态 SVG 锐化卷积矩阵滤镜，供画布实时预览调用 -->
              <svg width="0" height="0" style="position: absolute; pointer-events: none" aria-hidden="true">
                <defs>
                  <filter id="studio-sharpen-filter" color-interpolation-filters="sRGB">
                    <feConvolveMatrix order="3" :kernelMatrix="sharpenKernelMatrix" preserveAlpha="true" />
                  </filter>
                </defs>
              </svg>
              <template v-if="media">
                <div
                  class="preview-art"
                  :style="{
                    left: `${viewportRect.left}px`,
                    top: `${viewportRect.top}px`,
                    width: `${viewportRect.width}px`,
                    height: `${viewportRect.height}px`,
                  }"
                >
                  <!-- 视频真实画面层 (带全局滤镜与全帧画质精修) -->
                  <div class="preview-media-container" :style="{ filter: combinedMediaFilterCss }">
                    <video
                      v-if="isNativeVideoSupported && videoAssetUrl"
                      ref="previewVideoRef"
                      class="preview-video-element"
                      :src="videoAssetUrl"
                      playsinline
                      :muted="isPreviewMuted"
                      preload="auto"
                      @loadedmetadata="handleVideoLoadedMetadata"
                      @timeupdate="handleVideoTimeUpdate"
                      @error="handleVideoError"
                    ></video>
                    <img
                      v-else-if="extractedFrameUrl"
                      class="preview-frame-img"
                      :src="extractedFrameUrl"
                      alt="当前视频帧画面"
                      draggable="false"
                    />
                    <div v-else class="preview-bg-effects">
                      <div class="preview-grid"></div>
                      <div class="preview-orb orb-a"></div>
                      <div class="preview-orb orb-b"></div>
                    </div>
                  </div>
                  <div v-if="imageAdjustments.vignette" class="preview-vignette-overlay" aria-hidden="true"></div>
                  <template v-if="useText">
                    <template v-for="layer in textLayers" :key="layer.id">
                      <div
                        v-if="layer.visible && layer.text"
                        class="preview-text interactive-drag"
                        :class="{
                          'is-dragging': isDraggingText && activeLayerId === layer.id,
                          'is-active': activeLayerId === layer.id,
                          'with-box': layer.useBox,
                          'is-italic': layer.isItalic,
                        }"
                        :style="getTextLayerStyle(layer)"
                        :title="`图层 · 点击选中并拖拽`"
                        @pointerdown="startDragText(layer, $event)"
                      >
                        <span v-if="isDraggingText && activeLayerId === layer.id" class="drag-handle-pill">
                          X: {{ layer.x }} Y: {{ layer.y }}{{ layer.rotation ? ` · ${layer.rotation}°` : '' }}
                        </span>
                        <template v-if="layer.arcRadius && layer.arcRadius !== 0">
                          <span
                            v-for="(char, charIdx) in layer.text.split('')"
                            :key="charIdx"
                            class="arc-char-span"
                            :style="getArcCharStyle(layer, charIdx, layer.text.length)"
                          >
                            {{ char }}
                          </span>
                        </template>
                        <template v-else>
                          {{ layer.text }}
                        </template>
                      </div>
                    </template>
                  </template>
                  <div
                    v-if="useImage && imagePath"
                    class="preview-sticker interactive-drag"
                    :class="{ 'is-dragging': isDraggingImage, 'is-resizing': isResizingImage }"
                    :style="{
                      left: `${imageDisplayLeft}px`,
                      top: `${imageDisplayTop}px`,
                      width: `${imageDisplayWidth}px`,
                    }"
                    title="按住鼠标拖拽位置，按住右下角手柄缩放尺寸"
                    @pointerdown="startDragImage"
                  >
                    <span v-if="isDraggingImage || isResizingImage" class="drag-handle-pill">
                      X: {{ imageX }} Y: {{ imageY }} · W: {{ imageWidth }}px
                    </span>
                    <img
                      v-if="imagePreviewUrl"
                      :src="imagePreviewUrl"
                      class="sticker-canvas-img"
                      alt="贴纸图案"
                      draggable="false"
                    />
                    <span v-else class="sticker-fallback-text">PNG</span>
                    <div
                      class="sticker-resize-handle"
                      title="按住拖拽缩放尺寸"
                      @pointerdown.stop="startResizeImage"
                    >
                      ⤡
                    </div>
                  </div>

                  <!-- 可视化矩形裁切框与九宫格遮罩层 -->
                  <div
                    v-if="useCrop"
                    class="crop-box"
                    :class="{ 'is-dragging': isDraggingCrop }"
                    :style="{
                      left: `${cropDisplayLeft}px`,
                      top: `${cropDisplayTop}px`,
                      width: `${cropDisplayWidth}px`,
                      height: `${cropDisplayHeight}px`,
                    }"
                    title="按住鼠标拖拽移动选区位置"
                    @pointerdown="startDragCrop"
                  >
                    <!-- 九宫格参考线 -->
                    <div class="crop-grid-lines" aria-hidden="true">
                      <span class="crop-line line-h-1"></span>
                      <span class="crop-line line-h-2"></span>
                      <span class="crop-line line-v-1"></span>
                      <span class="crop-line line-v-2"></span>
                    </div>

                    <!-- 8 个方向调节手柄 -->
                    <div class="crop-handle handle-nw" title="调整左上角" @pointerdown.stop="startResizeCrop('nw', $event)"></div>
                    <div class="crop-handle handle-n" title="调整顶部" @pointerdown.stop="startResizeCrop('n', $event)"></div>
                    <div class="crop-handle handle-ne" title="调整右上角" @pointerdown.stop="startResizeCrop('ne', $event)"></div>
                    <div class="crop-handle handle-e" title="调整右侧" @pointerdown.stop="startResizeCrop('e', $event)"></div>
                    <div class="crop-handle handle-se" title="调整右下角" @pointerdown.stop="startResizeCrop('se', $event)"></div>
                    <div class="crop-handle handle-s" title="调整底部" @pointerdown.stop="startResizeCrop('s', $event)"></div>
                    <div class="crop-handle handle-sw" title="调整左下角" @pointerdown.stop="startResizeCrop('sw', $event)"></div>
                    <div class="crop-handle handle-w" title="调整左侧" @pointerdown.stop="startResizeCrop('w', $event)"></div>

                    <!-- 尺寸指示标签 -->
                    <div class="crop-dimension-pill" :class="{ 'pill-inside': isCropNearTop }">
                      <span>{{ crop.width }} × {{ crop.height }}</span>
                      <small>X: {{ crop.x }} Y: {{ crop.y }}</small>
                    </div>
                  </div>
                </div>

                <!-- 真实可点击的播放控制浮层 -->
                <div
                  v-if="isNativeVideoSupported"
                  class="preview-play-control"
                  :class="{ 'is-playing': isPreviewPlaying }"
                  :title="isPreviewPlaying ? '暂停循环预览 (空格键)' : '开始循环预览所选片段 (空格键)'"
                  @click="togglePlayPreview"
                >
                  <span class="play-control-icon">{{ isPreviewPlaying ? "⏸" : "▶" }}</span>
                </div>
              </template>
              <div v-else class="preview-empty">
                <div class="empty-mark">✦</div>
                <strong>导入视频开始创作</strong>
                <span>支持拖拽画面裁切、添加多行字幕、透明贴纸与音效混流</span>
                <button
                  type="button"
                  class="empty-import-cta"
                  :disabled="isBusy"
                  @click="chooseVideo"
                >
                  ＋ 选择本地视频文件
                </button>
                <small class="empty-formats-hint">支持 MP4 · MOV · WEBM · MKV 等常见视频格式</small>
              </div>
            </div>

            <!-- 一体化播控与时间裁切栏 (合并播放按钮、精确秒数输入与时间轴滑块) -->
            <div v-if="media" class="unified-timeline-bar">
              <div class="timeline-controls-row">
                <div class="timeline-play-group">
                  <button
                    type="button"
                    class="preview-toolbar-btn"
                    :class="{ 'is-active': isPreviewPlaying }"
                    :disabled="!isNativeVideoSupported"
                    :title="isNativeVideoSupported ? '播放/暂停选定片段 (空格键)' : '当前格式仅支持抽帧预览'"
                    @click="togglePlayPreview"
                  >
                    {{ isPreviewPlaying ? "⏸ 暂停" : "▶ 播放" }}
                  </button>
                  <button
                    v-if="media.hasAudio && isNativeVideoSupported"
                    type="button"
                    class="preview-toolbar-btn btn-mute"
                    :class="{ 'is-muted': isPreviewMuted }"
                    :title="isPreviewMuted ? '点击开启原声音频试听' : '点击静音'"
                    @click="togglePreviewMute"
                  >
                    {{ isPreviewMuted ? "🔇 静音" : "🔊 原声" }}
                  </button>
                </div>

                <div class="timeline-inline-inputs">
                  <label class="inline-time-field" title="片段开始时间（秒）">
                    <span>起</span>
                    <input v-model.number="startSecs" type="number" min="0" step="0.1" />
                    <small>s</small>
                  </label>
                  <span class="timeline-sep">→</span>
                  <label class="inline-time-field" title="片段结束时间（秒）">
                    <span>止</span>
                    <input v-model.number="endSecs" type="number" min="0.1" step="0.1" :max="mediaDuration || undefined" />
                    <small>s</small>
                  </label>
                  <span class="timeline-total">/ {{ mediaDurationLabel }}</span>
                  <span class="timeline-badge">截取 {{ selectedDurationLabel }}</span>
                </div>
              </div>

              <div
                ref="timelineTrackRef"
                class="timeline-track"
                title="点击或拖动滑块调整时间范围"
                @click="onTimelineTrackClick"
              >
                <div class="timeline-ticks"></div>
                <div
                  class="timeline-selection"
                  :style="{ left: `${startPercent}%`, width: `${rangePercent}%` }"
                  title="拖拽可整体平移选区"
                  @pointerdown.stop="startDragRange"
                >
                  <div class="timeline-selection-glow"></div>
                </div>
                <div
                  class="timeline-handle handle-start"
                  :style="{ left: `${startPercent}%` }"
                  role="slider"
                  aria-label="开始时间"
                  title="拖拽调整开始时间"
                  @pointerdown.stop="startDragStartHandle"
                >
                  <span class="handle-bar"></span>
                </div>
                <div
                  class="timeline-handle handle-end"
                  :style="{ left: `${endPercent}%` }"
                  role="slider"
                  aria-label="结束时间"
                  title="拖拽调整结束时间"
                  @pointerdown.stop="startDragEndHandle"
                >
                  <span class="handle-bar"></span>
                </div>
              </div>
            </div>
          </article>

          <!-- 右侧：四分栏模块化属性检查器 -->
          <aside class="controls-panel panel-card">
            <nav class="inspector-tabs" aria-label="编辑属性分类">
              <button
                type="button"
                class="inspector-tab-btn"
                :class="{ active: activeInspectorTab === 'canvas' }"
                @click="activeInspectorTab = 'canvas'"
              >
                <span>📐 画面</span>
                <i v-if="useCrop || currentVideoFilter !== 'none' || hasActiveAdjustments" class="tab-active-dot"></i>
              </button>
              <button
                type="button"
                class="inspector-tab-btn"
                :class="{ active: activeInspectorTab === 'text' }"
                @click="activeInspectorTab = 'text'"
              >
                <span>🔤 文字</span>
                <i v-if="useText" class="tab-active-dot"></i>
              </button>
              <button
                type="button"
                class="inspector-tab-btn"
                :class="{ active: activeInspectorTab === 'media' }"
                @click="activeInspectorTab = 'media'"
              >
                <span>🎨 贴纸·音效</span>
                <i v-if="(useImage && imagePath) || bgmPath" class="tab-active-dot"></i>
              </button>
              <button
                type="button"
                class="inspector-tab-btn"
                :class="{ active: activeInspectorTab === 'export' }"
                @click="activeInspectorTab = 'export'"
              >
                <span>🚀 导出</span>
                <small class="tab-format-tag">{{ exportFormat.toUpperCase() }}</small>
              </button>
            </nav>

            <div class="inspector-body">
              <!-- ==================== Tab 1: 画面 (构图裁切 & 滤镜调色) ==================== -->
              <div v-if="activeInspectorTab === 'canvas'" class="inspector-pane">
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <label class="toggle-row">
                      <input v-model="useCrop" type="checkbox" />
                      <span class="toggle-ui"></span>
                      <strong>画面区域裁切</strong>
                    </label>
                    <span v-if="useCrop" class="card-status-pill">{{ crop.width }} × {{ crop.height }}</span>
                  </div>

                  <template v-if="useCrop">
                    <p class="inspector-hint">可在左侧画布直接拖拽九宫格选框，或选用常用比例：</p>
                    <div class="crop-ratio-grid">
                      <button type="button" class="crop-mini-btn" @click="cropSquare">1:1 方形</button>
                      <button type="button" class="crop-mini-btn" @click="crop4x3">4:3 经典</button>
                      <button type="button" class="crop-mini-btn" @click="crop16x9">16:9 横屏</button>
                      <button type="button" class="crop-mini-btn" @click="crop9x16">9:16 竖屏</button>
                      <button type="button" class="crop-mini-btn" @click="cropCenter">居中对齐</button>
                      <button type="button" class="crop-mini-btn" @click="cropReset">铺满原画</button>
                    </div>

                    <button
                      type="button"
                      class="collapsible-trigger"
                      @click="showExactCropCoords = !showExactCropCoords"
                    >
                      <span>📍 精确像素坐标 (X / Y / 宽 / 高)</span>
                      <span class="chevron">{{ showExactCropCoords ? "▾" : "▸" }}</span>
                    </button>
                    <div v-if="showExactCropCoords" class="field-grid four-up collapsible-content">
                      <label class="field"><span>X</span><input v-model.number="crop.x" type="number" min="0" step="1" /></label>
                      <label class="field"><span>Y</span><input v-model.number="crop.y" type="number" min="0" step="1" /></label>
                      <label class="field"><span>宽 W</span><input v-model.number="crop.width" type="number" min="20" step="1" /></label>
                      <label class="field"><span>高 H</span><input v-model.number="crop.height" type="number" min="20" step="1" /></label>
                    </div>
                  </template>
                  <p v-else class="inspector-empty-note">保持源视频完整构图，开启后可自由框选局部画面。</p>
                </div>

                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>全局画风与变速</strong>
                    <span class="filter-current-tag" :class="currentVideoFilter">
                      {{ currentFilterOption.icon }} {{ currentFilterOption.label }} · {{ currentFilterOption.badge }}
                    </span>
                  </div>
                  <div class="filter-pills-grid">
                    <button
                      v-for="f in VIDEO_FILTERS"
                      :key="f.key"
                      type="button"
                      class="video-filter-pill"
                      :class="{ active: currentVideoFilter === f.key, [`filter-${f.key}`]: true }"
                      :title="`${f.label} (${f.badge})`"
                      @click="setVideoFilter(f.key)"
                    >
                      <span class="filter-pill-icon">{{ f.icon }}</span>
                      <span class="filter-pill-label">{{ f.label }}</span>
                    </button>
                  </div>
                </div>

                <!-- 全帧画质与色彩精修卡片 (亮度/对比度/饱和度/锐化/模糊/色相/暗角) -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>✨ 全帧画质与色彩精修</strong>
                    <div class="adjust-header-actions">
                      <span
                        class="card-status-pill"
                        :class="{ 'is-active': hasActiveAdjustments }"
                        :title="activeAdjustmentsSummary"
                      >
                        {{ activeAdjustmentsSummary }}
                      </span>
                      <button
                        v-if="hasActiveAdjustments"
                        type="button"
                        class="mini-reset-btn"
                        title="重置全部画质与色彩参数"
                        @click="resetImageAdjustments()"
                      >
                        ↺ 重置
                      </button>
                    </div>
                  </div>

                  <p class="inspector-hint">一键套用画质增强预设，或拖动滑块逐项微调（双击滑块可单项归零）：</p>
                  <div class="adjust-preset-row">
                    <button
                      v-for="preset in ADJUSTMENT_PRESETS"
                      :key="preset.id"
                      type="button"
                      class="adjust-preset-pill"
                      :title="`一键应用：${preset.label}`"
                      @click="applyAdjustmentPreset(preset)"
                    >
                      <span>{{ preset.icon }}</span>
                      <span>{{ preset.label }}</span>
                    </button>
                  </div>

                  <div class="adjust-sliders-grid">
                    <!-- 亮度 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>☀️ 亮度</span>
                        <em :class="{ 'is-modified': imageAdjustments.brightness !== 0 }">
                          {{ imageAdjustments.brightness > 0 ? `+${imageAdjustments.brightness}` : imageAdjustments.brightness }}
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.brightness"
                        type="range"
                        min="-100"
                        max="100"
                        step="1"
                        class="effect-range-slider"
                        title="双击归零"
                        @dblclick="imageAdjustments.brightness = 0"
                      />
                    </div>

                    <!-- 对比度 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>◐ 对比度</span>
                        <em :class="{ 'is-modified': imageAdjustments.contrast !== 0 }">
                          {{ imageAdjustments.contrast > 0 ? `+${imageAdjustments.contrast}` : imageAdjustments.contrast }}
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.contrast"
                        type="range"
                        min="-100"
                        max="100"
                        step="1"
                        class="effect-range-slider"
                        title="双击归零"
                        @dblclick="imageAdjustments.contrast = 0"
                      />
                    </div>

                    <!-- 饱和度 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>🎨 饱和度</span>
                        <em :class="{ 'is-modified': imageAdjustments.saturation !== 0 }">
                          {{ imageAdjustments.saturation > 0 ? `+${imageAdjustments.saturation}` : imageAdjustments.saturation }}
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.saturation"
                        type="range"
                        min="-100"
                        max="100"
                        step="1"
                        class="effect-range-slider"
                        title="双击归零"
                        @dblclick="imageAdjustments.saturation = 0"
                      />
                    </div>

                    <!-- 画面锐化 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>💎 画面锐化</span>
                        <em :class="{ 'is-modified': imageAdjustments.sharpen > 0 }">
                          {{ imageAdjustments.sharpen }}%
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.sharpen"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        class="effect-range-slider"
                        title="双击归零 (FFmpeg unsharp 5×5 矩阵锐化)"
                        @dblclick="imageAdjustments.sharpen = 0"
                      />
                    </div>

                    <!-- 高斯模糊 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>🌫️ 高斯模糊</span>
                        <em :class="{ 'is-modified': imageAdjustments.blur > 0 }">
                          {{ imageAdjustments.blur }}%
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.blur"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        class="effect-range-slider"
                        title="双击归零 (FFmpeg gblur 柔焦模糊)"
                        @dblclick="imageAdjustments.blur = 0"
                      />
                    </div>

                    <!-- 色相偏移 -->
                    <div class="adjust-slider-item">
                      <div class="adjust-slider-label">
                        <span>🌈 色相偏移</span>
                        <em :class="{ 'is-modified': imageAdjustments.hue !== 0 }">
                          {{ imageAdjustments.hue > 0 ? `+${imageAdjustments.hue}°` : `${imageAdjustments.hue}°` }}
                        </em>
                      </div>
                      <input
                        v-model.number="imageAdjustments.hue"
                        type="range"
                        min="-180"
                        max="180"
                        step="5"
                        class="effect-range-slider"
                        title="双击归零 (FFmpeg hue 色相旋转)"
                        @dblclick="imageAdjustments.hue = 0"
                      />
                    </div>
                  </div>

                  <!-- 电影感暗角开关 -->
                  <div class="vignette-toggle-bar">
                    <label class="mini-toggle-row">
                      <input v-model="imageAdjustments.vignette" type="checkbox" />
                      <span class="toggle-ui mini-ui"></span>
                      <span>🎬 电影感光学暗角 (Vignette 四周柔化聚光)</span>
                    </label>
                  </div>
                </div>
              </div>

              <!-- ==================== Tab 2: 文字 (多图层字幕 & 模板排版) ==================== -->
              <div v-else-if="activeInspectorTab === 'text'" class="inspector-pane">
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <label class="toggle-row">
                      <input v-model="useText" type="checkbox" />
                      <span class="toggle-ui"></span>
                      <strong>文字字幕叠加</strong>
                    </label>
                    <div class="template-quick-actions">
                      <button type="button" class="template-link-btn" title="浏览表情包排版模板库" @click="openTemplatesDrawer">
                        📑 模板库
                      </button>
                      <button type="button" class="template-link-btn" title="将当前文字样式存为模板" @click="openSaveTemplateModal">
                        ＋ 存为模板
                      </button>
                    </div>
                  </div>

                  <p v-if="!useText" class="inspector-empty-note" style="margin-bottom: 10px">
                    💡 输入或修改下方台词将自动开启画布字幕，也可点击右上角「模板库」一键套用经典字幕。
                  </p>

                  <div class="text-editor-stack">
                    <!-- 多图层切换栏 -->
                    <div class="layer-tabs-bar">
                      <div class="layer-tabs-list">
                        <button
                          v-for="(layer, index) in textLayers"
                          :key="layer.id"
                          type="button"
                          class="layer-tab-btn"
                          :class="{ 'is-active': activeLayerId === layer.id, 'is-hidden': !layer.visible }"
                          @click="activeLayerId = layer.id; useText = true"
                        >
                          <span class="tab-tag">T{{ index + 1 }}</span>
                          <span class="tab-snippet">{{ layer.text || '未命名' }}</span>
                          <span
                            class="layer-action-icon"
                            role="button"
                            :title="layer.visible ? '隐藏此图层' : '显示此图层'"
                            @click.stop="toggleLayerVisibility(layer)"
                          >
                            {{ layer.visible ? '👁' : '🚫' }}
                          </span>
                          <span
                            v-if="textLayers.length > 1"
                            class="layer-action-icon del-icon"
                            role="button"
                            title="删除图层"
                            @click.stop="removeTextLayer(layer.id)"
                          >
                            ×
                          </span>
                        </button>
                      </div>
                      <button
                        v-if="textLayers.length < 4"
                        type="button"
                        class="add-layer-btn"
                        title="添加文字图层（最多 4 个）"
                        @click="addTextLayer"
                      >
                        ＋ 图层
                      </button>
                    </div>

                    <!-- 台词内容输入 -->
                    <label class="field">
                      <span>台词内容（可在画布直接拖拽位置）</span>
                      <input v-model="text" type="text" maxlength="80" placeholder="输入表情包台词…" @focus="useText = true" />
                    </label>

                    <!-- 核心外观：字号、文字色、描边宽、描边色 -->
                    <div class="field-grid four-up">
                      <label class="field"><span>字号</span><input v-model.number="textSize" type="number" min="8" max="512" step="1" /></label>
                      <label class="field color-field"><span>文字色</span><input v-model="textColor" type="color" /></label>
                      <label class="field"><span>描边宽</span><input v-model.number="textStrokeWidth" type="number" min="0" max="24" step="1" /></label>
                      <label class="field color-field"><span>描边色</span><input v-model="textStrokeColor" type="color" /></label>
                    </div>

                    <!-- 字幕背景底框 -->
                    <div class="box-style-bar">
                      <label class="mini-toggle-row">
                        <input v-model="textUseBox" type="checkbox" />
                        <span class="toggle-ui mini-ui"></span>
                        <span>字幕背景底框</span>
                      </label>
                      <template v-if="textUseBox">
                        <input v-model="textBoxColor" type="color" class="inline-color-input" title="底框颜色" />
                        <input v-model.number="textBoxOpacity" type="range" min="0.1" max="1.0" step="0.05" class="opacity-slider" title="底框不透明度" />
                        <span class="opacity-value">{{ Math.round(textBoxOpacity * 100) }}%</span>
                      </template>
                    </div>

                    <!-- 折叠面板 1：高级变形与立体阴影 -->
                    <button
                      type="button"
                      class="collapsible-trigger"
                      :class="{ 'has-active': hasAdvancedTextActive }"
                      @click="showAdvancedText = !showAdvancedText"
                    >
                      <span>✨ 高级变形与阴影 (旋转 / 弧形 / 斜体 / 阴影)</span>
                      <span class="trigger-right">
                        <em v-if="hasAdvancedTextActive" class="active-tag">已启用</em>
                        <span class="chevron">{{ showAdvancedText ? "▾" : "▸" }}</span>
                      </span>
                    </button>

                    <div v-if="showAdvancedText" class="advanced-effects-panel">
                      <div class="effect-control-row">
                        <div class="effect-label-row">
                          <span class="effect-title">自由旋转</span>
                          <span class="effect-value">{{ textRotation }}°</span>
                        </div>
                        <div class="rotation-slider-bar">
                          <input
                            v-model.number="textRotation"
                            type="range"
                            min="-180"
                            max="180"
                            step="1"
                            class="effect-range-slider"
                          />
                          <div class="rotation-preset-pills">
                            <button type="button" class="rot-pill" :class="{ active: textRotation === 0 }" @click="setRotationPreset(0)">0°</button>
                            <button type="button" class="rot-pill" :class="{ active: textRotation === -45 }" @click="setRotationPreset(-45)">-45°</button>
                            <button type="button" class="rot-pill" :class="{ active: textRotation === -15 }" @click="setRotationPreset(-15)">-15°</button>
                            <button type="button" class="rot-pill" :class="{ active: textRotation === 15 }" @click="setRotationPreset(15)">+15°</button>
                            <button type="button" class="rot-pill" :class="{ active: textRotation === 45 }" @click="setRotationPreset(45)">+45°</button>
                            <button type="button" class="rot-pill" :class="{ active: textRotation === 90 }" @click="setRotationPreset(90)">90°</button>
                          </div>
                        </div>
                      </div>

                      <div class="advanced-style-grid">
                        <div class="effect-control-col">
                          <div class="effect-label-row">
                            <span class="effect-title">弧形弯曲</span>
                            <span class="effect-value">
                              {{ textArcRadius === 0 ? "平直" : textArcRadius > 0 ? `上拱 ${textArcRadius}` : `下凹 ${textArcRadius}` }}
                            </span>
                          </div>
                          <div class="arc-slider-wrap">
                            <input
                              v-model.number="textArcRadius"
                              type="range"
                              min="-100"
                              max="100"
                              step="5"
                              class="effect-range-slider"
                              title="双击归零"
                              @dblclick="textArcRadius = 0"
                            />
                            <button v-if="textArcRadius !== 0" type="button" class="mini-reset-btn" @click="textArcRadius = 0">重置</button>
                          </div>
                        </div>

                        <div class="effect-control-col">
                          <div class="effect-label-row">
                            <span class="effect-title">斜体与阴影</span>
                          </div>
                          <div class="style-toggle-buttons">
                            <button
                              type="button"
                              class="italic-toggle-btn"
                              :class="{ 'is-active': textIsItalic }"
                              @click="textIsItalic = !textIsItalic"
                            >
                              <span class="italic-glyph">𝐼</span> 斜体
                            </button>
                            <div class="shadow-controls-inline">
                              <label class="field color-field shadow-color-field" title="阴影颜色">
                                <input v-model="textShadowColor" type="color" />
                              </label>
                              <label class="shadow-offset-label" title="阴影偏移距离">
                                <input
                                  v-model.number="textShadowOffset"
                                  type="number"
                                  min="0"
                                  max="40"
                                  step="1"
                                  class="shadow-offset-input"
                                  placeholder="0"
                                />
                                <small>px</small>
                              </label>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <!-- 折叠面板 2：精确坐标 -->
                    <button
                      type="button"
                      class="collapsible-trigger"
                      @click="showExactTextCoords = !showExactTextCoords"
                    >
                      <span>📍 精确位置坐标 (X: {{ textX }}, Y: {{ textY }})</span>
                      <span class="chevron">{{ showExactTextCoords ? "▾" : "▸" }}</span>
                    </button>
                    <div v-if="showExactTextCoords" class="field-grid two-up collapsible-content">
                      <label class="field"><span>横坐标 X</span><input v-model.number="textX" type="number" min="0" step="1" /></label>
                      <label class="field"><span>纵坐标 Y</span><input v-model.number="textY" type="number" min="0" step="1" /></label>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ==================== Tab 3: 贴纸与音效 (素材叠加) ==================== -->
              <div v-else-if="activeInspectorTab === 'media'" class="inspector-pane">
                <!-- 贴纸卡片 -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <label class="toggle-row">
                      <input v-model="useImage" type="checkbox" />
                      <span class="toggle-ui"></span>
                      <strong>透明表情贴纸</strong>
                    </label>
                    <div class="sticker-header-actions">
                      <button class="inline-button sticker-lib-btn" type="button" @click="openStickersDrawer">🎨 全部贴纸</button>
                      <button class="inline-button" type="button" @click="chooseImage">{{ imagePath ? "换 PNG" : "本地 PNG" }}</button>
                    </div>
                  </div>

                  <div v-if="useImage && imagePath" class="sticker-editor-stack">
                    <div class="selected-file sticker-selected-chip">
                      <img v-if="imagePreviewUrl" :src="imagePreviewUrl" class="sticker-chip-icon" alt="贴纸" />
                      <span v-else class="sticker-chip-badge">PNG</span>
                      <strong class="sticker-chip-filename">{{ imagePath.split(/[\\/]/).pop() }}</strong>
                      <button type="button" aria-label="移除贴图" @click="clearImage">×</button>
                    </div>

                    <div class="sticker-scale-presets-bar">
                      <span class="scale-preset-label">尺寸 ({{ imageWidth }}px)</span>
                      <div class="scale-preset-buttons">
                        <button type="button" class="scale-preset-btn" @click="scaleImageTo(0.6)">60%</button>
                        <button type="button" class="scale-preset-btn" @click="scaleImageTo(1.0)">100%</button>
                        <button type="button" class="scale-preset-btn" @click="scaleImageTo(1.5)">150%</button>
                      </div>
                    </div>

                    <button
                      type="button"
                      class="collapsible-trigger"
                      @click="showExactStickerCoords = !showExactStickerCoords"
                    >
                      <span>📍 精确位置与宽度 (X: {{ imageX }}, Y: {{ imageY }})</span>
                      <span class="chevron">{{ showExactStickerCoords ? "▾" : "▸" }}</span>
                    </button>
                    <div v-if="showExactStickerCoords" class="field-grid three-up collapsible-content">
                      <label class="field"><span>X</span><input v-model.number="imageX" type="number" min="0" step="1" /></label>
                      <label class="field"><span>Y</span><input v-model.number="imageY" type="number" min="0" step="1" /></label>
                      <label class="field"><span>宽 W</span><input v-model.number="imageWidth" type="number" min="20" max="3840" step="1" /></label>
                    </div>
                  </div>
                  <p v-else class="inspector-empty-note">点击下方热门贴纸即可直接叠加到画面中央，或导入本地透明 PNG：</p>

                  <!-- 内嵌贴纸快捷点选网格 -->
                  <div v-if="builtinStickers.length > 0" class="inline-sticker-picker">
                    <button
                      v-for="st in builtinStickers.slice(0, 8)"
                      :key="st.id"
                      type="button"
                      class="inline-sticker-item"
                      :class="{ active: useImage && imagePath === st.path }"
                      :title="`点击叠加「${st.name}」`"
                      @click="applySticker(st)"
                    >
                      <img :src="st.dataUrl" :alt="st.name" />
                      <span>{{ st.name }}</span>
                    </button>
                  </div>
                </div>

                <!-- 声音与音效混流卡片 -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>🎵 配乐与音效混流</strong>
                    <button
                      v-if="exportFormat !== 'mp4'"
                      type="button"
                      class="mp4-switch-pill"
                      title="声音需要 MP4 短视频格式承载，点击一键切换"
                      @click="setExportFormat('mp4')"
                    >
                      切换为 MP4 启用声音 ↗
                    </button>
                    <span v-else class="card-status-pill mp4-pill">MP4 声画同步</span>
                  </div>

                  <div class="audio-mixing-panel">
                    <div class="audio-switch-row">
                      <label class="audio-switch-label">
                        <input type="checkbox" v-model="includeAudio" class="audio-switch-checkbox" />
                        <span class="audio-switch-text">
                          <span class="audio-switch-title">🔊 保留原视频声音</span>
                        </span>
                      </label>
                      <span v-if="includeAudio" class="audio-vol-badge">{{ origAudioVolume }}%</span>
                    </div>

                    <div v-if="includeAudio" class="audio-slider-row">
                      <span class="audio-slider-label">原声音量</span>
                      <input
                        type="range"
                        v-model.number="origAudioVolume"
                        min="0"
                        max="200"
                        step="5"
                        class="audio-slider"
                      />
                    </div>

                    <div class="bgm-control-section">
                      <div class="bgm-header-row">
                        <span class="bgm-section-title">叠加搞笑音效 / BGM</span>
                        <div class="bgm-action-btns">
                          <button type="button" class="bgm-lib-btn" @click="openSfxDrawer">🎵 音效库</button>
                          <button type="button" class="bgm-pick-btn" @click="handlePickAudio">本地音频…</button>
                        </div>
                      </div>

                      <div v-if="bgmPath" class="bgm-active-card">
                        <div class="bgm-active-info">
                          <button
                            type="button"
                            class="bgm-play-btn"
                            :title="isPlayingActiveBgm ? '暂停试听' : '试听当前音效'"
                            @click="togglePlayActiveBgm"
                          >
                            {{ isPlayingActiveBgm ? '⏸' : '▶' }}
                          </button>
                          <div class="bgm-active-meta">
                            <span class="bgm-active-name" :title="bgmName">{{ bgmName }}</span>
                            <span v-if="bgmDuration > 0" class="bgm-active-dur">{{ bgmDuration }}s</span>
                          </div>
                        </div>
                        <button type="button" class="bgm-remove-btn" title="清除已选音效" @click="clearBgm">✕</button>
                      </div>

                      <div v-if="bgmPath" class="audio-slider-row">
                        <span class="audio-slider-label">音效音量</span>
                        <input
                          type="range"
                          v-model.number="bgmVolume"
                          min="0"
                          max="200"
                          step="5"
                          class="audio-slider"
                        />
                        <span class="audio-vol-badge">{{ bgmVolume }}%</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- ==================== Tab 4: 导出 (格式、预设、路径 & 硬件加速) ==================== -->
              <div v-else-if="activeInspectorTab === 'export'" class="inspector-pane">
                <!-- 输出格式 -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>导出格式</strong>
                    <span class="format-hint">{{ exportFormat === 'mp4' ? '有声短视频' : exportFormat === 'avif' ? '超高压缩比' : exportFormat === 'webp' ? '高清小体积' : '全平台通用' }}</span>
                  </div>
                  <div class="format-pills">
                    <button
                      type="button"
                      class="format-pill"
                      :class="{ active: exportFormat === 'gif' }"
                      @click="setExportFormat('gif')"
                    >
                      <span class="format-pill-name">GIF</span>
                      <span class="format-pill-sub">经典通用</span>
                    </button>
                    <button
                      type="button"
                      class="format-pill"
                      :class="{ active: exportFormat === 'webp' }"
                      @click="setExportFormat('webp')"
                    >
                      <span class="format-pill-name">WebP</span>
                      <span class="format-pill-badge">小体积</span>
                    </button>
                    <button
                      type="button"
                      class="format-pill pill-avif"
                      :class="{ active: exportFormat === 'avif' }"
                      @click="setExportFormat('avif')"
                    >
                      <span class="format-pill-name">AVIF</span>
                      <span class="format-pill-badge badge-avif">超压缩</span>
                    </button>
                    <button
                      type="button"
                      class="format-pill pill-mp4"
                      :class="{ active: exportFormat === 'mp4' }"
                      @click="setExportFormat('mp4')"
                    >
                      <span class="format-pill-name">MP4</span>
                      <span class="format-pill-badge badge-mp4">带原声</span>
                    </button>
                  </div>
                </div>

                <!-- 尺寸与帧率预设 -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>尺寸与帧率预设</strong>
                    <span class="preset-tag-info">{{ currentPresetInfo.name }} · {{ currentPresetInfo.badge }}</span>
                  </div>
                  <div class="preset-pills">
                    <button
                      v-for="p in PRESETS"
                      :key="p.id"
                      type="button"
                      class="preset-pill"
                      :class="{ active: selectedPresetId === p.id }"
                      :title="p.description"
                      @click="applyPreset(p)"
                    >
                      <span class="preset-name">{{ p.name }}</span>
                      <span class="preset-badge">{{ p.badge }}</span>
                    </button>
                    <button
                      type="button"
                      class="preset-pill"
                      :class="{ active: selectedPresetId === 'custom' }"
                      title="手动调整输出参数"
                      @click="selectedPresetId = 'custom'"
                    >
                      <span class="preset-name">自定义</span>
                      <span class="preset-badge">自定</span>
                    </button>
                  </div>
                  <div class="field-grid two-up">
                    <label class="field">
                      <span>输出宽度 · px</span>
                      <input v-model.number="outputWidth" type="number" min="32" max="1920" step="1" @input="onManualParameterChange" />
                    </label>
                    <label class="field">
                      <span>帧率 · FPS</span>
                      <input v-model.number="fps" type="number" min="1" max="60" step="1" @input="onManualParameterChange" />
                    </label>
                  </div>
                </div>

                <!-- 保存位置与硬件加速 -->
                <div class="inspector-card">
                  <div class="inspector-card-header">
                    <strong>保存路径与编码引擎</strong>
                    <small class="inspector-sub-hint">同名自动顺延序号</small>
                  </div>
                  <div class="output-path-row">
                    <input
                      v-model="outputPath"
                      type="text"
                      :placeholder="`${exportFormat.toUpperCase()} 输出保存路径`"
                    />
                    <button type="button" aria-label="选择输出路径" title="浏览保存位置" @click="chooseOutput">…</button>
                  </div>

                  <div class="hw-accel-row" :class="{ 'is-disabled': hwAccelPolicy === 'disabled' }">
                    <div class="hw-accel-info">
                      <span class="hw-accel-icon" :class="{ 'is-active': hwAccelPolicy === 'auto' && hwAccelInfo?.supported }">
                        {{ hwAccelPolicy === 'auto' && hwAccelInfo?.supported ? '⚡' : '⚙' }}
                      </span>
                      <div class="hw-accel-text">
                        <span class="hw-accel-title">
                          {{ hwAccelPolicy === 'auto' && hwAccelInfo?.supported ? `GPU 加速 · ${hwAccelInfo.engine}` : 'CPU 软件编码' }}
                        </span>
                        <small class="hw-accel-desc">
                          {{ hwAccelPolicy === 'auto' && hwAccelInfo?.supported ? hwAccelInfo.description : '纯软件逐帧运算，兼容性高' }}
                        </small>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="hw-toggle-btn"
                      :class="{ 'is-on': hwAccelPolicy === 'auto' }"
                      @click="hwAccelPolicy = hwAccelPolicy === 'auto' ? 'disabled' : 'auto'"
                    >
                      {{ hwAccelPolicy === 'auto' ? 'ON' : 'OFF' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </section>

        <!-- 3. 底部导出状态与主操作栏 -->
        <section class="export-bar panel-card">
          <div class="export-status">
            <div class="status-icon" :class="`status-${status}`">
              <span>{{ status === "completed" ? "✓" : status === "failed" ? "!" : "✦" }}</span>
            </div>
            <div>
              <strong>{{ statusLabel }}</strong>
              <span>{{ errorMessage || statusMessage }}</span>
            </div>
          </div>

          <div class="progress-wrap" :class="{ hidden: !isBusy && status !== 'completed' }">
            <div class="progress-track"><span :style="{ width: `${progress}%` }"></span></div>
            <small>{{ Math.round(progress) }}%</small>
          </div>

          <div class="export-actions">
            <!-- 当前输出规格摘要标签（不论处于哪个 Tab 都一目了然） -->
            <span v-if="status === 'completed'" class="output-size">{{ formatBytes(outputBytes) }}</span>
            <button
              v-if="media"
              type="button"
              class="preset-summary-badge clickable-spec-badge"
              title="点击前往「导出」设置修改格式与分辨率"
              @click="activeInspectorTab = 'export'"
            >
              {{ exportFormat.toUpperCase() }} · {{ outputWidth }}px · {{ fps }}FPS
            </button>
            <span v-if="hwAccelPolicy === 'auto' && hwAccelInfo?.supported" class="hw-accel-badge" title="已启用 GPU 硬件加速">
              ⚡ {{ hwAccelInfo.engine }}
            </span>

            <template v-if="status === 'completed' && outputPath">
              <button
                class="secondary-action"
                type="button"
                title="在访达/资源管理器中显示此文件"
                @click="revealExportFile(outputPath)"
              >
                访达定位 ↗
              </button>
              <button
                class="secondary-action"
                type="button"
                title="复制文件到剪贴板，支持直接在微信等软件粘贴"
                @click="copyExportFile(outputPath)"
              >
                复制文件 📋
              </button>
            </template>

            <button
              class="secondary-action queue-add-btn"
              type="button"
              :disabled="!canRender || !isDesktop"
              title="将当前片段与排版加入批量导出队列"
              @click="addToQueue"
            >
              ＋ 加入队列
            </button>
            <button v-if="isBusy" class="secondary-action danger" type="button" @click="stopRender">取消</button>
            <button v-else class="primary-action" type="button" :disabled="!canRender || !isDesktop" @click="startRender">
              {{ status === "completed" ? "再次导出" : `导出 ${exportFormat.toUpperCase()}` }} <span>↗</span>
            </button>
          </div>
        </section>
      </div>

      <!-- 底部滑出式抽屉（导出历史与排版模板） -->
      <Transition name="drawer-slide">
        <div v-if="isDrawerOpen" class="history-drawer-backdrop" @click="isDrawerOpen = false">
          <div class="history-drawer-panel" @click.stop>
            <div class="drawer-header">
              <div class="drawer-header-left">
                <div class="drawer-tabs">
                  <button
                    type="button"
                    class="drawer-tab"
                    :class="{ active: drawerTab === 'history' }"
                    @click="drawerTab = 'history'"
                  >
                    <span>🕒 导出历史</span>
                    <span class="drawer-count-chip">{{ historyList.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="drawer-tab"
                    :class="{ active: drawerTab === 'templates' }"
                    @click="drawerTab = 'templates'"
                  >
                    <span>📑 表情包模板</span>
                    <span class="drawer-count-chip">{{ allTemplatesList.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="drawer-tab"
                    :class="{ active: drawerTab === 'stickers' }"
                    @click="drawerTab = 'stickers'"
                  >
                    <span>🎨 贴纸素材</span>
                    <span class="drawer-count-chip">{{ builtinStickers.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="drawer-tab"
                    :class="{ active: drawerTab === 'sfx' }"
                    @click="drawerTab = 'sfx'"
                  >
                    <span>🎵 音效库</span>
                    <span class="drawer-count-chip">{{ builtinSfxList.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="drawer-tab"
                    :class="{ active: drawerTab === 'queue' }"
                    @click="drawerTab = 'queue'"
                  >
                    <span v-if="isQueueRunning" class="queue-tab-indicator"></span>
                    <span>📋 导出队列</span>
                    <span class="drawer-count-chip" :class="{ 'chip-active': isQueueRunning }">{{ queueItems.length }}</span>
                  </button>
                </div>
              </div>
              <div class="drawer-header-right">
                <template v-if="drawerTab === 'history'">
                  <button
                    v-if="historyList.length > 0"
                    type="button"
                    class="drawer-clear-btn"
                    @click="clearAllHistory"
                  >
                    清空历史
                  </button>
                </template>
                <template v-else-if="drawerTab === 'templates'">
                  <button
                    type="button"
                    class="drawer-add-template-btn"
                    title="将当前工作区文字排版保存为新模板"
                    @click="openSaveTemplateModal"
                  >
                    ＋ 存为我的模板
                  </button>
                </template>
                <template v-else-if="drawerTab === 'stickers'">
                  <span class="drawer-stickers-tip">透明免抠图 · 点击一键置入画布</span>
                </template>
                <template v-else-if="drawerTab === 'sfx'">
                  <span class="drawer-stickers-tip">免版权搞笑二创音效 · 即选即用</span>
                </template>
                <template v-else-if="drawerTab === 'queue'">
                  <button
                    v-if="!isQueueRunning && hasPendingQueueItems"
                    type="button"
                    class="drawer-queue-start-btn"
                    title="依序串行转码所有排队任务"
                    @click="startBatchQueue"
                  >
                    ▶ 开始批量导出 ({{ pendingQueueCount }})
                  </button>
                  <button
                    v-else-if="isQueueRunning"
                    type="button"
                    class="drawer-queue-pause-btn"
                    title="暂停队列转码"
                    @click="pauseBatchQueue"
                  >
                    ⏸ 暂停队列
                  </button>
                  <button
                    v-if="completedQueueCount > 0"
                    type="button"
                    class="drawer-clear-btn"
                    @click="clearCompletedQueue"
                  >
                    清空已完成
                  </button>
                  <button
                    v-if="queueItems.length > 0"
                    type="button"
                    class="drawer-clear-btn danger-hover"
                    @click="clearAllQueue"
                  >
                    清空全部
                  </button>
                </template>
                <button
                  type="button"
                  class="drawer-close-btn"
                  aria-label="关闭抽屉"
                  @click="isDrawerOpen = false"
                >
                  ✕
                </button>
              </div>
            </div>

            <!-- Tab 1: 历史记录卡片横轴 -->
            <div v-if="drawerTab === 'history'" class="drawer-tab-content">
              <div v-if="historyList.length > 0" class="drawer-cards-strip">
                <div
                  v-for="item in historyList"
                  :key="item.id"
                  class="history-card"
                >
                  <div class="history-card-thumb">
                    <video
                      v-if="item.previewUrl && item.fileName.toLowerCase().endsWith('.mp4')"
                      :src="item.previewUrl"
                      autoplay
                      loop
                      muted
                      playsinline
                      class="history-thumb-video"
                    ></video>
                    <img v-else-if="item.previewUrl" :src="item.previewUrl" :alt="item.fileName" />
                    <div v-else class="card-thumb-fallback">
                      <span>{{ item.fileName.toLowerCase().endsWith('.mp4') ? 'MP4' : item.fileName.toLowerCase().endsWith('.avif') ? 'AVIF' : item.fileName.toLowerCase().endsWith('.webp') ? 'WEBP' : 'GIF' }}</span>
                    </div>
                    <span class="history-card-size-pill">{{ formatBytes(item.outputBytes) }}</span>
                  </div>

                  <div class="history-card-body">
                    <div class="history-card-title-row">
                      <strong class="history-card-filename" :title="item.fileName">{{ item.fileName }}</strong>
                      <span
                        class="history-format-badge"
                        :class="item.fileName.toLowerCase().endsWith('.mp4') ? 'badge-mp4' : item.fileName.toLowerCase().endsWith('.avif') ? 'badge-avif' : item.fileName.toLowerCase().endsWith('.webp') ? 'badge-webp' : 'badge-gif'"
                      >
                        {{ item.fileName.toLowerCase().endsWith('.mp4') ? 'MP4' : item.fileName.toLowerCase().endsWith('.avif') ? 'AVIF' : item.fileName.toLowerCase().endsWith('.webp') ? 'WEBP' : 'GIF' }}
                      </span>
                      <small class="history-card-time">{{ formatRelativeTime(item.timestamp) }}</small>
                    </div>
                    <div class="history-card-desc">
                      <span>{{ item.plan.outputWidth }}px · {{ item.plan.fps }} FPS</span>
                      <span v-if="item.plan.quality">· {{ item.plan.quality }}</span>
                    </div>
                    <div class="history-card-actions">
                      <button
                        type="button"
                        class="history-btn primary-subtle"
                        title="在访达/资源管理器中定位"
                        @click="revealExportFile(item.filePath)"
                      >
                        访达定位
                      </button>
                      <button
                        type="button"
                        class="history-btn"
                        title="复制文件到剪贴板"
                        @click="copyExportFile(item.filePath)"
                      >
                        复制
                      </button>
                      <button
                        type="button"
                        class="history-btn"
                        title="载入此条历史制作参数"
                        @click="loadHistoryPlan(item)"
                      >
                        载入参数
                      </button>
                      <button
                        type="button"
                        class="history-btn delete-btn"
                        title="从历史记录删除"
                        @click="removeHistoryItem(item.id)"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <div v-else class="drawer-empty-state">
                <div class="empty-icon">✦</div>
                <strong>暂无导出历史</strong>
                <span>在此完成的动图将保存在这里，支持一键定位、复制与参数回溯。</span>
              </div>
            </div>

            <!-- Tab 2: 表情包排版模板列表 -->
            <div v-else-if="drawerTab === 'templates'" class="drawer-tab-content">
              <div class="drawer-cards-strip templates-strip">
                <div
                  v-for="tpl in allTemplatesList"
                  :key="tpl.id"
                  class="template-card"
                  :class="{ 'is-custom': tpl.category === 'custom' }"
                >
                  <div class="template-card-preview">
                    <div
                      class="template-preview-badge-pill"
                      :style="{
                        color: tpl.textStyle.color,
                        background: tpl.textStyle.useBox
                          ? `${tpl.textStyle.boxColor}aa`
                          : 'rgba(0,0,0,0.6)',
                        border: tpl.textStyle.strokeWidth > 0
                          ? `1px solid ${tpl.textStyle.strokeColor}`
                          : '1px solid rgba(255,255,255,0.15)',
                      }"
                    >
                      <span class="preview-mini-quote">“</span>
                      <span>{{ tpl.textStyle.defaultText || '示例排版' }}</span>
                      <span class="preview-mini-quote">”</span>
                    </div>
                  </div>

                  <div class="template-card-body">
                    <div class="template-card-title-row">
                      <strong class="template-card-name">{{ tpl.name }}</strong>
                      <span
                        class="template-badge"
                        :class="tpl.category === 'custom' ? 'badge-custom' : 'badge-builtin'"
                      >
                        {{ tpl.badge }}
                      </span>
                    </div>
                    <p class="template-card-desc">{{ tpl.description }}</p>
                    <div class="template-card-actions">
                      <button
                        type="button"
                        class="template-apply-btn"
                        title="将此排版样式一键套用至当前画面"
                        @click="applyTemplate(tpl)"
                      >
                        套用模板 ✦
                      </button>
                      <button
                        v-if="tpl.category === 'custom'"
                        type="button"
                        class="template-delete-btn"
                        title="删除该自定义模板"
                        @click.stop="handleDeleteTemplate(tpl.id)"
                      >
                        🗑
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Tab 3: 透明表情贴纸素材库 -->
            <div v-else-if="drawerTab === 'stickers'" class="drawer-tab-content stickers-tab-content">
              <div class="stickers-filter-bar">
                <div class="stickers-category-pills">
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedStickerCategory === 'all' }"
                    @click="selectedStickerCategory = 'all'"
                  >
                    全部 ({{ builtinStickers.length }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedStickerCategory === 'classic' }"
                    @click="selectedStickerCategory = 'classic'"
                  >
                    经典名梗 ({{ classicStickersCount }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedStickerCategory === 'emotion' }"
                    @click="selectedStickerCategory = 'emotion'"
                  >
                    情绪表态 ({{ emotionStickersCount }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedStickerCategory === 'bubble' }"
                    @click="selectedStickerCategory = 'bubble'"
                  >
                    对话气泡 ({{ bubbleStickersCount }})
                  </button>
                </div>
              </div>

              <div class="drawer-cards-strip stickers-strip">
                <div
                  v-for="stk in filteredStickers"
                  :key="stk.id"
                  class="sticker-card"
                  :class="{ 'is-active-sticker': useImage && imagePath === stk.path }"
                  title="点击将贴纸一键置入画面中央"
                  @click="applySticker(stk)"
                >
                  <div class="sticker-card-thumb-wrap checker-bg">
                    <img :src="stk.dataUrl" :alt="stk.name" class="sticker-card-img" draggable="false" />
                  </div>
                  <div class="sticker-card-meta">
                    <strong class="sticker-card-name">{{ stk.name }}</strong>
                    <span class="sticker-card-cat">{{ getCategoryLabel(stk.category) }}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Tab 4: 导出任务队列 -->
            <div v-else-if="drawerTab === 'queue'" class="drawer-tab-content queue-tab-content">
              <div v-if="queueItems.length > 0" class="queue-summary-bar">
                <div class="queue-summary-stats">
                  <span>总计 <strong>{{ queueItems.length }}</strong> 个任务</span>
                  <span class="stat-pending">⏳ 待处理 {{ pendingQueueCount }}</span>
                  <span v-if="renderingQueueCount > 0" class="stat-rendering">⚙️ 转码中 {{ renderingQueueCount }}</span>
                  <span class="stat-completed">✓ 已完成 {{ completedQueueCount }}</span>
                  <span v-if="failedQueueCount > 0" class="stat-failed">✗ 失败 {{ failedQueueCount }}</span>
                </div>
                <div class="queue-summary-tip">串行调度 · 防止卡顿 · 防同名自动递增</div>
              </div>

              <div v-if="queueItems.length > 0" class="drawer-cards-strip queue-cards-strip">
                <div
                  v-for="item in queueItems"
                  :key="item.id"
                  class="drawer-card queue-card"
                  :class="[`card-status-${item.status}`, { 'is-active': item.id === activeQueueItemId }]"
                >
                  <div class="queue-card-top">
                    <div class="queue-card-title-row">
                      <strong class="queue-card-title" :title="item.title">{{ item.title }}</strong>
                      <div class="queue-badges">
                        <span class="format-badge" :class="item.format">{{ item.format.toUpperCase() }}</span>
                        <span class="queue-status-chip" :class="getQueueStatusBadge(item.status).badgeClass">
                          {{ getQueueStatusBadge(item.status).icon }} {{ getQueueStatusBadge(item.status).label }}
                        </span>
                      </div>
                    </div>
                    <div class="queue-card-sub">
                      <span class="queue-time-range">{{ item.timeRangeLabel }}</span>
                      <span v-if="item.outputBytes" class="queue-file-size">{{ formatBytes(item.outputBytes) }}</span>
                      <span v-else class="queue-dest-name">{{ item.outputPath.split(/[\\/]/).pop() }}</span>
                    </div>
                  </div>

                  <!-- 进度指示 -->
                  <div v-if="item.status === 'rendering' || item.status === 'completed'" class="queue-progress-track">
                    <div class="queue-progress-fill" :style="{ width: `${item.progress}%` }"></div>
                  </div>

                  <!-- 阶段信息 / 错误信息 -->
                  <div class="queue-card-msg-row">
                    <span class="queue-card-msg" :class="{ 'msg-error': item.status === 'failed' }">
                      {{ item.errorMessage || item.stageMessage || (item.status === 'pending' ? '排队等待转码' : '') }}
                    </span>
                    <span v-if="item.status === 'rendering'" class="queue-percent-text">{{ Math.round(item.progress) }}%</span>
                  </div>

                  <!-- 操作按钮栏 -->
                  <div class="queue-card-actions">
                    <template v-if="item.status === 'completed'">
                      <button
                        class="card-btn"
                        type="button"
                        title="在访达/资源管理器中查看"
                        @click="revealExportFile(item.outputPath)"
                      >
                        访达 ↗
                      </button>
                      <button
                        class="card-btn"
                        type="button"
                        title="复制文件到剪贴板"
                        @click="copyExportFile(item.outputPath)"
                      >
                        复制 📋
                      </button>
                    </template>
                    <template v-else-if="item.status === 'failed' || item.status === 'cancelled'">
                      <button
                        class="card-btn highlight-btn"
                        type="button"
                        title="重新加入待处理并执行"
                        @click="retryQueueItem(item.id)"
                      >
                        重试 ↻
                      </button>
                    </template>
                    <button
                      class="card-btn"
                      type="button"
                      title="将此任务的所有参数恢复到当前画布与面板"
                      @click="loadQueuePlan(item)"
                    >
                      恢复参数 ↺
                    </button>
                    <button
                      class="card-btn danger-btn"
                      type="button"
                      title="从队列中删除"
                      @click="removeQueueItem(item.id)"
                    >
                      删除 ✕
                    </button>
                  </div>
                </div>
              </div>

              <div v-else class="drawer-empty-state">
                <div class="drawer-empty-icon">📋</div>
                <div class="drawer-empty-title">导出队列为空</div>
                <div class="drawer-empty-desc">
                  调整好视频片段截取时间、字幕、贴纸后，点击底部「＋ 加入队列」即可将任务添加至此处，稍后一键串行批量导出！
                </div>
              </div>
            </div>

            <!-- Tab 5: 内置二创音效素材库 -->
            <div v-else-if="drawerTab === 'sfx'" class="drawer-tab-content sfx-tab-content">
              <div class="sfx-filter-bar">
                <div class="sfx-category-pills">
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedSfxCategory === 'all' }"
                    @click="selectedSfxCategory = 'all'"
                  >
                    全部 ({{ builtinSfxList.length }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedSfxCategory === 'reaction' }"
                    @click="selectedSfxCategory = 'reaction'"
                  >
                    经典反响 ({{ reactionSfxCount }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedSfxCategory === 'drama' }"
                    @click="selectedSfxCategory = 'drama'"
                  >
                    高能戏剧 ({{ dramaSfxCount }})
                  </button>
                  <button
                    type="button"
                    class="category-pill-btn"
                    :class="{ active: selectedSfxCategory === 'funny' }"
                    @click="selectedSfxCategory = 'funny'"
                  >
                    滑稽搞怪 ({{ funnySfxCount }})
                  </button>
                </div>
              </div>

              <div class="sfx-cards-grid">
                <div
                  v-for="sfx in filteredSfxList"
                  :key="sfx.id"
                  class="sfx-card"
                  :class="{ 'is-selected': bgmPath === sfx.path }"
                >
                  <div class="sfx-card-top">
                    <span class="sfx-badge">{{ getSfxCategoryLabel(sfx.category) }}</span>
                    <span class="sfx-duration">{{ sfx.duration }}s</span>
                  </div>
                  <div class="sfx-card-body">
                    <button
                      type="button"
                      class="sfx-play-btn"
                      :title="playingSfxId === sfx.id ? '停止试听' : '试听音效'"
                      @click="togglePlaySfx(sfx)"
                    >
                      <span class="sfx-play-icon">{{ playingSfxId === sfx.id ? '⏸' : '▶' }}</span>
                    </button>
                    <span class="sfx-name">{{ sfx.name }}</span>
                  </div>
                  <div class="sfx-card-footer">
                    <button
                      type="button"
                      class="sfx-apply-btn"
                      :class="{ 'is-applied': bgmPath === sfx.path }"
                      @click="applySfx(sfx)"
                    >
                      {{ bgmPath === sfx.path ? '✓ 已选用' : '选用此音效' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      </Transition>
    </main>

    <!-- 存为模板 Modal 对话框 -->
    <Transition name="modal-fade">
      <div v-if="isSaveTemplateModalOpen" class="modal-backdrop" @click="isSaveTemplateModalOpen = false">
        <div class="modal-box" @click.stop>
          <div class="modal-header">
            <strong>存为我的排版模板</strong>
            <button type="button" class="modal-close-btn" @click="isSaveTemplateModalOpen = false">✕</button>
          </div>
          <div class="modal-body">
            <p class="modal-hint">将当前文字的字号、前景色、描边、底框及相对位置保存为模板，可在后续任意视频中一键套用。</p>
            <div class="modal-preview-row">
              <span class="modal-preview-label">当前排版效果：</span>
              <div
                class="modal-preview-pill"
                :style="{
                  color: textColor,
                  background: textUseBox ? `${textBoxColor}aa` : 'rgba(0,0,0,0.6)',
                  border: textStrokeWidth > 0 ? `1px solid ${textStrokeColor}` : '1px solid rgba(255,255,255,0.15)',
                }"
              >
                {{ text || '示例台词' }} ({{ textSize }}px)
              </div>
            </div>
            <label class="modal-field">
              <span>模板名称</span>
              <input
                ref="templateNameInputRef"
                v-model="newTemplateName"
                type="text"
                maxlength="20"
                placeholder="例如：吐槽大白话、影视经典字幕"
                @keydown.enter="confirmSaveTemplate"
              />
            </label>
          </div>
          <div class="modal-footer">
            <button type="button" class="secondary-action" @click="isSaveTemplateModalOpen = false">取消</button>
            <button type="button" class="primary-action" :disabled="!newTemplateName.trim()" @click="confirmSaveTemplate">
              保存模板
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 版本与远程更新检查 Modal 对话框 -->
    <Transition name="modal-fade">
      <div v-if="isUpdateModalOpen" class="modal-backdrop" @click="isUpdateModalOpen = false">
        <div class="modal-box update-modal-box" @click.stop>
          <div class="modal-header">
            <strong>{{ hasNewVersion ? "🎉 发现新版本" : "📦 版本与更新检查" }}</strong>
            <button type="button" class="modal-close-btn" @click="isUpdateModalOpen = false">✕</button>
          </div>
          <div class="modal-body">
            <div class="update-version-compare">
              <div class="version-card">
                <span>当前版本</span>
                <strong>v{{ appVersion }}</strong>
                <small>{{ desktopInfo?.platform || "Desktop" }}</small>
              </div>
              <span class="version-arrow">→</span>
              <div class="version-card" :class="{ 'is-latest': hasNewVersion }">
                <span>GitHub 最新版本</span>
                <strong>v{{ updateInfo?.latestVersion || appVersion }}</strong>
                <small>{{ hasNewVersion ? "可立即更新" : "已是最新" }}</small>
              </div>
            </div>

            <template v-if="hasNewVersion && updateInfo">
              <div class="update-notes-box">
                <div class="update-notes-title">
                  <span>{{ updateInfo.releaseName }}</span>
                  <small v-if="updateInfo.assetName">{{ updateInfo.assetName }}</small>
                </div>
                <pre class="update-notes-content">{{ updateInfo.releaseNotes }}</pre>
              </div>
            </template>
            <p v-else class="modal-hint">
              当前安装的 <strong>表情工坊 v{{ appVersion }}</strong> 已是最新版本（内置免配置 FFmpeg / FFprobe 引擎）。你也可以前往 GitHub Releases 页面查看历史版本或下载 Windows / macOS 安装包。
            </p>
          </div>
          <div class="modal-footer">
            <button type="button" class="secondary-action" @click="handleOpenReleasesPage">
              查看 GitHub Releases
            </button>
            <button
              v-if="hasNewVersion"
              type="button"
              class="primary-action"
              @click="handleDownloadUpdate"
            >
              🚀 下载最新安装包
            </button>
            <button
              v-else
              type="button"
              class="primary-action"
              :disabled="isCheckingUpdate"
              @click="handleCheckUpdate(false)"
            >
              {{ isCheckingUpdate ? "正在检查…" : "🔄 重新检查" }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
