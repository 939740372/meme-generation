// 导出参数：格式、预设、尺寸/帧率/画质、输出路径与硬件加速。
import { computed, ref } from "vue";
import { PRESETS, QUALITY_TIER_LEVEL, type ExportPreset, type PresetQuality } from "@/lib/catalog";
import {
  pickMediaOutput,
  type ExportFormat,
  type HardwareAccelerationInfo,
  type HwAccelPolicy,
} from "@/lib/desktop";
import { basenameWithoutExtension, readableError } from "@/lib/format";
import { errorMessage, isDesktop } from "./session";

export const outputPath = ref("");
export const exportFormat = ref<ExportFormat>("gif");
export const includeAudio = ref(true);
export const hwAccelInfo = ref<HardwareAccelerationInfo | null>(null);
export const hwAccelPolicy = ref<HwAccelPolicy>("auto");
export const outputWidth = ref(480);
export const fps = ref(12);

export const selectedPresetId = ref<string>("wechat-large");
export const currentQuality = ref<PresetQuality>("medium");
/** 自定义精细压缩画质（10~100）；为 null 时使用 currentQuality 档位默认参数。 */
export const customQualityLevel = ref<number | null>(null);

export const effectiveQualityLevel = computed<number>(
  () => customQualityLevel.value ?? QUALITY_TIER_LEVEL[currentQuality.value],
);

export function applyPreset(preset: ExportPreset): void {
  selectedPresetId.value = preset.id;
  outputWidth.value = preset.width;
  fps.value = preset.fps;
  currentQuality.value = preset.quality;
  customQualityLevel.value = null;
}

export function setQualityTier(tier: PresetQuality): void {
  currentQuality.value = tier;
  customQualityLevel.value = null;
  onManualParameterChange();
}

export function setQualityLevel(raw: number): void {
  if (!Number.isFinite(raw)) return;
  const clamped = Math.min(100, Math.max(10, Math.round(raw)));
  if (clamped === QUALITY_TIER_LEVEL.low) {
    currentQuality.value = "low";
    customQualityLevel.value = null;
  } else if (clamped === QUALITY_TIER_LEVEL.medium) {
    currentQuality.value = "medium";
    customQualityLevel.value = null;
  } else if (clamped === QUALITY_TIER_LEVEL.high) {
    currentQuality.value = "high";
    customQualityLevel.value = null;
  } else {
    customQualityLevel.value = clamped;
    currentQuality.value = clamped <= 55 ? "low" : clamped <= 83 ? "medium" : "high";
  }
  onManualParameterChange();
}

export function onManualParameterChange(): void {
  const matched =
    customQualityLevel.value === null
      ? PRESETS.find(
          (p) => p.width === outputWidth.value && p.fps === fps.value && p.quality === currentQuality.value,
        )
      : undefined;
  selectedPresetId.value = matched ? matched.id : "custom";
}

export const currentPresetInfo = computed(() => {
  if (selectedPresetId.value === "custom") {
    return { name: "自定义参数", badge: "自定", description: "手动调整的分辨率与帧率" };
  }
  return PRESETS.find((p) => p.id === selectedPresetId.value) ?? {
    name: "标准表情",
    badge: "平衡",
    description: "标准导出参数",
  };
});

export function defaultOutputPath(path: string, format: ExportFormat = exportFormat.value): string {
  const separator = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]/);
  parts.pop();
  const parent = parts.join(separator);
  const fileName = `${basenameWithoutExtension(path)}-meme.${format}`;
  return parent ? `${parent}${separator}${fileName}` : fileName;
}

export function ensureFormatExtension(path: string, format: ExportFormat = exportFormat.value): string {
  const clean = path.trim();
  if (!clean) return "";
  const lower = clean.toLowerCase();
  if (lower.endsWith(`.${format}`)) {
    return clean;
  }
  if (lower.endsWith(".gif") || lower.endsWith(".webp") || lower.endsWith(".avif") || lower.endsWith(".mp4")) {
    const idx = clean.lastIndexOf(".");
    return `${clean.substring(0, idx)}.${format}`;
  }
  return `${clean}.${format}`;
}

export function setExportFormat(fmt: ExportFormat): void {
  exportFormat.value = fmt;
  if (outputPath.value.trim()) {
    outputPath.value = ensureFormatExtension(outputPath.value.trim(), fmt);
  }
}

export async function chooseOutput(): Promise<void> {
  if (!isDesktop.value) {
    errorMessage.value = "请在 Tauri 桌面模式中选择输出路径。";
    return;
  }

  try {
    const selected = await pickMediaOutput(outputPath.value || undefined, exportFormat.value);
    if (selected) {
      outputPath.value = ensureFormatExtension(selected, exportFormat.value);
      errorMessage.value = "";
    }
  } catch (error) {
    errorMessage.value = readableError(error);
  }
}
