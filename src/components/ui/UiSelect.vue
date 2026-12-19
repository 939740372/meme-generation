<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { Check, ChevronsUpDown } from "@lucide/vue";
import { isComposingEvent, isPrintableKey } from "./dom";
import { usePopover } from "./usePopover";
import type { UiSelectOption, UiSize } from "./types";

const props = withDefaults(
  defineProps<{
    modelValue: T | null | undefined;
    options: UiSelectOption<T>[];
    placeholder?: string;
    size?: UiSize;
    /** 占满父容器宽度。 */
    block?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
    /** 触发器 id（供外部 <label for> 关联）。 */
    id?: string;
    /** 列表最大高度（px），默认 280。 */
    maxHeight?: number;
  }>(),
  {
    placeholder: "请选择",
    size: "md",
    block: false,
    disabled: false,
    ariaLabel: undefined,
    id: undefined,
    maxHeight: 280,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: T];
  change: [value: T];
}>();

defineSlots<{
  /** 自定义选项内容（默认：图标 + 标签 + 说明）。 */
  option?(props: { option: UiSelectOption<T>; selected: boolean; active: boolean }): unknown;
}>();

const uid = useId();
const triggerId = computed(() => props.id ?? `${uid}-trigger`);
const listboxId = `${uid}-listbox`;
const triggerRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const activeIndex = ref(-1);

const popover = usePopover(triggerRef, listRef, { matchWidth: "min" });
const isOpen = popover.isOpen;

const selectedIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue));
const selectedOption = computed<UiSelectOption<T> | undefined>(() => props.options[selectedIndex.value]);
const iconSize = computed(() => (props.size === "sm" ? 14 : 16));

function optionId(index: number): string {
  return `${listboxId}-option-${index}`;
}

function isEnabled(index: number): boolean {
  const option = props.options[index];
  return Boolean(option) && !option.disabled;
}

/** 从 from 朝 delta 方向找下一个可用项（不循环）；找不到返回 from。 */
function findEnabled(from: number, delta: 1 | -1): number {
  for (let index = from + delta; index >= 0 && index < props.options.length; index += delta) {
    if (isEnabled(index)) return index;
  }
  return from;
}

function firstEnabled(): number {
  return findEnabled(-1, 1);
}

function lastEnabled(): number {
  return findEnabled(props.options.length, -1);
}

function setActive(index: number, scroll = true): void {
  activeIndex.value = index;
  if (!scroll || index < 0) return;
  void nextTick(() => {
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  });
}

function openList(target: "selected" | "first" | "last" = "selected"): void {
  if (props.disabled || isOpen.value) return;
  let index = -1;
  if (target === "first") index = firstEnabled();
  else if (target === "last") index = lastEnabled();
  else index = isEnabled(selectedIndex.value) ? selectedIndex.value : firstEnabled();
  popover.open();
  setActive(index >= props.options.length ? -1 : index);
}

function closeList(): void {
  popover.close("programmatic");
}

function commit(index: number): void {
  const option = props.options[index];
  if (!option || option.disabled) return;
  closeList();
  if (option.value === props.modelValue) return;
  emit("update:modelValue", option.value);
  emit("change", option.value);
}

/* ---------- 首字母检索 ---------- */

let typeaheadBuffer = "";
let typeaheadTimer: ReturnType<typeof setTimeout> | undefined;

function typeahead(char: string): void {
  clearTimeout(typeaheadTimer);
  typeaheadTimer = setTimeout(() => (typeaheadBuffer = ""), 500);
  typeaheadBuffer += char.toLowerCase();
  const repeated = [...typeaheadBuffer].every((c) => c === typeaheadBuffer[0]);
  const query = repeated ? typeaheadBuffer[0] : typeaheadBuffer;
  const count = props.options.length;
  // 重复同一字母时在匹配项之间循环，否则从当前项开始匹配完整前缀
  const start = repeated ? activeIndex.value + 1 : Math.max(activeIndex.value, 0);
  for (let step = 0; step < count; step += 1) {
    const index = (((start + step) % count) + count) % count;
    const option = props.options[index];
    if (option && !option.disabled && option.label.toLowerCase().startsWith(query)) {
      setActive(index);
      return;
    }
  }
}

onBeforeUnmount(() => clearTimeout(typeaheadTimer));

/* ---------- 交互 ---------- */

function onTriggerClick(): void {
  if (props.disabled) return;
  if (isOpen.value) closeList();
  else openList("selected");
}

function onKeydown(event: KeyboardEvent): void {
  if (props.disabled || isComposingEvent(event)) return;
  const { key } = event;

  if (!isOpen.value) {
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === " ") {
      // 自行处理（阻止默认行为，全局空格快捷键据此忽略）
      event.preventDefault();
      openList("selected");
    } else if (key === "Home" || key === "End") {
      event.preventDefault();
      openList(key === "Home" ? "first" : "last");
    } else if (isPrintableKey(event)) {
      event.preventDefault();
      openList("selected");
      typeahead(key);
    }
    return;
  }

  switch (key) {
    case "ArrowDown":
      event.preventDefault();
      setActive(activeIndex.value < 0 ? firstEnabled() : findEnabled(activeIndex.value, 1));
      break;
    case "ArrowUp":
      event.preventDefault();
      if (event.altKey) commit(activeIndex.value);
      else setActive(activeIndex.value < 0 ? lastEnabled() : findEnabled(activeIndex.value, -1));
      break;
    case "Home":
    case "PageUp":
      event.preventDefault();
      setActive(firstEnabled());
      break;
    case "End":
    case "PageDown":
      event.preventDefault();
      setActive(lastEnabled());
      break;
    case "Enter":
    case " ":
      event.preventDefault();
      if (event.repeat) break;
      if (activeIndex.value >= 0) commit(activeIndex.value);
      else closeList();
      break;
    case "Escape":
      event.preventDefault();
      event.stopPropagation();
      closeList();
      break;
    case "Tab":
      closeList();
      break;
    default:
      if (isPrintableKey(event)) {
        event.preventDefault();
        typeahead(key);
      }
  }
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeList();
  },
);

watch(
  () => props.options.length,
  (length) => {
    if (activeIndex.value >= length) activeIndex.value = -1;
  },
);
</script>

<template>
  <button
    :id="triggerId"
    ref="triggerRef"
    type="button"
    class="ui-select"
    :class="[`ui-select--${size}`, { 'ui-select--block': block, 'is-open': isOpen }]"
    role="combobox"
    aria-haspopup="listbox"
    :aria-expanded="isOpen"
    :aria-controls="isOpen ? listboxId : undefined"
    :aria-activedescendant="isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined"
    :aria-label="ariaLabel"
    :disabled="disabled"
    @click="onTriggerClick"
    @keydown="onKeydown"
  >
    <span class="ui-select__value">
      <component
        :is="selectedOption.icon"
        v-if="selectedOption?.icon"
        class="ui-select__value-icon"
        :size="iconSize"
        :stroke-width="1.75"
      />
      <span v-if="selectedOption" class="ui-select__label">{{ selectedOption.label }}</span>
      <span v-else class="ui-select__placeholder">{{ placeholder }}</span>
    </span>
    <ChevronsUpDown class="ui-select__chevron" :size="14" :stroke-width="1.75" />
    <Teleport to="body">
      <Transition name="ui-pop">
        <ul
          v-if="isOpen"
          :id="listboxId"
          ref="listRef"
          class="ui-select__listbox"
          role="listbox"
          :aria-labelledby="ariaLabel ? undefined : triggerId"
          :aria-label="ariaLabel"
          :style="{ '--ui-select-max-h': `${maxHeight}px` }"
          @mousedown.prevent
        >
          <li
            v-for="(option, index) in options"
            :id="optionId(index)"
            :key="String(option.value)"
            role="option"
            class="ui-select__option"
            :class="{
              'is-active': index === activeIndex,
              'is-selected': index === selectedIndex,
              'is-disabled': option.disabled,
            }"
            :aria-selected="index === selectedIndex"
            :aria-disabled="option.disabled || undefined"
            @pointermove="!option.disabled && activeIndex !== index && setActive(index, false)"
            @click="commit(index)"
          >
            <slot name="option" :option="option" :selected="index === selectedIndex" :active="index === activeIndex">
              <component
                :is="option.icon"
                v-if="option.icon"
                class="ui-select__option-icon"
                :size="16"
                :stroke-width="1.75"
              />
              <span class="ui-select__option-text">
                <span class="ui-select__option-label">{{ option.label }}</span>
                <span v-if="option.description" class="ui-select__option-description">{{ option.description }}</span>
              </span>
            </slot>
            <Check
              class="ui-select__check"
              :class="{ 'is-visible': index === selectedIndex }"
              :size="14"
              :stroke-width="2"
              aria-hidden="true"
            />
          </li>
        </ul>
      </Transition>
    </Teleport>
  </button>
</template>

<style scoped>
.ui-select {
  --_h: var(--control-h-md);
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 120px;
  max-width: 100%;
  height: var(--_h);
  padding: 0 var(--space-2) 0 var(--space-2-5);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  line-height: 1;
  color: var(--text-1);
  text-align: left;
  vertical-align: middle;
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-select--sm {
  --_h: var(--control-h-sm);
  font-size: var(--fs-sm);
}

.ui-select--lg {
  --_h: var(--control-h-lg);
  padding-left: var(--space-3);
  border-radius: var(--radius-md);
}

.ui-select--block {
  display: flex;
  width: 100%;
}

.ui-select:hover:not(:disabled) {
  background: var(--surface-4);
}

.ui-select.is-open {
  background: var(--surface-4);
  border-color: var(--border-strong);
}

.ui-select.ui-select:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ui-select:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-select__value {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.ui-select__value-icon {
  color: var(--text-2);
}

.ui-select__label,
.ui-select__placeholder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-select__placeholder {
  color: var(--text-3);
}

.ui-select__chevron {
  color: var(--text-3);
}

/* ---------- 弹出列表 ---------- */

.ui-select__listbox {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 160px;
  /* 用 CSS 变量传入上限：usePopover 会按视口可用空间改写内联 max-height，二者互不覆盖 */
  max-height: var(--ui-select-max-h, 280px);
  padding: var(--space-1);
  margin: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  background: var(--surface-2);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  outline: none;
}

.ui-select__option {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-2);
  min-height: 30px;
  padding: var(--space-1-5) var(--space-2);
  font-size: var(--fs-md);
  line-height: var(--lh-tight);
  color: var(--text-1);
  border-radius: var(--radius-sm);
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition: background-color var(--dur-1) var(--ease-out);
}

.ui-select__option.is-active {
  background: var(--surface-4);
}

.ui-select__option.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-select__option-icon {
  color: var(--text-2);
}

.ui-select__option.is-selected .ui-select__option-icon {
  color: var(--accent-text);
}

.ui-select__option-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ui-select__option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-select__option-description {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-select__check {
  margin-left: auto;
  color: var(--accent-text);
  opacity: 0;
}

.ui-select__check.is-visible {
  opacity: 1;
}
</style>
