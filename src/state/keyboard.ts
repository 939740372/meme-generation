// 全局键盘快捷键处理（由 App.vue 在挂载流程中注册到 window）。
// design §12：
// - Esc：下拉/弹出层 → 弹窗由控件库的关闭层栈自行处理（document 上 preventDefault + stopPropagation），
//   应用级只在没有任何打开的层时收起素材面板；
// - 空格：焦点不在文本输入类元素、也不在经键盘获得焦点且会自行响应空格的控件（按钮、开关、勾选、单选、
//   标签页、选项、滑块、菜单项等）上时切换播放；忽略按住不放产生的重复按键，以及已被控件 preventDefault 的事件。
//   鼠标点击后留在按钮上的焦点（Chromium / WebView2 点击即聚焦按钮）和指针操作后由脚本移回触发器的焦点
//   （如导出菜单选择后）不接管空格：空格仍切换播放并阻止按钮被激活，与原版一致。
//
// 逐帧模式（frame-editor design §2.1，焦点不在输入框时；剪辑模式的行为不变）：
// - ← / → 上一帧 / 下一帧，Home / End 首帧 / 末帧，按住 Shift 扩展选区（按住不放可连续翻帧）；
// - 空格播放 / 暂停逐帧播放（焦点规则与剪辑模式相同；指针点击后留在分段、标签页、滑块上的焦点不接管空格）；
// - Esc 依次：关闭弹出层（控件库关闭层栈）→ 退出精确渲染 → 选区收拢到当前帧，都没有时再收起素材面板。
// 导航键与焦点来源：经键盘导航获得焦点、自行处理方向键的控件（分段、标签页、下拉触发器、胶片条等）照常
// 使用方向键（它们 preventDefault，冒泡阶段的全局处理器跳过）；指针操作后留在这类控件上的焦点不接管导航键，
// 由捕获阶段的处理器先行翻帧（见 handleFrameNavigationCapture）。
// 只导入控件库中的纯 TS 模块（不依赖任何 .vue 文件）。
import { hasDismissLayer } from "@/components/ui/usePopover";
import {
  copySelectedSlots,
  deleteSelectedSlots,
  duplicateSelectedSlots,
  frameMode,
  goToFirstFrame,
  goToLastFrame,
  handleFrameEscape,
  pasteClipboardSlots,
  selectAllSlots,
  stepFrame,
  toggleFramePlayback,
  undoSequenceEdit,
} from "./frames";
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

/** 逐帧导航键（不含修饰键 Alt / Ctrl / Meta；Shift 表示扩展选区）。 */
const FRAME_NAVIGATION_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/** 不使用方向键 / Home / End / Esc 的原生 input 类型：焦点在其上时逐帧快捷键照常生效。 */
const NON_EDITING_INPUT_TYPES = new Set(["checkbox", "button", "submit", "reset", "image", "file", "color"]);

/** 指针点击后留有焦点、自身处理空格的单选类控件：逐帧模式中空格仍切换播放（捕获阶段）。 */
const POINTER_SPACE_SELECTOR = "[role='radio'], [role='tab']";

/** 胶片条等列表框：自行把方向键映射为选择帧，捕获阶段不抢先处理。 */
const LISTBOX_SELECTOR = "[role='listbox'], [role='option']";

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

/**
 * 安装焦点来源跟踪，以及逐帧模式导航键的捕获阶段处理（均在 document 捕获阶段，先于任何控件处理器），
 * 返回卸载函数。
 */
export function installFocusOriginTracking(): () => void {
  document.addEventListener("keydown", noteKeyboardInput, true);
  document.addEventListener("pointerdown", notePointerInput, true);
  document.addEventListener("focusin", noteFocusOrigin, true);
  document.addEventListener("keydown", handleFrameNavigationCapture, true);
  return () => {
    document.removeEventListener("keydown", noteKeyboardInput, true);
    document.removeEventListener("pointerdown", notePointerInput, true);
    document.removeEventListener("focusin", noteFocusOrigin, true);
    document.removeEventListener("keydown", handleFrameNavigationCapture, true);
  };
}

function getKeyTarget(e: KeyboardEvent): HTMLElement | null {
  if (e.target instanceof HTMLElement) return e.target;
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

function isTextEntryTarget(target: HTMLElement | null): boolean {
  return Boolean(target && (target.isContentEditable || target.closest(TEXT_ENTRY_SELECTOR)));
}

/**
 * 逐帧快捷键的“输入框”：文本 / 数字框、滑块、单选、下拉、多行文本与可编辑区域（方向键、Home / End、Esc
 * 在其中有编辑含义）。勾选框、按钮类 input 不算。
 */
function isEditingTarget(target: HTMLElement | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const field = target.closest(TEXT_ENTRY_SELECTOR);
  if (!field) return false;
  return !(field instanceof HTMLInputElement) || !NON_EDITING_INPUT_TYPES.has(field.type);
}

function isFrameNavigationKey(e: KeyboardEvent): boolean {
  return FRAME_NAVIGATION_KEYS.has(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey;
}

function navigateFrames(e: KeyboardEvent): void {
  const options = { extend: e.shiftKey };
  if (e.key === "ArrowLeft") stepFrame(-1, options);
  else if (e.key === "ArrowRight") stepFrame(1, options);
  else if (e.key === "Home") goToFirstFrame(options);
  else goToLastFrame(options);
}

/**
 * 捕获阶段（先于控件自身的 keydown）：逐帧模式中，指针操作后留在分段、标签页、下拉触发器、滑块等控件上的焦点
 * 不接管导航键（滑块也不接管 Esc；分段、标签页与滑块不接管空格）。否则在点击即聚焦按钮的 WebView2 上，点选单帧特效“反色”后按 → 会把所选帧改成“复古”，
 * 点“逐帧”后按 ← 会退出逐帧模式。经键盘导航获得焦点的控件、输入框、胶片条（listbox）和打开的弹出层不受影响，
 * 由控件自己处理或交给冒泡阶段的 handleKeydown。
 */
function handleFrameNavigationCapture(e: KeyboardEvent): void {
  if (frameMode.value !== "frames" || e.defaultPrevented || e.isComposing) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const target = getKeyTarget(e);
  if (!target || target === keyboardFocusedElement || hasDismissLayer()) return;
  // 指针拖动后留在滑块上的焦点：方向键 / Home / End 翻帧、Esc 收拢选区、空格播放，而不是改动所选帧的取值
  const pointerRange = target instanceof HTMLInputElement && target.type === "range";
  if (e.code === "Space") {
    // 分段（如刚点过的“逐帧”）、标签页与滑块不接管空格：与按钮一样切换逐帧播放
    if (!pointerRange && !target.closest(POINTER_SPACE_SELECTOR)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggleFramePlayback();
    return;
  }
  if (e.key === "Escape") {
    if (pointerRange && handleFrameEscape()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }
  if (!isFrameNavigationKey(e)) return;
  if ((isEditingTarget(target) && !pointerRange) || target.closest(LISTBOX_SELECTOR)) return;
  e.preventDefault();
  e.stopPropagation();
  navigateFrames(e);
}

/** 逐帧模式的导航、帧操作快捷键与 Esc（冒泡阶段）；返回是否已处理该按键。 */
function handleFrameKeydown(e: KeyboardEvent): boolean {
  const target = getKeyTarget(e);
  if (isEditingTarget(target) || hasDismissLayer()) return false;

  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey) {
    const key = e.key.toLowerCase();
    if (key === "c" && !e.shiftKey) {
      e.preventDefault();
      copySelectedSlots();
      return true;
    }
    if (key === "v" && !e.shiftKey) {
      e.preventDefault();
      pasteClipboardSlots("after");
      return true;
    }
    if (key === "d" && !e.shiftKey) {
      e.preventDefault();
      duplicateSelectedSlots();
      return true;
    }
    if (key === "z" && !e.shiftKey) {
      if (undoSequenceEdit()) {
        e.preventDefault();
        return true;
      }
      return false;
    }
    if (key === "a" && !e.shiftKey) {
      e.preventDefault();
      selectAllSlots();
      return true;
    }
    return false;
  }

  if (e.altKey || e.ctrlKey || e.metaKey) return false;
  if ((e.key === "Delete" || e.key === "Backspace") && !e.shiftKey) {
    e.preventDefault();
    deleteSelectedSlots();
    return true;
  }
  if (e.key === "Escape") {
    if (!handleFrameEscape()) return false;
    e.preventDefault();
    return true;
  }
  if (!isFrameNavigationKey(e)) return false;
  e.preventDefault();
  navigateFrames(e);
  return true;
}

export function handleKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;

  if (frameMode.value === "frames" && handleFrameKeydown(e)) return;

  if (e.key === "Escape") {
    if (isDrawerOpen.value && !hasDismissLayer()) {
      isDrawerOpen.value = false;
    }
    return;
  }

  if (e.code === "Space") {
    const target = getKeyTarget(e);
    if (isTextEntryTarget(target)) {
      return;
    }
    if (hasDismissLayer()) {
      return;
    }
    // 经键盘获得焦点的按钮类控件自行响应空格（原生按钮在 keyup 时激活）
    if (target && target === keyboardFocusedElement && target.closest(SPACE_OWNER_SELECTOR)) {
      return;
    }
    if (frameMode.value === "frames") {
      e.preventDefault();
      if (!e.repeat) {
        toggleFramePlayback();
      }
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
