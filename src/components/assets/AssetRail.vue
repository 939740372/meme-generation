<script setup lang="ts">
// 素材导轨（design §8.5）：原 App.vue 顶栏抽屉按钮组（L3039–3091）→ 左侧 52px 竖向图标导轨。
// 顺序沿用原顶栏：模板、贴纸、音效、队列、历史；点击统一走 toggleDrawerTab（同一项再次点击即收起面板）。
// 计数徽标的显示条件与数值逐项沿用原 `<em v-if>`；队列运行中显示呼吸圆点（原 .queue-pulse-dot / .has-running）。
import { computed, ref } from "vue";
import { AudioLines, History, LayoutTemplate, ListVideo, Sticker } from "@lucide/vue";
import { UiBadge, vTooltip, type UiIcon } from "@/components/ui";
import {
  allTemplatesCount,
  builtinSfxList,
  builtinStickers,
  drawerTab,
  historyList,
  isDrawerOpen,
  isQueueRunning,
  pendingQueueCount,
  queueItems,
  toggleDrawerTab,
  type DrawerTab,
} from "@/state";

interface RailItem {
  key: DrawerTab;
  label: string;
  /** 原按钮 title，改为悬停提示。 */
  title: string;
  icon: UiIcon;
  /** 原计数 `<em v-if="…">` 的条件。 */
  showCount: boolean;
  count: number;
}

const railItems = computed<RailItem[]>(() => [
  {
    key: "templates",
    label: "模板",
    title: "打开表情包排版模板库",
    icon: LayoutTemplate,
    showCount: allTemplatesCount.value > 0,
    count: allTemplatesCount.value,
  },
  {
    key: "stickers",
    label: "贴纸",
    title: "打开透明贴纸素材库",
    icon: Sticker,
    showCount: builtinStickers.value.length > 0,
    count: builtinStickers.value.length,
  },
  {
    key: "sfx",
    label: "音效",
    title: "打开搞笑二创音效库",
    icon: AudioLines,
    showCount: builtinSfxList.value.length > 0,
    count: builtinSfxList.value.length,
  },
  {
    key: "queue",
    label: "队列",
    title: "查看批量导出队列",
    icon: ListVideo,
    showCount: queueItems.value.length > 0,
    count: pendingQueueCount.value > 0 ? pendingQueueCount.value : queueItems.value.length,
  },
  {
    key: "history",
    label: "历史",
    title: "查看最近导出历史",
    icon: History,
    showCount: historyList.value.length > 0,
    count: historyList.value.length,
  },
]);

function isActive(key: DrawerTab): boolean {
  return isDrawerOpen.value && drawerTab.value === key;
}

// ---------- 键盘：竖向工具栏，↑↓ / Home / End 移动焦点（漫游 tabindex，整组只占一个 Tab 停靠点） ----------

const railRef = ref<HTMLElement | null>(null);
const focusIndex = ref(0);

function railButtons(): HTMLButtonElement[] {
  return railRef.value ? Array.from(railRef.value.querySelectorAll<HTMLButtonElement>(".rail-btn")) : [];
}

function onRailKeydown(event: KeyboardEvent, index: number): void {
  const count = railItems.value.length;
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = (index + 1) % count;
      break;
    case "ArrowUp":
      next = (index - 1 + count) % count;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = count - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  focusIndex.value = next;
  railButtons()[next]?.focus();
}
</script>

<template>
  <div
    ref="railRef"
    class="asset-rail"
    role="toolbar"
    aria-orientation="vertical"
    aria-label="素材与任务面板"
  >
    <button
      v-for="(item, index) in railItems"
      :id="`asset-rail-${item.key}`"
      :key="item.key"
      v-tooltip="{ text: item.title, placement: 'right' }"
      type="button"
      class="rail-btn"
      :class="{ active: isActive(item.key), 'has-running': item.key === 'queue' && isQueueRunning }"
      :aria-pressed="isActive(item.key)"
      aria-controls="asset-panel"
      :tabindex="index === focusIndex ? 0 : -1"
      @click="toggleDrawerTab(item.key)"
      @focus="focusIndex = index"
      @keydown="onRailKeydown($event, index)"
    >
      <span class="rail-btn__icon">
        <component :is="item.icon" :size="18" :stroke-width="1.75" aria-hidden="true" />
        <span v-if="item.showCount" class="rail-btn__count">{{ item.count }}</span>
        <UiBadge
          v-if="item.key === 'queue' && isQueueRunning"
          class="rail-btn__pulse"
          tone="success"
          dot
          pulse
          aria-hidden="true"
        />
      </span>
      <span class="rail-btn__label">{{ item.label }}</span>
      <span v-if="item.key === 'queue' && isQueueRunning" class="sr-only">（运行中）</span>
    </button>
  </div>
</template>

<style scoped>
.asset-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: var(--space-2) 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
  background: var(--surface-1);
  border-right: 1px solid var(--border-subtle);
}

.asset-rail::-webkit-scrollbar {
  display: none;
}

.rail-btn {
  position: relative;
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 40px;
  height: 44px;
  padding: 0;
  margin: 0;
  font-family: inherit;
  color: var(--text-3);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

/* 左缘 2px 强调指示条：贴在导轨左边缘（按钮距导轨边 6px） */
.rail-btn::before {
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: -6px;
  width: 2px;
  content: "";
  background: var(--accent);
  border-radius: 0 var(--radius-full) var(--radius-full) 0;
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity var(--dur-2) var(--ease-out),
    transform var(--dur-2) var(--ease-out);
}

.rail-btn:hover {
  color: var(--text-1);
  background: var(--surface-3);
}

.rail-btn:active {
  background: var(--surface-4);
}

.rail-btn.rail-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* 队列串行转码中（原 .topbar-tool-btn.has-running：绿色） */
.rail-btn.has-running {
  color: var(--success);
}

.rail-btn.active {
  color: var(--accent-text);
  background: var(--accent-soft);
}

.rail-btn.active::before {
  opacity: 1;
  transform: scaleY(1);
}

.rail-btn__icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
}

.rail-btn__label {
  font-size: var(--fs-xs);
  font-weight: var(--fw-medium);
  line-height: 1;
  white-space: nowrap;
}

/* 计数徽标：贴在图标右上角，2px 描边与面板底色隔开 */
.rail-btn__count {
  position: absolute;
  top: -6px;
  left: 10px;
  min-width: 16px;
  height: 14px;
  padding: 0 var(--space-1);
  font-size: calc(var(--fs-xs) - 1px);
  font-weight: var(--fw-semibold);
  line-height: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
  background: var(--surface-4);
  border-radius: var(--radius-full);
  box-shadow: 0 0 0 2px var(--surface-1);
  pointer-events: none;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out);
}

.rail-btn.active .rail-btn__count {
  color: var(--text-on-accent);
  background: var(--accent);
}

/* 队列运行中的呼吸圆点：图标右下角（右上角留给计数徽标） */
.rail-btn__pulse {
  position: absolute;
  right: -4px;
  bottom: -3px;
  box-shadow: 0 0 0 2px var(--surface-1);
  border-radius: var(--radius-full);
  pointer-events: none;
}
</style>
