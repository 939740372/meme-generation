<script setup lang="ts">
// 音效库（原 App.vue R13 Tab 5，L4725–4797）：分类胶囊 → 分段控件；网格卡片 → 带试听按钮的紧凑行。
// 选用音效仍调用 applySfx(sfx)（原行为：面板保持打开，必要时自动切换为 MP4）。
import { computed } from "vue";
import { AudioLines, Check, Pause, Play } from "@lucide/vue";
import { UiButton, UiEmptyState, UiIconButton, UiSegmented, type UiSegmentedOption } from "@/components/ui";
import {
  applySfx,
  bgmPath,
  builtinSfxList,
  dramaSfxCount,
  filteredSfxList,
  funnySfxCount,
  getSfxCategoryLabel,
  playingSfxId,
  reactionSfxCount,
  selectedSfxCategory,
  togglePlaySfx,
} from "@/state";

type SfxCategory = "all" | "reaction" | "drama" | "funny";

// 288px 面板放不下“经典反响 (3)”式四段长标签：段内显示短名 + 第二行计数，悬停提示保留原完整文案。
const categoryOptions = computed<UiSegmentedOption<SfxCategory>[]>(() => [
  {
    value: "all",
    label: "全部",
    hint: String(builtinSfxList.value.length),
    title: `全部 (${builtinSfxList.value.length})`,
  },
  {
    value: "reaction",
    label: "反响",
    hint: String(reactionSfxCount.value),
    title: `经典反响 (${reactionSfxCount.value})`,
  },
  {
    value: "drama",
    label: "戏剧",
    hint: String(dramaSfxCount.value),
    title: `高能戏剧 (${dramaSfxCount.value})`,
  },
  {
    value: "funny",
    label: "搞怪",
    hint: String(funnySfxCount.value),
    title: `滑稽搞怪 (${funnySfxCount.value})`,
  },
]);
</script>

<template>
  <div class="asset-pane">
    <UiSegmented
      v-model="selectedSfxCategory"
      :options="categoryOptions"
      size="sm"
      block
      aria-label="音效分类"
    />

    <ul v-if="filteredSfxList.length > 0" class="sfx-list" aria-label="音效">
      <li
        v-for="sfx in filteredSfxList"
        :key="sfx.id"
        class="sfx-card"
        :class="{ 'is-selected': bgmPath === sfx.path }"
      >
        <!-- 名称随状态切换（原 :title 三元），因此不再叠加 aria-pressed；试听中以 tonal 变体高亮 -->
        <UiIconButton
          :icon="playingSfxId === sfx.id ? Pause : Play"
          :label="playingSfxId === sfx.id ? '停止试听' : '试听音效'"
          size="sm"
          :variant="playingSfxId === sfx.id ? 'tonal' : 'secondary'"
          @click="togglePlaySfx(sfx)"
        />
        <div class="sfx-card__info">
          <span class="sfx-card__name">{{ sfx.name }}</span>
          <span class="sfx-card__meta">
            <span class="sfx-badge">{{ getSfxCategoryLabel(sfx.category) }}</span>
            <span aria-hidden="true">·</span>
            <span class="sfx-duration">{{ sfx.duration }}s</span>
          </span>
        </div>
        <UiButton
          class="sfx-apply-btn"
          :class="{ 'is-applied': bgmPath === sfx.path }"
          size="sm"
          :variant="bgmPath === sfx.path ? 'tonal' : 'secondary'"
          :icon="bgmPath === sfx.path ? Check : undefined"
          @click="applySfx(sfx)"
        >
          {{ bgmPath === sfx.path ? '已选用' : '选用' }}
        </UiButton>
      </li>
    </ul>

    <UiEmptyState v-else size="sm" :icon="AudioLines" title="暂无音效" description="当前分类下还没有可用的音效素材。" />
  </div>
</template>

<style scoped>
.asset-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.sfx-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  padding: 0;
  margin: 0;
  list-style: none;
}

.sfx-card {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-1-5) var(--space-2);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out);
}

.sfx-card:hover {
  border-color: var(--border-default);
}

/* 当前选用的音效（原 .sfx-card.is-selected） */
.sfx-card.is-selected {
  background: var(--accent-softer);
  border-color: var(--accent-soft);
}

.sfx-card__info {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.sfx-card__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sfx-card__meta {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--fs-xs);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
}

.sfx-duration {
  font-variant-numeric: tabular-nums;
}

/* 固定最小宽度，“选用 / ✓ 已选用”切换时不跳动 */
.sfx-card .sfx-apply-btn {
  min-width: 76px;
}
</style>
