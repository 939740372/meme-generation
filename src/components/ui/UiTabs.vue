<script setup lang="ts" generic="T extends string | number">
import { computed, ref, useId } from "vue";
import UiBadge from "./UiBadge.vue";
import { vTooltip } from "./tooltip";
import type { UiTabItem } from "./types";

const props = withDefaults(
  defineProps<{
    modelValue: T;
    tabs: UiTabItem<T>[];
    size?: "sm" | "md";
    /** 占满父容器宽度，各标签等宽。 */
    block?: boolean;
    ariaLabel?: string;
    /**
     * 传入后：标签 id 为 `${idPrefix}-tab-${value}`，并设置 aria-controls=`${idPrefix}-panel-${value}`，
     * 由调用方给面板加上对应 id、role="tabpanel" 与 aria-labelledby。
     */
    idPrefix?: string;
  }>(),
  { size: "md", block: false, ariaLabel: undefined, idPrefix: undefined },
);

const emit = defineEmits<{
  "update:modelValue": [value: T];
  change: [value: T];
}>();

const uid = useId();
const rootRef = ref<HTMLElement | null>(null);

const selectedIndex = computed(() => props.tabs.findIndex((tab) => tab.value === props.modelValue));
const iconSize = computed(() => (props.size === "sm" ? 14 : 16));
const tabStopIndex = computed(() => {
  if (selectedIndex.value >= 0 && !props.tabs[selectedIndex.value]?.disabled) return selectedIndex.value;
  return props.tabs.findIndex((tab) => !tab.disabled);
});

function tabId(tab: UiTabItem<T>): string {
  return `${props.idPrefix ?? uid}-tab-${tab.value}`;
}

function panelId(tab: UiTabItem<T>): string | undefined {
  return props.idPrefix ? `${props.idPrefix}-panel-${tab.value}` : undefined;
}

function select(index: number, moveFocus = false): void {
  const tab = props.tabs[index];
  if (!tab || tab.disabled) return;
  if (moveFocus) rootRef.value?.querySelectorAll<HTMLElement>(".ui-tabs__tab")[index]?.focus();
  if (tab.value === props.modelValue) return;
  emit("update:modelValue", tab.value);
  emit("change", tab.value);
}

function nextEnabled(from: number, delta: 1 | -1): number {
  const count = props.tabs.length;
  for (let step = 1; step <= count; step += 1) {
    const index = (((from + delta * step) % count) + count) % count;
    if (!props.tabs[index]?.disabled) return index;
  }
  return -1;
}

function onKeydown(event: KeyboardEvent, index: number): void {
  let target = -1;
  switch (event.key) {
    case "ArrowRight":
      target = nextEnabled(index, 1);
      break;
    case "ArrowLeft":
      target = nextEnabled(index, -1);
      break;
    case "Home":
      target = nextEnabled(-1, 1);
      break;
    case "End":
      target = nextEnabled(props.tabs.length, -1);
      break;
    case " ":
    case "Enter":
      // 自行处理空格/回车（阻止默认行为，全局空格快捷键据此忽略）
      event.preventDefault();
      if (!event.repeat) select(index);
      return;
    default:
      return;
  }
  event.preventDefault();
  if (target >= 0) select(target, true);
}
</script>

<template>
  <div
    ref="rootRef"
    class="ui-tabs"
    :class="[`ui-tabs--${size}`, { 'ui-tabs--block': block }]"
    role="tablist"
    aria-orientation="horizontal"
    :aria-label="ariaLabel"
  >
    <button
      v-for="(tab, index) in tabs"
      :id="tabId(tab)"
      :key="String(tab.value)"
      v-tooltip="tab.title"
      type="button"
      role="tab"
      class="ui-tabs__tab"
      :class="{ 'is-selected': index === selectedIndex }"
      :aria-selected="index === selectedIndex"
      :aria-controls="panelId(tab)"
      :tabindex="index === tabStopIndex ? 0 : -1"
      :disabled="tab.disabled"
      @click="select(index)"
      @keydown="onKeydown($event, index)"
    >
      <span v-if="tab.icon" class="ui-tabs__icon-wrap">
        <component :is="tab.icon" class="ui-tabs__icon" :size="iconSize" :stroke-width="1.75" />
        <!-- 有图标时状态点叠在图标右上角，不占宽度 -->
        <span v-if="tab.dot" class="ui-tabs__dot ui-tabs__dot--overlay" aria-hidden="true" />
      </span>
      <span class="ui-tabs__label">{{ tab.label }}</span>
      <span v-if="tab.dot && !tab.icon" class="ui-tabs__dot" aria-hidden="true" />
      <UiBadge
        v-if="tab.badge !== undefined && tab.badge !== ''"
        size="sm"
        :tone="index === selectedIndex ? 'accent' : 'neutral'"
      >
        {{ tab.badge }}
      </UiBadge>
    </button>
  </div>
</template>

<style scoped>
.ui-tabs {
  --_h: var(--control-h-md);
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
  height: var(--_h);
  padding: 2px;
  vertical-align: middle;
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.ui-tabs--sm {
  --_h: var(--control-h-sm);
  border-radius: var(--radius-sm);
}

.ui-tabs--block {
  display: flex;
  width: 100%;
}

.ui-tabs__tab {
  /* 状态点镂空描边需与标签当前底色一致 */
  --_tab-bg: var(--surface-1);
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1-5);
  min-width: 0;
  padding: 0 var(--space-2-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: 1;
  color: var(--text-2);
  white-space: nowrap;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    color var(--dur-1) var(--ease-out),
    background-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-tabs--sm .ui-tabs__tab {
  gap: var(--space-1);
  padding: 0 var(--space-2);
  font-size: var(--fs-sm);
  border-radius: var(--radius-xs);
}

/* 等宽：内容放得下时各标签等宽；某个标签内容更宽（如带徽标）时只撑开它自己，不截断文字 */
.ui-tabs--block .ui-tabs__tab {
  flex: 1 1 0;
  min-width: max-content;
  padding: 0 var(--space-1-5);
}

.ui-tabs__tab:hover:not(:disabled):not(.is-selected) {
  --_tab-bg: var(--surface-2);
  color: var(--text-1);
  background: var(--surface-2);
}

.ui-tabs__tab.is-selected {
  --_tab-bg: var(--surface-3);
  color: var(--text-1);
  background: var(--surface-3);
  /* 描边用内阴影实现，不占布局宽度 */
  box-shadow:
    inset 0 0 0 1px var(--border-default),
    var(--highlight-top),
    var(--shadow-sm);
}

.ui-tabs__icon-wrap {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

.ui-tabs__icon {
  color: var(--text-3);
  transition: color var(--dur-1) var(--ease-out);
}

.ui-tabs__tab:hover:not(:disabled) .ui-tabs__icon {
  color: var(--text-2);
}

.ui-tabs__tab.is-selected .ui-tabs__icon {
  color: var(--accent-text);
}

.ui-tabs__tab.ui-tabs__tab:focus-visible {
  z-index: 1;
  outline: none;
  box-shadow: var(--focus-ring);
}

.ui-tabs__tab.is-selected.is-selected:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--border-default),
    var(--highlight-top),
    var(--focus-ring);
}

.ui-tabs__tab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-tabs__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ui-tabs__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  background: var(--accent);
  border-radius: 50%;
}

.ui-tabs__dot--overlay {
  position: absolute;
  top: -2px;
  right: -3px;
  box-shadow: 0 0 0 1.5px var(--_tab-bg);
  transition: box-shadow var(--dur-1) var(--ease-out);
}
</style>
