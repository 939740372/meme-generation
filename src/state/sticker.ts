// PNG 图案 / 内置贴纸叠加。
import { computed, ref, watch } from "vue";
import { pickPng, readFileAsDataUrl, type BuiltinSticker } from "@/lib/desktop";
import { readableError } from "@/lib/format";
import { getMediaScaleFactor, media } from "./media";
import { errorMessage, isDesktop, restoreGuard } from "./session";
import { activeInspectorTab, showToast } from "./ui";

export const builtinStickers = ref<BuiltinSticker[]>([]);
export const selectedStickerCategory = ref<"all" | "classic" | "emotion" | "bubble">("all");
export const imagePreviewUrl = ref<string>("");

export const filteredStickers = computed(() => {
  if (selectedStickerCategory.value === "all") {
    return builtinStickers.value;
  }
  return builtinStickers.value.filter((s) => s.category === selectedStickerCategory.value);
});

export const classicStickersCount = computed(
  () => builtinStickers.value.filter((s) => s.category === "classic").length
);
export const emotionStickersCount = computed(
  () => builtinStickers.value.filter((s) => s.category === "emotion").length
);
export const bubbleStickersCount = computed(
  () => builtinStickers.value.filter((s) => s.category === "bubble").length
);

export const useImage = ref(false);
export const imagePath = ref("");
export const imageX = ref(24);
export const imageY = ref(24);
export const imageWidth = ref(120);

export function applySticker(sticker: BuiltinSticker): void {
  useImage.value = true;
  imagePath.value = sticker.path;
  imagePreviewUrl.value = sticker.dataUrl;
  const scaleFactor = getMediaScaleFactor();
  const scaledWidth = media.value
    ? Math.max(24, Math.min(media.value.width, Math.round(sticker.defaultWidth * scaleFactor)))
    : sticker.defaultWidth;
  imageWidth.value = scaledWidth;
  if (media.value) {
    imageX.value = Math.max(0, Math.round((media.value.width - scaledWidth) / 2));
    imageY.value = Math.max(0, Math.round((media.value.height - scaledWidth) / 2));
  } else {
    imageX.value = 50;
    imageY.value = 50;
  }
  activeInspectorTab.value = "media";
  // design §12：素材面板改为非模态，应用贴纸后保持打开，便于连续尝试（原实现此处关闭抽屉）
  showToast(`已添加贴纸「${sticker.name}」到画面`);
}

export function scaleImageTo(ratio: number): void {
  useImage.value = true;
  if (!media.value) {
    imageWidth.value = Math.round(120 * ratio);
    return;
  }
  const base = Math.round(130 * getMediaScaleFactor());
  imageWidth.value = Math.max(20, Math.min(media.value.width, Math.round(base * ratio)));
}

// 在 App setup 中调用（保持原监听器的创建时机与组件作用域）：启用图案但尚未选择图片时，
// 自动套用第一款内置贴纸。
export function installStickerWatchers(): void {
  watch(useImage, (enabled) => {
    if (enabled && !imagePath.value && builtinStickers.value.length > 0 && !restoreGuard.active) {
      const first = builtinStickers.value[0];
      imagePath.value = first.path;
      imagePreviewUrl.value = first.dataUrl;
      const scaleFactor = getMediaScaleFactor();
      const scaledWidth = media.value
        ? Math.max(24, Math.min(media.value.width, Math.round(first.defaultWidth * scaleFactor)))
        : first.defaultWidth;
      imageWidth.value = scaledWidth;
      if (media.value) {
        imageX.value = Math.max(0, Math.round((media.value.width - scaledWidth) / 2));
        imageY.value = Math.max(0, Math.round((media.value.height - scaledWidth) / 2));
      }
    }
  });
}

export async function chooseImage(): Promise<void> {
  if (!isDesktop.value) {
    errorMessage.value = "请在 Tauri 桌面模式中选择 PNG 图案。";
    return;
  }

  try {
    const selected = await pickPng();
    if (selected) {
      imagePath.value = selected;
      useImage.value = true;
      errorMessage.value = "";
      imagePreviewUrl.value = (await readFileAsDataUrl(selected)) || "";
      showToast("已载入本地 PNG 图案");
    }
  } catch (error) {
    errorMessage.value = readableError(error);
  }
}

export function clearImage(): void {
  imagePath.value = "";
  imagePreviewUrl.value = "";
  useImage.value = false;
}
