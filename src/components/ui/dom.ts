/** UI 库内部共用的 DOM / 数值小工具（不依赖业务状态）。 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

/** 返回容器内按 DOM 顺序排列、当前可见且可 Tab 聚焦的元素。 */
export function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0 && !el.closest("[inert]") && el.getClientRects().length > 0,
  );
}

/** 带草稿、失焦/回车时才提交的输入框：UiNumberField 与 UiColorField 的 HEX 输入。 */
const DRAFT_INPUT_SELECTOR = ".ui-number__input, .ui-color__hex";

/**
 * 立即提交焦点所在输入框中未提交的编辑（让它失焦，blur 同步触发提交）。
 * 画布/时间轴拖拽在 pointerdown 上调用 preventDefault()，焦点不会离开输入框；拖拽开始前调用本函数，
 * 保持“先应用已键入的值，再拖拽”的顺序，避免拖拽后失焦时旧草稿覆盖拖拽结果或写到另一个图层。
 */
export function commitFocusedDraft(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches(DRAFT_INPUT_SELECTOR)) active.blur();
}

/** 单个可打印字符且未按修饰键（用于下拉的首字母检索）。 */
export function isPrintableKey(event: KeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/** 输入法组合输入期间的按键（回车选词、Esc 取消组合）不应触发控件行为。 */
export function isComposingEvent(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 数字的小数位数（支持 1e-7 这类科学计数法写法）。 */
export function decimalsOf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const text = String(value);
  const exp = /e-(\d+)$/i.exec(text);
  if (exp) return Number(exp[1]);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/** 按小数位四舍五入并消除浮点误差。 */
export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** Math.min(Math.max(decimals, 0), 10);
  return Math.round(value * factor) / factor;
}
