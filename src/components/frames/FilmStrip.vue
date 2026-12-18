<script setup lang="ts">
// 胶片条（frame-editor design §2.1 FrameTimeline 第二行）：按显示顺序（倒放时反向）横向排列全部帧的缩略图。
// - 缩略图高 64px、宽按输出宽高比；左下角帧号（显示序号），右上角编辑标记（文字 / 画质 / 特效 / 跳过 / 定格）；
// - 当前帧 2px 强调色外框；所选区间强调色浅底 + 1px 描边；被跳过的帧降低不透明度 + 斜纹；
// - 点击选择，Shift+点击从锚点扩展选区；当前帧变化时自动滚动到可见区域（播放中与减弱动效时不平滑滚动）。
// 键盘：listbox 本身可聚焦（aria-activedescendant 指向当前帧），← → / Shift / Home / End / 空格由 state/keyboard.ts
// 全局处理，本组件不再拦截方向键。
// 性能：600 帧时只为视口附近的缩略图渲染 <img>（同时 loading="lazy"），其余只显示底色；每项按原始值 v-memo
// （label 已含帧号、源时间与全部编辑标记），播放、拖动画质滑块与输入文字时只有内容变化的项重新渲染。
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { EyeOff, SlidersHorizontal, Sparkles, Type } from "@lucide/vue";
import { vTooltip } from "@/components/ui";
import {
  FRAME_EFFECT_OPTIONS,
  currentFrame,
  formatFrameTime,
  frameBadgeList,
  frameDisplayNumber,
  frameDisplayOrder,
  frameExtraction,
  frameImageUrls,
  frameSet,
  frameSourceMs,
  isFramePlaying,
  reportFrameImageError,
  selectFrame,
  selection,
  type FrameBadges,
  hasBrowsableFrames,
} from "@/state";

/** 缩略图高度（px，design §2.1）。 */
const THUMB_HEIGHT = 64;
/** 缩略图间距与轨道左右内边距（px）：与 CSS 中的 gap / padding 保持一致，窗口计算依赖它们。 */
const THUMB_GAP = 4;
const TRACK_PADDING_X = 6;
/** 视口两侧额外渲染图片的缩略图数量。 */
const OVERSCAN = 12;

const NO_BADGES: FrameBadges = { text: false, adjust: false, effect: null, skipped: false, hold: 1 };
const EFFECT_LABELS = new Map<string, string>(FRAME_EFFECT_OPTIONS.map((option) => [option.key, option.label]));

const idPrefix = `film-strip-${useId()}`;

function optionId(k: number): string {
  return `${idPrefix}-frame-${k}`;
}

/* ---------- 数据 ---------- */

/** 有可浏览的帧集（抽帧中与失败时禁用 / 显示占位）。 */
const hasFrames = hasBrowsableFrames;

/** 缩略图宽度：按输出宽高比，钳制在 28–160px（极窄 / 极宽画幅仍可点选、不过长）。 */
const thumbWidth = computed(() => {
  const set = frameSet.value;
  const ratio = set && set.width > 0 && set.height > 0 ? set.width / set.height : 16 / 9;
  return Math.min(160, Math.max(28, Math.round(THUMB_HEIGHT * ratio)));
});
const pitch = computed(() => thumbWidth.value + THUMB_GAP);
const thumbStyle = computed(() => ({ width: `${thumbWidth.value}px` }));

/** 编辑标记的文字说明（标记提示与可读名称共用）。 */
function markLabels(badges: FrameBadges): string[] {
  const labels: string[] = [];
  if (badges.text) labels.push("逐帧文字");
  if (badges.adjust) labels.push("单独画质");
  if (badges.effect) labels.push(`特效：${EFFECT_LABELS.get(badges.effect) ?? badges.effect}`);
  if (badges.skipped) labels.push("导出时跳过");
  if (badges.hold >= 2) labels.push(`定格 ×${badges.hold}`);
  return labels;
}

interface StripItem {
  /** 源顺序帧号 */
  k: number;
  /** 显示位置（0 起） */
  index: number;
  url: string;
  badges: FrameBadges;
  /** 编辑标记说明（“单独画质 · 定格 ×3”），无标记时为空 */
  marks: string;
  /** 可读名称（“第 12 帧，0:01.30，导出时跳过”） */
  label: string;
}

/** 按显示顺序排列的缩略图数据（只在帧集、显示顺序或编辑标记变化时重算）。 */
const items = computed<StripItem[]>(() => {
  const urls = frameImageUrls.value;
  const badgeList = frameBadgeList.value;
  return frameDisplayOrder.value.map((k, index) => {
    const badges = badgeList[k] ?? NO_BADGES;
    const marks = markLabels(badges);
    return {
      k,
      index,
      url: urls[k] ?? "",
      badges,
      marks: marks.join(" · "),
      label: [`第 ${index + 1} 帧`, formatFrameTime(frameSourceMs(k)), ...marks].join("，"),
    };
  });
});

function isSelected(k: number): boolean {
  return k >= selection.value.start && k <= selection.value.end;
}

/* ---------- 视口窗口（只为附近的缩略图渲染图片） ---------- */

const scrollerRef = ref<HTMLElement | null>(null);
const scrollLeft = ref(0);
const viewportWidth = ref(0);

// 窗口边界拆成两个数值 computed：滚动未跨过一格时值不变，不会触发重新渲染
const windowFirst = computed(() =>
  Math.max(0, Math.floor((scrollLeft.value - TRACK_PADDING_X) / pitch.value) - OVERSCAN),
);
const windowLast = computed(() => {
  // 尚未测量时按 1200px 估算，避免首帧只渲染极少图片
  const width = viewportWidth.value > 0 ? viewportWidth.value : 1200;
  return Math.ceil((scrollLeft.value + width - TRACK_PADDING_X) / pitch.value) + OVERSCAN;
});

function isNear(index: number): boolean {
  return index >= windowFirst.value && index <= windowLast.value;
}

let scrollFrame = 0;

function onScroll(): void {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    scrollLeft.value = scrollerRef.value?.scrollLeft ?? 0;
  });
}

/** 纵向滚轮转为横向滚动（触控板的横向滑动保持原生行为；Ctrl + 滚轮为缩放手势，不处理）。 */
function onWheel(event: WheelEvent): void {
  const el = scrollerRef.value;
  if (!el || event.ctrlKey || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
  event.preventDefault();
  el.scrollLeft += event.deltaY * unit;
}

/* ---------- 当前帧自动滚动到可见区域 ---------- */

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * 让当前帧完整可见：nearest 只在当前帧靠近或超出视口边缘时滚动（两侧各留约一格），center 把当前帧居中。
 * 平滑滚动只用于暂停时较远的跳转（Home / End、点击远处）；播放、逐帧步进与减弱动效时直接定位。
 */
function revealCurrentFrame(mode: "nearest" | "center"): void {
  const el = scrollerRef.value;
  if (!el || !hasFrames.value) return;
  const viewWidth = el.clientWidth;
  if (viewWidth <= 0) return;
  const step = pitch.value;
  const width = thumbWidth.value;
  const left = TRACK_PADDING_X + (frameDisplayNumber(currentFrame.value) - 1) * step;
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
  // 直接定位时同步更新窗口，避免新位置的缩略图先显示一帧占位
  if (!smooth) scrollLeft.value = el.scrollLeft;
}

watch(
  [currentFrame, frameDisplayOrder, thumbWidth],
  () => {
    void nextTick(() => revealCurrentFrame("nearest"));
  },
  { flush: "post" },
);

// 胶片条出现（进入逐帧模式、抽帧完成）时：测量视口并把当前帧居中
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
        // 挂载时不可见（宽度为 0）、之后才显示：补一次居中
        if (wasHidden && viewportWidth.value > 0) revealCurrentFrame("center");
      });
      observer.observe(el);
    }
    void nextTick(() => revealCurrentFrame("center"));
    onCleanup(() => observer?.disconnect());
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
});

/* ---------- 交互 ---------- */

function onThumbClick(k: number, event: MouseEvent): void {
  selectFrame(k, { extend: event.shiftKey });
}

const placeholderText = computed(() => {
  const status = frameExtraction.value.status;
  if (status === "extracting") return "抽帧完成后在这里逐帧浏览";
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
      role="listbox"
      tabindex="0"
      aria-label="胶片条"
      aria-orientation="horizontal"
      aria-multiselectable="true"
      aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End"
      :aria-activedescendant="optionId(currentFrame)"
      @scroll.passive="onScroll"
      @wheel="onWheel"
    >
      <div class="film-strip__track" role="presentation">
        <div
          v-for="item in items"
          :id="optionId(item.k)"
          :key="item.k"
          v-memo="[item.k, item.url, item.label, item.badges.skipped, item.k === currentFrame, isSelected(item.k), isNear(item.index), thumbWidth]"
          class="film-thumb"
          :class="{
            'is-current': item.k === currentFrame,
            'is-selected': isSelected(item.k),
            'is-skipped': item.badges.skipped,
          }"
          :style="thumbStyle"
          role="option"
          :aria-selected="isSelected(item.k) ? 'true' : 'false'"
          :aria-current="item.k === currentFrame ? 'true' : undefined"
          :aria-label="item.label"
          @click="onThumbClick(item.k, $event)"
        >
          <img
            v-if="item.url && isNear(item.index)"
            class="film-thumb__img"
            :src="item.url"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            @error="reportFrameImageError"
          />
          <span v-if="item.badges.skipped" class="film-thumb__stripes" aria-hidden="true"></span>
          <span class="film-thumb__number" aria-hidden="true">{{ item.index + 1 }}</span>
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
            <span v-if="item.badges.skipped" class="film-thumb__mark film-thumb__mark--skip">
              <EyeOff :size="11" :stroke-width="2" />
            </span>
            <span v-if="item.badges.hold >= 2" class="film-thumb__mark film-thumb__mark--hold">
              ×{{ item.badges.hold }}
            </span>
          </span>
        </div>
      </div>
    </div>

    <div v-else class="film-strip__empty">
      <span>{{ placeholderText }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 胶片条高度 = 缩略图 64px + 轨道上下内边距 2 × 6px */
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

.film-strip__scroller:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--border-subtle),
    var(--focus-ring);
}

/* gap / padding 与脚本中的 THUMB_GAP / TRACK_PADDING_X 一致 */
.film-strip__track {
  display: flex;
  gap: 4px;
  width: max-content;
  padding: 6px;
}

/* ---------- 缩略图 ---------- */

/* 底色兼作视口外缩略图的占位；每项独立层叠上下文，内部 z-index 只在缩略图内比较 */
.film-thumb {
  position: relative;
  flex: none;
  height: 64px;
  overflow: hidden;
  isolation: isolate;
  background: var(--surface-3);
  border-radius: var(--radius-xs);
  /* 外框不做过渡：播放中当前帧每 1/fps 秒移动一次，过渡会拖出残影 */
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

/* 所选区间：强调色浅底（位于画面与斜纹之上、帧号与标记之下）+ 1px 描边 */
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

/* 当前帧：2px 强调色外框（位于所选区间描边之上） */
.film-thumb.is-current {
  z-index: 1;
  box-shadow: 0 0 0 2px var(--accent);
}

/* 被跳过：降低不透明度 + 斜纹 */
.film-thumb.is-skipped .film-thumb__img {
  opacity: 0.35;
}

.film-thumb__stripes {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(-45deg, var(--border-strong) 0 4px, transparent 4px 9px);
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

/* ---------- 占位（抽帧中 / 失败 / 无帧集） ---------- */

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
</style>
