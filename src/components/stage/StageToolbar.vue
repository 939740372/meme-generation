<script setup lang="ts">
// 画布工具条（原 App.vue R4，L3127–3176）：最左侧“剪辑 / 逐帧”模式切换（frame-editor design §2.1），
// 随后是状态徽标，右侧裁切 / 文字 / 贴纸快捷图层开关。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 快捷开关始终渲染（与原实现一致，未导入视频时也可预先开启图层）；逐帧模式中裁切开关锁定（裁切决定逐帧画面），
// 文字 / 贴纸开关照常可用。
import { computed, useId } from "vue";
import {
  Crop,
  GalleryHorizontalEnd,
  Lock,
  Play,
  Scissors,
  SlidersHorizontal,
  Sticker,
  TriangleAlert,
  Type,
  WandSparkles,
} from "@lucide/vue";
import { UiBadge, UiButton, UiSegmented, vTooltip, type UiSegmentedOption } from "@/components/ui";
import {
  activeAdjustmentsSummary,
  activeInspectorTab,
  crop,
  currentFilterOption,
  currentVideoFilter,
  FRAME_LOCK_HINT,
  frameMode,
  frameModeAvailability,
  hasActiveAdjustments,
  isFrameModeLocked,
  isNativeVideoSupported,
  isPreviewPlaying,
  media,
  outOfRangeEditCount,
  outOfRangeTextLayerCount,
  setFrameMode,
  type FrameMode,
  useCrop,
  useImage,
  useText,
} from "@/state";

/** 逐帧模式锁定项的统一提示（design §2.1“逐帧模式锁定”）。 */

const reasonId = `${useId()}-frame-mode-reason`;

/**
 * “逐帧”不可用的原因（先导入视频 / 需要桌面端 / 预计帧数超过上限）；可用或已在逐帧模式中时为空串
 * （逐帧模式中“逐帧”是选中项，不能禁用，否则分段控件的漫游焦点无处可落）。
 */
const frameModeBlockedReason = computed(() =>
  frameMode.value !== "frames" && !frameModeAvailability.value.available ? frameModeAvailability.value.reason : "",
);

const modeOptions = computed<UiSegmentedOption<FrameMode>[]>(() => [
  { value: "clip", label: "剪辑", icon: Scissors, title: "剪辑模式：截取范围、裁切与导出参数" },
  {
    value: "frames",
    label: "逐帧",
    icon: GalleryHorizontalEnd,
    // 禁用的分段不显示悬停提示（控件库约定），原因由叠在其上的命中区承接，见模板
    title: frameModeBlockedReason.value ? undefined : "逐帧模式：逐帧预览、修改与精确渲染",
    disabled: Boolean(frameModeBlockedReason.value),
  },
]);

/** 源时间超出当前截取范围、暂不生效的逐帧修改（FR-16：提示数量）。 */
const outOfRangeTotal = computed(() => outOfRangeEditCount.value + outOfRangeTextLayerCount.value);
const outOfRangeHint = computed(() => {
  const parts: string[] = [];
  if (outOfRangeEditCount.value > 0) parts.push(`${outOfRangeEditCount.value} 处逐帧修改`);
  if (outOfRangeTextLayerCount.value > 0) parts.push(`${outOfRangeTextLayerCount.value} 个逐帧文字图层`);
  return `${parts.join("、")}的源时间不在当前截取范围内，暂不生效，导出时忽略；恢复截取范围后自动生效。`;
});
</script>

<template>
  <div class="stage-toolbar">
    <!-- 模式切换：禁用的“逐帧”上方叠一层透明命中区承接原因提示（禁用按钮不触发悬停提示），
         原因同时作为分段组的描述供读屏读出 -->
    <div class="stage-toolbar__mode">
      <UiSegmented
        :model-value="frameMode"
        :options="modeOptions"
        size="sm"
        aria-label="编辑模式"
        :aria-describedby="frameModeBlockedReason ? reasonId : undefined"
        @update:model-value="setFrameMode"
      />
      <template v-if="frameModeBlockedReason">
        <span v-tooltip="frameModeBlockedReason" class="stage-toolbar__mode-reason" aria-hidden="true" />
        <span :id="reasonId" class="sr-only">逐帧模式不可用：{{ frameModeBlockedReason }}</span>
      </template>
    </div>

    <div class="stage-toolbar__chips">
      <!-- 截取范围外、暂不生效的逐帧修改（剪辑 / 逐帧模式都显示） -->
      <UiBadge v-if="outOfRangeTotal > 0" v-tooltip="outOfRangeHint" tone="warning" class="chip-range">
        <TriangleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ outOfRangeTotal }} 处逐帧修改在范围外
      </UiBadge>

      <!-- 预览方式：原生视频循环播放 / 高清抽帧降级 / 未导入（逐帧模式不使用视频预览，不显示） -->
      <template v-if="frameMode !== 'frames'">
        <UiBadge v-if="media && isNativeVideoSupported" tone="success">
          <Play v-if="isPreviewPlaying" :size="14" :stroke-width="1.75" aria-hidden="true" />
          {{ isPreviewPlaying ? "循环播放中" : "可播放预览" }}
        </UiBadge>
        <UiBadge v-else-if="media" tone="warning">高清抽帧预览</UiBadge>
        <UiBadge v-else>等待导入文件</UiBadge>
      </template>

      <!-- 画面尺寸：开启裁切时显示裁切尺寸 -->
      <UiBadge v-if="media">
        <Crop v-if="useCrop" :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ useCrop ? `裁切 ${crop.width}×${crop.height}` : `${media.width}×${media.height}` }}
      </UiBadge>

      <!-- 画风特效（选项自带的 emoji icon 字段不作为图标渲染） -->
      <UiBadge v-if="currentVideoFilter !== 'none'" tone="accent">
        <WandSparkles :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ currentFilterOption.label }}
      </UiBadge>

      <!-- 全帧画质精修摘要：过长时省略，悬停查看全文 -->
      <UiBadge v-if="hasActiveAdjustments" v-tooltip="activeAdjustmentsSummary" tone="info" class="chip-adjust">
        <SlidersHorizontal :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span class="chip-adjust__text">{{ activeAdjustmentsSummary }}</span>
      </UiBadge>
    </div>

    <!-- 画布快捷图层开关 -->
    <div class="stage-toolbar__toggles" role="group" aria-label="画布快捷图层开关">
      <!-- 逐帧模式锁定裁切：禁用按钮让出指针事件，外层承接锁定提示 -->
      <span
        v-tooltip="isFrameModeLocked ? FRAME_LOCK_HINT : null"
        class="toggle-slot"
        :class="{ 'is-locked': isFrameModeLocked }"
      >
        <UiButton
          v-tooltip="'开启/关闭画面裁切框'"
          variant="ghost"
          size="sm"
          :icon="Crop"
          :trailing-icon="isFrameModeLocked ? Lock : undefined"
          :pressed="useCrop"
          :disabled="isFrameModeLocked"
          @click="useCrop = !useCrop; if (useCrop) activeInspectorTab = 'canvas'"
        >
          裁切
        </UiButton>
      </span>
      <UiButton
        v-tooltip="'开启/关闭文字字幕'"
        variant="ghost"
        size="sm"
        :icon="Type"
        :pressed="useText"
        @click="useText = !useText; if (useText) activeInspectorTab = 'text'"
      >
        文字
      </UiButton>
      <UiButton
        v-tooltip="'开启/关闭贴纸图案'"
        variant="ghost"
        size="sm"
        :icon="Sticker"
        :pressed="useImage"
        @click="useImage = !useImage; if (useImage) activeInspectorTab = 'media'"
      >
        贴纸
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.stage-toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  height: var(--stage-toolbar-h);
  min-width: 0;
  background: transparent;
}

/* ---------- 模式切换 ---------- */

.stage-toolbar__mode {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
}

/* 盖住右半段（两个分段内容等宽：图标 + 两个汉字）；只在“逐帧”禁用时渲染 */
.stage-toolbar__mode-reason {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  width: 50%;
  cursor: not-allowed;
}

/* ---------- 状态徽标 ---------- */

.stage-toolbar__chips {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  overflow: hidden;
  /* 舞台很窄（最小窗口 + 素材面板展开）时，放不下的徽标在末端渐隐而非硬裁切 */
  -webkit-mask-image: linear-gradient(to right, black calc(100% - 20px), transparent);
  mask-image: linear-gradient(to right, black calc(100% - 20px), transparent);
}

.stage-toolbar__toggles {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-1);
}

/* 画质摘要徽标：唯一可收缩的徽标，超出 240px 或剩余空间时省略
   （加父级选择器提高优先级，稳定覆盖 UiBadge 自身的 flex-shrink: 0 / min-width） */
.stage-toolbar__chips .chip-adjust {
  flex-shrink: 1;
  min-width: 0;
  max-width: 240px;
  overflow: hidden;
}

.chip-adjust__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip-range {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---------- 快捷开关 ---------- */

.toggle-slot {
  display: inline-flex;
  flex: none;
}

/* 锁定时禁用的按钮让出指针事件，外层才能收到悬停并显示锁定提示 */
.toggle-slot.is-locked {
  cursor: not-allowed;
}

.toggle-slot.is-locked > * {
  pointer-events: none;
}
</style>
