// 画面画风特效与全帧画质/色彩精修。
import { computed, reactive, ref } from "vue";
import { VIDEO_FILTERS, type AdjustmentPreset, type VideoFilterKey } from "@/lib/catalog";
import type { ImageAdjustments } from "@/lib/desktop";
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
  showToast(`已应用全帧画质预设：${preset.icon} ${preset.label}`);
}

export const sharpenKernelMatrix = computed(() => {
  const k = Number(((imageAdjustments.sharpen / 100) * 1.6).toFixed(3));
  const center = Number((1 + 4 * k).toFixed(3));
  const neg = Number((-k).toFixed(3));
  return `0 ${neg} 0 ${neg} ${center} ${neg} 0 ${neg} 0`;
});

export const combinedMediaFilterCss = computed(() => {
  const filters: string[] = [];
  if (currentFilterOption.value.cssFilter && currentFilterOption.value.cssFilter !== "none") {
    filters.push(currentFilterOption.value.cssFilter);
  }
  if (imageAdjustments.brightness !== 0) {
    const bPct = Math.max(20, Math.round(100 + imageAdjustments.brightness * 0.65));
    filters.push(`brightness(${bPct}%)`);
  }
  if (imageAdjustments.contrast !== 0) {
    const cPct = Math.max(10, Math.round(100 + imageAdjustments.contrast));
    filters.push(`contrast(${cPct}%)`);
  }
  if (imageAdjustments.saturation !== 0) {
    const sPct =
      imageAdjustments.saturation >= 0
        ? Math.round(100 + imageAdjustments.saturation * 1.5)
        : Math.max(0, Math.round(100 + imageAdjustments.saturation));
    filters.push(`saturate(${sPct}%)`);
  }
  if (imageAdjustments.hue !== 0) {
    filters.push(`hue-rotate(${imageAdjustments.hue}deg)`);
  }
  if (imageAdjustments.blur > 0) {
    const px = ((imageAdjustments.blur / 100) * 8).toFixed(2);
    filters.push(`blur(${px}px)`);
  }
  if (imageAdjustments.sharpen > 0) {
    filters.push("url(#studio-sharpen-filter)");
  }
  return filters.length > 0 ? filters.join(" ") : "none";
});
