// 预览舞台几何（源视频像素 ↔ 舞台像素换算）与画布内拖拽：文字、贴纸、裁切框。
import { computed, reactive, ref } from "vue";
import { commitFocusedDraft } from "@/components/ui/dom";
import { hexToRgba } from "@/lib/format";
import type { CanvasTextLayer } from "@/lib/templates";
import { crop } from "./crop";
import { media } from "./media";
import { imageWidth, imageX, imageY } from "./sticker";
import { activeLayerId } from "./textLayers";
import { activeInspectorTab } from "./ui";

// 模板 ref：预览舞台（App.vue 模板中 ref="stageRef"）
export const stageRef = ref<HTMLElement | null>(null);
export const stageSize = reactive({ width: 0, height: 0 });
export const isDraggingText = ref(false);
export const isDraggingImage = ref(false);
export const isResizingImage = ref(false);

export const viewportRect = computed(() => {
  if (!media.value || stageSize.width <= 0 || stageSize.height <= 0) {
    return {
      left: 0,
      top: 0,
      width: stageSize.width || 0,
      height: stageSize.height || 0,
      scale: 1,
    };
  }

  const mediaW = media.value.width;
  const mediaH = media.value.height;
  if (mediaW <= 0 || mediaH <= 0) {
    return {
      left: 0,
      top: 0,
      width: stageSize.width,
      height: stageSize.height,
      scale: 1,
    };
  }

  const scaleW = stageSize.width / mediaW;
  const scaleH = stageSize.height / mediaH;
  const scale = Math.min(scaleW, scaleH);

  const width = Math.round(mediaW * scale);
  const height = Math.round(mediaH * scale);
  const left = Math.round((stageSize.width - width) / 2);
  const top = Math.round((stageSize.height - height) / 2);

  return { left, top, width, height, scale };
});

export function getTextLayerStyle(layer: CanvasTextLayer): Record<string, string | number | undefined> {
  let left = layer.x;
  let top = layer.y;
  let fontSize = layer.size;
  let strokeW = layer.strokeWidth;

  const scale = viewportRect.value.scale;
  if (media.value && scale > 0) {
    left = Math.round(layer.x * scale);
    top = Math.round(layer.y * scale);
    fontSize = Math.max(10, Math.min(Math.round(layer.size * scale), 240));
    if (strokeW > 0) {
      strokeW = Math.max(1, Math.round(layer.strokeWidth * scale));
    }
  }

  const bg = layer.useBox ? hexToRgba(layer.boxColor, layer.boxOpacity) : "transparent";

  const styles: Record<string, string | number | undefined> = {
    left: `${left}px`,
    top: `${top}px`,
    color: layer.color,
    fontSize: `${fontSize}px`,
    backgroundColor: bg,
    paintOrder: "stroke fill",
  };
  if (strokeW > 0) {
    styles["-webkit-text-stroke"] = `${strokeW}px ${layer.strokeColor}`;
  }
  if (layer.shadowOffset && layer.shadowOffset > 0) {
    const sOffset = Math.max(1, Math.round(layer.shadowOffset * scale));
    const sCol = layer.shadowColor || "#000000";
    styles.textShadow = `${sOffset}px ${sOffset}px 2px ${sCol}`;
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

export function getArcCharStyle(layer: CanvasTextLayer, charIdx: number, totalChars: number): Record<string, string | number | undefined> {
  if (totalChars <= 1) return {};
  const arc = layer.arcRadius ?? 0;
  const t = (charIdx - (totalChars - 1) / 2) / ((totalChars - 1) / 2);
  const maxAngle = 70 * (arc / 100);
  const deltaTheta = t * (maxAngle / 2);
  const dropAmplitude = (arc / 100) * 20;
  const deltaY = dropAmplitude * (t * t);
  return {
    display: "inline-block",
    transform: `translateY(${deltaY.toFixed(1)}px) rotate(${deltaTheta.toFixed(1)}deg)`,
    transformOrigin: "center center",
  };
}

export const imageDisplayLeft = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return imageX.value;
  return Math.round(imageX.value * viewportRect.value.scale);
});

export const imageDisplayTop = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return imageY.value;
  return Math.round(imageY.value * viewportRect.value.scale);
});

export const imageDisplayWidth = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return imageWidth.value;
  return Math.max(28, Math.round(imageWidth.value * viewportRect.value.scale));
});

export function updateStageSize(): void {
  if (stageRef.value) {
    stageSize.width = stageRef.value.clientWidth;
    stageSize.height = stageRef.value.clientHeight;
  }
}

export function startDragText(layer: CanvasTextLayer, event: PointerEvent): void {
  if (!media.value || !stageRef.value) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  activeLayerId.value = layer.id;
  activeInspectorTab.value = "text";
  isDraggingText.value = true;
  const startClientX = event.clientX;
  const startClientY = event.clientY;
  const initX = layer.x;
  const initY = layer.y;
  const scale = viewportRect.value.scale;
  if (scale <= 0) return;

  const onPointerMove = (e: PointerEvent): void => {
    const deltaX = (e.clientX - startClientX) / scale;
    const deltaY = (e.clientY - startClientY) / scale;
    const newX = Math.round(initX + deltaX);
    const newY = Math.round(initY + deltaY);
    layer.x = Math.max(0, Math.min(media.value!.width - 20, newX));
    layer.y = Math.max(0, Math.min(media.value!.height - 20, newY));
  };

  const onPointerUp = (): void => {
    isDraggingText.value = false;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}

export function startDragImage(event: PointerEvent): void {
  if (!media.value || !stageRef.value) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  activeInspectorTab.value = "media";
  isDraggingImage.value = true;
  const startClientX = event.clientX;
  const startClientY = event.clientY;
  const initX = imageX.value;
  const initY = imageY.value;
  const scale = viewportRect.value.scale;
  if (scale <= 0) return;

  const onPointerMove = (e: PointerEvent): void => {
    const deltaX = (e.clientX - startClientX) / scale;
    const deltaY = (e.clientY - startClientY) / scale;
    const newX = Math.round(initX + deltaX);
    const newY = Math.round(initY + deltaY);
    imageX.value = Math.max(0, Math.min(media.value!.width - 20, newX));
    imageY.value = Math.max(0, Math.min(media.value!.height - 20, newY));
  };

  const onPointerUp = (): void => {
    isDraggingImage.value = false;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}

export function startResizeImage(event: PointerEvent): void {
  if (!media.value || !stageRef.value) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  activeInspectorTab.value = "media";
  isResizingImage.value = true;
  const startClientX = event.clientX;
  const initWidth = imageWidth.value;
  const scale = viewportRect.value.scale;
  if (scale <= 0) return;

  const onPointerMove = (e: PointerEvent): void => {
    const deltaX = (e.clientX - startClientX) / scale;
    const newWidth = Math.round(initWidth + deltaX);
    imageWidth.value = Math.max(20, Math.min(media.value!.width, newWidth));
  };

  const onPointerUp = (): void => {
    isResizingImage.value = false;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}

export const cropDisplayLeft = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return crop.x;
  return Math.round(crop.x * viewportRect.value.scale);
});

export const cropDisplayTop = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return crop.y;
  return Math.round(crop.y * viewportRect.value.scale);
});

export const cropDisplayWidth = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return crop.width;
  return Math.max(16, Math.round(crop.width * viewportRect.value.scale));
});

export const cropDisplayHeight = computed(() => {
  if (!media.value || viewportRect.value.scale <= 0) return crop.height;
  return Math.max(16, Math.round(crop.height * viewportRect.value.scale));
});

export const isCropNearTop = computed(() => cropDisplayTop.value < 28);

export const isDraggingCrop = ref(false);
export const activeCropHandle = ref<string | null>(null);

export function startDragCrop(event: PointerEvent): void {
  if (!media.value || !stageRef.value) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  activeInspectorTab.value = "canvas";
  isDraggingCrop.value = true;
  activeCropHandle.value = "move";

  const startClientX = event.clientX;
  const startClientY = event.clientY;
  const initX = crop.x;
  const initY = crop.y;
  const scale = viewportRect.value.scale;
  if (scale <= 0) return;

  const maxX = Math.max(0, media.value.width - crop.width);
  const maxY = Math.max(0, media.value.height - crop.height);

  const onPointerMove = (e: PointerEvent): void => {
    const deltaX = (e.clientX - startClientX) / scale;
    const deltaY = (e.clientY - startClientY) / scale;
    crop.x = Math.max(0, Math.min(maxX, Math.round(initX + deltaX)));
    crop.y = Math.max(0, Math.min(maxY, Math.round(initY + deltaY)));
  };

  const onPointerUp = (): void => {
    isDraggingCrop.value = false;
    activeCropHandle.value = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}

export function startResizeCrop(handle: string, event: PointerEvent): void {
  if (!media.value || !stageRef.value) return;
  commitFocusedDraft();
  event.preventDefault();
  event.stopPropagation();
  activeInspectorTab.value = "canvas";
  isDraggingCrop.value = true;
  activeCropHandle.value = handle;

  const startClientX = event.clientX;
  const startClientY = event.clientY;
  const initX = crop.x;
  const initY = crop.y;
  const initW = crop.width;
  const initH = crop.height;
  const scale = viewportRect.value.scale;
  if (scale <= 0) return;

  const minW = 20;
  const minH = 20;
  const mediaW = media.value.width;
  const mediaH = media.value.height;

  const onPointerMove = (e: PointerEvent): void => {
    const deltaX = (e.clientX - startClientX) / scale;
    const deltaY = (e.clientY - startClientY) / scale;

    if (handle.includes("e")) {
      const maxW = mediaW - initX;
      crop.width = Math.max(minW, Math.min(maxW, Math.round(initW + deltaX)));
    } else if (handle.includes("w")) {
      const targetX = Math.round(initX + deltaX);
      const clampedX = Math.max(0, Math.min(initX + initW - minW, targetX));
      crop.x = clampedX;
      crop.width = Math.round(initW + (initX - clampedX));
    }

    if (handle.includes("s")) {
      const maxH = mediaH - initY;
      crop.height = Math.max(minH, Math.min(maxH, Math.round(initH + deltaY)));
    } else if (handle.includes("n")) {
      const targetY = Math.round(initY + deltaY);
      const clampedY = Math.max(0, Math.min(initY + initH - minH, targetY));
      crop.y = clampedY;
      crop.height = Math.round(initH + (initY - clampedY));
    }
  };

  const onPointerUp = (): void => {
    isDraggingCrop.value = false;
    activeCropHandle.value = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}
