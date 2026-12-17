// 工作区级操作：可导出判断、导出计划快照、导入视频与默认参数、重置工作区。
import { computed, nextTick } from "vue";
import { PRESETS } from "@/lib/catalog";
import {
  pickVideo,
  probeMedia,
  type MediaInfo,
  type RenderPlan,
} from "@/lib/desktop";
import { readableError } from "@/lib/format";
import { clearDraftFromStorage } from "@/lib/templates";
import {
  bgmDuration,
  bgmName,
  bgmOverlay,
  bgmPath,
  bgmVolume,
  isPlayingActiveBgm,
  origAudioVolume,
  pauseSfxAudioPlayer,
  playingSfxId,
} from "./audio";
import { crop, useCrop } from "./crop";
import { clearDraftAutoSaveTimer } from "./drafts";
import {
  currentVideoFilter,
  hasActiveAdjustments,
  imageAdjustments,
  resetImageAdjustments,
} from "./effects";
import {
  applyPreset,
  currentQuality,
  defaultOutputPath,
  ensureFormatExtension,
  exportFormat,
  fps,
  hwAccelPolicy,
  includeAudio,
  outputPath,
  outputWidth,
  selectedPresetId,
} from "./exportSettings";
import { inputPath, media } from "./media";
import { setupVideoPreview } from "./playback";
import { errorMessage, isBusy, status, statusMessage } from "./session";
import { updateStageSize } from "./stage";
import { imagePath, imagePreviewUrl, imageWidth, imageX, imageY, useImage } from "./sticker";
import { activeLayerId, textLayers, useText } from "./textLayers";
import { endSecs, startSecs } from "./timeline";
import { showToast } from "./ui";

export const canRender = computed(
  () => Boolean(media.value && inputPath.value && outputPath.value && !isBusy.value),
);

export function applyMediaDefaults(nextMedia: MediaInfo): void {
  const suggestedEnd = Math.min(nextMedia.durationSecs, 3);
  endSecs.value = Number(suggestedEnd.toFixed(2));
  applyPreset(PRESETS[1]); // 默认应用微信大表情 (320px, 12fps)
  crop.x = 0;
  crop.y = 0;
  crop.width = nextMedia.width;
  crop.height = nextMedia.height;

  // 若当前尚未启用文字图层且仅有默认图层，按源视频分辨率自适应设置合理的默认字号与位置
  const scaleFactor = Math.max(0.5, Math.min(4.0, nextMedia.width / 480));
  if (!useText.value && textLayers.value.length === 1) {
    const firstLayer = textLayers.value[0];
    const scaledSize = Math.min(512, Math.max(16, Math.round(38 * scaleFactor)));
    const scaledStroke = Math.max(2, Math.round(2.5 * scaleFactor));
    const estW = Math.max(1, firstLayer.text.length) * scaledSize;
    firstLayer.size = scaledSize;
    firstLayer.strokeWidth = scaledStroke;
    firstLayer.x = Math.max(16, Math.round((nextMedia.width - estW) / 2));
    firstLayer.y = Math.max(16, Math.round(nextMedia.height * 0.78));
  }

  nextTick(() => {
    updateStageSize();
  });
}

export async function chooseVideo(): Promise<void> {
  if (isBusy.value) {
    return;
  }
  errorMessage.value = "";
  status.value = "probing";
  statusMessage.value = "正在选择视频…";

  try {
    const selected = await pickVideo();
    if (!selected) {
      status.value = media.value ? "ready" : "idle";
      statusMessage.value = media.value ? "保留当前视频。" : "选择一个视频开始制作。";
      return;
    }

    inputPath.value = selected;
    statusMessage.value = "正在读取视频信息…";
    const nextMedia = await probeMedia(selected);
    media.value = nextMedia;
    applyMediaDefaults(nextMedia);
    setupVideoPreview(selected);
    outputPath.value = defaultOutputPath(selected, exportFormat.value);
    status.value = "ready";
    statusMessage.value = "视频已就绪，可以调整参数并导出。";
  } catch (error) {
    status.value = "failed";
    errorMessage.value = readableError(error);
    statusMessage.value = "无法读取这个视频。";
  }
}

export function buildRenderPlan(): RenderPlan {
  const finalOut = ensureFormatExtension(outputPath.value.trim(), exportFormat.value);
  const activeLayers = textLayers.value
    .filter((l) => l.visible && l.text.trim().length > 0)
    .map((l) => ({
      id: l.id,
      text: l.text,
      x: Number(l.x),
      y: Number(l.y),
      size: Number(l.size),
      color: l.color,
      strokeWidth: Number(l.strokeWidth),
      strokeColor: l.strokeColor,
      useBox: Boolean(l.useBox),
      boxColor: l.boxColor,
      boxOpacity: Number(l.boxOpacity),
      visible: true,
      rotation: l.rotation ? Number(l.rotation) : 0,
      arcRadius: l.arcRadius ? Number(l.arcRadius) : 0,
      isItalic: Boolean(l.isItalic),
      shadowOffset: l.shadowOffset ? Number(l.shadowOffset) : 0,
      shadowColor: l.shadowColor || "#000000",
    }));

  return {
    inputPath: inputPath.value,
    outputPath: finalOut,
    format: exportFormat.value,
    includeAudio: includeAudio.value,
    hwAccel: hwAccelPolicy.value,
    startSecs: Number(startSecs.value),
    endSecs: Number(endSecs.value),
    crop: useCrop.value ? { ...crop } : null,
    outputWidth: Number(outputWidth.value),
    fps: Number(fps.value),
    quality: currentQuality.value,
    videoFilter: currentVideoFilter.value !== "none" ? currentVideoFilter.value : undefined,
    imageAdjustments: hasActiveAdjustments.value
      ? {
          brightness: Number(imageAdjustments.brightness),
          contrast: Number(imageAdjustments.contrast),
          saturation: Number(imageAdjustments.saturation),
          sharpen: Number(imageAdjustments.sharpen),
          blur: Number(imageAdjustments.blur),
          hue: Number(imageAdjustments.hue),
          vignette: Boolean(imageAdjustments.vignette),
        }
      : null,
    textOverlay: useText.value && activeLayers.length > 0 ? activeLayers[0] : null,
    textLayers: useText.value && activeLayers.length > 0 ? activeLayers : null,
    imageOverlay:
      useImage.value && imagePath.value
        ? {
            path: imagePath.value,
            x: Number(imageX.value),
            y: Number(imageY.value),
            width: Number(imageWidth.value),
          }
        : null,
    hasAudio: media.value?.hasAudio ?? true,
    bgmOverlay: bgmOverlay.value,
    sourceWidth: media.value?.width,
    sourceHeight: media.value?.height,
  };
}

export function resetWorkspace(): void {
  clearDraftAutoSaveTimer();
  clearDraftFromStorage();
  media.value = null;
  inputPath.value = "";
  outputPath.value = "";
  setupVideoPreview("");
  startSecs.value = 0;
  endSecs.value = 3;
  useCrop.value = false;
  crop.x = 0;
  crop.y = 0;
  crop.width = 480;
  crop.height = 270;
  outputWidth.value = 480;
  fps.value = 12;
  currentQuality.value = "medium";
  selectedPresetId.value = "custom";
  exportFormat.value = "gif";
  includeAudio.value = true;
  hwAccelPolicy.value = "auto";
  currentVideoFilter.value = "none";
  resetImageAdjustments(true);
  bgmPath.value = "";
  bgmName.value = "";
  bgmDuration.value = 0;
  bgmVolume.value = 100;
  origAudioVolume.value = 100;
  pauseSfxAudioPlayer();
  playingSfxId.value = null;
  isPlayingActiveBgm.value = false;
  useText.value = false;
  textLayers.value = [
    {
      id: "layer-1",
      text: "输入文字",
      x: 20,
      y: 40,
      size: 28,
      color: "#ffffff",
      strokeWidth: 2,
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
    },
  ];
  activeLayerId.value = "layer-1";
  useImage.value = false;
  imagePath.value = "";
  imagePreviewUrl.value = "";
  status.value = "idle";
  statusMessage.value = "选择一个视频开始制作。";
  errorMessage.value = "";
  showToast("工作区已重置为初始状态");
}
