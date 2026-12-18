<script setup lang="ts">
// 素材面板（design §8.5 / §12）：原 App.vue R13 底部抽屉（L4281–4801）改为左侧非模态面板，去掉全屏遮罩，画布保持可交互。
// - 原抽屉内的五个分栏按钮（L4286–4333）由左侧 AssetRail 取代；标题与计数随 drawerTab 显示在面板头部。
// - 原头部右侧的分栏专属操作（L4335–4406）：清空历史 / 存为模板留在头部；贴纸、音效提示语作为副标题；
//   队列的开始/暂停、清空已完成、清空全部移入 QueuePanel 顶部（288px 头部放不下，条件逐项不变）。
// - 收起时（!isDrawerOpen）内容不渲染；离场过渡期间根节点 inert，内容不可聚焦。
import { computed, ref, watch } from "vue";
import { AudioLines, History, LayoutTemplate, ListVideo, Plus, Sticker, Trash2, X } from "@lucide/vue";
import { UiBadge, UiButton, UiIconButton, vTooltip, type UiIcon } from "@/components/ui";
import {
  allTemplatesList,
  builtinSfxList,
  builtinStickers,
  clearAllHistory,
  drawerTab,
  historyList,
  isDrawerOpen,
  isQueueRunning,
  openSaveTemplateModal,
  queueItems,
  type DrawerTab,
} from "@/state";
import HistoryPanel from "./HistoryPanel.vue";
import QueuePanel from "./QueuePanel.vue";
import SfxPanel from "./SfxPanel.vue";
import StickersPanel from "./StickersPanel.vue";
import TemplatesPanel from "./TemplatesPanel.vue";

interface PanelMeta {
  /** 原抽屉分栏标题（去掉 emoji）。 */
  title: string;
  icon: UiIcon;
  /** 原 .drawer-count-chip 的数值（始终显示，含 0）。 */
  count: number;
  /** 原头部右侧提示语（贴纸、音效）。 */
  tip?: string;
}

const panelMeta = computed<PanelMeta>(() => {
  const metas: Record<DrawerTab, PanelMeta> = {
    history: { title: "导出历史", icon: History, count: historyList.value.length },
    templates: { title: "表情包模板", icon: LayoutTemplate, count: allTemplatesList.value.length },
    stickers: {
      title: "贴纸素材",
      icon: Sticker,
      count: builtinStickers.value.length,
      tip: "透明免抠图 · 点击一键置入画布",
    },
    sfx: {
      title: "音效库",
      icon: AudioLines,
      count: builtinSfxList.value.length,
      tip: "免版权搞笑二创音效 · 即选即用",
    },
    queue: { title: "导出队列", icon: ListVideo, count: queueItems.value.length },
  };
  return metas[drawerTab.value];
});

// 面板收起（关闭按钮或 Esc）时，若焦点在面板内，把焦点还给导轨上对应的按钮，避免焦点落回 body。
// 默认 flush: "pre" 在 DOM 更新前执行，此时面板内容仍在文档中。
const rootRef = ref<HTMLElement | null>(null);
watch(isDrawerOpen, (open) => {
  if (open) return;
  const root = rootRef.value;
  const active = document.activeElement;
  if (root && active instanceof HTMLElement && root.contains(active)) {
    document.getElementById(`asset-rail-${drawerTab.value}`)?.focus();
  }
});
</script>

<template>
  <aside
    id="asset-panel"
    ref="rootRef"
    class="asset-panel"
    :class="{ 'is-open': isDrawerOpen }"
    :inert="!isDrawerOpen"
    aria-labelledby="asset-panel-title"
  >
    <Transition name="asset-panel-content">
      <div v-if="isDrawerOpen" class="asset-panel__inner">
        <header class="asset-panel__header">
          <component :is="panelMeta.icon" class="asset-panel__icon" :size="16" :stroke-width="1.75" aria-hidden="true" />
          <div class="asset-panel__titles">
            <div class="asset-panel__title-row">
              <h2 id="asset-panel-title" class="asset-panel__title">{{ panelMeta.title }}</h2>
              <UiBadge
                size="sm"
                class="drawer-count-chip"
                :class="{ 'chip-active': drawerTab === 'queue' && isQueueRunning }"
                :tone="drawerTab === 'queue' && isQueueRunning ? 'success' : 'neutral'"
              >
                {{ panelMeta.count }}
              </UiBadge>
              <!-- 原 .queue-tab-indicator（队列运行中） -->
              <UiBadge
                v-if="drawerTab === 'queue' && isQueueRunning"
                class="queue-tab-indicator"
                tone="success"
                dot
                pulse
                aria-hidden="true"
              />
            </div>
            <p v-if="panelMeta.tip" class="asset-panel__tip">{{ panelMeta.tip }}</p>
          </div>

          <div class="asset-panel__actions">
            <template v-if="drawerTab === 'history'">
              <!-- 原为带文字的“清空历史”按钮：清空全部历史不可撤销，保留文字标签，避免与关闭按钮/单条删除图标混淆 -->
              <UiButton
                v-if="historyList.length > 0"
                size="sm"
                variant="danger-ghost"
                :icon="Trash2"
                @click="clearAllHistory"
              >
                清空历史
              </UiButton>
            </template>
            <template v-else-if="drawerTab === 'templates'">
              <UiButton
                v-tooltip="{ text: '将当前工作区文字排版保存为新模板', placement: 'bottom' }"
                size="sm"
                variant="ghost"
                :icon="Plus"
                @click="openSaveTemplateModal"
              >
                存为模板
              </UiButton>
            </template>
            <UiIconButton
              :icon="X"
              label="关闭面板"
              size="sm"
              tooltip-placement="bottom"
              @click="isDrawerOpen = false"
            />
          </div>
        </header>

        <!-- 按分栏重建滚动容器：原每个分栏各有独立的滚动区域，切换分栏后从顶部开始 -->
        <div :key="drawerTab" class="asset-panel__body">
          <HistoryPanel v-if="drawerTab === 'history'" />
          <TemplatesPanel v-else-if="drawerTab === 'templates'" />
          <StickersPanel v-else-if="drawerTab === 'stickers'" />
          <QueuePanel v-else-if="drawerTab === 'queue'" />
          <SfxPanel v-else-if="drawerTab === 'sfx'" />
        </div>
      </div>
    </Transition>
  </aside>
</template>

<style scoped>
/*
 * 根节点不设置宽度：放在外壳网格的 auto 列中时，列宽由外部（App.vue 给本组件加类名）在 0 ↔ var(--asset-panel-w) 之间过渡；
 * 未设置时列宽随内容在 0 / 288px 之间切换。内部内容固定 288px 宽并被裁剪，宽度动画期间不重排。
 */
.asset-panel {
  position: relative;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-1);
}

/* 面向画布一侧的 1px 分隔线；用伪元素绘制，收起到 0 宽时随裁剪一起消失，不占布局宽度 */
.asset-panel::after {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  width: 1px;
  content: "";
  background: var(--border-subtle);
  pointer-events: none;
}

.asset-panel__inner {
  display: flex;
  flex-direction: column;
  width: var(--asset-panel-w);
  height: 100%;
  min-height: 0;
}

/* ---------- 头部 44px ---------- */

.asset-panel__header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-2);
  height: 44px;
  padding: 0 var(--space-2) 0 var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
}

.asset-panel__icon {
  color: var(--text-2);
}

.asset-panel__titles {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.asset-panel__title-row {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
}

.asset-panel__title {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-lg);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.asset-panel__tip {
  overflow: hidden;
  font-size: var(--fs-xs);
  line-height: var(--lh-tight);
  color: var(--text-3);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.asset-panel__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1);
}

/* ---------- 主体：唯一的滚动区域 ---------- */

.asset-panel__body {
  flex: 1 1 auto;
  min-height: 0;
  padding: var(--space-3);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

/* ---------- 内容进出场（与外部 --dur-3 宽度过渡同步；只过渡 opacity / transform） ---------- */

.asset-panel-content-enter-active,
.asset-panel-content-leave-active {
  transition:
    opacity var(--dur-3) var(--ease-out),
    transform var(--dur-3) var(--ease-out);
}

.asset-panel-content-enter-from,
.asset-panel-content-leave-to {
  opacity: 0;
  transform: translateX(-8px);
}
</style>
