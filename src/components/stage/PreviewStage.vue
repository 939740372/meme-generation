<script setup lang="ts">
// 预览舞台（原 App.vue R5，L3178–3356；空状态内含原 R3 非桌面提示 L3119–3122）。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
//
// 坐标空间约定（design §12-2，脚本换算依赖，勿改）：
// - 根元素即舞台本身（stageRef）：position: relative + overflow: hidden + 无内边距，
//   updateStageSize() 读取其 clientWidth / clientHeight → stageSize → viewportRect；
// - .preview-art 按 viewportRect 绝对定位并裁剪，文字 / 贴纸 / 裁切框都在其坐标系内；
// - 叠加层次序：媒体 0 < 暗角 5 < 文字 / 贴纸 10 < 拖拽中 20 < 裁切框 30（手柄 35、尺寸标签 40）；
//   播放浮层 40 位于舞台左下角；
// - 拖拽元素不对 left / top / width / height / transform 做过渡。
//
// 本组件自行维护舞台尺寸：挂载时创建 ResizeObserver（窗口缩放、素材面板展开都会改变舞台尺寸）。
// 逐帧模式中由 App.vue 以 v-show 隐藏（保持挂载：视频元素与 ResizeObserver 不重建）。
//
// 逐帧文字（带显示范围 frameSpan 的图层，frame-editor design §2.1）只在播放头 playheadMs 处于范围内时绘制。
// timeupdate 约 4 Hz，几帧长的范围会晚出现或被跳过：存在这类图层且视频播放中时，逐个动画帧从 <video>
// 读取 currentTime 写入 playheadMs。
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { Film, MoveDiagonal2, Pause, Play, TriangleAlert, Upload } from "@lucide/vue";
import { UiButton, UiEmptyState, vTooltip } from "@/components/ui";
import {
  activeLayerId,
  chooseFile,
  combinedMediaFilterCss,
  crop,
  cropDisplayHeight,
  cropDisplayLeft,
  cropDisplayTop,
  cropDisplayWidth,
  extractedFrameUrl,
  getArcCharStyle,
  getTextLayerStyle,
  handleVideoError,
  handleVideoLoadedMetadata,
  handleVideoTimeUpdate,
  imageAdjustments,
  imageDisplayLeft,
  imageDisplayTop,
  imageDisplayWidth,
  imagePath,
  imagePreviewUrl,
  imageWidth,
  imageX,
  imageY,
  isBusy,
  isCropNearTop,
  isDesktop,
  isDraggingCrop,
  isDraggingImage,
  isDraggingText,
  isLayerVisibleAtPlayhead,
  isNativeVideoSupported,
  isPreviewMuted,
  isPreviewPlaying,
  isResizingImage,
  media,
  playheadMs,
  previewVideoRef,
  sharpenKernelMatrix,
  stageRef,
  startDragCrop,
  startDragImage,
  startDragText,
  startResizeCrop,
  startResizeImage,
  textLayers,
  togglePlayPreview,
  updateStageSize,
  useCrop,
  useImage,
  useText,
  videoAssetUrl,
  viewportRect,
} from "@/state";

// 播放浮层的提示与可读名称（原 :title）
const playControlLabel = computed(() =>
  isPreviewPlaying.value ? "暂停循环预览 (空格键)" : "开始循环预览所选片段 (空格键)",
);

/* ---------- 逐帧文字：按播放头显示 ---------- */

/**
 * 播放头不在显示范围内、此刻不绘制的图层 id。以字符串键计算：播放中 playheadMs 逐帧变化，
 * 只有可见集合真正变化时舞台才重新渲染。
 */
const hiddenRangedLayerKey = computed(() =>
  JSON.stringify(
    textLayers.value.filter((layer) => layer.frameSpan && !isLayerVisibleAtPlayhead(layer)).map((layer) => layer.id),
  ),
);
const hiddenRangedLayerIds = computed(() => new Set<string>(JSON.parse(hiddenRangedLayerKey.value) as string[]));

const hasRangedTextLayers = computed(() => useText.value && textLayers.value.some((layer) => Boolean(layer.frameSpan)));

let playheadFrame = 0;

function trackPlayhead(): void {
  const video = previewVideoRef.value;
  if (video && !video.seeking) playheadMs.value = Math.round(video.currentTime * 1000);
  playheadFrame = requestAnimationFrame(trackPlayhead);
}

function stopPlayheadTracking(): void {
  if (playheadFrame) cancelAnimationFrame(playheadFrame);
  playheadFrame = 0;
}

watch(
  () => isPreviewPlaying.value && hasRangedTextLayers.value,
  (tracking) => {
    stopPlayheadTracking();
    if (tracking) playheadFrame = requestAnimationFrame(trackPlayhead);
  },
  { immediate: true },
);

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  if (stageRef.value && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      updateStageSize();
    });
    resizeObserver.observe(stageRef.value);
  }
  updateStageSize();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  stopPlayheadTracking();
});
</script>

<template>
  <div ref="stageRef" class="preview-stage">
    <!-- 动态 SVG 锐化卷积矩阵滤镜（全局唯一 id，combinedMediaFilterCss 以 url(#studio-sharpen-filter) 引用） -->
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
        <!-- 视频真实画面层（带全局滤镜与全帧画质精修；滤镜只作用于媒体，不作用于文字 / 贴纸 / 暗角） -->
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

        <!-- 文字图层（逐帧文字只在播放头处于显示范围内时绘制） -->
        <template v-if="useText">
          <template v-for="layer in textLayers" :key="layer.id">
            <div
              v-if="layer.visible && layer.text && !hiddenRangedLayerIds.has(layer.id)"
              class="preview-text interactive-drag"
              :class="{
                'is-dragging': isDraggingText && activeLayerId === layer.id,
                'is-active': activeLayerId === layer.id,
                'with-box': layer.useBox,
                'is-italic': layer.isItalic,
              }"
              :style="getTextLayerStyle(layer)"
              title="图层 · 点击选中并拖拽"
              @pointerdown="startDragText(layer, $event)"
            >
              <span v-if="isDraggingText && activeLayerId === layer.id" class="drag-handle-pill">
                X: {{ layer.x }} Y: {{ layer.y }}{{ layer.rotation ? ` · ${layer.rotation}°` : "" }}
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

        <!-- 贴纸图层（高度由图片比例决定） -->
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
          <div class="sticker-resize-handle" title="按住拖拽缩放尺寸" @pointerdown.stop="startResizeImage">
            <MoveDiagonal2 :size="10" :stroke-width="2.25" />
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

          <!-- 尺寸指示标签（靠近顶边时移入框内） -->
          <div class="crop-dimension-pill" :class="{ 'pill-inside': isCropNearTop }">
            <span>{{ crop.width }} × {{ crop.height }}</span>
            <small>X: {{ crop.x }} Y: {{ crop.y }}</small>
          </div>
        </div>
      </div>

      <!-- 播放控制浮层（舞台左下角） -->
      <button
        v-if="isNativeVideoSupported"
        v-tooltip="playControlLabel"
        type="button"
        class="preview-play-control"
        :class="{ 'is-playing': isPreviewPlaying }"
        :aria-label="playControlLabel"
        @click="togglePlayPreview"
      >
        <Pause v-if="isPreviewPlaying" :size="16" :stroke-width="1.75" fill="currentColor" />
        <Play v-else class="play-icon" :size="16" :stroke-width="1.75" fill="currentColor" />
      </button>
    </template>

    <!-- 空状态：未导入文件 -->
    <UiEmptyState v-else class="preview-empty" :icon="Film" title="导入视频或图片开始创作">
      <!-- 分段不换行：窄舞台时只在逗号 / 间隔号后折行，避免孤字 -->
      <template #description>
        <span class="nowrap">支持点击或直接拖入视频、图片与动图，</span>
        <span class="nowrap">图片与 GIF / WebP 导入后将直接进入逐帧模式</span>
      </template>
      <!-- 原 R3 非桌面提示 -->
      <p v-if="!isDesktop" class="preview-empty__notice">
        <TriangleAlert :size="14" :stroke-width="1.75" />
        <span>
          <span class="nowrap">需要桌面端 · </span>
          <span class="nowrap">运行 <code>pnpm tauri:dev</code> 后才能导入本地文件。</span>
        </span>
      </p>
      <template #actions>
        <UiButton variant="primary" size="lg" :icon="Upload" :disabled="isBusy" @click="chooseFile">
          导入文件
        </UiButton>
        <small class="preview-empty__formats">MP4 · MOV · GIF · WebP · PNG · JPG 等</small>
      </template>
    </UiEmptyState>
  </div>
</template>

<style scoped>
/* ---------- 舞台凹槽（坐标空间：无内边距，边框不影响 clientWidth 换算） ---------- */

.preview-stage {
  position: relative;
  display: grid;
  flex: 1 1 0;
  place-items: center;
  width: 100%;
  min-width: 0;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  isolation: isolate;
  background: var(--surface-stage);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}

/* 媒体区域：按 viewportRect 定位并裁剪叠加层（裁切遮罩的 9999px 阴影依赖此裁剪）。
   棋盘格是透明区域衬底；媒体层保持原实现的不透明黑底，因此目前只在媒体层未覆盖处可见。 */
.preview-art {
  position: absolute;
  overflow: hidden;
  border-radius: var(--radius-xs);
  box-shadow: var(--shadow-md);
  background: repeating-conic-gradient(#2a2d33 0% 25%, #1e2025 0% 50%) 0 0 / 16px 16px;
}

/* ---------- 媒体层（z 0，内联 filter 只作用于此层） ---------- */

.preview-media-container {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #000;
}

.preview-video-element,
.preview-frame-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
  -webkit-user-select: none;
  user-select: none;
}

/* 无可用画面时的占位装饰 */
.preview-bg-effects {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
}

.preview-grid {
  position: absolute;
  inset: 0;
  opacity: 0.5;
  background-image:
    linear-gradient(var(--border-default) 1px, transparent 1px),
    linear-gradient(90deg, var(--border-default) 1px, transparent 1px);
  background-size: 25px 25px;
  transform: perspective(500px) rotateX(48deg) scale(1.35) translateY(32%);
}

.preview-orb {
  position: absolute;
  border-radius: 50%;
}

.orb-a {
  top: 15%;
  left: 12%;
  width: 94px;
  height: 94px;
  border: 1px solid var(--accent-ring);
  box-shadow:
    0 0 0 14px var(--accent-softer),
    0 0 0 30px var(--accent-softer);
}

.orb-b {
  right: 13%;
  bottom: 12%;
  width: 152px;
  height: 152px;
  border: 1px solid var(--border-strong);
  box-shadow: inset 0 0 44px var(--accent-soft);
}

/* ---------- 暗角（z 5，用户效果预览，渐变须与原实现一致） ---------- */

.preview-vignette-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  background: radial-gradient(
    ellipse at center,
    rgba(0, 0, 0, 0) 48%,
    rgba(0, 0, 0, 0.28) 76%,
    rgba(0, 0, 0, 0.65) 100%
  );
}

/* ---------- 可拖拽元素（文字 / 贴纸，z 10，拖拽中 20） ---------- */

.interactive-drag {
  z-index: 10;
  cursor: grab;
  -webkit-user-select: none;
  user-select: none;
  touch-action: none;
  outline-color: transparent;
  outline-offset: 3px;
  /* 只过渡描边颜色与光晕，绝不过渡几何属性 */
  transition:
    outline-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-2) var(--ease-out);
}

.interactive-drag:hover {
  outline: 1px dashed var(--accent-text);
  outline-offset: 3px;
}

.interactive-drag.is-dragging {
  z-index: 20;
  cursor: grabbing !important;
  outline: 1.5px solid var(--accent) !important;
  outline-offset: 3px;
  box-shadow: 0 0 16px var(--accent-ring);
}

/* ---------- 文字图层：字体与排版固定为旧字体栈（design §12-3），保持预览 / 导出一致 ---------- */

.preview-text {
  position: absolute;
  top: 14%;
  left: 8%;
  color: #fff;
  font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-weight: 800;
  font-style: normal;
  font-synthesis: none;
  font-variant-numeric: normal;
  font-feature-settings: normal;
  letter-spacing: -0.04em;
  word-spacing: normal;
  line-height: 1.05;
  text-align: start;
  text-indent: 0;
  text-transform: none;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.55);
  white-space: nowrap;
}

/* 底框内边距不随缩放变化（与原实现一致） */
.preview-text.with-box {
  padding: 3px 8px;
  border-radius: 4px;
}

.preview-text.is-italic {
  font-style: italic;
}

/* 当前选中图层：实线强调描边（悬停时也保持） */
.preview-text.is-active {
  outline: 1px solid var(--accent);
  outline-offset: 3px;
}

.arc-char-span {
  display: inline-block;
  will-change: transform;
}

/* ---------- 贴纸图层 ---------- */

.preview-sticker {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  min-height: 24px;
  border-radius: 4px;
  outline: 1px dashed var(--accent-ring);
  outline-offset: 0;
  background: transparent;
}

.preview-sticker.is-resizing {
  outline: 1.5px solid var(--accent);
  outline-offset: 3px;
}

.sticker-canvas-img {
  display: block;
  width: 100%;
  height: auto;
  pointer-events: none;
}

.sticker-fallback-text {
  padding: 6px;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  line-height: 1;
  color: var(--accent-text);
}

/* 缩放手柄：几何与原实现一致（16×16，右下角外移 7px） */
.sticker-resize-handle {
  position: absolute;
  right: -7px;
  bottom: -7px;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: var(--surface-0);
  background: #fff;
  border: 1px solid var(--surface-0);
  border-radius: 3px;
  box-shadow: var(--shadow-sm);
  cursor: nwse-resize;
  -webkit-user-select: none;
  user-select: none;
  transition:
    transform var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out);
}

.sticker-resize-handle:hover {
  color: var(--text-on-accent);
  background: var(--accent);
  transform: scale(1.2);
}

/* ---------- 坐标提示标签（拖拽中显示，不拦截指针） ---------- */

.drag-handle-pill {
  position: absolute;
  top: -22px;
  left: 0;
  padding: 1px var(--space-2);
  color: var(--text-1);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-style: normal;
  font-weight: var(--fw-medium);
  font-variant-numeric: tabular-nums;
  line-height: 14px;
  letter-spacing: 0;
  white-space: nowrap;
  /* 标签位于文字图层内：清除继承自图层的描边与阴影 */
  -webkit-text-stroke: 0;
  paint-order: normal;
  text-shadow: none;
  background: var(--surface-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-sm);
  pointer-events: none;
}

/* ---------- 裁切框（z 30）：白色描边 + 半透明遮罩（由 .preview-art 裁剪） ---------- */

.crop-box {
  position: absolute;
  z-index: 30;
  box-sizing: border-box;
  border: 1.5px solid #fff;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.35),
    0 0 0 9999px var(--scrim);
  cursor: move;
  -webkit-user-select: none;
  user-select: none;
  touch-action: none;
}

.crop-box.is-dragging {
  cursor: move !important;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.35),
    0 0 0 9999px rgba(5, 6, 8, 0.7);
}

/* 九宫格三分参考线 */
.crop-grid-lines {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.crop-line {
  position: absolute;
  pointer-events: none;
}

.line-h-1 {
  top: 33.33%;
  right: 0;
  left: 0;
  height: 1px;
  border-top: 1px dashed rgba(255, 255, 255, 0.32);
}

.line-h-2 {
  top: 66.66%;
  right: 0;
  left: 0;
  height: 1px;
  border-top: 1px dashed rgba(255, 255, 255, 0.32);
}

.line-v-1 {
  top: 0;
  bottom: 0;
  left: 33.33%;
  width: 1px;
  border-left: 1px dashed rgba(255, 255, 255, 0.32);
}

.line-v-2 {
  top: 0;
  bottom: 0;
  left: 66.66%;
  width: 1px;
  border-left: 1px dashed rgba(255, 255, 255, 0.32);
}

/* 8 个方向拉伸手柄（z 35）：白色方块 + 深色描边；几何与光标保持原实现 */
.crop-handle {
  position: absolute;
  z-index: 35;
  box-sizing: border-box;
  background: #fff;
  border: 1.5px solid var(--surface-0);
  box-shadow: var(--shadow-sm);
  transition:
    transform var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.crop-handle:hover {
  background: var(--accent);
  transform: scale(1.35);
}

/* 4 角手柄 */
.handle-nw {
  top: -5px;
  left: -5px;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  cursor: nwse-resize;
}

.handle-ne {
  top: -5px;
  right: -5px;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  cursor: nesw-resize;
}

.handle-se {
  right: -5px;
  bottom: -5px;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  cursor: nwse-resize;
}

.handle-sw {
  bottom: -5px;
  left: -5px;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  cursor: nesw-resize;
}

/* 4 边手柄（悬停缩放须保留居中位移） */
.handle-n {
  top: -4px;
  left: 50%;
  width: 20px;
  height: 6px;
  border-radius: var(--radius-full);
  transform: translateX(-50%);
  cursor: ns-resize;
}

.handle-n:hover {
  transform: translateX(-50%) scaleY(1.5);
}

.handle-s {
  bottom: -4px;
  left: 50%;
  width: 20px;
  height: 6px;
  border-radius: var(--radius-full);
  transform: translateX(-50%);
  cursor: ns-resize;
}

.handle-s:hover {
  transform: translateX(-50%) scaleY(1.5);
}

.handle-w {
  top: 50%;
  left: -4px;
  width: 6px;
  height: 20px;
  border-radius: var(--radius-full);
  transform: translateY(-50%);
  cursor: ew-resize;
}

.handle-w:hover {
  transform: translateY(-50%) scaleX(1.5);
}

.handle-e {
  top: 50%;
  right: -4px;
  width: 6px;
  height: 20px;
  border-radius: var(--radius-full);
  transform: translateY(-50%);
  cursor: ew-resize;
}

.handle-e:hover {
  transform: translateY(-50%) scaleX(1.5);
}

/* 实时尺寸与坐标标签（z 40；isCropNearTop 时移入框内） */
.crop-dimension-pill {
  position: absolute;
  top: -26px;
  left: 50%;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  padding: 1px var(--space-2);
  color: var(--text-1);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  line-height: 16px;
  white-space: nowrap;
  background: var(--surface-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-sm);
  transform: translateX(-50%);
  pointer-events: none;
}

.crop-dimension-pill.pill-inside {
  top: 6px;
}

.crop-dimension-pill small {
  font-size: var(--fs-xs);
  color: var(--text-3);
}

/* ---------- 播放控制浮层（z 40，舞台左下角） ---------- */

.preview-play-control {
  position: absolute;
  bottom: 16px;
  left: 16px;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  color: #fff;
  background: rgba(0, 0, 0, 0.5);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-sm);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  -webkit-user-select: none;
  user-select: none;
  transition:
    background-color var(--dur-2) var(--ease-out),
    border-color var(--dur-2) var(--ease-out),
    opacity var(--dur-2) var(--ease-out),
    transform var(--dur-2) var(--ease-out);
}

.preview-play-control:hover {
  background: rgba(0, 0, 0, 0.68);
  border-color: rgba(255, 255, 255, 0.3);
  transform: scale(1.06);
}

.preview-play-control:active {
  transform: scale(0.96);
}

.preview-play-control.is-playing {
  opacity: 0.6;
}

.preview-play-control.is-playing:hover,
.preview-play-control:focus-visible {
  opacity: 1;
}

.preview-play-control:focus-visible {
  box-shadow: var(--focus-ring);
}

/* 播放三角形视觉居中 */
.play-icon {
  margin-left: 2px;
}

/* ---------- 空状态 ---------- */

.nowrap {
  white-space: nowrap;
}

.preview-empty__notice {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  max-width: 100%;
  margin-top: var(--space-2);
  padding: var(--space-1-5) var(--space-2-5);
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  color: var(--warning);
  text-align: left;
  background: var(--warning-soft);
  border-radius: var(--radius-md);
}

.preview-empty__notice code {
  padding: 1px var(--space-1);
  font-size: var(--fs-xs);
  color: var(--text-1);
  background: var(--surface-3);
  border-radius: var(--radius-xs);
}

.preview-empty__formats {
  flex-basis: 100%;
  margin-top: var(--space-0-5);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--text-3);
  text-align: center;
}
</style>
