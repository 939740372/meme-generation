// 画面画风特效与全帧画质/色彩精修。
import { computed, reactive, ref } from "vue";
import { VIDEO_FILTERS, type AdjustmentPreset, type VideoFilterKey } from "@/lib/catalog";
import type { ImageAdjustments } from "@/lib/desktop";
import { adjustmentFilterParts, sharpenKernelMatrixFor } from "@/lib/frameMath";
import { onManualParameterChange } from "./exportSettings";
import { showToast } from "./ui";

// 画面画风与速度特效
export const currentVideoFilter = ref<VideoFilterKey>("none");

export const currentFilterOption = computed(
  () => VIDEO_FILTERS.find((f) => f.key === currentVideoFilter.value) || VIDEO_FILTERS[0]
);

export function setVideoFilter(key: VideoFilterKey): void {
  currentVideoFilter.value = key;
  onManualParameterChange();
  showToast(`已应用画风特效: ${currentFilterOption.value.label} · ${currentFilterOption.value.badge}`);
}

// 全帧画质与色彩精修 (亮度、对比度、饱和度、锐化、模糊、色相、暗角)
export const imageAdjustments = reactive<Required<ImageAdjustments>>({
  brightness: 0,
  contrast: 0,
  saturation: 0,
  sharpen: 0,
  blur: 0,
  hue: 0,
  vignette: false,
});

export const hasActiveAdjustments = computed(() => {
  return (
    imageAdjustments.brightness !== 0 ||
    imageAdjustments.contrast !== 0 ||
    imageAdjustments.saturation !== 0 ||
    imageAdjustments.sharpen > 0 ||
    imageAdjustments.blur > 0 ||
    imageAdjustments.hue !== 0 ||
    imageAdjustments.vignette
  );
});

export const activeAdjustmentsSummary = computed(() => {
  const tags: string[] = [];
  if (imageAdjustments.brightness !== 0) {
    tags.push(`亮度${imageAdjustments.brightness > 0 ? `+${imageAdjustments.brightness}` : imageAdjustments.brightness}`);
  }
  if (imageAdjustments.contrast !== 0) {
    tags.push(`对比${imageAdjustments.contrast > 0 ? `+${imageAdjustments.contrast}` : imageAdjustments.contrast}`);
  }
  if (imageAdjustments.saturation !== 0) {
    tags.push(`饱和${imageAdjustments.saturation > 0 ? `+${imageAdjustments.saturation}` : imageAdjustments.saturation}`);
  }
  if (imageAdjustments.sharpen > 0) {
    tags.push(`锐化${imageAdjustments.sharpen}`);
  }
  if (imageAdjustments.blur > 0) {
    tags.push(`模糊${imageAdjustments.blur}`);
  }
  if (imageAdjustments.hue !== 0) {
    tags.push(`色相${imageAdjustments.hue > 0 ? `+${imageAdjustments.hue}°` : `${imageAdjustments.hue}°`}`);
  }
  if (imageAdjustments.vignette) {
    tags.push("暗角");
  }
  return tags.length > 0 ? tags.join(" · ") : "默认原片";
});

export function resetImageAdjustments(silent = false): void {
  imageAdjustments.brightness = 0;
  imageAdjustments.contrast = 0;
  imageAdjustments.saturation = 0;
  imageAdjustments.sharpen = 0;
  imageAdjustments.blur = 0;
  imageAdjustments.hue = 0;
  imageAdjustments.vignette = false;
  if (!silent) {
    showToast("已重置全帧画质与色彩精修");
  }
}

export function applyAdjustmentPreset(preset: AdjustmentPreset): void {
  imageAdjustments.brightness = preset.values.brightness;
  imageAdjustments.contrast = preset.values.contrast;
  imageAdjustments.saturation = preset.values.saturation;
  imageAdjustments.sharpen = preset.values.sharpen;
  imageAdjustments.blur = preset.values.blur;
  imageAdjustments.hue = preset.values.hue;
  imageAdjustments.vignette = preset.values.vignette;
  showToast(`已应用全帧画质预设：${preset.label}`);
}

// 锐化卷积核与画质 CSS 片段由 lib/frameMath 提供，剪辑模式与逐帧模式共用同一实现（输出逐字节不变）
export const sharpenKernelMatrix = computed(() => sharpenKernelMatrixFor(imageAdjustments.sharpen));

export const combinedMediaFilterCss = computed(() => {
  const filters: string[] = [];
  if (currentFilterOption.value.cssFilter && currentFilterOption.value.cssFilter !== "none") {
    filters.push(currentFilterOption.value.cssFilter);
  }
  filters.push(...adjustmentFilterParts(imageAdjustments));
  return filters.length > 0 ? filters.join(" ") : "none";
});
