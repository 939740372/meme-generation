<script setup lang="ts">
import { computed, nextTick, ref, useId } from "vue";
import UiKbd from "./UiKbd.vue";
import { usePopover, type PopoverCloseReason, type PopoverPlacement } from "./usePopover";
import type { UiMenuItem } from "./types";

const props = withDefaults(
  defineProps<{
    items: UiMenuItem[];
    placement?: PopoverPlacement;
    disabled?: boolean;
    /** 菜单最小宽度（px），默认 180。 */
    minWidth?: number;
    ariaLabel?: string;
  }>(),
  { placement: "bottom-start", disabled: false, minWidth: 180, ariaLabel: undefined },
);

const emit = defineEmits<{
  select: [key: string];
  open: [];
  close: [];
}>();

defineSlots<{
  /** 触发器。把 triggerProps 绑定到按钮上以获得 aria-haspopup / aria-expanded。 */
  default(props: { open: boolean; triggerProps: Record<string, string | undefined> }): unknown;
}>();

const menuId = useId();
const anchorRef = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const activeIndex = ref(-1);
let returnFocusTo: HTMLElement | null = null;

const popover = usePopover(anchorRef, menuRef, {
  placement: () => props.placement,
  onOpen: () => emit("open"),
  onClose: handleClose,
});
const isOpen = popover.isOpen;

const triggerProps = computed<Record<string, string | undefined>>(() => ({
  "aria-haspopup": "menu",
  "aria-expanded": String(isOpen.value),
  "aria-controls": isOpen.value ? menuId : undefined,
}));

function itemId(index: number): string {
  return `${menuId}-item-${index}`;
}

function isEnabled(index: number): boolean {
  const item = props.items[index];
  return Boolean(item) && !item.disabled;
}

function findEnabled(from: number, delta: 1 | -1, wrap = true): number {
  const count = props.items.length;
  for (let step = 1; step <= count; step += 1) {
    let index = from + delta * step;
    if (wrap) index = ((index % count) + count) % count;
    else if (index < 0 || index >= count) return -1;
    if (isEnabled(index)) return index;
  }
  return -1;
}

function focusItem(index: number): void {
  activeIndex.value = index;
  if (index < 0) {
    menuRef.value?.focus({ preventScroll: true });
    return;
  }
  const el = document.getElementById(itemId(index));
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "nearest" });
}

function openMenu(focus: "first" | "last" | "none"): void {
  if (props.disabled || props.items.length === 0) return;
  const active = document.activeElement;
  returnFocusTo = active instanceof HTMLElement && anchorRef.value?.contains(active) ? active : null;
  popover.open();
  void nextTick(() => {
    const index = focus === "first" ? findEnabled(-1, 1) : focus === "last" ? findEnabled(props.items.length, -1) : -1;
    focusItem(index);
  });
}

function closeMenu(reason: PopoverCloseReason): void {
  popover.close(reason);
}

function handleClose(reason: PopoverCloseReason): void {
  activeIndex.value = -1;
  emit("close");
  // Esc / 选择 / Tab 关闭时把焦点还给触发器；点外部或窗口失焦时不抢焦点
  if (reason === "escape" || reason === "select" || reason === "tab") {
    const target =
      returnFocusTo ?? anchorRef.value?.querySelector<HTMLElement>("button, [tabindex]:not([tabindex='-1'])");
    target?.focus({ preventScroll: true });
  }
  returnFocusTo = null;
}

function onTriggerClick(event: MouseEvent): void {
  if (props.disabled) return;
  if (isOpen.value) {
    closeMenu("toggle");
    return;
  }
  // event.detail === 0：键盘（Enter/Space）触发的点击 → 高亮第一项
  openMenu(event.detail === 0 ? "first" : "none");
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    openMenu(event.key === "ArrowDown" ? "first" : "last");
  }
}

function selectItem(index: number): void {
  const item = props.items[index];
  if (!item || item.disabled) return;
  closeMenu("select");
  emit("select", item.key);
}

function onMenuKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      focusItem(findEnabled(activeIndex.value, 1));
      break;
    case "ArrowUp":
      event.preventDefault();
      focusItem(findEnabled(activeIndex.value < 0 ? props.items.length : activeIndex.value, -1));
      break;
    case "Home":
      event.preventDefault();
      focusItem(findEnabled(-1, 1));
      break;
    case "End":
      event.preventDefault();
      focusItem(findEnabled(props.items.length, -1));
      break;
    case "Enter":
    case " ":
      // 自行处理回车/空格（阻止默认行为，全局空格快捷键据此忽略）
      event.preventDefault();
      if (!event.repeat && activeIndex.value >= 0) selectItem(activeIndex.value);
      break;
    case "Escape":
      event.preventDefault();
      event.stopPropagation();
      closeMenu("escape");
      break;
    case "Tab":
      event.preventDefault();
      closeMenu("tab");
      break;
    default:
      break;
  }
}

function onItemPointerMove(index: number): void {
  if (activeIndex.value === index || !isEnabled(index)) return;
  focusItem(index);
}

defineExpose({ open: () => openMenu("first"), close: () => closeMenu("programmatic"), isOpen });
</script>

<template>
  <span ref="anchorRef" class="ui-menu-anchor" @click="onTriggerClick" @keydown="onTriggerKeydown">
    <slot :open="isOpen" :triggerProps="triggerProps" />
    <Teleport to="body">
      <Transition name="ui-pop">
        <div
          v-if="isOpen"
          :id="menuId"
          ref="menuRef"
          class="ui-menu"
          role="menu"
          tabindex="-1"
          :aria-label="ariaLabel"
          :style="{ '--ui-menu-min-w': `${minWidth}px` }"
          @keydown="onMenuKeydown"
        >
          <template v-for="(item, index) in items" :key="item.key">
            <div v-if="item.divided && index > 0" class="ui-menu__separator" role="separator" />
            <button
              :id="itemId(index)"
              type="button"
              role="menuitem"
              tabindex="-1"
              class="ui-menu__item"
              :class="{ 'is-active': index === activeIndex, 'is-danger': item.danger, 'is-disabled': item.disabled }"
              :aria-disabled="item.disabled || undefined"
              @pointermove="onItemPointerMove(index)"
              @click="selectItem(index)"
            >
              <component :is="item.icon" v-if="item.icon" class="ui-menu__icon" :size="16" :stroke-width="1.75" />
              <span class="ui-menu__text">
                <span class="ui-menu__label">{{ item.label }}</span>
                <span v-if="item.description" class="ui-menu__description">{{ item.description }}</span>
              </span>
              <UiKbd v-if="item.shortcut" class="ui-menu__shortcut">{{ item.shortcut }}</UiKbd>
            </button>
          </template>
        </div>
      </Transition>
    </Teleport>
  </span>
</template>

<style scoped>
.ui-menu-anchor {
  display: inline-flex;
  vertical-align: middle;
}

.ui-menu {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: var(--ui-menu-min-w, 180px);
  padding: var(--space-1);
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface-2);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  outline: none;
}

.ui-menu.ui-menu:focus-visible {
  box-shadow: var(--shadow-md);
}

.ui-menu__separator {
  flex-shrink: 0;
  height: 1px;
  margin: var(--space-1) calc(var(--space-1) * -1);
  background: var(--border-default);
}

.ui-menu__item {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 30px;
  padding: var(--space-1-5) var(--space-2);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  line-height: var(--lh-tight);
  color: var(--text-1);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out);
}

.ui-menu__item.ui-menu__item:focus-visible {
  box-shadow: none;
}

.ui-menu__item.is-active {
  background: var(--surface-4);
}

.ui-menu__icon {
  color: var(--text-2);
}

.ui-menu__item.is-active .ui-menu__icon {
  color: var(--text-1);
}

.ui-menu__item.is-danger,
.ui-menu__item.is-danger .ui-menu__icon {
  color: var(--danger);
}

.ui-menu__item.is-danger.is-active {
  background: var(--danger-soft);
}

.ui-menu__item.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-menu__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ui-menu__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-menu__description {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-menu__shortcut {
  margin-left: var(--space-3);
}
</style>
