// 全局键盘快捷键处理（由 App.vue 在挂载流程中注册到 window）。
// design §12：
// - Esc：下拉/弹出层 → 弹窗由控件库的关闭层栈自行处理（document 上 preventDefault + stopPropagation），
//   应用级只在没有任何打开的层时收起素材面板；
// - 空格：焦点不在文本输入类元素、也不在经键盘获得焦点且会自行响应空格的控件（按钮、开关、勾选、单选、
//   标签页、选项、滑块、菜单项等）上时切换播放；忽略按住不放产生的重复按键，以及已被控件 preventDefault 的事件。
//   鼠标点击后留在按钮上的焦点（Chromium / WebView2 点击即聚焦按钮）和指针操作后由脚本移回触发器的焦点
//   （如导出菜单选择后）不接管空格：空格仍切换播放并阻止按钮被激活，与原版一致。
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

/* ---------- 焦点来源（键盘导航 / 指针） ---------- */
// 不能用 :focus-visible 判断：Chromium 在派发 keydown 之前就让当前焦点元素匹配 :focus-visible，
// 鼠标点击聚焦的按钮在按下空格时同样匹配。因此自行记录当前的导航方式：导航键（Tab、方向键等）切到键盘，
// pointerdown 切回指针，其余按键（字符、回车、Esc、修饰键）不改变；每次获得焦点时按当前方式记录焦点来源。
// 这样鼠标用户在弹窗里按回车保存、焦点被还给触发按钮后，空格仍切换播放；用 Tab 导航的用户则由按钮响应空格。

/** 导航键：经这些按键移到的焦点视为键盘焦点。 */
const NAVIGATION_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

let navigatingByKeyboard = false;
/** 在键盘导航方式下获得焦点的元素；指针操作后获得焦点时为 null。 */
let keyboardFocusedElement: EventTarget | null = null;

function noteKeyboardInput(e: KeyboardEvent): void {
  if (NAVIGATION_KEYS.has(e.key)) navigatingByKeyboard = true;
}

function notePointerInput(): void {
  navigatingByKeyboard = false;
}

function noteFocusOrigin(e: FocusEvent): void {
  keyboardFocusedElement = navigatingByKeyboard ? e.target : null;
}

/** 安装焦点来源跟踪（document 捕获阶段，先于任何控件处理器），返回卸载函数。 */
export function installFocusOriginTracking(): () => void {
  document.addEventListener("keydown", noteKeyboardInput, true);
  document.addEventListener("pointerdown", notePointerInput, true);
  document.addEventListener("focusin", noteFocusOrigin, true);
  return () => {
    document.removeEventListener("keydown", noteKeyboardInput, true);
    document.removeEventListener("pointerdown", notePointerInput, true);
    document.removeEventListener("focusin", noteFocusOrigin, true);
  };
}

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
    if (hasDismissLayer()) {
      return;
    }
    // 经键盘获得焦点的按钮类控件自行响应空格（原生按钮在 keyup 时激活）
    if (target && target === keyboardFocusedElement && target.closest(SPACE_OWNER_SELECTOR)) {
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
