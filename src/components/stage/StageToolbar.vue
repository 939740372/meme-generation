<script setup lang="ts">
// 画布工具条（原 App.vue R4，L3127–3176）：左侧状态徽标，右侧裁切 / 文字 / 贴纸快捷图层开关。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 快捷开关始终渲染且不禁用（与原实现一致，未导入视频时也可预先开启图层）。
import { Crop, Play, SlidersHorizontal, Sticker, Type, WandSparkles } from "@lucide/vue";
import { UiBadge, UiButton, vTooltip } from "@/components/ui";
import {
  activeAdjustmentsSummary,
  activeInspectorTab,
  crop,
  currentFilterOption,
  currentVideoFilter,
  hasActiveAdjustments,
  isNativeVideoSupported,
  isPreviewPlaying,
  media,
  useCrop,
  useImage,
  useText,
} from "@/state";
</script>

<template>
  <div class="stage-toolbar">
    <div class="stage-toolbar__chips">
      <!-- 预览方式：原生视频循环播放 / 高清抽帧降级 / 未导入 -->
      <UiBadge v-if="media && isNativeVideoSupported" tone="success">
        <Play v-if="isPreviewPlaying" :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ isPreviewPlaying ? "循环播放中" : "可播放预览" }}
      </UiBadge>
      <UiBadge v-else-if="media" tone="warning">高清抽帧预览</UiBadge>
      <UiBadge v-else>等待导入视频</UiBadge>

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
      <UiButton
        v-tooltip="'开启/关闭画面裁切框'"
        variant="ghost"
        size="sm"
        :icon="Crop"
        :pressed="useCrop"
        @click="useCrop = !useCrop; if (useCrop) activeInspectorTab = 'canvas'"
      >
        裁切
      </UiButton>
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
</style>
