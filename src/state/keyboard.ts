// 全局键盘快捷键处理（由 App.vue 在挂载流程中注册到 window）。
// design §12：
// - Esc：下拉/弹出层 → 弹窗由控件库的关闭层栈自行处理（document 上 preventDefault + stopPropagation），
//   应用级只在没有任何打开的层时收起素材面板；
// - 空格：焦点不在文本输入类元素、也不在会自行响应空格的控件（按钮、开关、勾选、单选、标签页、
//   选项、滑块、菜单项等）上时切换播放；忽略按住不放产生的重复按键，以及已被控件 preventDefault 的事件。
// 只导入控件库中的纯 TS 模块（不依赖任何 .vue 文件）。
import { hasDismissLayer } from "@/components/ui/usePopover";
import { media } from "./media";
import { togglePlayPreview } from "./playback";
import { isDrawerOpen } from "./ui";

/** 文本输入类元素：空格用于输入。 */
const TEXT_ENTRY_SELECTOR = "input, textarea, select";

/** 会自行响应空格（原生激活或控件内部处理）的元素。 */
const SPACE_OWNER_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  "[role='button']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='tab']",
  "[role='option']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='combobox']",
  "[role='menuitem']",
  "[role='menuitemcheckbox']",
  "[role='menuitemradio']",
].join(", ");

function getKeyTarget(e: KeyboardEvent): HTMLElement | null {
  if (e.target instanceof HTMLElement) return e.target;
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

export function handleKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;

  if (e.key === "Escape") {
    if (isDrawerOpen.value && !hasDismissLayer()) {
      isDrawerOpen.value = false;
    }
    return;
  }

  if (e.code === "Space") {
    const target = getKeyTarget(e);
    if (target && (target.isContentEditable || target.closest(TEXT_ENTRY_SELECTOR))) {
      return;
    }
    if (target?.closest(SPACE_OWNER_SELECTOR) || hasDismissLayer()) {
      return;
    }
    if (media.value) {
      e.preventDefault();
      if (!e.repeat) {
        togglePlayPreview();
      }
    }
  }
}
