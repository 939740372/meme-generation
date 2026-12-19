// 草稿自动暂存（防抖写入 localStorage）与启动时恢复。
import { computed, watch } from "vue";
import type { VideoFilterKey } from "@/lib/catalog";
import { probeMedia, readFileAsDataUrl } from "@/lib/desktop";
import { normalizeSpan } from "@/lib/frameMath";
import {
  loadDraftFromStorage,
  saveDraftToStorage,
  type CanvasTextLayer,
  type StudioDraft,
} from "@/lib/templates";
import { bgmName, bgmOverlay, bgmPath, bgmVolume, origAudioVolume } from "./audio";
import { crop, useCrop } from "./crop";
import {
  currentVideoFilter,
  hasActiveAdjustments,
  imageAdjustments,
  resetImageAdjustments,
} from "./effects";
import {
  currentQuality,
  customQualityLevel,
  defaultOutputPath,
  exportFormat,
  fps,
  hwAccelPolicy,
  includeAudio,
  outputPath,
  outputWidth,
  selectedPresetId,
} from "./exportSettings";
import { frameEditsBySource, frameEditsForDraft, restoreFrameEditsFromDraft } from "./frames";
import { inputPath, media } from "./media";
import { setupVideoPreview } from "./playback";
import { errorMessage, restoreGuard, status, statusMessage } from "./session";
import { imagePath, imagePreviewUrl, imageWidth, imageX, imageY, useImage } from "./sticker";
import {
  activeLayerId,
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
  useText,
} from "./textLayers";
import { endSecs, startSecs } from "./timeline";
import { showToast } from "./ui";

// 草稿自动暂存与恢复
let draftAutoSaveTimer: ReturnType<typeof setTimeout> | null = null;

/** 草稿中的图层：补齐旧草稿缺少的字段；逐帧显示范围（frameSpan）无效时丢弃。 */
function restoredDraftLayer(l: CanvasTextLayer): CanvasTextLayer {
  const layer: CanvasTextLayer = {
    ...l,
    x: Math.max(0, Math.round(Number(l.x) || 0)),
    y: Math.max(0, Math.round(Number(l.y) || 0)),
    rotation: l.rotation ?? 0,
    arcRadius: l.arcRadius ?? 0,
    isItalic: Boolean(l.isItalic),
    shadowOffset: l.shadowOffset ?? 0,
    shadowColor: l.shadowColor ?? "#000000",
  };
  const span: unknown = l.frameSpan;
  if (
    span &&
    typeof span === "object" &&
    Number.isFinite((span as { startMs?: unknown }).startMs) &&
    Number.isFinite((span as { endMs?: unknown }).endMs)
  ) {
    layer.frameSpan = normalizeSpan(span as { startMs: number; endMs: number });
  } else {
    delete layer.frameSpan;
  }
  return layer;
}

export function buildCurrentDraft(): StudioDraft {
  return {
    version: 1,
    updatedAt: Date.now(),
    inputPath: inputPath.value,
    outputPath: outputPath.value,
    startSecs: Number(startSecs.value),
    endSecs: Number(endSecs.value),
    useCrop: useCrop.value,
    crop: { ...crop },
    outputWidth: Number(outputWidth.value),
    fps: Number(fps.value),
    quality: currentQuality.value,
    ...(customQualityLevel.value !== null ? { qualityLevel: customQualityLevel.value } : {}),
    format: exportFormat.value,
    includeAudio: includeAudio.value,
    hwAccel: hwAccelPolicy.value,
    videoFilter: currentVideoFilter.value,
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
    selectedPresetId: selectedPresetId.value,
    useText: useText.value,
    text: text.value,
    textX: Number(textX.value),
    textY: Number(textY.value),
    textSize: Number(textSize.value),
    textColor: textColor.value,
    textStrokeWidth: Number(textStrokeWidth.value),
    textStrokeColor: textStrokeColor.value,
    textUseBox: Boolean(textUseBox.value),
    textBoxColor: textBoxColor.value,
    textBoxOpacity: Number(textBoxOpacity.value),
    textRotation: Number(textRotation.value || 0),
    textArcRadius: Number(textArcRadius.value || 0),
    textIsItalic: Boolean(textIsItalic.value),
    textShadowOffset: Number(textShadowOffset.value || 0),
    textShadowColor: textShadowColor.value,
    textLayers: JSON.parse(JSON.stringify(textLayers.value)),
    activeLayerId: activeLayerId.value,
    useImage: useImage.value,
    imagePath: imagePath.value,
    imageX: Number(imageX.value),
    imageY: Number(imageY.value),
    imageWidth: Number(imageWidth.value),
    hasAudio: media.value?.hasAudio ?? true,
    bgmOverlay: bgmOverlay.value,
    sourceWidth: media.value?.width,
    sourceHeight: media.value?.height,
    frameEditsBySource: frameEditsForDraft(),
  };
}

export function queueDraftSave(): void {
  if (restoreGuard.active) return;
  if (draftAutoSaveTimer) {
    clearTimeout(draftAutoSaveTimer);
  }
  draftAutoSaveTimer = setTimeout(() => {
    if (!inputPath.value && !text.value && !useCrop.value && !bgmPath.value && !hasActiveAdjustments.value) {
      return;
    }
    saveDraftToStorage(buildCurrentDraft());
  }, 400);
}

export const hasActiveDraftOrMedia = computed(() => {
  return Boolean(
    media.value ||
      inputPath.value ||
      text.value ||
      useCrop.value ||
      useImage.value ||
      bgmPath.value ||
      hasActiveAdjustments.value
  );
});

// 清除尚未触发的草稿暂存定时器（原 resetWorkspace / onBeforeUnmount 中的同名逻辑）
export function clearDraftAutoSaveTimer(): void {
  if (draftAutoSaveTimer) {
    clearTimeout(draftAutoSaveTimer);
  }
}

export async function restoreDraftIfAvailable(): Promise<void> {
  const draft = loadDraftFromStorage();
  if (!draft) return;

  restoreGuard.active = true;
  try {
    if (draft.inputPath) {
      try {
        const nextMedia = await probeMedia(draft.inputPath);
        media.value = nextMedia;
        inputPath.value = draft.inputPath;
        setupVideoPreview(draft.inputPath, nextMedia.mediaKind);
        outputPath.value = draft.outputPath || defaultOutputPath(draft.inputPath, draft.format);
        startSecs.value = draft.startSecs;
        endSecs.value = draft.endSecs;
        useCrop.value = draft.useCrop;
        crop.x = draft.crop.x;
        crop.y = draft.crop.y;
        crop.width = draft.crop.width;
        crop.height = draft.crop.height;
        outputWidth.value = draft.outputWidth;
        fps.value = draft.fps;
        currentQuality.value = draft.quality;
        customQualityLevel.value =
          typeof draft.qualityLevel === "number" && Number.isFinite(draft.qualityLevel)
            ? Math.min(100, Math.max(10, Math.round(draft.qualityLevel)))
            : null;
        exportFormat.value = draft.format;
        if (draft.includeAudio !== undefined) {
          includeAudio.value = draft.includeAudio;
        }
        if (draft.hwAccel) {
          hwAccelPolicy.value = draft.hwAccel;
        }
        if (draft.bgmOverlay) {
          bgmPath.value = draft.bgmOverlay.path;
          const slashIdx = Math.max(draft.bgmOverlay.path.lastIndexOf("/"), draft.bgmOverlay.path.lastIndexOf("\\"));
          bgmName.value = slashIdx >= 0 ? draft.bgmOverlay.path.slice(slashIdx + 1) : draft.bgmOverlay.path;
          if (draft.bgmOverlay.volume !== undefined) {
            bgmVolume.value = Math.round(draft.bgmOverlay.volume * 100);
          }
          if (draft.bgmOverlay.origVolume !== undefined) {
            origAudioVolume.value = Math.round(draft.bgmOverlay.origVolume * 100);
          }
        }
        currentVideoFilter.value = (draft.videoFilter as VideoFilterKey) || "none";
        if (draft.imageAdjustments) {
          imageAdjustments.brightness = draft.imageAdjustments.brightness ?? 0;
          imageAdjustments.contrast = draft.imageAdjustments.contrast ?? 0;
          imageAdjustments.saturation = draft.imageAdjustments.saturation ?? 0;
          imageAdjustments.sharpen = draft.imageAdjustments.sharpen ?? 0;
          imageAdjustments.blur = draft.imageAdjustments.blur ?? 0;
          imageAdjustments.hue = draft.imageAdjustments.hue ?? 0;
          imageAdjustments.vignette = Boolean(draft.imageAdjustments.vignette);
        } else {
          resetImageAdjustments(true);
        }
        selectedPresetId.value = draft.selectedPresetId;
        useText.value = draft.useText;
        if (draft.textLayers && draft.textLayers.length > 0) {
          textLayers.value = draft.textLayers.map(restoredDraftLayer);
          activeLayerId.value = draft.activeLayerId || draft.textLayers[0].id;
        } else if (draft.text) {
          textLayers.value = [
            {
              id: "layer-1",
              text: draft.text,
              x: draft.textX ?? 20,
              y: draft.textY ?? 40,
              size: draft.textSize ?? 28,
              color: draft.textColor ?? "#ffffff",
              strokeWidth: draft.textStrokeWidth ?? 2,
              strokeColor: draft.textStrokeColor ?? "#000000",
              useBox: draft.textUseBox ?? false,
              boxColor: draft.textBoxColor ?? "#000000",
              boxOpacity: draft.textBoxOpacity ?? 0.6,
              visible: true,
              rotation: draft.textRotation ?? 0,
              arcRadius: draft.textArcRadius ?? 0,
              isItalic: Boolean(draft.textIsItalic),
              shadowOffset: draft.textShadowOffset ?? 0,
              shadowColor: draft.textShadowColor ?? "#000000",
            },
          ];
          activeLayerId.value = "layer-1";
        }
        // 逐帧修改以源时间为键，与视频文件绑定：只在视频成功恢复时恢复（旧草稿没有该字段时为空）
        restoreFrameEditsFromDraft(draft.frameEditsBySource);
        useImage.value = draft.useImage;
        imagePath.value = draft.imagePath;
        imageX.value = draft.imageX;
        imageY.value = draft.imageY;
        imageWidth.value = draft.imageWidth;
        if (draft.imagePath) {
          readFileAsDataUrl(draft.imagePath).then((url) => {
            if (url) imagePreviewUrl.value = url;
          });
        }
        status.value = "ready";
        statusMessage.value = "已自动还原上次编辑草稿。";
        showToast("已自动恢复上次编辑草稿");
      } catch {
        errorMessage.value = "上次编辑的视频文件已移动或无法访问，已恢复排版参数。";
        useText.value = draft.useText;
        if (draft.textLayers && draft.textLayers.length > 0) {
          textLayers.value = draft.textLayers.map(restoredDraftLayer);
          activeLayerId.value = draft.activeLayerId || draft.textLayers[0].id;
        } else if (draft.text) {
          textLayers.value = [
            {
              id: "layer-1",
              text: draft.text,
              x: draft.textX ?? 20,
              y: draft.textY ?? 40,
              size: draft.textSize ?? 28,
              color: draft.textColor ?? "#ffffff",
              strokeWidth: draft.textStrokeWidth ?? 2,
              strokeColor: draft.textStrokeColor ?? "#000000",
              useBox: draft.textUseBox ?? false,
              boxColor: draft.textBoxColor ?? "#000000",
              boxOpacity: draft.textBoxOpacity ?? 0.6,
              visible: true,
              rotation: draft.textRotation ?? 0,
              arcRadius: draft.textArcRadius ?? 0,
              isItalic: Boolean(draft.textIsItalic),
              shadowOffset: draft.textShadowOffset ?? 0,
              shadowColor: draft.textShadowColor ?? "#000000",
            },
          ];
          activeLayerId.value = "layer-1";
        }
      }
    }
  } finally {
    restoreGuard.active = false;
  }
}

// 在 App setup 中调用（而不是在模块导入期）：按原顺序创建三个草稿暂存监听器，
// 避免导入期求值 36 个监听源，并让监听器归属 App 组件作用域、保持刷新顺序。
export function installDraftAutosave(): void {
  watch(
    [
      inputPath,
      outputPath,
      startSecs,
      endSecs,
      useCrop,
      () => crop.x,
      () => crop.y,
      () => crop.width,
      () => crop.height,
      outputWidth,
      fps,
      currentQuality,
      customQualityLevel,
      exportFormat,
      includeAudio,
      hwAccelPolicy,
      currentVideoFilter,
      selectedPresetId,
      useText,
      text,
      textX,
      textY,
      textSize,
      textColor,
      textStrokeWidth,
      textStrokeColor,
      textUseBox,
      textBoxColor,
      textBoxOpacity,
      useImage,
      imagePath,
      imageX,
      imageY,
      imageWidth,
      bgmPath,
      bgmVolume,
      origAudioVolume,
    ],
    () => {
      queueDraftSave();
    },
    { deep: false },
  );

  watch(
    textLayers,
    () => {
      queueDraftSave();
    },
    { deep: true },
  );

  watch(
    imageAdjustments,
    () => {
      queueDraftSave();
    },
    { deep: true },
  );

  watch(
    frameEditsBySource,
    () => {
      queueDraftSave();
    },
    { deep: true },
  );
}
