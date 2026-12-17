// 全局键盘快捷键处理（由 App.vue 在挂载流程中注册到 window）。
import { media } from "./media";
import { togglePlayPreview } from "./playback";
import { isDrawerOpen } from "./ui";

export function handleKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape" && isDrawerOpen.value) {
    isDrawerOpen.value = false;
    return;
  }
  if (e.code === "Space") {
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
      return;
    }
    if (media.value) {
      e.preventDefault();
      togglePlayPreview();
    }
  }
}
