// 界面外壳状态：Toast、素材抽屉、检查器分栏与折叠开关、弹窗开关。
import { ref } from "vue";
import type { DrawerTab, InspectorTab } from "@/lib/catalog";

export const drawerTab = ref<DrawerTab>("history");
export const isDrawerOpen = ref(false);

// 右侧属性检查器分栏与折叠状态
export const activeInspectorTab = ref<InspectorTab>("canvas");
export const showAdvancedText = ref(false);
export const showExactTextCoords = ref(false);
export const showExactCropCoords = ref(false);
export const showExactStickerCoords = ref(false);

// 弹窗开关
export const isSaveTemplateModalOpen = ref(false);
export const isUpdateModalOpen = ref(false);

// 导出结果卡片是否已被手动关闭：每次开始新的单个导出时重置为 false（ExportResultCard 使用）
export const exportResultDismissed = ref(false);

export function toggleDrawerTab(tab: DrawerTab): void {
  if (isDrawerOpen.value && drawerTab.value === tab) {
    isDrawerOpen.value = false;
  } else {
    drawerTab.value = tab;
    isDrawerOpen.value = true;
  }
}

export function openSfxDrawer(): void {
  drawerTab.value = "sfx";
  isDrawerOpen.value = true;
}

export function openStickersDrawer(): void {
  drawerTab.value = "stickers";
  isDrawerOpen.value = true;
}

export function openTemplatesDrawer(): void {
  drawerTab.value = "templates";
  isDrawerOpen.value = true;
}

/** Toast 语气：决定提示条图标（CircleCheck / Info / CircleAlert，design §11）。 */
export type ToastTone = "success" | "info" | "error";

export const toastText = ref("");
export const toastTone = ref<ToastTone>("success");
export const toastVisible = ref(false);
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(text: string, tone: ToastTone = "success"): void {
  toastText.value = text;
  toastTone.value = tone;
  toastVisible.value = true;
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    toastVisible.value = false;
  }, 3200);
}

// 卸载时清除 Toast 定时器（原 onBeforeUnmount 中的逻辑）
export function clearToastTimer(): void {
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
}
