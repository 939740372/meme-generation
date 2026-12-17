import type { ObjectDirective } from "vue";
import { clamp } from "./dom";
import "./tooltip.css";

/**
 * v-tooltip：悬停 450ms 或键盘聚焦（:focus-visible）时显示的提示。
 * 全局只有一个提示节点（挂在 body，position: fixed，不引起布局变化）。
 *
 *   <button v-tooltip="'裁切'">…</button>
 *   <button v-tooltip="{ text: '导出', shortcut: '⌘E', placement: 'bottom' }">…</button>
 *
 * 在 <script setup> 中 `import { vTooltip } from "@/components/ui"` 即可局部注册。
 */

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipOptions {
  text: string;
  /** 快捷键，以按键样式显示在文字右侧。 */
  shortcut?: string;
  /** 首选方位，默认 top；空间不足时翻到对侧。 */
  placement?: TooltipPlacement;
  /** 悬停延迟（ms），默认 450。 */
  delay?: number;
  disabled?: boolean;
}

export type TooltipValue = string | TooltipOptions | null | undefined | false;

const DEFAULT_DELAY = 450;
/** 刚关闭一个提示后的“热身”窗口：在相邻按钮间移动时立即显示。 */
const WARM_WINDOW = 300;
const GAP = 6;
const VIEWPORT_MARGIN = 8;
const TOOLTIP_ID = "ui-tooltip";

const OPPOSITE: Record<TooltipPlacement, TooltipPlacement> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

interface TooltipBinding {
  options: TooltipOptions | null;
  dispose: () => void;
}

const bindings = new WeakMap<HTMLElement, TooltipBinding>();

let tooltipEl: HTMLDivElement | null = null;
let textEl: HTMLSpanElement | null = null;
let kbdEl: HTMLElement | null = null;
let activeTarget: HTMLElement | null = null;
let describedTarget: HTMLElement | null = null;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let lastHiddenAt = 0;

function normalize(value: TooltipValue): TooltipOptions | null {
  if (!value) return null;
  if (typeof value === "string") return value.trim() ? { text: value } : null;
  return value.text && !value.disabled ? value : null;
}

function ensureElement(): HTMLDivElement {
  if (tooltipEl && tooltipEl.isConnected) return tooltipEl;
  const existing = document.getElementById(TOOLTIP_ID);
  const el = existing instanceof HTMLDivElement ? existing : document.createElement("div");
  el.id = TOOLTIP_ID;
  el.className = "ui-tooltip";
  el.setAttribute("role", "tooltip");
  el.setAttribute("aria-hidden", "true");
  el.dataset.state = "closed";
  el.replaceChildren();
  textEl = document.createElement("span");
  textEl.className = "ui-tooltip__text";
  kbdEl = document.createElement("kbd");
  kbdEl.className = "ui-tooltip__kbd";
  el.append(textEl, kbdEl);
  if (!el.isConnected) document.body.appendChild(el);
  tooltipEl = el;
  return el;
}

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
}

function matchesFocusVisible(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

function cancelPending(): void {
  if (showTimer !== undefined) {
    clearTimeout(showTimer);
    showTimer = undefined;
  }
}

function position(target: HTMLElement, preferred: TooltipPlacement): void {
  const tip = tooltipEl;
  if (!tip) return;
  const rect = target.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = document.documentElement.clientHeight;
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;

  const fits: Record<TooltipPlacement, boolean> = {
    top: rect.top - GAP - height >= VIEWPORT_MARGIN,
    bottom: rect.bottom + GAP + height <= viewportHeight - VIEWPORT_MARGIN,
    left: rect.left - GAP - width >= VIEWPORT_MARGIN,
    right: rect.right + GAP + width <= viewportWidth - VIEWPORT_MARGIN,
  };
  const side = !fits[preferred] && fits[OPPOSITE[preferred]] ? OPPOSITE[preferred] : preferred;

  let top: number;
  let left: number;
  if (side === "top" || side === "bottom") {
    top = side === "top" ? rect.top - GAP - height : rect.bottom + GAP;
    left = rect.left + rect.width / 2 - width / 2;
  } else {
    left = side === "left" ? rect.left - GAP - width : rect.right + GAP;
    top = rect.top + rect.height / 2 - height / 2;
  }
  tip.style.left = `${Math.round(clamp(left, VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - width))}px`;
  tip.style.top = `${Math.round(clamp(top, VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - height))}px`;
  tip.dataset.side = side;
}

function addDescribedBy(target: HTMLElement, text: string): void {
  // 文字与 aria-label 相同（如 UiIconButton）时无需重复朗读
  if (target.getAttribute("aria-label") === text) return;
  const ids = (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  if (!ids.includes(TOOLTIP_ID)) target.setAttribute("aria-describedby", [...ids, TOOLTIP_ID].join(" "));
  describedTarget = target;
}

function removeDescribedBy(): void {
  const target = describedTarget;
  describedTarget = null;
  if (!target) return;
  const ids = (target.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((id) => id && id !== TOOLTIP_ID);
  if (ids.length) target.setAttribute("aria-describedby", ids.join(" "));
  else target.removeAttribute("aria-describedby");
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") hide();
}

function handleGlobalDismiss(): void {
  hide();
}

function show(target: HTMLElement): void {
  cancelPending();
  const options = bindings.get(target)?.options;
  if (!options || !target.isConnected || isDisabled(target)) return;

  const tip = ensureElement();
  if (activeTarget && activeTarget !== target) removeDescribedBy();
  if (textEl) textEl.textContent = options.text;
  if (kbdEl) {
    kbdEl.textContent = options.shortcut ?? "";
    kbdEl.hidden = !options.shortcut;
  }
  position(target, options.placement ?? "top");
  tip.setAttribute("aria-hidden", "false");
  tip.dataset.state = "open";

  if (!activeTarget) {
    document.addEventListener("keydown", handleGlobalKeydown, true);
    window.addEventListener("scroll", handleGlobalDismiss, true);
    window.addEventListener("blur", handleGlobalDismiss);
  }
  activeTarget = target;
  addDescribedBy(target, options.text);
}

function hide(): void {
  cancelPending();
  if (!activeTarget) return;
  activeTarget = null;
  removeDescribedBy();
  lastHiddenAt = Date.now();
  if (tooltipEl) {
    tooltipEl.dataset.state = "closed";
    tooltipEl.setAttribute("aria-hidden", "true");
  }
  document.removeEventListener("keydown", handleGlobalKeydown, true);
  window.removeEventListener("scroll", handleGlobalDismiss, true);
  window.removeEventListener("blur", handleGlobalDismiss);
}

function scheduleShow(target: HTMLElement): void {
  const options = bindings.get(target)?.options;
  if (!options) return;
  cancelPending();
  const warm = activeTarget !== null || Date.now() - lastHiddenAt < WARM_WINDOW;
  if (warm) {
    show(target);
    return;
  }
  showTimer = setTimeout(() => {
    showTimer = undefined;
    show(target);
  }, options.delay ?? DEFAULT_DELAY);
}

export const vTooltip: ObjectDirective<HTMLElement, TooltipValue> = {
  mounted(el, binding) {
    const onPointerEnter = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.buttons !== 0) return;
      scheduleShow(el);
    };
    const onPointerLeave = () => {
      if (activeTarget === el) hide();
      else cancelPending();
    };
    const onPointerDown = () => {
      if (activeTarget === el) hide();
      cancelPending();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && matchesFocusVisible(target)) show(el);
    };
    const onFocusOut = () => {
      if (activeTarget === el) hide();
    };

    el.addEventListener("pointerenter", onPointerEnter);
    el.addEventListener("pointerleave", onPointerLeave);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);

    bindings.set(el, {
      options: normalize(binding.value),
      dispose: () => {
        el.removeEventListener("pointerenter", onPointerEnter);
        el.removeEventListener("pointerleave", onPointerLeave);
        el.removeEventListener("pointerdown", onPointerDown);
        el.removeEventListener("focusin", onFocusIn);
        el.removeEventListener("focusout", onFocusOut);
      },
    });
  },

  updated(el, binding) {
    const state = bindings.get(el);
    if (!state) return;
    const previous = state.options;
    const next = normalize(binding.value);
    state.options = next;
    if (activeTarget !== el) return;
    // 宿主组件每次重渲染都会触发 updated：仅在内容变化或元素被禁用时同步可见的提示
    if (!next || isDisabled(el)) hide();
    else if (
      !previous ||
      previous.text !== next.text ||
      previous.shortcut !== next.shortcut ||
      previous.placement !== next.placement
    )
      show(el);
  },

  beforeUnmount(el) {
    const state = bindings.get(el);
    if (activeTarget === el) hide();
    state?.dispose();
    bindings.delete(el);
  },
};
