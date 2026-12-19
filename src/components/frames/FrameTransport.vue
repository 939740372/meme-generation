<script setup lang="ts">
// 逐帧播控（frame-editor design §2.1 FrameTimeline 第一行）：
// - 左：首帧 / 上一帧 / 播放·暂停 / 下一帧 / 末帧，循环开关（Repeat，pressed）；Shift+点击上一帧/下一帧/首末帧扩展选区，
//   与键盘 Shift + ← → / Home / End 一致；
// - 中：“第 i / N 帧”（显示序号，倒放时反向）与源视频时间“0:01.30”；
// - 右：输出摘要“输出 M 帧 · X.XX 秒”（跳过、定格、变速之后），有修改时“已修改 K 帧”徽标。
// 播放按输出节奏进行（state/frames.ts 的 playbackSequence 与定时器）；本组件卸载时停止播放。
import { computed, onBeforeUnmount } from "vue";
import { Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward } from "@lucide/vue";
import { UiBadge, UiIconButton, vTooltip } from "@/components/ui";
import {
  currentFrame,
  currentFrameSourceMs,
  editedFrameCount,
  formatFrameTime,
  frameCount,
  frameDisplayNumber,
  frameLoop,
  goToFirstFrame,
  goToLastFrame,
  isFramePlaying,
  outputDurationMs,
  outputFrameCount,
  pauseFrames,
  playbackSequence,
  stepFrame,
  toggleFramePlayback,
  hasBrowsableFrames,
} from "@/state";

/** 有可浏览的帧集（抽帧中与失败时禁用 / 显示占位）。 */
const hasFrames = hasBrowsableFrames;

/** 全部帧被跳过时没有可播放的输出帧（state 会阻止，这里兜底）。 */
const canPlay = computed(() => hasFrames.value && (isFramePlaying.value || playbackSequence.value.length > 0));

const currentNumber = computed(() => (hasFrames.value ? String(frameDisplayNumber(currentFrame.value)) : "—"));
const totalLabel = computed(() => (hasFrames.value ? String(frameCount.value) : "—"));
const timeLabel = computed(() => (hasFrames.value ? formatFrameTime(currentFrameSourceMs.value) : "—"));
const outputSeconds = computed(() => (outputDurationMs.value / 1000).toFixed(2));

function toggleLoop(): void {
  frameLoop.value = !frameLoop.value;
}

onBeforeUnmount(() => {
  pauseFrames();
});
</script>

<template>
  <div class="frame-transport">
    <div class="ft-controls" role="group" aria-label="逐帧播放控制">
      <UiIconButton
        size="sm"
        label="首帧"
        shortcut="Home"
        aria-keyshortcuts="Home"
        :icon="SkipBack"
        :disabled="!hasFrames"
        @click="goToFirstFrame({ extend: $event.shiftKey })"
      />
      <UiIconButton
        size="sm"
        label="上一帧"
        shortcut="←"
        aria-keyshortcuts="ArrowLeft"
        :icon="StepBack"
        :disabled="!hasFrames"
        @click="stepFrame(-1, { extend: $event.shiftKey })"
      />
      <UiIconButton
        class="ft-play"
        variant="secondary"
        size="sm"
        label="按输出节奏播放/暂停"
        shortcut="空格"
        aria-keyshortcuts="Space"
        :pressed="isFramePlaying"
        :disabled="!canPlay"
        @click="toggleFramePlayback"
      >
        <Pause v-if="isFramePlaying" :size="16" :stroke-width="1.75" fill="currentColor" />
        <Play v-else :size="16" :stroke-width="1.75" fill="currentColor" />
      </UiIconButton>
      <UiIconButton
        size="sm"
        label="下一帧"
        shortcut="→"
        aria-keyshortcuts="ArrowRight"
        :icon="StepForward"
        :disabled="!hasFrames"
        @click="stepFrame(1, { extend: $event.shiftKey })"
      />
      <UiIconButton
        size="sm"
        label="末帧"
        shortcut="End"
        aria-keyshortcuts="End"
        :icon="SkipForward"
        :disabled="!hasFrames"
        @click="goToLastFrame({ extend: $event.shiftKey })"
      />
      <span class="ft-divider" aria-hidden="true"></span>
      <UiIconButton size="sm" label="循环播放" :icon="Repeat" :pressed="frameLoop" @click="toggleLoop" />
    </div>

    <div class="ft-position" :class="{ 'is-empty': !hasFrames }">
      <span class="ft-counter">
        第 <span class="ft-counter__current">{{ currentNumber }}</span>
        <span class="ft-counter__sep">/</span>
        <span class="ft-counter__total">{{ totalLabel }}</span> 帧
      </span>
      <span v-tooltip="'当前帧在源视频中的时间'" class="ft-time">{{ timeLabel }}</span>
    </div>

    <div class="ft-summary">
      <span v-if="hasFrames" v-tooltip="'跳过、定格与变速之后的导出帧数和时长'" class="ft-output">
        输出 <span class="ft-output__value">{{ outputFrameCount }}</span> 帧 ·
        <span class="ft-output__value">{{ outputSeconds }}</span> 秒
      </span>
      <UiBadge v-if="hasFrames && editedFrameCount > 0" class="ft-edited" tone="accent" size="sm">
        已修改 {{ editedFrameCount }} 帧
      </UiBadge>
    </div>
  </div>
</template>

<style scoped>
/* 控件行：左（播控）/ 中（帧位置）/ 右（输出摘要）；窄窗口时换行 */
.frame-transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  min-width: 0;
}

.ft-controls {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
}

.ft-play {
  margin: 0 var(--space-0-5);
}

.ft-divider {
  flex: none;
  width: 1px;
  height: 16px;
  margin: 0 var(--space-1);
  background: var(--border-default);
}

/* ---------- 帧位置 ---------- */

.ft-position {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: var(--space-2-5);
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  white-space: nowrap;
  -webkit-user-select: none;
  user-select: none;
}

.ft-counter {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
}

.ft-counter__current {
  min-width: 3ch;
  font-weight: var(--fw-semibold);
  color: var(--text-1);
  text-align: right;
}

.ft-counter__total {
  color: var(--text-2);
}

.ft-time {
  padding: 1px var(--space-1-5);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--text-2);
  background: var(--surface-3);
  border-radius: var(--radius-xs);
}

.ft-position.is-empty .ft-counter__current,
.ft-position.is-empty .ft-counter__total,
.ft-position.is-empty .ft-time {
  min-width: 0;
  color: var(--text-4);
}

/* ---------- 输出摘要 ---------- */

.ft-summary {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  min-width: 0;
}

.ft-output {
  font-size: var(--fs-sm);
  line-height: var(--lh-tight);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  white-space: nowrap;
}

.ft-output__value {
  font-weight: var(--fw-medium);
  color: var(--text-2);
}

.ft-edited {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
