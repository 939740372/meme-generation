// 界面外壳状态：Toast、素材抽屉、检查器分栏与折叠开关、弹窗开关。
import { reactive, ref } from "vue";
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

/* ---------- 二次确认（ConfirmDialog，frame-editor design §2.1） ---------- */

export interface ConfirmOptions {
  title: string;
  message: string;
  /** 确认按钮文字，默认“确定” */
  confirmLabel?: string;
  /** 取消按钮文字，默认“取消” */
  cancelLabel?: string;
  /** 危险操作：确认按钮使用 danger 样式 */
  danger?: boolean;
}

/**
 * ConfirmDialog 的响应式状态。组件绑定方式：
 * `<UiModal :open="confirmState.open" :title="confirmState.title" @update:open="(v) => !v && resolveConfirm(false)">`，
 * 正文显示 message，取消按钮 → resolveConfirm(false)，确认按钮 → resolveConfirm(true)（danger 时用 danger 变体）。
 */
export const confirmState = reactive({
  open: false,
  title: "",
  message: "",
  confirmLabel: "确定",
  cancelLabel: "取消",
  danger: false,
});

let confirmResolver: ((confirmed: boolean) => void) | null = null;

/** 打开二次确认弹窗，用户确认时为 true，取消/Esc/点遮罩为 false。新的确认会以 false 结束仍未回答的旧确认。 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  confirmResolver?.(false);
  confirmState.title = options.title;
  confirmState.message = options.message;
  confirmState.confirmLabel = options.confirmLabel ?? "确定";
  confirmState.cancelLabel = options.cancelLabel ?? "取消";
  confirmState.danger = Boolean(options.danger);
  confirmState.open = true;
  return new Promise<boolean>((resolve) => {
    confirmResolver = resolve;
  });
}

/** 结束当前确认（ConfirmDialog 的按钮与关闭事件调用）；没有待回答的确认时只关闭弹窗。 */
export function resolveConfirm(confirmed: boolean): void {
  const resolve = confirmResolver;
  confirmResolver = null;
  confirmState.open = false;
  resolve?.(confirmed);
}
