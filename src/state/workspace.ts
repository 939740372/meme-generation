// 工作区级操作：可导出判断、导出计划快照（含逐帧修改）、导出前的逐帧检查、导入视频与默认参数、重置工作区。
import { computed, nextTick, ref } from "vue";
import { PRESETS } from "@/lib/catalog";
import {
  isSupportedMediaPath,
  listenForFileDrop,
  pickMedia,
  probeMedia,
  type MediaInfo,
  type RenderPlan,
  type TextOverlay,
} from "@/lib/desktop";
import { readableError } from "@/lib/format";
import { MAX_FRAME_COUNT, MAX_OUTPUT_FRAMES, normalizeSpan, spanToRange } from "@/lib/frameMath";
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
  customQualityLevel,
  defaultOutputPath,
  ensureFormatExtension,
  exportFormat,
  fps,
  hwAccelPolicy,
  includeAudio,
  onManualParameterChange,
  outputPath,
  outputWidth,
  selectedPresetId,
} from "./exportSettings";
import {
  buildFrameEditsForPlan,
  ensureFreshFrameSet,
  enterFrameMode,
  exportFrameBasis,
  frameExtraction,
  frameModeAvailability,
  hasTimingEdits,
  keptFrameCount,
  needsFrameSetForExport,
  outputFrameCount,
  registerFramePlanBuilder,
  resetFrameEditor,
} from "./frames";
import { inputPath, isDirectFrameMediaKind, media } from "./media";
import { setupVideoPreview } from "./playback";
import { errorMessage, isBusy, progress, status, statusMessage } from "./session";
import { updateStageSize } from "./stage";
import { imagePath, imagePreviewUrl, imageWidth, imageX, imageY, useImage } from "./sticker";
import { activeLayerId, clearLayerFrameSpans, textLayers, useText } from "./textLayers";
import { endSecs, startSecs } from "./timeline";
import { confirmAction, showToast } from "./ui";

export const canRender = computed(
  () => Boolean(media.value && inputPath.value && outputPath.value && !isBusy.value),
);

export function applyMediaDefaults(nextMedia: MediaInfo): void {
  startSecs.value = 0;
  applyPreset(PRESETS[1]); // 默认应用微信大表情 (320px, 12fps)

  if (nextMedia.mediaKind === "image") {
    if (nextMedia.width >= 32 && nextMedia.width < outputWidth.value) {
      outputWidth.value = nextMedia.width;
      onManualParameterChange();
    }
    endSecs.value = Number(Math.max(0.1, nextMedia.durationSecs).toFixed(2));
  } else if (nextMedia.mediaKind === "animated-image") {
    let manualChanged = false;
    if (nextMedia.fps >= 1 && nextMedia.fps <= 30) {
      fps.value = Math.round(nextMedia.fps);
      manualChanged = true;
    }
    if (nextMedia.width >= 32 && nextMedia.width < outputWidth.value) {
      outputWidth.value = nextMedia.width;
      manualChanged = true;
    }
    if (manualChanged) {
      onManualParameterChange();
    }
    const maxSecs = Math.floor((MAX_FRAME_COUNT / Math.max(1, fps.value)) * 100) / 100;
    endSecs.value = Number(Math.min(nextMedia.durationSecs, Math.max(0.1, maxSecs)).toFixed(2));
  } else {
    const suggestedEnd = Math.min(nextMedia.durationSecs, 3);
    endSecs.value = Number(suggestedEnd.toFixed(2));
  }

  crop.x = 0;
  crop.y = 0;
  crop.width = nextMedia.width;
  crop.height = nextMedia.height;

  // 若当前尚未启用文字图层且仅有默认图层，按源文件分辨率自适应设置合理的默认字号与位置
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

export const isFileDragActive = ref(false);
export const isFileDragSupported = ref(true);

/** 通过文件路径加载媒体（供“导入文件”弹窗与窗口拖放共用）。 */
export async function openMediaPath(selected: string): Promise<void> {
  const cleanPath = selected.trim();
  if (!cleanPath) return;

  errorMessage.value = "";
  status.value = "probing";
  statusMessage.value = "正在读取文件信息…";

  try {
    const nextMedia = await probeMedia(cleanPath);

    // 更换文件：清空逐帧修改并释放帧目录，逐帧文字变为普通图层；重新选择同一文件只释放帧集
    // （文件可能已被修改），保留逐帧修改与显示范围。
    const sameInput = cleanPath === inputPath.value;
    resetFrameEditor({ clearEdits: !sameInput });
    if (!sameInput) clearLayerFrameSpans();

    inputPath.value = cleanPath;
    media.value = nextMedia;
    applyMediaDefaults(nextMedia);
    setupVideoPreview(cleanPath, nextMedia.mediaKind);
    outputPath.value = defaultOutputPath(cleanPath, exportFormat.value);
    status.value = "ready";

    if (isDirectFrameMediaKind(nextMedia.mediaKind)) {
      statusMessage.value =
        nextMedia.mediaKind === "image"
          ? "图片已导入，正在进入逐帧模式…"
          : "动图已导入，正在进入逐帧模式…";
      await enterFrameMode();
      statusMessage.value =
        nextMedia.mediaKind === "image"
          ? "图片已就绪，已直接进入逐帧模式。"
          : "动图已就绪，已直接进入逐帧模式。";
    } else {
      statusMessage.value = "视频已就绪，可以调整参数并导出。";
    }
  } catch (error) {
    status.value = media.value ? "ready" : "failed";
    errorMessage.value = readableError(error);
    statusMessage.value = "无法读取这个文件。";
  }
}

export async function chooseFile(): Promise<void> {
  if (isBusy.value) {
    return;
  }
  errorMessage.value = "";
  status.value = "probing";
  statusMessage.value = "正在选择文件…";

  try {
    const selected = await pickMedia();
    if (!selected) {
      status.value = media.value ? "ready" : "idle";
      statusMessage.value = media.value ? "保留当前文件。" : "选择一个文件开始制作。";
      return;
    }
    await openMediaPath(selected);
  } catch (error) {
    status.value = media.value ? "ready" : "failed";
    errorMessage.value = readableError(error);
    statusMessage.value = "无法读取这个文件。";
  }
}

export const chooseVideo = chooseFile;

/** 处理拖入窗口的文件路径列表：选取首个受支持文件加载，忙碌态或格式不支持时友好提示且保留原状态。 */
export async function handleDroppedPaths(paths: string[]): Promise<void> {
  if (!paths || paths.length === 0) return;
  if (isBusy.value) {
    showToast("当前正在处理任务，请稍后再拖入文件", "info");
    return;
  }
  const supported = paths.find((p) => isSupportedMediaPath(p));
  if (!supported) {
    showToast("不支持该文件格式，请拖入视频、图片或 GIF / WebP 动图", "error");
    return;
  }
  await openMediaPath(supported);
}

/** 绑定 Tauri 窗口拖放监听，维护拖拽提示状态并触发导入。 */
export async function connectFileDropEvents(): Promise<() => void> {
  return listenForFileDrop((event) => {
    if (event.type === "enter") {
      isFileDragActive.value = true;
      isFileDragSupported.value =
        event.paths.length === 0 ? true : event.paths.some((p) => isSupportedMediaPath(p));
    } else if (event.type === "over") {
      isFileDragActive.value = true;
    } else if (event.type === "leave") {
      isFileDragActive.value = false;
      isFileDragSupported.value = true;
    } else if (event.type === "drop") {
      isFileDragActive.value = false;
      isFileDragSupported.value = true;
      void handleDroppedPaths(event.paths);
    }
  });
}

/**
 * 当前工作区的导出计划。逐帧部分（frame-editor design §4.3、§5）：带显示范围的图层附带 frameRange（帧号）与
 * frameSpan（源时间，供“载入参数”恢复），与当前片段没有交集的图层被剔除；没有帧号有效的帧集时（没有需要校准的
 * 逐帧内容，见 prepareFrameExport）逐帧文字图层全部剔除，绝不当作全部帧导出。逐帧修改换算为 frameEdits 追加在
 * 最后。没有逐帧修改与逐帧文字时与原计划逐字节一致。
 */
export function buildRenderPlan(): RenderPlan {
  const finalOut = ensureFormatExtension(outputPath.value.trim(), exportFormat.value);
  const basis = exportFrameBasis.value;
  const activeLayers = textLayers.value
    .filter((l) => l.visible && l.text.trim().length > 0)
    .flatMap((l): TextOverlay[] => {
      const overlay: TextOverlay = {
        id: l.id,
        text: l.text,
        x: Math.max(0, Math.round(Number(l.x) || 0)),
        y: Math.max(0, Math.round(Number(l.y) || 0)),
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
      };
      if (l.frameSpan) {
        const span = normalizeSpan(l.frameSpan);
        const range = basis ? spanToRange(span, basis.startSecs, basis.sampleFps, basis.frameCount) : null;
        if (!range) return [];
        overlay.frameRange = range;
        overlay.frameSpan = span;
      }
      return [overlay];
    });
  const hasTextLayers = useText.value && activeLayers.length > 0;
  const frameEdits = buildFrameEditsForPlan({
    force: hasTextLayers && activeLayers.some((layer) => layer.frameRange),
  });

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
    ...(customQualityLevel.value !== null ? { qualityLevel: customQualityLevel.value } : {}),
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
    textOverlay: hasTextLayers ? activeLayers[0] : null,
    textLayers: hasTextLayers ? activeLayers : null,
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
    ...(frameEdits ? { frameEdits } : {}),
  };
}

// 精确渲染（frames.ts，层级更低）通过注册的构建函数取得完整导出计划。
registerFramePlanBuilder(buildRenderPlan);

/** 导出前的逐帧校准（重新抽帧）进行中：顶栏“取消”应取消抽帧（render.stopRender）。 */
export const isPreparingFrameExport = ref(false);

const CALIBRATING_MESSAGE = "正在重新抽帧以校准逐帧修改…";

export type FrameExportPurpose = "export" | "queue";

/**
 * 导出 / 加入队列前的逐帧检查（frame-editor design §2.1、§6）：
 * 1. 有逐帧修改或逐帧文字、但帧集的帧号对当前参数无效 → 自动重新抽帧（进度显示在顶栏状态，“取消”可中止）；
 * 2. 全部帧被跳过 / 输出超过 3600 帧 → 提示并阻止；
 * 3. MP4 保留原声且存在跳过或定格 → 二次确认“原声不会随跳过/定格同步”（skipConfirm 跳过，用于自动重试）。
 * 返回 true 表示可以继续 buildRenderPlan()。没有逐帧修改与逐帧文字时直接返回 true。
 */
export async function prepareFrameExport(
  purpose: FrameExportPurpose,
  options: { skipConfirm?: boolean } = {},
): Promise<boolean> {
  if (!needsFrameSetForExport.value) return true;

  if (!exportFrameBasis.value && !frameModeAvailability.value.available) {
    const reason = `逐帧修改需要先按当前参数抽帧校准：${frameModeAvailability.value.reason}。`;
    if (purpose === "export") {
      status.value = "failed";
      statusMessage.value = "逐帧修改校准失败，导出没有开始。";
      errorMessage.value = reason;
    } else {
      showToast(`无法加入队列：${reason}`, "error");
    }
    return false;
  }

  if (!exportFrameBasis.value) {
    const before = { status: status.value, message: statusMessage.value, progress: progress.value };
    isPreparingFrameExport.value = true;
    status.value = "rendering";
    progress.value = 0;
    statusMessage.value = `${CALIBRATING_MESSAGE} 0%`;
    let ok = false;
    try {
      ok = await ensureFreshFrameSet({
        onProgress: (value) => {
          if (!isPreparingFrameExport.value) return;
          progress.value = value;
          statusMessage.value = `${CALIBRATING_MESSAGE} ${Math.round(value)}%`;
        },
      });
    } finally {
      isPreparingFrameExport.value = false;
      status.value = before.status;
      statusMessage.value = before.message;
      progress.value = before.progress;
    }
    if (!ok) {
      const failed = frameExtraction.value.status === "failed";
      const reason = failed ? frameExtraction.value.error || "抽帧失败。" : "已取消抽帧。";
      if (purpose === "export") {
        status.value = failed ? "failed" : "cancelled";
        statusMessage.value = failed ? "逐帧修改校准失败，导出没有开始。" : "已取消导出。";
        if (failed) errorMessage.value = reason;
      } else {
        showToast(failed ? `无法加入队列：${reason}` : "已取消加入队列", failed ? "error" : "info");
      }
      return false;
    }
  }

  if (keptFrameCount.value < 1) {
    showToast("所有帧都被跳过，至少需要保留 1 帧才能导出", "error");
    return false;
  }
  if (outputFrameCount.value > MAX_OUTPUT_FRAMES) {
    showToast(`导出总帧数 ${outputFrameCount.value} 超过 ${MAX_OUTPUT_FRAMES} 帧上限，请降低定格倍数`, "error");
    return false;
  }
  if (
    !options.skipConfirm &&
    exportFormat.value === "mp4" &&
    includeAudio.value &&
    media.value?.hasAudio !== false &&
    hasTimingEdits.value
  ) {
    return confirmAction({
      title: "原声不会随跳过/定格同步",
      message:
        "跳过与定格只改变画面节奏，MP4 保留的原视频声音仍按原始片段播放，可能与画面错位。如不需要原声，可在“素材”中关闭“保留原视频声音”。",
      confirmLabel: purpose === "export" ? "仍然导出" : "仍然加入队列",
    });
  }
  return true;
}

export function resetWorkspace(): void {
  clearDraftAutoSaveTimer();
  clearDraftFromStorage();
  resetFrameEditor();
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
  customQualityLevel.value = null;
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
