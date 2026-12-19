<script setup lang="ts">
// 胶片条（FrameTimeline 第二行）：按显示顺序横向排列帧槽位缩略图。
// 支持：
// - 单击选帧、Shift+点击连续多选、Cmd/Ctrl+点击跳选不连续的多帧；
// - 缩略图悬停快捷复制 / 删除按钮；
// - 右键上下文菜单（复制 / 原地复制 / 粘贴到前·后 / 移到首·尾 / 删除）；
// - Pointer 拖拽单帧或所选多帧直接重排顺序（含插入指示线与边缘自动滚动，不与 Tauri 原生文件拖放冲突）。
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Copy,
  CopyPlus,
  EyeOff,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
} from "@lucide/vue";
import { vTooltip } from "@/components/ui";
import {
  FRAME_EFFECT_OPTIONS,
  activeSlotIndex,
  copySelectedSlots,
  deleteSelectedSlots,
  duplicateSelectedSlots,
  formatFrameTime,
  frameBadgeList,
  frameClipboardCount,
  frameExtraction,
  frameImageUrls,
  frameSet,
  frameSourceMs,
  hasBrowsableFrames,
  hasCustomSequence,
  isFramePlaying,
  moveSelectedSlotsTo,
  pasteClipboardSlots,
  reportFrameImageError,
  selectSlot,
  selectedSlots,
  visibleSlots,
  type FrameBadges,
} from "@/state";

const THUMB_HEIGHT = 64;
const THUMB_GAP = 4;
const TRACK_PADDING_X = 6;
const OVERSCAN = 12;
const DRAG_THRESHOLD_PX = 6;

const NO_BADGES: FrameBadges = { text: false, adjust: false, effect: null, skipped: false, hold: 1 };
const EFFECT_LABELS = new Map<string, string>(FRAME_EFFECT_OPTIONS.map((option) => [option.key, option.label]));

const idPrefix = `film-strip-${useId()}`;

function optionId(slotIndex: number): string {
  return `${idPrefix}-slot-${slotIndex}`;
}

/* ---------- 数据 ---------- */

const hasFrames = hasBrowsableFrames;

const thumbWidth = computed(() => {
  const set = frameSet.value;
  const ratio = set && set.width > 0 && set.height > 0 ? set.width / set.height : 16 / 9;
  return Math.min(160, Math.max(28, Math.round(THUMB_HEIGHT * ratio)));
});
const pitch = computed(() => thumbWidth.value + THUMB_GAP);
const thumbStyle = computed(() => ({ width: `${thumbWidth.value}px` }));

const selectedSet = computed(() => new Set<number>(selectedSlots.value));

function markLabels(badges: FrameBadges): string[] {
  const labels: string[] = [];
  if (badges.text) labels.push("逐帧文字");
  if (badges.adjust) labels.push("单独画质");
  if (badges.effect) labels.push(`特效：${EFFECT_LABELS.get(badges.effect) ?? badges.effect}`);
  if (badges.skipped && !hasCustomSequence.value) labels.push("导出时跳过");
  if (badges.hold >= 2) labels.push(`定格 ×${badges.hold}`);
  return labels;
}

interface StripItem {
  slotIndex: number;
  k: number;
  url: string;
  badges: FrameBadges;
  skipped: boolean;
  marks: string;
  label: string;
}

const items = computed<StripItem[]>(() => {
  const urls = frameImageUrls.value;
  const badgeList = frameBadgeList.value;
  const custom = hasCustomSequence.value;
  return visibleSlots.value.map((slot) => {
    const badges = badgeList[slot.sourceFrame] ?? NO_BADGES;
    const skipped = !custom && badges.skipped;
    const marks = markLabels(badges);
    return {
      slotIndex: slot.slotIndex,
      k: slot.sourceFrame,
      url: urls[slot.sourceFrame] ?? "",
      badges,
      skipped,
      marks: marks.join(" · "),
      label: [`第 ${slot.slotIndex + 1} 帧`, formatFrameTime(frameSourceMs(slot.sourceFrame)), ...marks].join("，"),
    };
  });
});

function isSelected(slotIndex: number): boolean {
  return selectedSet.value.has(slotIndex);
}

/* ---------- 视口窗口 ---------- */

const scrollerRef = ref<HTMLElement | null>(null);
const scrollLeft = ref(0);
const viewportWidth = ref(0);

const windowFirst = computed(() =>
  Math.max(0, Math.floor((scrollLeft.value - TRACK_PADDING_X) / pitch.value) - OVERSCAN),
);
const windowLast = computed(() => {
  const width = viewportWidth.value > 0 ? viewportWidth.value : 1200;
  return Math.ceil((scrollLeft.value + width - TRACK_PADDING_X) / pitch.value) + OVERSCAN;
});

function isNear(slotIndex: number): boolean {
  return slotIndex >= windowFirst.value && slotIndex <= windowLast.value;
}

let scrollFrame = 0;

function onScroll(): void {
  closeContextMenu();
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    scrollLeft.value = scrollerRef.value?.scrollLeft ?? 0;
  });
}

function onWheel(event: WheelEvent): void {
  const el = scrollerRef.value;
  if (!el || event.ctrlKey || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
  event.preventDefault();
  el.scrollLeft += event.deltaY * unit;
}

/* ---------- 自动滚动到当前槽位 ---------- */

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function revealCurrentSlot(mode: "nearest" | "center"): void {
  const el = scrollerRef.value;
  if (!el || !hasFrames.value) return;
  const viewWidth = el.clientWidth;
  if (viewWidth <= 0) return;
  const step = pitch.value;
  const width = thumbWidth.value;
  const left = TRACK_PADDING_X + activeSlotIndex.value * step;
  const right = left + width;
  const current = el.scrollLeft;
  let target: number | null = null;
  if (mode === "center") {
    target = left - (viewWidth - width) / 2;
  } else {
    const margin = Math.max(0, Math.min(step, (viewWidth - width) / 2));
    if (left - margin < current) target = left - margin;
    else if (right + margin > current + viewWidth) target = right + margin - viewWidth;
  }
  if (target === null) return;
  const maxScroll = Math.max(0, el.scrollWidth - viewWidth);
  const next = Math.round(Math.min(Math.max(0, target), maxScroll));
  if (Math.abs(next - current) < 1) return;
  const smooth =
    mode === "nearest" && !isFramePlaying.value && !prefersReducedMotion() && Math.abs(next - current) > 3 * step;
  el.scrollTo({ left: next, behavior: smooth ? "smooth" : "auto" });
  if (!smooth) scrollLeft.value = el.scrollLeft;
}

watch(
  [activeSlotIndex, visibleSlots, thumbWidth],
  () => {
    void nextTick(() => revealCurrentSlot("nearest"));
  },
  { flush: "post" },
);

watch(
  scrollerRef,
  (el, _previous, onCleanup) => {
    if (!el) return;
    viewportWidth.value = el.clientWidth;
    scrollLeft.value = el.scrollLeft;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        const wasHidden = viewportWidth.value <= 0;
        viewportWidth.value = el.clientWidth;
        if (wasHidden && viewportWidth.value > 0) revealCurrentSlot("center");
      });
      observer.observe(el);
    }
    void nextTick(() => revealCurrentSlot("center"));
    onCleanup(() => observer?.disconnect());
  },
  { flush: "post" },
);

/* ---------- Pointer 拖拽重排（支持单帧或批量多选一起拖动） ---------- */

const isDraggingSlots = ref(false);
const dropInsertIndex = ref<number | null>(null);
const draggingCount = ref(0);
let suppressNextClick = false;
let autoScrollRaf = 0;
let lastPointerX = 0;

const dropLineLeftPx = computed(() => {
  if (dropInsertIndex.value === null) return 0;
  return Math.max(2, TRACK_PADDING_X + dropInsertIndex.value * pitch.value - Math.round(THUMB_GAP / 2) - 1);
});

function computeDropIndex(clientX: number): number {
  const el = scrollerRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  const contentX = clientX - rect.left + el.scrollLeft - TRACK_PADDING_X;
  const raw = Math.round(contentX / pitch.value);
  return Math.max(0, Math.min(items.value.length, raw));
}

function stopAutoScroll(): void {
  if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
  autoScrollRaf = 0;
}

function tickAutoScroll(): void {
  if (!isDraggingSlots.value || !scrollerRef.value) {
    autoScrollRaf = 0;
    return;
  }
  const el = scrollerRef.value;
  const rect = el.getBoundingClientRect();
  const edge = 44;
  let delta = 0;
  if (lastPointerX < rect.left + edge) delta = -Math.ceil(((rect.left + edge - lastPointerX) / edge) * 14);
  else if (lastPointerX > rect.right - edge) delta = Math.ceil(((lastPointerX - (rect.right - edge)) / edge) * 14);
  if (delta !== 0) {
    el.scrollLeft += delta;
    scrollLeft.value = el.scrollLeft;
    dropInsertIndex.value = computeDropIndex(lastPointerX);
  }
  autoScrollRaf = requestAnimationFrame(tickAutoScroll);
}

function onThumbPointerDown(slotIndex: number, event: PointerEvent): void {
  if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || items.value.length < 2) return;
  closeContextMenu();
  const startX = event.clientX;
  const startY = event.clientY;
  lastPointerX = startX;
  let dragging = false;

  const onMove = (e: PointerEvent): void => {
    lastPointerX = e.clientX;
    if (!dragging) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return;
      dragging = true;
      if (!selectedSet.value.has(slotIndex)) {
        selectSlot(slotIndex);
      }
      isDraggingSlots.value = true;
      draggingCount.value = selectedSlots.value.length;
      dropInsertIndex.value = computeDropIndex(e.clientX);
      stopAutoScroll();
      autoScrollRaf = requestAnimationFrame(tickAutoScroll);
    } else {
      dropInsertIndex.value = computeDropIndex(e.clientX);
    }
  };

  const cleanup = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    stopAutoScroll();
    isDraggingSlots.value = false;
    dropInsertIndex.value = null;
    draggingCount.value = 0;
  };

  const onUp = (): void => {
    const target = dropInsertIndex.value;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging && target !== null) {
      suppressNextClick = true;
      setTimeout(() => {
        suppressNextClick = false;
      }, 0);
      moveSelectedSlotsTo(target);
    }
  };

  const onCancel = (): void => {
    cleanup();
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}

function onThumbClick(slotIndex: number, event: MouseEvent): void {
  if (suppressNextClick) return;
  closeContextMenu();
  selectSlot(slotIndex, {
    extend: event.shiftKey,
    toggle: event.metaKey || event.ctrlKey,
  });
}

/* ---------- 右键上下文菜单 ---------- */

const contextMenu = ref<{ open: boolean; x: number; y: number; slotIndex: number }>({
  open: false,
  x: 0,
  y: 0,
  slotIndex: 0,
});

function closeContextMenu(): void {
  if (contextMenu.value.open) contextMenu.value.open = false;
}

function openContextMenu(slotIndex: number, event: MouseEvent): void {
  if (!hasFrames.value) return;
  if (!selectedSet.value.has(slotIndex)) {
    selectSlot(slotIndex);
  }
  const menuW = 216;
  const menuH = 264;
  const x = Math.min(Math.max(8, event.clientX), Math.max(8, window.innerWidth - menuW - 8));
  const y = Math.min(Math.max(8, event.clientY), Math.max(8, window.innerHeight - menuH - 8));
  contextMenu.value = { open: true, x, y, slotIndex };
}

function onGlobalPointerDown(event: PointerEvent): void {
  if (!contextMenu.value.open) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest(".film-context-menu")) return;
  closeContextMenu();
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && contextMenu.value.open) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
  }
}

watch(
  () => contextMenu.value.open,
  (open) => {
    if (open) {
      window.addEventListener("pointerdown", onGlobalPointerDown, true);
      window.addEventListener("keydown", onGlobalKeydown, true);
    } else {
      window.removeEventListener("pointerdown", onGlobalPointerDown, true);
      window.removeEventListener("keydown", onGlobalKeydown, true);
    }
  },
);

function runMenuAction(action: () => void): void {
  closeContextMenu();
  action();
}

onBeforeUnmount(() => {
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  stopAutoScroll();
  window.removeEventListener("pointerdown", onGlobalPointerDown, true);
  window.removeEventListener("keydown", onGlobalKeydown, true);
});

const placeholderText = computed(() => {
  const status = frameExtraction.value.status;
  if (status === "extracting") return "抽帧完成后在这里逐帧浏览与编排";
  if (status === "failed") return "暂无可用的画面帧";
  return "暂无画面帧";
});
</script>

<template>
  <div class="film-strip">
    <div
      v-if="hasFrames"
      ref="scrollerRef"
      class="film-strip__scroller"
      :class="{ 'is-dragging': isDraggingSlots }"
      role="listbox"
      tabindex="0"
      aria-label="胶片条"
      aria-orientation="horizontal"
      aria-multiselectable="true"
      aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End Delete Backspace Control+C Control+V Control+D Control+Z Control+A"
      :aria-activedescendant="optionId(activeSlotIndex)"
      @scroll.passive="onScroll"
      @wheel="onWheel"
    >
      <div class="film-strip__track" role="presentation">
        <div
          v-for="item in items"
          :id="optionId(item.slotIndex)"
          :key="item.slotIndex"
          class="film-thumb"
          :class="{
            'is-current': item.slotIndex === activeSlotIndex,
            'is-selected': isSelected(item.slotIndex),
            'is-skipped': item.skipped,
            'is-drag-source': isDraggingSlots && isSelected(item.slotIndex),
          }"
          :style="thumbStyle"
          role="option"
          :aria-selected="isSelected(item.slotIndex) ? 'true' : 'false'"
          :aria-current="item.slotIndex === activeSlotIndex ? 'true' : undefined"
          :aria-label="item.label"
          @pointerdown="onThumbPointerDown(item.slotIndex, $event)"
          @click="onThumbClick(item.slotIndex, $event)"
          @contextmenu.prevent="openContextMenu(item.slotIndex, $event)"
        >
          <img
            v-if="item.url && isNear(item.slotIndex)"
            class="film-thumb__img"
            :src="item.url"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            @error="reportFrameImageError"
          />
          <span v-if="item.skipped" class="film-thumb__stripes" aria-hidden="true"></span>
          <span class="film-thumb__number" aria-hidden="true">{{ item.slotIndex + 1 }}</span>

          <!-- 悬停快捷操作：原地复制 / 删除单帧 -->
          <span v-if="!isDraggingSlots && !isFramePlaying" class="film-thumb__quick">
            <button
              v-tooltip="'原地复制该帧'"
              type="button"
              class="film-thumb__quick-btn"
              aria-label="原地复制该帧"
              @pointerdown.stop
              @click.stop="duplicateSelectedSlots(item.slotIndex)"
            >
              <CopyPlus :size="11" :stroke-width="2" />
            </button>
            <button
              v-if="items.length > 1"
              v-tooltip="'删除该帧'"
              type="button"
              class="film-thumb__quick-btn film-thumb__quick-btn--danger"
              aria-label="删除该帧"
              @pointerdown.stop
              @click.stop="deleteSelectedSlots(item.slotIndex)"
            >
              <Trash2 :size="11" :stroke-width="2" />
            </button>
          </span>

          <span v-if="item.marks" v-tooltip="item.marks" class="film-thumb__marks" aria-hidden="true">
            <span v-if="item.badges.text" class="film-thumb__mark">
              <Type :size="11" :stroke-width="2" />
            </span>
            <span v-if="item.badges.adjust" class="film-thumb__mark">
              <SlidersHorizontal :size="11" :stroke-width="2" />
            </span>
            <span v-if="item.badges.effect" class="film-thumb__mark">
              <Sparkles :size="11" :stroke-width="2" />
            </span>
            <span v-if="item.skipped" class="film-thumb__mark film-thumb__mark--skip">
              <EyeOff :size="11" :stroke-width="2" />
            </span>
            <span v-if="item.badges.hold >= 2" class="film-thumb__mark film-thumb__mark--hold">
              ×{{ item.badges.hold }}
            </span>
          </span>
        </div>

        <!-- 拖拽插入指示线 -->
        <div
          v-if="isDraggingSlots && dropInsertIndex !== null"
          class="film-strip__drop-line"
          :style="{ left: `${dropLineLeftPx}px` }"
          aria-hidden="true"
        >
          <span class="film-strip__drop-badge">移动 {{ draggingCount }} 帧</span>
        </div>
      </div>
    </div>

    <div v-else class="film-strip__empty">
      <span>{{ placeholderText }}</span>
    </div>

    <!-- 右键上下文菜单 -->
    <Teleport to="body">
      <div
        v-if="contextMenu.open"
        class="film-context-menu"
        role="menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      >
        <div class="film-context-menu__header">
          {{ selectedSlots.length > 1 ? `已选 ${selectedSlots.length} 帧` : `第 ${contextMenu.slotIndex + 1} 帧` }}
        </div>
        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          @click="runMenuAction(() => copySelectedSlots(contextMenu.slotIndex))"
        >
          <Copy :size="14" :stroke-width="1.75" />
          <span>复制所选帧</span>
          <kbd class="film-context-menu__kbd">⌘C</kbd>
        </button>
        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          @click="runMenuAction(() => duplicateSelectedSlots(contextMenu.slotIndex))"
        >
          <CopyPlus :size="14" :stroke-width="1.75" />
          <span>原地复制一份</span>
          <kbd class="film-context-menu__kbd">⌘D</kbd>
        </button>
        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          :disabled="frameClipboardCount === 0"
          @click="runMenuAction(() => pasteClipboardSlots('before', contextMenu.slotIndex))"
        >
          <ArrowLeftToLine :size="14" :stroke-width="1.75" />
          <span>粘贴到此处之前{{ frameClipboardCount > 0 ? ` (${frameClipboardCount})` : "" }}</span>
        </button>
        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          :disabled="frameClipboardCount === 0"
          @click="runMenuAction(() => pasteClipboardSlots('after', contextMenu.slotIndex))"
        >
          <ArrowRightToLine :size="14" :stroke-width="1.75" />
          <span>粘贴到此处之后{{ frameClipboardCount > 0 ? ` (${frameClipboardCount})` : "" }}</span>
          <kbd class="film-context-menu__kbd">⌘V</kbd>
        </button>

        <div class="film-context-menu__divider" role="separator"></div>

        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          :disabled="items.length < 2 || selectedSlots.length >= items.length"
          @click="runMenuAction(() => moveSelectedSlotsTo(0, contextMenu.slotIndex))"
        >
          <ArrowLeftToLine :size="14" :stroke-width="1.75" />
          <span>移到最前面</span>
        </button>
        <button
          type="button"
          class="film-context-menu__item"
          role="menuitem"
          :disabled="items.length < 2 || selectedSlots.length >= items.length"
          @click="runMenuAction(() => moveSelectedSlotsTo(items.length, contextMenu.slotIndex))"
        >
          <ArrowRightToLine :size="14" :stroke-width="1.75" />
          <span>移到最后面</span>
        </button>

        <div class="film-context-menu__divider" role="separator"></div>

        <button
          type="button"
          class="film-context-menu__item film-context-menu__item--danger"
          role="menuitem"
          :disabled="items.length <= 1"
          @click="runMenuAction(() => deleteSelectedSlots(contextMenu.slotIndex))"
        >
          <Trash2 :size="14" :stroke-width="1.75" />
          <span>删除所选帧</span>
          <kbd class="film-context-menu__kbd">⌫</kbd>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.film-strip {
  min-width: 0;
}

.film-strip__scroller {
  position: relative;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  background: var(--surface-0);
  border-radius: var(--radius-md);
  box-shadow: inset 0 0 0 1px var(--border-subtle);
  outline: none;
  -webkit-user-select: none;
  user-select: none;
  transition: box-shadow var(--dur-1) var(--ease-out);
}

.film-strip__scroller.is-dragging {
  cursor: grabbing;
}

.film-strip__scroller:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--border-subtle),
    var(--focus-ring);
}

/* gap / padding 与脚本中的 THUMB_GAP / TRACK_PADDING_X 一致 */
.film-strip__track {
  position: relative;
  display: flex;
  gap: 4px;
  width: max-content;
  padding: 6px;
}

/* ---------- 缩略图 ---------- */

.film-thumb {
  position: relative;
  flex: none;
  height: 64px;
  overflow: hidden;
  isolation: isolate;
  cursor: grab;
  background: var(--surface-3);
  border-radius: var(--radius-xs);
}

.film-strip__scroller.is-dragging .film-thumb {
  cursor: grabbing;
}

.film-thumb__img {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  transition: opacity var(--dur-2) var(--ease-out);
}

.film-thumb:hover {
  box-shadow: 0 0 0 1px var(--border-strong);
}

.film-thumb.is-selected::after {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  content: "";
  background: var(--accent-soft);
}

.film-thumb.is-selected {
  box-shadow: 0 0 0 1px var(--accent);
}

.film-thumb.is-current {
  z-index: 1;
  box-shadow: 0 0 0 2px var(--accent);
}

.film-thumb.is-drag-source {
  opacity: 0.45;
}

.film-thumb.is-skipped .film-thumb__img {
  opacity: 0.35;
}

.film-thumb__stripes {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(-45deg, var(--border-strong) 0 4px, transparent 4px 9px);
}

/* ---------- 悬停快捷操作（左上） ---------- */

.film-thumb__quick {
  position: absolute;
  top: 3px;
  left: 3px;
  z-index: 3;
  display: flex;
  gap: 2px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-1) var(--ease-out);
}

.film-thumb:hover .film-thumb__quick,
.film-thumb:focus-within .film-thumb__quick {
  opacity: 1;
  pointer-events: auto;
}

.film-thumb__quick-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  color: var(--text-1);
  background: var(--scrim);
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  cursor: pointer;
  transition:
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out);
}

.film-thumb__quick-btn:hover {
  background: var(--accent);
  color: var(--text-on-accent);
  border-color: var(--accent);
}

.film-thumb__quick-btn--danger:hover {
  background: var(--danger);
  color: var(--text-on-accent);
  border-color: var(--danger);
}

/* ---------- 帧号（左下）与编辑标记（右上） ---------- */

.film-thumb__number {
  position: absolute;
  bottom: 3px;
  left: 3px;
  z-index: 2;
  min-width: 14px;
  padding: 0 3px;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-medium);
  font-variant-numeric: tabular-nums;
  line-height: 14px;
  color: var(--text-1);
  text-align: center;
  background: var(--scrim);
  border-radius: 3px;
  pointer-events: none;
}

.film-thumb.is-current .film-thumb__number {
  color: var(--text-on-accent);
  background: var(--accent);
}

.film-thumb__marks {
  position: absolute;
  top: 3px;
  right: 3px;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 2px;
  max-width: calc(100% - 6px);
}

.film-thumb__mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 2px;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--text-1);
  background: var(--scrim);
  border-radius: 3px;
}

.film-thumb__mark--skip {
  color: var(--warning);
}

.film-thumb__mark--hold {
  letter-spacing: -0.02em;
}

/* ---------- 拖拽插入指示线 ---------- */

.film-strip__drop-line {
  position: absolute;
  top: 4px;
  bottom: 4px;
  z-index: 10;
  width: 2px;
  pointer-events: none;
  background: var(--accent);
  border-radius: 2px;
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.film-strip__drop-badge {
  position: absolute;
  top: -2px;
  left: 50%;
  padding: 1px 6px;
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  color: var(--text-on-accent);
  white-space: nowrap;
  background: var(--accent);
  border-radius: var(--radius-xs);
  transform: translateX(-50%);
}

/* ---------- 占位 ---------- */

.film-strip__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 76px;
  padding: 0 var(--space-3);
  font-size: var(--fs-sm);
  color: var(--text-3);
  text-align: center;
  background: var(--surface-0);
  border-radius: var(--radius-md);
  box-shadow: inset 0 0 0 1px var(--border-subtle);
}

/* ---------- 右键上下文菜单 ---------- */

.film-context-menu {
  position: fixed;
  z-index: var(--z-popover);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 204px;
  padding: var(--space-1);
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
}

.film-context-menu__header {
  padding: var(--space-1) var(--space-2);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  color: var(--text-3);
}

.film-context-menu__divider {
  height: 1px;
  margin: var(--space-0-5) var(--space-1);
  background: var(--border-subtle);
}

.film-context-menu__item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-1-5) var(--space-2);
  font-family: inherit;
  font-size: var(--fs-sm);
  color: var(--text-1);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius-xs);
  cursor: pointer;
  transition: background-color var(--dur-1) var(--ease-out);
}

.film-context-menu__item:hover:not(:disabled) {
  background: var(--surface-4);
}

.film-context-menu__item:disabled {
  color: var(--text-4);
  cursor: not-allowed;
}

.film-context-menu__item--danger {
  color: var(--danger);
}

.film-context-menu__item--danger:hover:not(:disabled) {
  color: var(--text-on-accent);
  background: var(--danger);
}

.film-context-menu__kbd {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.film-context-menu__item--danger:hover:not(:disabled) .film-context-menu__kbd {
  color: var(--text-on-accent);
}
</style>
