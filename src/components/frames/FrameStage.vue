<script setup lang="ts">
// 逐帧舞台（frame-editor design §2.1“工作区（逐帧模式）”）：替代 PreviewStage 的画布凹槽，按输出宽高比显示当前帧，
// 叠加当前帧可见的文字图层与贴纸、画质 / 单帧特效的 CSS 近似，以及跳过 / 定格 / 精确渲染 / 抽帧进度 / 失败状态层。
// 不接收 props、不发出事件，直接读写 @/state（唯一数据源）。
//
// 坐标空间（design §4.2）：
// - 抽出的帧是输出像素帧（裁切 + 缩放之后）；文字 / 贴纸坐标仍存源像素：x_out = (x_src − originX)·s，
//   s = 输出宽 / 裁切宽（frameStageGeometry）；舞台显示 x_stage = x_out·d，d = 显示宽 / 输出宽；
// - 位置、字号、描边、阴影、贴纸宽度按 Rust scale_text_overlay / scale_image_overlay 的取整与钳制换算，近似贴近导出；
// - 拖拽把舞台位移换算为输出像素，再用 outputToSourcePoint 写回源像素 layer.x / layer.y（与剪辑模式同一组字段）。
// 叠加层次序（.frame-art 内）：媒体 0 < 文字 / 贴纸 10 < 拖拽中 20 < 精确渲染 30 < 跳过遮罩 40；
// 舞台角标 50（左上：精确渲染状态；右上：定格倍数）。
// 滤镜顺序与导出一致（design §4.5）：颜色预设已烘焙在抽出的 JPEG 中（不重复叠加）→ 画质（含暗角）→ 单帧特效 → 文字 → 贴纸。
//
// 本组件自行维护舞台尺寸（ResizeObserver），与剪辑舞台的 stageRef / viewportRect 互不影响。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { CircleAlert, EyeOff, GalleryHorizontalEnd, ImageOff, RefreshCw, X } from "@lucide/vue";
import { UiButton, UiEmptyState, UiIconButton, UiProgress, UiSpinner, vTooltip } from "@/components/ui";
import { clamp, commitFocusedDraft } from "@/components/ui/dom";
import { cssFilterForAdjustments, cssFilterForEffect } from "@/lib/frameMath";
import type { CanvasTextLayer } from "@/lib/templates";
import {
  FRAME_SHARPEN_FILTER_ID,
  activeInspectorTab,
  activeLayerId,
  cancelExtraction,
  currentFrame,
  dismissExactPreview,
  effectiveAdjustments,
  exactPreview,
  exitFrameMode,
  frameBadges,
  frameCount,
  frameDisplayNumber,
  frameEffect,
  frameExtraction,
  frameImageUrls,
  frameModeAvailability,
  frameStageGeometry,
  getArcCharStyle,
  hexToRgba,
  imagePath,
  imagePreviewUrl,
  imageWidth,
  imageX,
  imageY,
  layersVisibleOnFrame,
  media,
  outputToSourcePoint,
  pauseFrames,
  reportFrameImageError,
  retryFrameExtraction,
  sharpenKernelMatrixFor,
  useImage,
  type FrameGeometry,
} from "@/state";

type StyleMap = Record<string, string | number | undefined>;

/* ---------- 舞台尺寸与画面矩形 ---------- */

const stageEl = ref<HTMLElement | null>(null);
const stageBox = reactive({ width: 0, height: 0 });

function measureStage(): void {
  const el = stageEl.value;
  if (!el) return;
  stageBox.width = el.clientWidth;
  stageBox.height = el.clientHeight;
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  if (stageEl.value && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(measureStage);
    resizeObserver.observe(stageEl.value);
  }
  measureStage();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  stopTextDrag?.();
});

const geometry = computed(() => frameStageGeometry.value);

/** 输出画面按宽高比适配居中（与剪辑舞台的 viewportRect 同一算法：不留边距，可放大）。scale = d。 */
const artRect = computed(() => {
  const g = geometry.value;
  if (!g || g.outputWidth <= 0 || g.outputHeight <= 0 || stageBox.width <= 0 || stageBox.height <= 0) return null;
  const scale = Math.min(stageBox.width / g.outputWidth, stageBox.height / g.outputHeight);
  const width = Math.max(1, Math.round(g.outputWidth * scale));
  const height = Math.max(1, Math.round(g.outputHeight * scale));
  return {
    left: Math.round((stageBox.width - width) / 2),
    top: Math.round((stageBox.height - height) / 2),
    width,
    height,
    scale,
  };
});

const artStyle = computed<StyleMap>(() => {
  const rect = artRect.value;
  if (!rect) return {};
  return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` };
});

/* ---------- 舞台状态 ---------- */

type StageView = "extracting" | "failed" | "frame" | "empty";

const currentUrl = computed(() => frameImageUrls.value[currentFrame.value] ?? "");

const view = computed<StageView>(() => {
  const status = frameExtraction.value.status;
  if (status === "extracting") return "extracting";
  if (status === "failed") return "failed";
  if (frameCount.value > 0 && geometry.value && currentUrl.value) return "frame";
  return "empty";
});

const extractPercent = computed(() => Math.round(clamp(frameExtraction.value.progress || 0, 0, 100)));
const estimatedFrames = computed(() => frameModeAvailability.value.estimatedFrames);

const failedMessage = computed(() => frameExtraction.value.error || "抽帧失败，请重试。");
const emptyMessage = computed(() => frameExtraction.value.message || "抽取当前片段的画面帧后，即可逐帧查看与精修。");

/* ---------- 当前帧：效果、标记与图层 ---------- */

const currentNumber = computed(() => frameDisplayNumber(currentFrame.value));
const badges = computed(() => frameBadges(currentFrame.value));
const adjustments = computed(() => effectiveAdjustments(currentFrame.value));
/** 画质（全局或该帧覆盖值）；锐化引用本舞台自己的 SVG 滤镜。 */
const adjustFilter = computed(() => cssFilterForAdjustments(adjustments.value, FRAME_SHARPEN_FILTER_ID));
/** 单帧特效：作用在画质与暗角之后（导出顺序：画质 → 特效）。 */
const effectFilter = computed(() => cssFilterForEffect(frameEffect(currentFrame.value)));
const sharpenMatrix = computed(() => sharpenKernelMatrixFor(adjustments.value.sharpen));

const visibleLayers = computed(() => layersVisibleOnFrame(currentFrame.value));
const showSticker = computed(() => useImage.value && Boolean(imagePath.value));
const holdRepeat = computed(() => (badges.value.hold >= 2 ? badges.value.hold : 0));

/** 精确渲染只属于当前帧（切帧时状态层会自动退出，这里再按帧号兜底）。 */
const exact = computed(() => {
  const preview = exactPreview.value;
  return preview && preview.frame === currentFrame.value ? preview : null;
});
const exactUrl = computed(() => (exact.value && !exact.value.loading ? exact.value.dataUrl : ""));

/* ---------- 源像素 → 输出像素（与 Rust scale_text_overlay / scale_image_overlay 一致） ---------- */

/** 不缩放且裁切原点为 0 时 Rust 原样使用源值（不取整、不钳制）。 */
function isIdentity(g: FrameGeometry): boolean {
  return Math.abs(g.scale - 1) < 1e-6 && g.originX === 0 && g.originY === 0;
}

function toOutputCoord(value: number, origin: number, g: FrameGeometry): number {
  if (isIdentity(g)) return value;
  return Math.max(0, Math.round((value - origin) * g.scale));
}

function toOutputLength(value: number, min: number, max: number, g: FrameGeometry): number {
  if (isIdentity(g)) return value;
  return clamp(Math.round(value * g.scale), min, max);
}

function px(value: number): string {
  return `${Math.round(value * 100) / 100}px`;
}

/** 文字图层样式：与 PreviewStage（state/stage.getTextLayerStyle）同一套近似，坐标与尺寸先换算到输出像素。 */
function textLayerStyle(layer: CanvasTextLayer): StyleMap {
  const g = geometry.value;
  const rect = artRect.value;
  if (!g || !rect) return {};
  const d = rect.scale;
  const styles: StyleMap = {
    left: `${Math.round(toOutputCoord(layer.x, g.originX, g) * d)}px`,
    top: `${Math.round(toOutputCoord(layer.y, g.originY, g) * d)}px`,
    color: layer.color,
    fontSize: px(toOutputLength(layer.size, 8, 512, g) * d),
    backgroundColor: layer.useBox ? hexToRgba(layer.boxColor, layer.boxOpacity) : "transparent",
    paintOrder: "stroke fill",
  };
  if (layer.strokeWidth > 0) {
    const stroke = Math.max(1, Math.round(toOutputLength(layer.strokeWidth, 1, 32, g) * d));
    styles["-webkit-text-stroke"] = `${stroke}px ${layer.strokeColor}`;
  }
  if (layer.shadowOffset && layer.shadowOffset > 0) {
    const offset = Math.max(1, Math.round(toOutputLength(layer.shadowOffset, 1, 64, g) * d));
    styles.textShadow = `${offset}px ${offset}px 2px ${layer.shadowColor || "#000000"}`;
  }
  if (layer.isItalic) {
    styles.fontStyle = "italic";
  }
  if (layer.rotation && layer.rotation !== 0) {
    styles.transform = `rotate(${layer.rotation}deg)`;
    styles.transformOrigin = "center center";
  }
  return styles;
}

/** 弧形文字：逐字样式与剪辑舞台相同（getArcCharStyle）；按 Unicode 字符拆分，表情等代理对不被拆开。 */
function arcGlyphs(layer: CanvasTextLayer): Array<{ char: string; style: StyleMap }> {
  const chars = Array.from(layer.text);
  return chars.map((char, index) => ({ char, style: getArcCharStyle(layer, index, chars.length) }));
}

const stickerStyle = computed<StyleMap>(() => {
  const g = geometry.value;
  const rect = artRect.value;
  if (!g || !rect) return {};
  const d = rect.scale;
  return {
    left: `${Math.round(toOutputCoord(imageX.value, g.originX, g) * d)}px`,
    top: `${Math.round(toOutputCoord(imageY.value, g.originY, g) * d)}px`,
    width: px(toOutputLength(imageWidth.value, 8, 1920, g) * d),
  };
});

/* ---------- 文字拖拽（舞台位移 → 输出像素 → 源像素） ---------- */

const draggingLayerId = ref<string | null>(null);
let stopTextDrag: (() => void) | null = null;

/** 拖拽时文字左上角至少留在输出画面内的距离（输出像素；剪辑模式按源像素留 20）。 */
const DRAG_EDGE_OUTPUT_PX = 20;

function startDragText(layer: CanvasTextLayer, event: PointerEvent): void {
  if (event.button !== 0) return;
  const g = geometry.value;
  const rect = artRect.value;
  if (!g || !rect || rect.scale <= 0) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  stopTextDrag?.();
  // 在固定的一帧上编辑：停止逐帧播放，避免带显示范围的图层在拖拽中随播放消失
  pauseFrames();
  activeLayerId.value = layer.id;
  activeInspectorTab.value = "text";
  draggingLayerId.value = layer.id;

  const d = rect.scale;
  const startClientX = event.clientX;
  const startClientY = event.clientY;
  // 从舞台上实际显示的位置开始（源坐标在裁切区外时 Rust 把输出坐标钳到 0）
  const initOutX = toOutputCoord(layer.x, g.originX, g);
  const initOutY = toOutputCoord(layer.y, g.originY, g);
  const maxOutX = Math.max(0, g.outputWidth - Math.min(DRAG_EDGE_OUTPUT_PX, g.outputWidth / 2));
  const maxOutY = Math.max(0, g.outputHeight - Math.min(DRAG_EDGE_OUTPUT_PX, g.outputHeight / 2));

  const onPointerMove = (e: PointerEvent): void => {
    const outX = clamp(initOutX + (e.clientX - startClientX) / d, 0, maxOutX);
    const outY = clamp(initOutY + (e.clientY - startClientY) / d, 0, maxOutY);
    const source = outputToSourcePoint({ x: outX, y: outY }, g);
    let x = Math.round(source.x);
    let y = Math.round(source.y);
    const info = media.value;
    if (info) {
      // 与剪辑模式拖拽相同的源像素范围
      x = clamp(x, 0, Math.max(0, info.width - 20));
      y = clamp(y, 0, Math.max(0, info.height - 20));
    }
    if (layer.x !== x) layer.x = x;
    if (layer.y !== y) layer.y = y;
  };

  const onPointerUp = (): void => {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    draggingLayerId.value = null;
    stopTextDrag = null;
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  stopTextDrag = onPointerUp;
}

/* ---------- 操作 ---------- */

function retry(): void {
  void retryFrameExtraction();
}
</script>

<template>
  <div ref="stageEl" class="frame-stage" :class="`is-${view}`" role="group" aria-label="逐帧舞台">
    <!-- 逐帧舞台自己的锐化卷积滤镜（id 与剪辑舞台的 studio-sharpen-filter 区分，各自全局唯一） -->
    <svg width="0" height="0" class="frame-stage__defs" aria-hidden="true">
      <defs>
        <filter :id="FRAME_SHARPEN_FILTER_ID" color-interpolation-filters="sRGB">
          <feConvolveMatrix order="3" :kernelMatrix="sharpenMatrix" preserveAlpha="true" />
        </filter>
      </defs>
    </svg>

    <!-- 当前帧 -->
    <template v-if="view === 'frame'">
      <div v-if="artRect" class="frame-art" :style="artStyle">
        <template v-if="!exactUrl">
          <!-- 媒体层：外层单帧特效、内层画质；暗角属于画质，位于特效之下（滤镜只作用于画面，不作用于文字 / 贴纸） -->
          <div class="frame-media" :style="{ filter: effectFilter }">
            <div class="frame-media__adjusted" :style="{ filter: adjustFilter }">
              <img
                class="frame-image"
                :src="currentUrl"
                :alt="`第 ${currentNumber} 帧画面`"
                draggable="false"
                @error="reportFrameImageError"
              />
            </div>
            <div v-if="adjustments.vignette" class="frame-vignette" aria-hidden="true"></div>
          </div>

          <!-- 当前帧可见的文字图层（与导出相同的筛选：文字开启、图层可见、内容非空、显示范围覆盖该帧） -->
          <div
            v-for="layer in visibleLayers"
            :key="layer.id"
            v-tooltip="draggingLayerId ? null : { text: '点击选中，拖拽调整位置', delay: 700 }"
            class="frame-text interactive-drag"
            :class="{
              'is-dragging': draggingLayerId === layer.id,
              'is-active': activeLayerId === layer.id,
              'with-box': layer.useBox,
              'is-italic': layer.isItalic,
            }"
            :style="textLayerStyle(layer)"
            @pointerdown="startDragText(layer, $event)"
          >
            <span v-if="draggingLayerId === layer.id" class="drag-handle-pill">
              X: {{ layer.x }} Y: {{ layer.y }}{{ layer.rotation ? ` · ${layer.rotation}°` : "" }}
            </span>
            <template v-if="layer.arcRadius && layer.arcRadius !== 0">
              <span v-for="(glyph, glyphIdx) in arcGlyphs(layer)" :key="glyphIdx" class="arc-char-span" :style="glyph.style">{{ glyph.char }}</span>
            </template>
            <template v-else>
              {{ layer.text }}
            </template>
          </div>

          <!-- 贴纸（全部帧相同；逐帧模式只显示，不可拖拽） -->
          <div v-if="showSticker" class="frame-sticker" :style="stickerStyle" aria-hidden="true">
            <img v-if="imagePreviewUrl" class="frame-sticker__img" :src="imagePreviewUrl" alt="" draggable="false" />
            <span v-else class="frame-sticker__fallback">PNG</span>
          </div>
        </template>

        <!-- 精确渲染结果：FFmpeg 以导出链路渲染的 PNG（已含画质、特效、文字与贴纸） -->
        <img v-else class="frame-exact" :src="exactUrl" alt="FFmpeg 精确渲染的当前帧" draggable="false" />

        <!-- 导出时跳过：半透明遮罩 + 斜纹 + 徽标（不拦截指针，文字仍可拖拽） -->
        <div v-if="badges.skipped" class="frame-skip">
          <span class="frame-skip__stripes" aria-hidden="true"></span>
          <span class="frame-skip__badge">
            <EyeOff :size="14" :stroke-width="1.75" aria-hidden="true" />
            导出时跳过
          </span>
        </div>
      </div>

      <!-- 左上角：精确渲染状态 -->
      <div class="frame-stage__corner frame-stage__corner--start" aria-live="polite">
        <span v-if="exact?.loading" class="stage-chip">
          <UiSpinner :size="14" />
          <span>FFmpeg 精确渲染中…</span>
        </span>
        <span v-else-if="exactUrl" class="stage-chip stage-chip--accent stage-chip--closable">
          <span class="stage-chip__dot" aria-hidden="true"></span>
          <span>FFmpeg 渲染（未量化）</span>
          <UiIconButton
            class="stage-chip__close"
            size="sm"
            label="退出精确渲染"
            shortcut="Esc"
            tooltip-placement="bottom"
            :icon="X"
            @click="dismissExactPreview"
          />
        </span>
        <span v-else-if="exact?.error" class="stage-chip stage-chip--danger stage-chip--closable">
          <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
          <span v-tooltip="{ text: exact.error, placement: 'bottom' }" class="stage-chip__text">{{ exact.error }}</span>
          <UiIconButton
            class="stage-chip__close"
            size="sm"
            label="关闭"
            shortcut="Esc"
            tooltip-placement="bottom"
            :icon="X"
            @click="dismissExactPreview"
          />
        </span>
      </div>

      <!-- 右上角：定格倍数 -->
      <div v-if="holdRepeat" class="frame-stage__corner frame-stage__corner--end">
        <span class="stage-chip">定格 ×{{ holdRepeat }}</span>
      </div>
    </template>

    <!-- 抽帧中：居中进度卡片 -->
    <div v-else-if="view === 'extracting'" class="extract-card" aria-busy="true">
      <div class="extract-card__head">
        <span class="extract-card__icon" aria-hidden="true">
          <GalleryHorizontalEnd :size="16" :stroke-width="1.75" />
        </span>
        <p class="extract-card__title">
          <span role="status">正在抽取画面帧…</span>
          <span class="extract-card__percent" aria-hidden="true">{{ extractPercent }}%</span>
        </p>
      </div>
      <UiProgress :value="extractPercent" label="抽帧进度" />
      <div class="extract-card__foot">
        <span class="extract-card__meta">约 {{ estimatedFrames }} 帧 · 完成后可逐帧精修</span>
        <UiButton size="sm" @click="cancelExtraction">取消</UiButton>
      </div>
    </div>

    <!-- 抽帧失败 / 帧文件丢失 -->
    <UiEmptyState v-else-if="view === 'failed'" class="frame-stage__state" :icon="ImageOff" title="画面帧不可用">
      <template #description>
        <span class="frame-stage__error">{{ failedMessage }}</span>
      </template>
      <template #actions>
        <UiButton variant="primary" :icon="RefreshCw" @click="retry">重新抽帧</UiButton>
        <UiButton variant="ghost" @click="exitFrameMode">返回剪辑模式</UiButton>
      </template>
    </UiEmptyState>

    <!-- 没有帧集（如抽帧被取消）：提供手动抽帧入口 -->
    <UiEmptyState
      v-else
      class="frame-stage__state"
      :icon="GalleryHorizontalEnd"
      title="还没有抽取画面帧"
      :description="emptyMessage"
    >
      <template #actions>
        <UiButton variant="primary" :icon="RefreshCw" @click="retry">抽取画面帧</UiButton>
        <UiButton variant="ghost" @click="exitFrameMode">返回剪辑模式</UiButton>
      </template>
    </UiEmptyState>
  </div>
</template>

<style scoped>
/* ---------- 舞台凹槽（与 PreviewStage 相同的外观；坐标空间：无内边距） ---------- */

.frame-stage {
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

.frame-stage__defs {
  position: absolute;
  pointer-events: none;
}

/* 画面区域：按 artRect 定位并裁剪叠加层；棋盘格是透明区域衬底 */
.frame-art {
  position: absolute;
  overflow: hidden;
  border-radius: var(--radius-xs);
  box-shadow: var(--shadow-md);
  background: repeating-conic-gradient(#2a2d33 0% 25%, #1e2025 0% 50%) 0 0 / 16px 16px;
}

/* ---------- 媒体层（z 0；内联 filter 只作用于此层） ---------- */

.frame-media,
.frame-media__adjusted {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.frame-media {
  z-index: 0;
  background: #000;
}

.frame-image,
.frame-exact {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
  -webkit-user-select: none;
  user-select: none;
}

/* 暗角：渐变与剪辑舞台一致（用户效果预览） */
.frame-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(
    ellipse at center,
    rgba(0, 0, 0, 0) 48%,
    rgba(0, 0, 0, 0.28) 76%,
    rgba(0, 0, 0, 0.65) 100%
  );
}

/* 精确渲染结果盖住近似层 */
.frame-exact {
  z-index: 30;
  background: #000;
}

/* ---------- 可拖拽文字（z 10，拖拽中 20）：与剪辑舞台相同的交互样式 ---------- */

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

/* 字体与排版与剪辑舞台的 .preview-text 相同（预览 / 导出一致） */
.frame-text {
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

.frame-text.with-box {
  padding: 3px 8px;
  border-radius: 4px;
}

.frame-text.is-italic {
  font-style: italic;
}

/* 当前选中图层：实线强调描边 */
.frame-text.is-active {
  outline: 1px solid var(--accent);
  outline-offset: 3px;
}

.arc-char-span {
  display: inline-block;
  will-change: transform;
}

/* 拖拽中的坐标标签（源像素，与文字检查器的 X / Y 一致） */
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
  -webkit-text-stroke: 0;
  paint-order: normal;
  text-shadow: none;
  background: var(--surface-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-sm);
  pointer-events: none;
}

/* ---------- 贴纸（z 10，位于文字之上，与导出叠加顺序一致；不拦截指针） ---------- */

.frame-sticker {
  position: absolute;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.frame-sticker__img {
  display: block;
  width: 100%;
  height: auto;
}

.frame-sticker__fallback {
  padding: 6px;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  line-height: 1;
  color: var(--accent-text);
}

/* ---------- 导出时跳过（z 40） ---------- */

.frame-skip {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  pointer-events: none;
  background: var(--scrim);
}

.frame-skip__stripes {
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(-45deg, var(--border-strong) 0 10px, transparent 10px 22px);
}

.frame-skip__badge {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  height: 28px;
  padding: 0 var(--space-3);
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: 1;
  color: var(--warning);
  white-space: nowrap;
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-md);
}

/* ---------- 舞台角标（z 50） ---------- */

.frame-stage__corner {
  position: absolute;
  top: var(--space-3);
  z-index: 50;
  display: flex;
}

/* 左上角给右上角的“定格 ×R”留出位置；过长的错误信息省略显示，完整内容见悬停提示 */
.frame-stage__corner--start {
  left: var(--space-3);
  max-width: calc(100% - 2 * var(--space-3) - 104px);
}

.frame-stage__corner--end {
  right: var(--space-3);
}

/* 画布上的浮层标签：半透明深底 + 模糊，保证在任意画面上可读 */
.stage-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  max-width: 100%;
  min-height: 28px;
  padding: 0 var(--space-2-5);
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  font-variant-numeric: tabular-nums;
  color: var(--text-1);
  white-space: nowrap;
  background: var(--scrim);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-sm);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}

.stage-chip--closable {
  padding-right: 0;
}

.stage-chip--accent {
  border-color: var(--accent-ring);
}

.stage-chip--danger {
  color: var(--danger);
  border-color: var(--danger-soft);
}

.stage-chip__dot {
  flex: none;
  width: 6px;
  height: 6px;
  background: var(--accent);
  border-radius: var(--radius-full);
}

.stage-chip__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stage-chip__close {
  flex: none;
}

/* ---------- 抽帧进度卡片 ---------- */

.extract-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  width: 300px;
  max-width: calc(100% - 2 * var(--space-4));
  padding: var(--space-4);
  color: var(--text-1);
  background: var(--surface-2);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg), var(--highlight-top);
}

.extract-card__head {
  display: flex;
  align-items: center;
  gap: var(--space-2-5);
  min-width: 0;
}

.extract-card__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: var(--accent-text);
  background: var(--accent-soft);
  border-radius: var(--radius-md);
}

.extract-card__title {
  display: flex;
  flex: 1;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
}

.extract-card__percent {
  flex: none;
  font-weight: var(--fw-medium);
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}

.extract-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.extract-card__meta {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 失败 / 空状态 ---------- */

.frame-stage__state {
  max-width: 460px;
}

.frame-stage__error {
  overflow-wrap: anywhere;
}
</style>
