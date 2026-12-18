<script setup lang="ts">
/**
 * 播控时间栏（原 App.vue R6，L3359–3437）：播放/静音、当前时间/总时长、起止时间、截取时长与时间轴。
 * 状态与处理器全部来自 "@/state"（与原模板绑定同名），本组件只负责视图。
 * 原整栏 v-if="media"；现在常驻，无媒体时为禁用外观（按钮/输入禁用，轨道不渲染选区与手柄）。
 * 逐帧模式中本栏由 App.vue 以 v-show 隐藏（保持挂载）；截取范围在逐帧模式中锁定（frame-editor design §2.1）：
 * 起止输入禁用、轨道不响应点击与拖拽，并在起止输入前显示锁图标。
 */
import { computed, ref, watch, type ComponentPublicInstance } from "vue";
import { ArrowRight, Lock, Pause, Play, Volume2, VolumeX } from "@lucide/vue";
import { UiBadge, UiIconButton, UiNumberField, vTooltip } from "@/components/ui";
import {
  endPercent,
  endSecs,
  FRAME_LOCK_HINT,
  isFrameModeLocked,
  isNativeVideoSupported,
  isPreviewMuted,
  isPreviewPlaying,
  media,
  mediaDuration,
  mediaDurationLabel,
  onTimelineTrackClick,
  previewVideoRef,
  rangePercent,
  selectedDurationLabel,
  startDragEndHandle,
  startDragRange,
  startDragStartHandle,
  startPercent,
  startSecs,
  timelineTrackRef,
  togglePlayPreview,
  togglePreviewMute,
} from "@/state";

/** 逐帧模式锁定项的统一提示（design §2.1“逐帧模式锁定”）。 */

/** 截取范围可编辑：有媒体且不在逐帧模式。 */
const rangeEditable = computed(() => Boolean(media.value) && !isFrameModeLocked.value);

function onTrackClick(event: MouseEvent): void {
  if (rangeEditable.value) onTimelineTrackClick(event);
}

function onRangePointerDown(event: PointerEvent): void {
  if (rangeEditable.value) startDragRange(event);
}

function onStartHandlePointerDown(event: PointerEvent): void {
  if (rangeEditable.value) startDragStartHandle(event);
}

function onEndHandlePointerDown(event: PointerEvent): void {
  if (rangeEditable.value) startDragEndHandle(event);
}

/** 原 ref="timelineTrackRef"：拖拽/点击处理器用它的 getBoundingClientRect() 把指针 X 换算为秒。 */
function setTrackRef(el: Element | ComponentPublicInstance | null): void {
  timelineTrackRef.value = el instanceof HTMLElement ? el : null;
}

/** 原 :disabled="!isNativeVideoSupported"（原按钮只在有媒体时渲染，故无媒体时一并禁用）。 */
const playDisabled = computed(() => !media.value || !isNativeVideoSupported.value);
/** 原 :title 三元式；“(空格键)”改为提示中的快捷键标记。 */
const playLabel = computed(() => (isNativeVideoSupported.value ? "播放/暂停选定片段" : "当前格式仅支持抽帧预览"));

/*
 * 当前时间读数（只读，不写任何状态）：有原生 <video> 时取 currentTime（播放中逐帧刷新），
 * 抽帧预览（无 video 元素）时画面停在开始时间，读数即 startSecs。
 */
const videoTime = ref<number | null>(null);
const VIDEO_SYNC_EVENTS = ["loadedmetadata", "seeking", "seeked", "timeupdate", "emptied"] as const;

watch(
  previewVideoRef,
  (video, _previous, onCleanup) => {
    videoTime.value = video ? video.currentTime : null;
    if (!video) return;

    let frame = 0;
    const sync = (): void => {
      videoTime.value = video.currentTime;
    };
    const tick = (): void => {
      sync();
      frame = video.paused ? 0 : requestAnimationFrame(tick);
    };
    const startLoop = (): void => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const stopLoop = (): void => {
      cancelAnimationFrame(frame);
      frame = 0;
      sync();
    };

    for (const name of VIDEO_SYNC_EVENTS) video.addEventListener(name, sync);
    video.addEventListener("play", startLoop);
    video.addEventListener("pause", stopLoop);
    if (!video.paused) startLoop();

    onCleanup(() => {
      cancelAnimationFrame(frame);
      frame = 0;
      for (const name of VIDEO_SYNC_EVENTS) video.removeEventListener(name, sync);
      video.removeEventListener("play", startLoop);
      video.removeEventListener("pause", stopLoop);
    });
  },
  { immediate: true },
);

const currentTimeLabel = computed(() => {
  if (!media.value) return "—";
  const secs = videoTime.value ?? Number(startSecs.value);
  return Number.isFinite(secs) ? secs.toFixed(2) : "—";
});

/** 手柄 aria-valuetext。 */
function secondsText(value: number): string {
  const secs = Number(value);
  return `${Number.isFinite(secs) ? secs.toFixed(2) : "0.00"} 秒`;
}
</script>

<template>
  <section class="timeline-bar" :class="{ 'is-empty': !media }" aria-label="播放与截取">
    <div class="tl-controls">
      <div class="tl-transport">
        <!-- 禁用的按钮不显示悬停提示：禁用时由外层承接原 title（“当前格式仅支持抽帧预览”） -->
        <span
          v-tooltip="media && playDisabled ? playLabel : null"
          class="tl-play-slot"
          :class="{ 'is-disabled': playDisabled }"
        >
          <UiIconButton
            class="tl-play"
            variant="secondary"
            size="sm"
            :label="playLabel"
            :shortcut="isNativeVideoSupported ? '空格' : undefined"
            :pressed="isPreviewPlaying"
            :disabled="playDisabled"
            aria-keyshortcuts="Space"
            @click="togglePlayPreview"
          >
            <Pause v-if="isPreviewPlaying" :size="16" :stroke-width="1.75" fill="currentColor" />
            <Play v-else :size="16" :stroke-width="1.75" fill="currentColor" />
          </UiIconButton>
        </span>

        <UiIconButton
          v-if="media?.hasAudio && isNativeVideoSupported"
          class="tl-mute"
          :class="{ 'is-muted': isPreviewMuted }"
          size="sm"
          :label="isPreviewMuted ? '点击开启原声音频试听' : '点击静音'"
          @click="togglePreviewMute"
        >
          <VolumeX v-if="isPreviewMuted" :size="16" :stroke-width="1.75" />
          <Volume2 v-else :size="16" :stroke-width="1.75" />
        </UiIconButton>

        <span class="tl-clock">
          <span class="tl-clock-current">{{ currentTimeLabel }}</span>
          <span class="tl-clock-sep">/</span>
          <span class="tl-clock-total">{{ mediaDurationLabel }}</span>
        </span>
      </div>

      <div class="tl-range">
        <span
          v-if="isFrameModeLocked"
          v-tooltip="FRAME_LOCK_HINT"
          class="tl-lock"
          role="img"
          :aria-label="FRAME_LOCK_HINT"
        >
          <Lock :size="14" :stroke-width="1.75" aria-hidden="true" />
        </span>
        <!-- 原 v-model.number + step="0.1"：键入值原样保留（可精确到 0.01 秒，与拖拽一致），step 只影响 ↑↓ 步进 → :snap="false" -->
        <div v-tooltip="'片段开始时间（秒）'" class="tl-time-field">
          <UiNumberField
            v-model="startSecs"
            size="sm"
            prefix="起"
            suffix="s"
            :min="0"
            :step="0.1"
            :snap="false"
            :precision="2"
            :disabled="!rangeEditable"
            aria-label="片段开始时间（秒）"
          />
        </div>
        <ArrowRight class="tl-range-sep" :size="14" :stroke-width="1.75" aria-hidden="true" />
        <div v-tooltip="'片段结束时间（秒）'" class="tl-time-field">
          <UiNumberField
            v-model="endSecs"
            size="sm"
            prefix="止"
            suffix="s"
            :min="0.1"
            :max="mediaDuration || undefined"
            :step="0.1"
            :snap="false"
            :precision="2"
            :disabled="!rangeEditable"
            aria-label="片段结束时间（秒）"
          />
        </div>
        <UiBadge v-if="media" class="tl-clip-badge" tone="accent" size="sm">截取 {{ selectedDurationLabel }}</UiBadge>
      </div>
    </div>

    <div
      :ref="setTrackRef"
      v-tooltip="
        media ? (isFrameModeLocked ? FRAME_LOCK_HINT : { text: '点击或拖动滑块调整时间范围', delay: 700 }) : null
      "
      class="tl-track"
      :class="{ 'is-empty': !media, 'is-locked': media && isFrameModeLocked }"
      @click="onTrackClick"
    >
      <div class="tl-ticks" aria-hidden="true"></div>
      <template v-if="media">
        <div
          v-tooltip="rangeEditable ? { text: '拖拽可整体平移选区', delay: 700 } : null"
          class="tl-selection"
          :style="{ left: `${startPercent}%`, width: `${rangePercent}%` }"
          @pointerdown.stop="onRangePointerDown"
        >
          <div class="tl-selection-glow"></div>
        </div>
        <div
          v-tooltip="rangeEditable ? '拖拽调整开始时间' : null"
          class="tl-handle tl-handle--start"
          :style="{ left: `${startPercent}%` }"
          role="slider"
          aria-label="开始时间"
          aria-orientation="horizontal"
          :aria-valuemin="0"
          :aria-valuemax="mediaDuration"
          :aria-valuenow="startSecs"
          :aria-valuetext="secondsText(startSecs)"
          :aria-disabled="isFrameModeLocked || undefined"
          @pointerdown.stop="onStartHandlePointerDown"
        >
          <span class="tl-handle-bar"></span>
        </div>
        <div
          v-tooltip="rangeEditable ? '拖拽调整结束时间' : null"
          class="tl-handle tl-handle--end"
          :style="{ left: `${endPercent}%` }"
          role="slider"
          aria-label="结束时间"
          aria-orientation="horizontal"
          :aria-valuemin="0"
          :aria-valuemax="mediaDuration"
          :aria-valuenow="endSecs"
          :aria-valuetext="secondsText(endSecs)"
          :aria-disabled="isFrameModeLocked || undefined"
          @pointerdown.stop="onEndHandlePointerDown"
        >
          <span class="tl-handle-bar"></span>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
/* ---------- 外框 ---------- */

.timeline-bar {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}

/* ---------- 控件行：左（播放、静音、时间）/ 右（起止、截取时长） ---------- */

.tl-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  min-width: 0;
}

.tl-transport,
.tl-range {
  display: flex;
  align-items: center;
  min-width: 0;
}

.tl-transport {
  gap: var(--space-1);
}

.tl-range {
  gap: var(--space-1-5);
}

.tl-play-slot {
  display: inline-flex;
  flex: none;
}

/* 禁用的按钮让出指针事件，外层才能收到悬停并显示原因提示 */
.tl-play-slot.is-disabled {
  cursor: not-allowed;
}

.tl-play-slot.is-disabled > .tl-play {
  pointer-events: none;
}

.tl-mute.is-muted {
  color: var(--text-3);
}

.tl-clock {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: var(--space-1);
  margin-left: var(--space-1);
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
}

.tl-clock-current {
  min-width: 4.4ch;
  font-weight: var(--fw-medium);
  color: var(--text-1);
  text-align: right;
}

.tl-clock-total {
  color: var(--text-2);
}

.timeline-bar.is-empty .tl-clock-current,
.timeline-bar.is-empty .tl-clock-total {
  min-width: 0;
  color: var(--text-4);
}

/* 容得下 “起 999.99 s” 与悬停步进按钮 */
.tl-time-field {
  flex: none;
  width: 112px;
}

.tl-range-sep {
  flex: none;
  color: var(--text-3);
}

.timeline-bar.is-empty .tl-range-sep {
  color: var(--text-4);
}

/* 逐帧模式锁定标记（起止输入之前） */
.tl-lock {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  color: var(--text-3);
  border-radius: var(--radius-xs);
}

.tl-clip-badge {
  flex: none;
  margin-left: var(--space-1-5);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---------- 轨道（坐标空间：left/width 为轨道宽度的百分比） ---------- */

.tl-track {
  position: relative;
  width: 100%;
  height: 28px;
  overflow: visible;
  isolation: isolate;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  background: var(--surface-3);
  border-radius: var(--radius-sm);
  /* 描边用内阴影而非 border：内容盒与 getBoundingClientRect() 完全一致 */
  box-shadow: inset 0 0 0 1px var(--border-subtle);
}

.tl-track.is-empty {
  cursor: default;
  opacity: 0.45;
}

/* 逐帧模式锁定：轨道只读（不响应点击与拖拽） */
.tl-track.is-locked,
.tl-track.is-locked .tl-selection,
.tl-track.is-locked .tl-handle {
  cursor: not-allowed;
}

.tl-track.is-locked {
  opacity: 0.6;
}

.tl-ticks {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  background-image:
    repeating-linear-gradient(90deg, var(--border-strong) 0 1px, transparent 1px 10%),
    repeating-linear-gradient(90deg, var(--border-default) 0 1px, transparent 1px 2%);
  background-repeat: no-repeat;
  background-position:
    0 100%,
    0 100%;
  background-size:
    100% 10px,
    100% 5px;
}

.tl-selection {
  position: absolute;
  top: 0;
  bottom: 0;
  cursor: grab;
  touch-action: none;
  background: var(--accent-soft);
  border-top: 2px solid var(--accent);
  border-bottom: 2px solid var(--accent);
}

.tl-selection:active {
  cursor: grabbing;
}

.tl-selection-glow {
  position: absolute;
  inset: 0;
  pointer-events: none;
  transition: background-color var(--dur-1) var(--ease-out);
}

.tl-selection:hover .tl-selection-glow {
  background: var(--accent-softer);
}

.tl-selection:active .tl-selection-glow {
  background: var(--accent-soft);
}

/* 手柄以 left:% 为中心（margin-left = -width/2）；只过渡颜色与阴影，不过渡几何属性 */
.tl-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 10px;
  margin-left: -5px;
  cursor: ew-resize;
  touch-action: none;
  background: var(--text-1);
  border-radius: var(--radius-xs);
  box-shadow: var(--shadow-sm);
  transition:
    background-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

/* 命中区保持原 14px 宽（视觉 10px） */
.tl-handle::before {
  position: absolute;
  inset: -2px;
  content: "";
}

.tl-handle:hover {
  box-shadow:
    var(--shadow-sm),
    0 0 0 3px var(--accent-ring);
}

.tl-handle:active {
  background: var(--accent);
  box-shadow:
    var(--shadow-sm),
    0 0 0 3px var(--accent-ring);
}

.tl-handle-bar {
  width: 2px;
  height: 12px;
  pointer-events: none;
  background: var(--surface-4);
  border-radius: 1px;
  transition: background-color var(--dur-1) var(--ease-out);
}

.tl-handle:active .tl-handle-bar {
  background: var(--text-on-accent);
}
</style>
