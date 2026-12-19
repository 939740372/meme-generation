<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import UiBadge from "./UiBadge.vue";
import { vTooltip } from "./tooltip";
import type { UiSegmentedOption, UiSize } from "./types";

const props = withDefaults(
  defineProps<{
    modelValue: T;
    options: UiSegmentedOption<T>[];
    size?: UiSize;
    /** 占满父容器宽度，各段等宽。 */
    block?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
  }>(),
  { size: "md", block: false, disabled: false, ariaLabel: undefined },
);

const emit = defineEmits<{
  "update:modelValue": [value: T];
  change: [value: T];
}>();

const rootRef = ref<HTMLElement | null>(null);
const indicatorRef = ref<HTMLElement | null>(null);

const selectedIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue));
const hasHints = computed(() => props.options.some((option) => Boolean(option.hint)));
const iconSize = computed(() => (props.size === "sm" ? 14 : 16));

function isEnabled(index: number): boolean {
  const option = props.options[index];
  return Boolean(option) && !option.disabled && !props.disabled;
}

/** 漫游焦点：选中项可 Tab 聚焦；无选中项时第一个可用项可聚焦。 */
const tabStopIndex = computed(() => {
  if (selectedIndex.value >= 0 && isEnabled(selectedIndex.value)) return selectedIndex.value;
  return props.options.findIndex((_, index) => isEnabled(index));
});

function itemElements(): HTMLElement[] {
  return rootRef.value ? Array.from(rootRef.value.querySelectorAll<HTMLElement>(".ui-segmented__item")) : [];
}

function select(index: number, moveFocus = false): void {
  const option = props.options[index];
  if (!option || !isEnabled(index)) return;
  if (moveFocus) itemElements()[index]?.focus();
  if (option.value === props.modelValue) return;
  emit("update:modelValue", option.value);
  emit("change", option.value);
}

function nextEnabled(from: number, delta: 1 | -1): number {
  const count = props.options.length;
  for (let step = 1; step <= count; step += 1) {
    const index = (((from + delta * step) % count) + count) % count;
    if (isEnabled(index)) return index;
  }
  return -1;
}

function onKeydown(event: KeyboardEvent, index: number): void {
  let target = -1;
  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      target = nextEnabled(index, 1);
      break;
    case "ArrowLeft":
    case "ArrowUp":
      target = nextEnabled(index, -1);
      break;
    case "Home":
      target = nextEnabled(-1, 1);
      break;
    case "End":
      target = nextEnabled(props.options.length, -1);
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

/* ---------- 滑动指示器（FLIP：只对 transform 做过渡） ---------- */

let previousRect: { x: number; width: number } | null = null;

function syncIndicator(animate: boolean): void {
  const indicator = indicatorRef.value;
  if (!indicator) return;
  const item = itemElements()[selectedIndex.value];
  if (!item) {
    indicator.style.opacity = "0";
    previousRect = null;
    return;
  }
  const x = item.offsetLeft;
  const width = item.offsetWidth;
  indicator.style.opacity = "1";
  indicator.style.top = `${item.offsetTop}px`;
  indicator.style.width = `${width}px`;
  indicator.style.height = `${item.offsetHeight}px`;

  const from = previousRect;
  previousRect = { x, width };
  if (animate && from && width > 0 && (from.x !== x || from.width !== width)) {
    // 先瞬移到旧位置（以缩放模拟旧宽度），再过渡到新位置
    indicator.style.transition = "none";
    indicator.style.transform = `translateX(${from.x}px) scaleX(${from.width / width})`;
    void indicator.offsetWidth;
    indicator.style.transition = "";
    indicator.style.transform = `translateX(${x}px)`;
    return;
  }
  indicator.style.transition = "none";
  indicator.style.transform = `translateX(${x}px)`;
  void indicator.offsetWidth;
  indicator.style.transition = "";
}

watch(
  () => props.modelValue,
  () => nextTick(() => syncIndicator(true)),
);

watch(
  () => [
    props.size,
    props.block,
    props.options.map((option) => `${option.value}|${option.label ?? ""}|${option.hint ?? ""}|${option.badge ?? ""}`),
  ],
  () => nextTick(() => syncIndicator(false)),
  { deep: true },
);

let observer: ResizeObserver | null = null;

onMounted(() => {
  syncIndicator(false);
  if (typeof ResizeObserver !== "undefined" && rootRef.value) {
    observer = new ResizeObserver(() => syncIndicator(false));
    observer.observe(rootRef.value);
  }
});

onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div
    ref="rootRef"
    class="ui-segmented"
    :class="[
      `ui-segmented--${size}`,
      { 'ui-segmented--block': block, 'ui-segmented--hints': hasHints, 'is-disabled': disabled },
    ]"
    role="radiogroup"
    :aria-label="ariaLabel"
    :aria-disabled="disabled || undefined"
  >
    <span ref="indicatorRef" class="ui-segmented__indicator" aria-hidden="true" />
    <button
      v-for="(option, index) in options"
      :key="String(option.value)"
      v-tooltip="option.title"
      type="button"
      role="radio"
      class="ui-segmented__item"
      :class="{ 'is-selected': index === selectedIndex, 'is-icon-only': !option.label }"
      :aria-checked="index === selectedIndex"
      :aria-label="option.label ? undefined : (option.title ?? String(option.value))"
      :tabindex="index === tabStopIndex ? 0 : -1"
      :disabled="disabled || option.disabled"
      @click="select(index)"
      @keydown="onKeydown($event, index)"
    >
      <span class="ui-segmented__main">
        <component :is="option.icon" v-if="option.icon" :size="iconSize" :stroke-width="1.75" />
        <span v-if="option.label" class="ui-segmented__label">{{ option.label }}</span>
        <UiBadge
          v-if="option.badge !== undefined && option.badge !== ''"
          size="sm"
          :tone="index === selectedIndex ? 'accent' : 'neutral'"
        >
          {{ option.badge }}
        </UiBadge>
      </span>
      <span v-if="option.hint" class="ui-segmented__hint">{{ option.hint }}</span>
    </button>
  </div>
</template>

<style scoped>
.ui-segmented {
  --_h: var(--control-h-md);
  position: relative;
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
  height: var(--_h);
  padding: 2px;
  vertical-align: middle;
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  isolation: isolate;
}

.ui-segmented--sm {
  --_h: var(--control-h-sm);
  border-radius: var(--radius-sm);
}

.ui-segmented--lg {
  --_h: var(--control-h-lg);
}

.ui-segmented--block {
  display: flex;
  width: 100%;
}

.ui-segmented--hints {
  height: auto;
  min-height: var(--_h);
}

.ui-segmented__indicator {
  position: absolute;
  top: 2px;
  left: 0;
  z-index: 0;
  width: 0;
  height: 0;
  background: var(--accent-soft);
  border-radius: var(--radius-sm);
  box-shadow: inset 0 0 0 1px var(--accent-softer);
  opacity: 0;
  transform-origin: 0 50%;
  pointer-events: none;
  transition:
    transform var(--dur-2) var(--ease-out),
    opacity var(--dur-1) var(--ease-out);
}

.ui-segmented--sm .ui-segmented__indicator,
.ui-segmented--sm .ui-segmented__item {
  border-radius: var(--radius-xs);
}

.ui-segmented__item {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  padding: 0 var(--space-2-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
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

.ui-segmented--sm .ui-segmented__item {
  padding: 0 var(--space-2);
  font-size: var(--fs-sm);
}

.ui-segmented--lg .ui-segmented__item {
  padding: 0 var(--space-3);
}

.ui-segmented--block .ui-segmented__item {
  flex: 1 1 0;
}

.ui-segmented--hints .ui-segmented__item {
  padding-top: var(--space-1-5);
  padding-bottom: var(--space-1-5);
}

.ui-segmented__item.is-icon-only {
  aspect-ratio: 1 / 1;
  padding: 0;
}

.ui-segmented__item:hover:not(:disabled):not(.is-selected) {
  color: var(--text-1);
  background: var(--surface-3);
}

.ui-segmented__item.is-selected {
  color: var(--accent-text);
}

.ui-segmented__item.ui-segmented__item:focus-visible {
  z-index: 2;
  outline: none;
  box-shadow: var(--focus-ring);
}

.ui-segmented__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-segmented.is-disabled {
  opacity: 0.45;
}

.ui-segmented.is-disabled .ui-segmented__item {
  opacity: 1;
}

.ui-segmented__main {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1-5);
  min-width: 0;
  max-width: 100%;
}

.ui-segmented__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ui-segmented__hint {
  max-width: 100%;
  overflow: hidden;
  font-size: var(--fs-xs);
  font-weight: var(--fw-regular);
  color: var(--text-3);
  text-overflow: ellipsis;
  transition: color var(--dur-1) var(--ease-out);
}

.ui-segmented__item.is-selected .ui-segmented__hint {
  color: var(--accent-text);
  opacity: 0.75;
}
</style>
