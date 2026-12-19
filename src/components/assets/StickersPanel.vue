<script setup lang="ts">
// 贴纸素材（原 App.vue R13 Tab 3，L4557–4613）：分类胶囊 → 分段控件；横向卡片带 → 3 列棋盘格缩略图网格。
// 贴纸卡片由不可聚焦的 div 改为 <button>（template-inventory §7.4）；点击仍调用 applySticker(stk)。
import { computed } from "vue";
import { Sticker } from "@lucide/vue";
import { UiEmptyState, UiSegmented, vTooltip, type UiSegmentedOption } from "@/components/ui";
import {
  applySticker,
  bubbleStickersCount,
  builtinStickers,
  classicStickersCount,
  emotionStickersCount,
  filteredStickers,
  getCategoryLabel,
  imagePath,
  selectedStickerCategory,
  useImage,
} from "@/state";

type StickerCategory = "all" | "classic" | "emotion" | "bubble";

// 288px 面板放不下“经典名梗 (8)”式四段长标签：段内显示短名 + 第二行计数，悬停提示保留原完整文案。
const categoryOptions = computed<UiSegmentedOption<StickerCategory>[]>(() => [
  {
    value: "all",
    label: "全部",
    hint: String(builtinStickers.value.length),
    title: `全部 (${builtinStickers.value.length})`,
  },
  {
    value: "classic",
    label: "名梗",
    hint: String(classicStickersCount.value),
    title: `经典名梗 (${classicStickersCount.value})`,
  },
  {
    value: "emotion",
    label: "情绪",
    hint: String(emotionStickersCount.value),
    title: `情绪表态 (${emotionStickersCount.value})`,
  },
  {
    value: "bubble",
    label: "气泡",
    hint: String(bubbleStickersCount.value),
    title: `对话气泡 (${bubbleStickersCount.value})`,
  },
]);
</script>

<template>
  <div class="asset-pane">
    <UiSegmented
      v-model="selectedStickerCategory"
      :options="categoryOptions"
      size="sm"
      block
      aria-label="贴纸分类"
    />

    <div v-if="filteredStickers.length > 0" class="sticker-grid">
      <button
        v-for="stk in filteredStickers"
        :key="stk.id"
        v-tooltip="'点击将贴纸一键置入画面中央'"
        type="button"
        class="sticker-card"
        :class="{ 'is-active-sticker': useImage && imagePath === stk.path }"
        :aria-pressed="useImage && imagePath === stk.path"
        @click="applySticker(stk)"
      >
        <span class="sticker-card__thumb checker-bg">
          <img :src="stk.dataUrl" :alt="stk.name" class="sticker-card__img" draggable="false" />
        </span>
        <span class="sticker-card__name" aria-hidden="true">{{ stk.name }}</span>
        <span class="sticker-card__cat">{{ getCategoryLabel(stk.category) }}</span>
      </button>
    </div>

    <UiEmptyState v-else size="sm" :icon="Sticker" title="暂无贴纸" description="当前分类下还没有可用的贴纸素材。" />
  </div>
</template>

<style scoped>
.asset-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.sticker-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.sticker-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-1);
  margin: 0;
  font-family: inherit;
  text-align: center;
  color: var(--text-2);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.sticker-card:hover {
  color: var(--text-1);
  background: var(--surface-3);
  border-color: var(--border-default);
}

.sticker-card:active {
  background: var(--surface-4);
}

.sticker-card.sticker-card:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* 当前画面正在使用的贴纸（原 .is-active-sticker） */
.sticker-card.is-active-sticker {
  color: var(--accent-text);
  background: var(--accent-soft);
  border-color: var(--accent);
}

/* 透明棋盘格（功能性颜色，design §8.1 例外；原 .checker-bg） */
.sticker-card__thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1 / 1;
  padding: var(--space-1-5);
  overflow: hidden;
  border-radius: var(--radius-sm);
}

.checker-bg {
  background-color: var(--surface-stage);
  background-image:
    linear-gradient(45deg, rgba(255, 255, 255, 0.05) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(255, 255, 255, 0.05) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(255, 255, 255, 0.05) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(255, 255, 255, 0.05) 75%);
  background-position:
    0 0,
    0 5px,
    5px -5px,
    -5px 0;
  background-size: 10px 10px;
}

.sticker-card__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  -webkit-user-drag: none;
}

.sticker-card__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sticker-card__cat {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-xs);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sticker-card.is-active-sticker .sticker-card__cat {
  color: var(--accent-text);
}
</style>
