import { onBeforeUnmount, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import { clamp } from "./dom";

/* ==========================================================================
 * Esc 关闭层栈（弹出层与弹窗共用）
 *
 * 规则：Esc 只关闭“最上层”。监听挂在 document 冒泡阶段：
 *   控件自身先处理（如数字框撤销编辑、下拉关闭，并 preventDefault）
 *   → 层栈关闭最上层（preventDefault + stopPropagation）
 *   → 应用级 window 监听（应忽略 defaultPrevented 的事件，例如收起素材面板）。
 * ========================================================================== */

interface DismissLayer {
  dismiss: () => void;
}

const layers: DismissLayer[] = [];

function handleLayerKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  event.preventDefault();
  event.stopPropagation();
  top.dismiss();
}

/** 注册一个可被 Esc 关闭的层，返回注销函数（可重复调用）。 */
export function pushDismissLayer(dismiss: () => void): () => void {
  const layer: DismissLayer = { dismiss };
  layers.push(layer);
  if (layers.length === 1) document.addEventListener("keydown", handleLayerKeydown);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const index = layers.indexOf(layer);
    if (index !== -1) layers.splice(index, 1);
    if (layers.length === 0) document.removeEventListener("keydown", handleLayerKeydown);
  };
}

/** 是否有打开的下拉/菜单/弹窗（应用级快捷键可据此让路）。 */
export function hasDismissLayer(): boolean {
  return layers.length > 0;
}

/* ==========================================================================
 * usePopover：浮层定位（fixed + getBoundingClientRect）
 * ========================================================================== */

export type PopoverPlacement = "bottom-start" | "bottom" | "bottom-end" | "top-start" | "top" | "top-end";

export type PopoverCloseReason = "outside" | "escape" | "blur" | "select" | "tab" | "toggle" | "programmatic";

export interface UsePopoverOptions {
  /** 首选方位，默认 bottom-start；空间不足时上下翻转。 */
  placement?: MaybeRefOrGetter<PopoverPlacement>;
  /** 与触发器的间距，默认 6px。 */
  offset?: number;
  /** 与视口边缘的最小间距，默认 8px。 */
  margin?: number;
  /** true = 宽度等于触发器；"min" = 最小宽度等于触发器。 */
  matchWidth?: boolean | "min";
  /** 点击外部关闭，默认 true。 */
  closeOnOutside?: boolean;
  /** 窗口失焦关闭，默认 true。 */
  closeOnBlur?: boolean;
  /** Esc 关闭（经层栈），默认 true。 */
  closeOnEscape?: boolean;
  onOpen?: () => void;
  onClose?: (reason: PopoverCloseReason) => void;
}

type Side = "top" | "bottom";
type Align = "start" | "end" | "";

function splitPlacement(placement: PopoverPlacement): [Side, Align] {
  const [side, align] = placement.split("-");
  return [side === "top" ? "top" : "bottom", align === "start" || align === "end" ? align : ""];
}

function readCssInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue(name), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** 弹窗内打开的浮层需要压过弹窗层级。 */
function resolveZIndex(anchor: HTMLElement): number {
  return anchor.closest("[data-ui-modal]")
    ? readCssInt("--z-modal", 1100) + 10
    : readCssInt("--z-popover", 1000);
}

/**
 * 浮层定位与开关管理。浮层元素需由调用方 Teleport 到 body 并用 v-if="isOpen" 渲染；
 * 本函数直接写入其 position/top/left/z-index/max-height/max-width/(min-)width/transform-origin
 * 与 data-placement。注意：不要在浮层元素上用 Vue `:style` 绑定这些属性（Vue 每次更新都会重设
 * 并覆盖定位结果），需要可配置的上限请用 CSS 变量，例如 `max-height: var(--x-max-h)`。
 */
export function usePopover(
  reference: Readonly<Ref<HTMLElement | null | undefined>>,
  floating: Readonly<Ref<HTMLElement | null | undefined>>,
  options: UsePopoverOptions = {},
) {
  const isOpen = ref(false);
  const placement = ref<PopoverPlacement>(toValue(options.placement) ?? "bottom-start");

  let unbind: (() => void) | null = null;
  let observer: ResizeObserver | null = null;
  let frame = 0;

  function open(): void {
    isOpen.value = true;
  }

  function close(reason: PopoverCloseReason = "programmatic"): void {
    if (!isOpen.value) return;
    isOpen.value = false;
    options.onClose?.(reason);
  }

  function toggle(): void {
    if (isOpen.value) close("toggle");
    else open();
  }

  function update(): void {
    const anchor = reference.value;
    const el = floating.value;
    if (!isOpen.value || !anchor || !el) return;

    const margin = options.margin ?? 8;
    const offset = options.offset ?? 6;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const rect = anchor.getBoundingClientRect();
    const [preferredSide, align] = splitPlacement(toValue(options.placement) ?? "bottom-start");

    el.style.position = "fixed";
    el.style.zIndex = String(resolveZIndex(anchor));
    el.style.maxHeight = "";
    el.style.maxWidth = `${Math.max(0, viewportWidth - margin * 2)}px`;
    if (options.matchWidth === true) el.style.width = `${rect.width}px`;
    else if (options.matchWidth === "min") el.style.minWidth = `${rect.width}px`;

    const width = el.offsetWidth;
    const naturalHeight = el.offsetHeight;
    const spaceBelow = viewportHeight - rect.bottom - offset - margin;
    const spaceAbove = rect.top - offset - margin;

    let side: Side = preferredSide;
    if (side === "bottom" && naturalHeight > spaceBelow && spaceAbove > spaceBelow) side = "top";
    else if (side === "top" && naturalHeight > spaceAbove && spaceBelow > spaceAbove) side = "bottom";

    // 可用空间过小时保留最低可用高度（允许与触发器重叠），内部滚动。
    const available = Math.max(0, side === "bottom" ? spaceBelow : spaceAbove);
    const limit = Math.max(available, Math.min(naturalHeight, 160));
    if (naturalHeight > limit) el.style.maxHeight = `${Math.floor(limit)}px`;
    const height = Math.min(naturalHeight, limit);

    let top = side === "bottom" ? rect.bottom + offset : rect.top - offset - height;
    let left =
      align === "start" ? rect.left : align === "end" ? rect.right - width : rect.left + (rect.width - width) / 2;
    left = clamp(left, margin, viewportWidth - margin - width);
    top = clamp(top, margin, viewportHeight - margin - height);

    el.style.top = `${Math.round(top)}px`;
    el.style.left = `${Math.round(left)}px`;
    el.style.transformOrigin = `${align === "start" ? "left" : align === "end" ? "right" : "center"} ${
      side === "bottom" ? "top" : "bottom"
    }`;
    const resolved = (align ? `${side}-${align}` : side) as PopoverPlacement;
    el.dataset.placement = resolved;
    placement.value = resolved;
  }

  function scheduleUpdate(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  }

  function handlePointerDown(event: PointerEvent): void {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (reference.value?.contains(target) || floating.value?.contains(target)) return;
    close("outside");
  }

  function handleScroll(event: Event): void {
    // 浮层内部滚动（长列表）不需要重新定位
    const target = event.target;
    if (target instanceof Node && floating.value?.contains(target)) return;
    scheduleUpdate();
  }

  function handleWindowBlur(): void {
    close("blur");
  }

  function bind(): void {
    if (unbind) return;
    const closeOnOutside = options.closeOnOutside !== false;
    const closeOnBlur = options.closeOnBlur !== false;
    if (closeOnOutside) document.addEventListener("pointerdown", handlePointerDown, true);
    if (closeOnBlur) window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", handleScroll, true);
    const releaseLayer = options.closeOnEscape === false ? null : pushDismissLayer(() => close("escape"));

    unbind = () => {
      if (closeOnOutside) document.removeEventListener("pointerdown", handlePointerDown, true);
      if (closeOnBlur) window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", handleScroll, true);
      releaseLayer?.();
      observer?.disconnect();
      observer = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      unbind = null;
    };
  }

  watch(
    isOpen,
    (value) => {
      if (value) {
        bind();
        options.onOpen?.();
      } else {
        unbind?.();
      }
    },
    { flush: "sync" },
  );

  // 浮层挂载（v-if 渲染完成）后立即定位，并跟随浮层/触发器尺寸变化。
  watch(
    floating,
    (el) => {
      if (!el || !isOpen.value) return;
      update();
      if (typeof ResizeObserver === "undefined") return;
      observer?.disconnect();
      observer = new ResizeObserver(() => scheduleUpdate());
      observer.observe(el);
      if (reference.value) observer.observe(reference.value);
    },
    { flush: "post" },
  );

  onBeforeUnmount(() => unbind?.());

  return { isOpen, placement, open, close, toggle, update };
}

export type UsePopoverReturn = ReturnType<typeof usePopover>;
