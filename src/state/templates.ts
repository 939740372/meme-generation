// 表情包排版模板：内置/自定义模板列表、存为模板、套用模板。
import { computed, nextTick, ref } from "vue";
import { PRESETS } from "@/lib/catalog";
import {
  BUILTIN_TEMPLATES,
  deleteCustomTemplate,
  getCustomTemplates,
  saveCustomTemplate,
  type MemeTemplate,
} from "@/lib/templates";
import { applyPreset, exportFormat, selectedPresetId, setExportFormat } from "./exportSettings";
import { getMediaScaleFactor, media } from "./media";
import {
  activeLayer,
  activeLayerId,
  text,
  textArcRadius,
  textBoxColor,
  textBoxOpacity,
  textColor,
  textIsItalic,
  textRotation,
  textShadowColor,
  textShadowOffset,
  textSize,
  textStrokeColor,
  textStrokeWidth,
  textUseBox,
  textX,
  textLayers,
  textY,
  useText,
} from "./textLayers";
import { activeInspectorTab, isDrawerOpen, isSaveTemplateModalOpen, showToast } from "./ui";

export const customTemplates = ref<MemeTemplate[]>([]);
export const newTemplateName = ref("");
// 模板 ref：存为模板弹窗中的名称输入框（SaveTemplateDialog 中 ref="templateNameInputRef"，
// 绑定的是 UiTextField 组件实例，其暴露的 focus() 聚焦内部 <input>；原生 <input> 同样满足该类型）
export const templateNameInputRef = ref<{ focus(): void } | null>(null);

export const allTemplatesList = computed(() => [
  ...BUILTIN_TEMPLATES,
  ...customTemplates.value,
]);

export const allTemplatesCount = computed(() => allTemplatesList.value.length);

// 模板相关操作
export function loadTemplates(): void {
  customTemplates.value = getCustomTemplates();
}

/**
 * “存为模板”只取普通文字图层的样式，不包含逐帧文字（frame-editor requirements FR-13）：当前图层带显示范围时
 * 切换到第一个普通图层；没有普通图层时提示并返回 false。
 */
function ensureTemplateSourceLayer(): boolean {
  if (!activeLayer.value?.frameSpan) return true;
  const plain = textLayers.value.find((layer) => !layer.frameSpan);
  if (!plain) {
    showToast("逐帧文字不能存为模板，请先添加一个作用于全部帧的文字图层", "error");
    return false;
  }
  activeLayerId.value = plain.id;
  showToast("存为模板不包含逐帧文字，已切换到普通文字图层", "info");
  return true;
}

export function openSaveTemplateModal(): void {
  if (!ensureTemplateSourceLayer()) return;
  newTemplateName.value = "我的排版模板";
  isSaveTemplateModalOpen.value = true;
  nextTick(() => {
    templateNameInputRef.value?.focus();
  });
}

export function confirmSaveTemplate(): void {
  const name = newTemplateName.value.trim();
  if (!name) return;
  if (activeLayer.value?.frameSpan) {
    showToast("逐帧文字不能存为模板，请选择作用于全部帧的文字图层", "error");
    return;
  }

  let xRatio = 0.5;
  let yRatio = 0.85;
  if (media.value && media.value.width > 0 && media.value.height > 0) {
    xRatio = Number((textX.value / media.value.width).toFixed(3));
    yRatio = Number((textY.value / media.value.height).toFixed(3));
  }

  const matchedPreset = PRESETS.find((item) => item.id === selectedPresetId.value);
  saveCustomTemplate({
    name,
    description: `自定义样式 · 字号 ${textSize.value} · ${textColor.value}`,
    badge: "我的模板",
    textStyle: {
      defaultText: text.value || "示例台词",
      size: Number(textSize.value),
      color: textColor.value,
      strokeWidth: Number(textStrokeWidth.value),
      strokeColor: textStrokeColor.value,
      useBox: Boolean(textUseBox.value),
      boxColor: textBoxColor.value,
      boxOpacity: Number(textBoxOpacity.value),
      positionRatio: { x: xRatio, y: yRatio },
      rotation: Number(textRotation.value || 0),
      arcRadius: Number(textArcRadius.value || 0),
      isItalic: Boolean(textIsItalic.value),
      shadowOffset: Number(textShadowOffset.value || 0),
      shadowColor: textShadowColor.value || "#000000",
    },
    suggestedPresetId: matchedPreset?.id,
    suggestedFormat: exportFormat.value,
  });

  loadTemplates();
  isSaveTemplateModalOpen.value = false;
  showToast(`已成功保存模板「${name}」！可在模板库中查看`);
}

export function handleDeleteTemplate(id: string): void {
  deleteCustomTemplate(id);
  loadTemplates();
  showToast("模板已删除");
}

/**
 * 套用模板到当前图层。keepExportPreset：不套用模板推荐的导出预设（逐帧模式锁定尺寸与帧率时由调用方传入；
 * 本模块层级低于 frames.ts，不能直接读取逐帧模式）。
 */
export function applyTemplate(tpl: MemeTemplate, options: { keepExportPreset?: boolean } = {}): void {
  useText.value = true;
  if (!text.value.trim() || text.value === "输入文字") {
    text.value = tpl.textStyle.defaultText || "输入文字";
  }
  const scaleFactor = getMediaScaleFactor();
  const scaledSize = Math.min(512, Math.max(12, Math.round(tpl.textStyle.size * scaleFactor)));
  const scaledStroke =
    tpl.textStyle.strokeWidth > 0 ? Math.max(1, Math.round(tpl.textStyle.strokeWidth * scaleFactor)) : 0;
  const rawShadow = tpl.textStyle.shadowOffset ?? 0;
  const scaledShadow = rawShadow > 0 ? Math.max(1, Math.round(rawShadow * scaleFactor)) : 0;

  textSize.value = scaledSize;
  textColor.value = tpl.textStyle.color;
  textStrokeWidth.value = scaledStroke;
  textStrokeColor.value = tpl.textStyle.strokeColor;
  textUseBox.value = tpl.textStyle.useBox;
  textBoxColor.value = tpl.textStyle.boxColor;
  textBoxOpacity.value = tpl.textStyle.boxOpacity;
  textRotation.value = tpl.textStyle.rotation ?? 0;
  textArcRadius.value = tpl.textStyle.arcRadius ?? 0;
  textIsItalic.value = Boolean(tpl.textStyle.isItalic);
  textShadowOffset.value = scaledShadow;
  textShadowColor.value = tpl.textStyle.shadowColor ?? "#000000";

  if (media.value) {
    const estTextW = Math.max(1, text.value.length) * scaledSize;
    const rawX = Math.round(media.value.width * tpl.textStyle.positionRatio.x - estTextW / 2);
    const rawY = Math.round(media.value.height * tpl.textStyle.positionRatio.y - scaledSize / 2);
    textX.value = Math.max(8, Math.min(Math.max(8, media.value.width - 20), rawX));
    textY.value = Math.max(8, Math.min(Math.max(8, media.value.height - scaledSize), rawY));
  }

  let presetSkipped = false;
  if (tpl.suggestedPresetId) {
    const p = PRESETS.find((item) => item.id === tpl.suggestedPresetId);
    // 逐帧模式锁定导出预设（宽度、帧率）：只套用文字样式与格式
    if (p && options.keepExportPreset) presetSkipped = true;
    else if (p) applyPreset(p);
  }
  if (tpl.suggestedFormat) {
    setExportFormat(tpl.suggestedFormat);
  }

  activeInspectorTab.value = "text";
  isDrawerOpen.value = false;
  showToast(
    presetSkipped
      ? `已套用「${tpl.name}」的文字样式；逐帧模式中导出预设已锁定，未改变尺寸与帧率`
      : `已套用「${tpl.name}」模板到当前图层`,
  );
}
