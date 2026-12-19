// 最近导出历史：持久化、预览图、快捷操作与载入历史参数。
import { ref } from "vue";
import type { VideoFilterKey } from "@/lib/catalog";
import {
  copyFileToClipboard,
  probeMedia,
  readFileAsDataUrl,
  revealFileInDir,
  type ExportRecord,
  type RenderPlan,
} from "@/lib/desktop";
import { bgmDuration, bgmName, bgmPath, bgmVolume, origAudioVolume } from "./audio";
import { crop, useCrop } from "./crop";
import { currentVideoFilter, imageAdjustments, resetImageAdjustments } from "./effects";
import {
  currentQuality,
  customQualityLevel,
  exportFormat,
  fps,
  hwAccelPolicy,
  includeAudio,
  onManualParameterChange,
  outputPath,
  outputWidth,
} from "./exportSettings";
import { exitFrameMode, frameMode, frameSpanFromPlanLayer, resetFrameEditor, restoreFrameEditsFromPlan } from "./frames";
import { inputPath, media } from "./media";
import { setupVideoPreview } from "./playback";
import { isDesktop } from "./session";
import { imagePath, imagePreviewUrl, imageWidth, imageX, imageY, useImage } from "./sticker";
import { activeLayerId, clearLayerFrameSpans, textLayers, useText } from "./textLayers";
import { endSecs, startSecs } from "./timeline";
import { showToast } from "./ui";
import { buildRenderPlan } from "./workspace";

const HISTORY_STORAGE_KEY = "meme_studio_export_history";
const MAX_HISTORY = 10;
export const historyList = ref<ExportRecord[]>([]);

export async function revealExportFile(path: string): Promise<void> {
  if (!isDesktop.value) {
    showToast("请在桌面模式中使用此功能", "info");
    return;
  }
  try {
    await revealFileInDir(path);
    showToast("已在访达/资源管理器中定位文件");
  } catch {
    showToast("无法定位文件，可能已被移动或删除", "error");
  }
}

export async function copyExportFile(path: string): Promise<void> {
  try {
    const fileCopied = await copyFileToClipboard(path);
    if (fileCopied) {
      showToast("已复制 GIF 文件到剪贴板，可直接在微信/聊天软件中粘贴！");
    } else {
      showToast("已复制文件路径到剪贴板");
    }
  } catch {
    showToast("复制失败", "error");
  }
}

export async function loadHistoryPlan(record: ExportRecord): Promise<void> {
  const p = record.plan;
  if (!p) return;

  // 载入参数会改写逐帧模式锁定的截取范围、帧率、宽度与视频预设：先回到剪辑模式（design §2.1）
  if (frameMode.value === "frames") {
    exitFrameMode();
    showToast("已返回剪辑模式以载入参数", "info");
  }

  if (p.inputPath && (!media.value || media.value.path !== p.inputPath)) {
    if (isDesktop.value) {
      try {
        const probed = await probeMedia(p.inputPath);
        // 换到另一个视频：退出逐帧模式并释放帧目录（逐帧修改随后由计划恢复）；保留的文字图层
        // 变为全部帧图层（显示范围锚定在旧视频的源时间上，与 chooseVideo 一致）
        resetFrameEditor();
        clearLayerFrameSpans();
        media.value = probed;
        inputPath.value = p.inputPath;
        setupVideoPreview(p.inputPath, probed.mediaKind);
      } catch {
        showToast("源文件已被移动，已恢复其他参数", "info");
      }
    } else {
      resetFrameEditor();
      clearLayerFrameSpans();
      inputPath.value = p.inputPath;
    }
  }

  // 逐帧修改与逐帧文字以源时间为键：只有计划的源视频就是当前视频时才恢复
  const frameDataApplies = !p.inputPath || inputPath.value === p.inputPath;

  startSecs.value = p.startSecs;
  endSecs.value = p.endSecs;
  outputWidth.value = p.outputWidth;
  fps.value = p.fps;
  currentQuality.value = p.quality ?? "medium";
  customQualityLevel.value =
    typeof p.qualityLevel === "number" && Number.isFinite(p.qualityLevel)
      ? Math.min(100, Math.max(10, Math.round(p.qualityLevel)))
      : null;
  onManualParameterChange();

  if (p.crop) {
    useCrop.value = true;
    crop.x = p.crop.x;
    crop.y = p.crop.y;
    crop.width = p.crop.width;
    crop.height = p.crop.height;
  } else {
    useCrop.value = false;
  }

  if (p.textLayers && p.textLayers.length > 0) {
    useText.value = true;
    textLayers.value = p.textLayers.map((l, idx) => {
      // 逐帧文字：显示范围用计划保存的源时间（或按计划的时间基准由帧号反算）
      const frameSpan = frameDataApplies ? frameSpanFromPlanLayer(l, p) : undefined;
      return {
        id: l.id || `layer-${idx + 1}`,
        text: l.text,
        x: l.x,
        y: l.y,
        size: l.size,
        color: l.color,
        strokeWidth: l.strokeWidth ?? 2,
        strokeColor: l.strokeColor ?? "#000000",
        useBox: l.useBox ?? false,
        boxColor: l.boxColor ?? "#000000",
        boxOpacity: l.boxOpacity ?? 0.6,
        visible: l.visible ?? true,
        rotation: l.rotation ?? 0,
        arcRadius: l.arcRadius ?? 0,
        isItalic: l.isItalic ?? false,
        shadowOffset: l.shadowOffset ?? 0,
        shadowColor: l.shadowColor ?? "#000000",
        ...(frameSpan ? { frameSpan } : {}),
      };
    });
    activeLayerId.value = textLayers.value[0].id;
  } else if (p.textOverlay) {
    useText.value = true;
    textLayers.value = [
      {
        id: "layer-1",
        text: p.textOverlay.text,
        x: p.textOverlay.x,
        y: p.textOverlay.y,
        size: p.textOverlay.size,
        color: p.textOverlay.color,
        strokeWidth: p.textOverlay.strokeWidth ?? 2,
        strokeColor: p.textOverlay.strokeColor ?? "#000000",
        useBox: p.textOverlay.useBox ?? false,
        boxColor: p.textOverlay.boxColor ?? "#000000",
        boxOpacity: p.textOverlay.boxOpacity ?? 0.6,
        visible: true,
        rotation: p.textOverlay.rotation ?? 0,
        arcRadius: p.textOverlay.arcRadius ?? 0,
        isItalic: p.textOverlay.isItalic ?? false,
        shadowOffset: p.textOverlay.shadowOffset ?? 0,
        shadowColor: p.textOverlay.shadowColor ?? "#000000",
      },
    ];
    activeLayerId.value = "layer-1";
  } else {
    useText.value = false;
  }

  if (p.imageOverlay) {
    useImage.value = true;
    imagePath.value = p.imageOverlay.path;
    imageX.value = p.imageOverlay.x;
    imageY.value = p.imageOverlay.y;
    imageWidth.value = p.imageOverlay.width;
    readFileAsDataUrl(p.imageOverlay.path).then((url) => {
      if (url) imagePreviewUrl.value = url;
    });
  } else {
    useImage.value = false;
    imagePath.value = "";
    imagePreviewUrl.value = "";
  }

  if (p.format === "mp4" || record.filePath.toLowerCase().endsWith(".mp4")) {
    exportFormat.value = "mp4";
  } else if (p.format === "avif" || record.filePath.toLowerCase().endsWith(".avif")) {
    exportFormat.value = "avif";
  } else if (p.format === "webp" || record.filePath.toLowerCase().endsWith(".webp")) {
    exportFormat.value = "webp";
  } else {
    exportFormat.value = "gif";
  }

  if (p.includeAudio !== undefined) {
    includeAudio.value = p.includeAudio;
  }

  if (p.hwAccel !== undefined) {
    hwAccelPolicy.value = p.hwAccel;
  }

  if (p.videoFilter) {
    currentVideoFilter.value = p.videoFilter as VideoFilterKey;
  } else {
    currentVideoFilter.value = "none";
  }

  if (p.imageAdjustments) {
    imageAdjustments.brightness = p.imageAdjustments.brightness ?? 0;
    imageAdjustments.contrast = p.imageAdjustments.contrast ?? 0;
    imageAdjustments.saturation = p.imageAdjustments.saturation ?? 0;
    imageAdjustments.sharpen = p.imageAdjustments.sharpen ?? 0;
    imageAdjustments.blur = p.imageAdjustments.blur ?? 0;
    imageAdjustments.hue = p.imageAdjustments.hue ?? 0;
    imageAdjustments.vignette = Boolean(p.imageAdjustments.vignette);
  } else {
    resetImageAdjustments(true);
  }

  if (p.bgmOverlay) {
    bgmPath.value = p.bgmOverlay.path;
    const slashIdx = Math.max(p.bgmOverlay.path.lastIndexOf("/"), p.bgmOverlay.path.lastIndexOf("\\"));
    bgmName.value = slashIdx >= 0 ? p.bgmOverlay.path.slice(slashIdx + 1) : p.bgmOverlay.path;
    if (p.bgmOverlay.volume !== undefined) {
      bgmVolume.value = Math.round(p.bgmOverlay.volume * 100);
    }
    if (p.bgmOverlay.origVolume !== undefined) {
      origAudioVolume.value = Math.round(p.bgmOverlay.origVolume * 100);
    }
  } else {
    bgmPath.value = "";
    bgmName.value = "";
    bgmDuration.value = 0;
    bgmVolume.value = 100;
    origAudioVolume.value = 100;
  }

  // 逐帧修改：用计划自身的 startSecs / fps / videoFilter 把帧号反算为源时间（计划没有时清空）
  if (frameDataApplies) restoreFrameEditsFromPlan(p);

  outputPath.value = p.outputPath;
  showToast(`已恢复「${record.fileName}」的历史制作参数`);
}

export function removeHistoryItem(id: string): void {
  historyList.value = historyList.value.filter((h) => h.id !== id);
  saveHistoryToStorage();
  showToast("已从历史记录移除");
}

export function clearAllHistory(): void {
  historyList.value = [];
  saveHistoryToStorage();
  showToast("历史记录已清空");
}

/**
 * 记录一次完成的导出。plan 为实际渲染的计划（单个导出 / 队列项），其 outputPath 改为实际输出文件；
 * 缺省时退回当前工作区的计划。
 */
export async function addHistoryRecord(filePath: string, bytes: number, plan?: RenderPlan): Promise<void> {
  const fileName = filePath.split(/[\\/]/).pop() ?? "meme.gif";
  const planSnapshot: RenderPlan = plan
    ? { ...(JSON.parse(JSON.stringify(plan)) as RenderPlan), outputPath: filePath }
    : buildRenderPlan();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const record: ExportRecord = {
    id,
    fileName,
    filePath,
    outputBytes: bytes,
    timestamp: Date.now(),
    plan: planSnapshot,
  };

  historyList.value = [
    record,
    ...historyList.value.filter((h) => h.filePath !== filePath),
  ].slice(0, MAX_HISTORY);
  saveHistoryToStorage();

  try {
    const dataUrl = await readFileAsDataUrl(filePath);
    if (dataUrl) {
      const target = historyList.value.find((h) => h.id === id);
      if (target) {
        target.previewUrl = dataUrl;
      }
    }
  } catch {
    // ignore
  }
}

export function saveHistoryToStorage(): void {
  try {
    const toSave = historyList.value.slice(0, MAX_HISTORY).map((item) => ({
      ...item,
      previewUrl: undefined,
    }));
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // ignore
  }
}

export function loadHistoryFromStorage(): void {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      historyList.value = parsed.slice(0, MAX_HISTORY);
      for (const item of historyList.value) {
        if (!item.previewUrl && item.filePath) {
          readFileAsDataUrl(item.filePath)
            .then((dataUrl) => {
              if (dataUrl) {
                item.previewUrl = dataUrl;
              }
            })
            .catch(() => {});
        }
      }
    }
  } catch {
    // ignore
  }
}
