// 多文字图层，以及指向当前图层属性的可写 computed 代理。
import { computed, ref } from "vue";
import type { FrameSpan } from "@/lib/desktop";
import { normalizeSpan, spanContainsTime } from "@/lib/frameMath";
import type { CanvasTextLayer } from "@/lib/templates";
import { getMediaScaleFactor, media } from "./media";
import { restoreGuard } from "./session";

/** 文字图层上限（与 Rust MAX_TEXT_LAYERS 一致，frame-editor design §9）。 */
export const MAX_TEXT_LAYERS = 16;

export const useText = ref(false);
export const textLayers = ref<CanvasTextLayer[]>([
  {
    id: "layer-1",
    text: "表情工坊",
    x: 24,
    y: 24,
    size: 42,
    color: "#ffffff",
    strokeWidth: 2,
    strokeColor: "#000000",
    useBox: false,
    boxColor: "#000000",
    boxOpacity: 0.60,
    visible: true,
    rotation: 0,
    arcRadius: 0,
    isItalic: false,
    shadowOffset: 0,
    shadowColor: "#000000",
  },
]);
export const activeLayerId = ref<string>("layer-1");

export const activeLayer = computed(() => {
  return textLayers.value.find((l) => l.id === activeLayerId.value) || textLayers.value[0];
});

export function addTextLayer(): void {
  if (textLayers.value.length >= MAX_TEXT_LAYERS) return;
  useText.value = true;
  const newIndex = textLayers.value.length + 1;
  const id = `layer-${Date.now()}`;
  const scaleFactor = getMediaScaleFactor();
  const scaledSize = Math.min(512, Math.max(12, Math.round(32 * scaleFactor)));
  const scaledStroke = Math.max(1, Math.round(2 * scaleFactor));
  const stepY = Math.round(56 * scaleFactor);
  const defaultX = media.value
    ? Math.max(0, Math.min(Math.max(0, media.value.width - 20), Math.max(16, Math.round(media.value.width * 0.08))))
    : 24;
  const maxY = media.value ? Math.max(0, media.value.height - scaledSize - 12) : 0;
  const defaultY = media.value
    ? Math.max(0, Math.min(maxY, Math.round(24 * scaleFactor) + (newIndex - 1) * stepY))
    : 24 + (newIndex - 1) * 60;
  const newLayer: CanvasTextLayer = {
    id,
    text: newIndex === 2 ? "第二行吐槽" : `文字图层 ${newIndex}`,
    x: defaultX,
    y: defaultY,
    size: scaledSize,
    color: "#ffffff",
    strokeWidth: scaledStroke,
    strokeColor: "#000000",
    useBox: false,
    boxColor: "#000000",
    boxOpacity: 0.60,
    visible: true,
    rotation: 0,
    arcRadius: 0,
    isItalic: false,
    shadowOffset: 0,
    shadowColor: "#000000",
  };
  textLayers.value.push(newLayer);
  activeLayerId.value = id;
}

export function removeTextLayer(id: string): void {
  if (textLayers.value.length <= 1) return;
  const index = textLayers.value.findIndex((l) => l.id === id);
  if (index === -1) return;
  textLayers.value.splice(index, 1);
  if (activeLayerId.value === id) {
    const nextLayer = textLayers.value[Math.max(0, index - 1)];
    activeLayerId.value = nextLayer ? nextLayer.id : textLayers.value[0].id;
  }
}

export function toggleLayerVisibility(layer: CanvasTextLayer): void {
  layer.visible = !layer.visible;
}

/* ---------- 逐帧文字：显示范围（frameSpan，源视频时间锚点） ---------- */

let frameLayerSeq = 0;

/**
 * 新增一个只在 span 范围内显示的文字图层，文字中心放在 centre（源像素，通常是输出画面中心），并设为当前图层。
 * 达到 MAX_TEXT_LAYERS 时不新增并返回 null，否则返回新图层 id。帧号 ↔ span 的换算见 state/frames.ts。
 */
export function addTextLayerForFrames(
  span: FrameSpan,
  centre: { x: number; y: number },
  text = "逐帧文字",
): string | null {
  if (textLayers.value.length >= MAX_TEXT_LAYERS) return null;
  useText.value = true;
  frameLayerSeq += 1;
  const id = `layer-${Date.now()}-${frameLayerSeq}`;
  const scaleFactor = getMediaScaleFactor();
  const size = Math.min(512, Math.max(12, Math.round(32 * scaleFactor)));
  const estimatedWidth = Math.max(1, text.length) * size;
  textLayers.value.push({
    id,
    text,
    x: Math.max(0, Math.round(centre.x - estimatedWidth / 2)),
    y: Math.max(0, Math.round(centre.y - size / 2)),
    size,
    color: "#ffffff",
    strokeWidth: Math.max(1, Math.round(2 * scaleFactor)),
    strokeColor: "#000000",
    useBox: false,
    boxColor: "#000000",
    boxOpacity: 0.6,
    visible: true,
    rotation: 0,
    arcRadius: 0,
    isItalic: false,
    shadowOffset: 0,
    shadowColor: "#000000",
    frameSpan: normalizeSpan(span),
  });
  activeLayerId.value = id;
  return id;
}

/** 设置图层显示范围（起止颠倒时自动交换）；null = 全部帧（删除 frameSpan 字段）。 */
export function setLayerFrameSpan(id: string, span: FrameSpan | null): void {
  const layer = textLayers.value.find((l) => l.id === id);
  if (!layer) return;
  if (span) {
    layer.frameSpan = normalizeSpan(span);
  } else if (layer.frameSpan !== undefined) {
    delete layer.frameSpan;
  }
}

/** 清除所有图层的显示范围（更换视频时：旧视频的源时间锚点没有意义）。 */
export function clearLayerFrameSpans(): void {
  for (const layer of textLayers.value) {
    if (layer.frameSpan !== undefined) delete layer.frameSpan;
  }
}

/**
 * 剪辑模式：图层在源视频时间 ms 是否显示（没有 frameSpan 时始终显示）。frameMs 为一帧在源视频中的时长，
 * 使范围末帧之后的一帧时间内仍显示（见 frameMath.spanContainsTime）；按当前播放头判断请用 frames.isLayerVisibleAtPlayhead。
 */
export function isLayerVisibleAt(layer: CanvasTextLayer, ms: number, frameMs = 0): boolean {
  return spanContainsTime(layer.frameSpan, ms, frameMs);
}

export const text = computed({
  get: () => activeLayer.value?.text ?? "",
  set: (v: string) => {
    if (activeLayer.value) {
      activeLayer.value.text = v;
      if (v.trim().length > 0 && !restoreGuard.active) {
        useText.value = true;
      }
    }
  },
});
export const textX = computed({
  get: () => activeLayer.value?.x ?? 0,
  set: (v: number) => { if (activeLayer.value) activeLayer.value.x = v; },
});
export const textY = computed({
  get: () => activeLayer.value?.y ?? 0,
  set: (v: number) => { if (activeLayer.value) activeLayer.value.y = v; },
});
export const textSize = computed({
  get: () => activeLayer.value?.size ?? 28,
  set: (v: number) => {
    if (activeLayer.value) {
      activeLayer.value.size = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textColor = computed({
  get: () => activeLayer.value?.color ?? "#ffffff",
  set: (v: string) => {
    if (activeLayer.value) {
      activeLayer.value.color = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textStrokeWidth = computed({
  get: () => activeLayer.value?.strokeWidth ?? 0,
  set: (v: number) => {
    if (activeLayer.value) {
      activeLayer.value.strokeWidth = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textStrokeColor = computed({
  get: () => activeLayer.value?.strokeColor ?? "#000000",
  set: (v: string) => {
    if (activeLayer.value) {
      activeLayer.value.strokeColor = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textUseBox = computed({
  get: () => activeLayer.value?.useBox ?? false,
  set: (v: boolean) => {
    if (activeLayer.value) {
      activeLayer.value.useBox = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textBoxColor = computed({
  get: () => activeLayer.value?.boxColor ?? "#000000",
  set: (v: string) => { if (activeLayer.value) activeLayer.value.boxColor = v; },
});
export const textBoxOpacity = computed({
  get: () => activeLayer.value?.boxOpacity ?? 0.6,
  set: (v: number) => { if (activeLayer.value) activeLayer.value.boxOpacity = v; },
});
export const textRotation = computed({
  get: () => activeLayer.value?.rotation ?? 0,
  set: (v: number) => {
    if (activeLayer.value) {
      activeLayer.value.rotation = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textArcRadius = computed({
  get: () => activeLayer.value?.arcRadius ?? 0,
  set: (v: number) => {
    if (activeLayer.value) {
      activeLayer.value.arcRadius = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textIsItalic = computed({
  get: () => activeLayer.value?.isItalic ?? false,
  set: (v: boolean) => {
    if (activeLayer.value) {
      activeLayer.value.isItalic = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textShadowOffset = computed({
  get: () => activeLayer.value?.shadowOffset ?? 0,
  set: (v: number) => {
    if (activeLayer.value) {
      activeLayer.value.shadowOffset = v;
      if (!restoreGuard.active) useText.value = true;
    }
  },
});
export const textShadowColor = computed({
  get: () => activeLayer.value?.shadowColor ?? "#000000",
  set: (v: string) => { if (activeLayer.value) activeLayer.value.shadowColor = v; },
});

export function setRotationPreset(deg: number): void {
  textRotation.value = deg;
}

export const hasAdvancedTextActive = computed(() => {
  return Boolean(
    textRotation.value !== 0 ||
    textArcRadius.value !== 0 ||
    textIsItalic.value ||
    textShadowOffset.value > 0
  );
});
