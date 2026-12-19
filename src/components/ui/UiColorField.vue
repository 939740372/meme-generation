<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { Palette } from "@lucide/vue";
import { isComposingEvent } from "./dom";
import { usePopover, type PopoverCloseReason } from "./usePopover";

/** 常用表情包配色（用户内容颜色，不属于界面令牌）。 */
const MEME_SWATCHES = [
  "#ffffff",
  "#000000",
  "#ffe14d",
  "#ff3b30",
  "#ff9500",
  "#34c759",
  "#32ade6",
  "#007aff",
  "#af52de",
  "#ff2d92",
];
const GRID_COLUMNS = 5;

const props = withDefaults(
  defineProps<{
    /** 颜色值，提交时规范为小写 #rrggbb。 */
    modelValue: string | null | undefined;
    /** 自定义色板，默认 10 个表情包常用色。 */
    swatches?: string[];
    size?: "sm" | "md";
    /** 紧凑模式：只显示色块（HEX 输入移到弹出层内）。 */
    compact?: boolean;
    disabled?: boolean;
    /** 可读名称，如“文字颜色”。 */
    ariaLabel?: string;
    id?: string;
  }>(),
  { swatches: undefined, size: "md", compact: false, disabled: false, ariaLabel: undefined, id: undefined },
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  change: [value: string];
}>();

/** 接受 #rgb / #rrggbb（可省略 #，大小写不限），返回小写 #rrggbb；非法返回 null。 */
function normalizeHex(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) return `#${[...raw].map((char) => char + char).join("")}`.toLowerCase();
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`.toLowerCase();
  return null;
}

const uid = useId();
const popoverId = `${uid}-palette`;
const name = computed(() => props.ariaLabel ?? "颜色");
const current = computed(() => normalizeHex(props.modelValue) ?? "#000000");
const palette = computed(() =>
  (props.swatches ?? MEME_SWATCHES).map((color) => normalizeHex(color)).filter((color): color is string => !!color),
);

const rootRef = ref<HTMLElement | null>(null);
const swatchRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLElement | null>(null);
const nativeRef = ref<HTMLInputElement | null>(null);

const popover = usePopover(rootRef, popoverRef, { placement: "bottom-start", onClose: handleClose });
const isOpen = popover.isOpen;

function setColor(color: string): void {
  if (color === normalizeHex(props.modelValue)) return;
  emit("update:modelValue", color);
  emit("change", color);
}

/* ---------- HEX 文本 ---------- */

const draft = ref(current.value);
const hexFocused = ref(false);

watch(current, (value) => {
  if (!hexFocused.value) draft.value = value;
});

function onHexInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value;
}

function commitHex(): void {
  const normalized = normalizeHex(draft.value);
  draft.value = normalized ?? current.value;
  if (normalized) setColor(normalized);
}

function onHexFocus(event: FocusEvent): void {
  hexFocused.value = true;
  (event.target as HTMLInputElement).select();
}

function onHexBlur(): void {
  hexFocused.value = false;
  commitHex();
}

function onHexKeydown(event: KeyboardEvent): void {
  if (isComposingEvent(event)) return;
  const input = event.target as HTMLInputElement;
  if (event.key === "Enter") {
    event.preventDefault();
    commitHex();
    input.select();
  } else if (event.key === "Escape" && draft.value !== current.value) {
    // 有未提交的修改：只撤销编辑，不继续关闭弹出层/弹窗
    event.preventDefault();
    event.stopPropagation();
    draft.value = current.value;
    requestAnimationFrame(() => input.select());
  }
}

/* ---------- 色板弹出层 ---------- */

function chipElements(): HTMLElement[] {
  return popoverRef.value ? Array.from(popoverRef.value.querySelectorAll<HTMLElement>(".ui-color__chip")) : [];
}

function onSwatchClick(event: MouseEvent): void {
  if (props.disabled) return;
  if (isOpen.value) {
    popover.close("toggle");
    return;
  }
  popover.open();
  // 键盘触发（detail === 0）时把焦点移到当前颜色（或第一个色块）
  if (event.detail === 0) {
    void nextTick(() => {
      const chips = chipElements();
      (chips[palette.value.indexOf(current.value)] ?? chips[0])?.focus();
    });
  }
}

function handleClose(reason: PopoverCloseReason): void {
  if (reason === "escape" || reason === "select") swatchRef.value?.focus({ preventScroll: true });
}

function pick(color: string): void {
  setColor(color);
  popover.close("select");
}

function onPopoverKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    popover.close("escape");
    return;
  }
  const target = event.target;
  if (event.key === " " && target instanceof HTMLButtonElement) {
    // 自行处理空格（阻止默认行为，全局空格快捷键据此忽略）
    event.preventDefault();
    if (!event.repeat) target.click();
    return;
  }
  const chips = chipElements();
  const index = target instanceof HTMLElement ? chips.indexOf(target) : -1;
  if (index === -1) return;
  let next = index;
  switch (event.key) {
    case "ArrowRight":
      next = Math.min(index + 1, chips.length - 1);
      break;
    case "ArrowLeft":
      next = Math.max(index - 1, 0);
      break;
    case "ArrowDown":
      next = index + GRID_COLUMNS < chips.length ? index + GRID_COLUMNS : index;
      break;
    case "ArrowUp":
      next = index - GRID_COLUMNS >= 0 ? index - GRID_COLUMNS : index;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = chips.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  chips[next]?.focus();
}

/** 焦点移出弹出层与色块时关闭（如 Tab 离开）。 */
function onPopoverFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget;
  if (!(next instanceof Node)) return;
  if (popoverRef.value?.contains(next) || rootRef.value?.contains(next)) return;
  popover.close("programmatic");
}

/* ---------- 系统取色器 ---------- */

function openNativePicker(): void {
  const input = nativeRef.value;
  popover.close("select");
  if (!input || props.disabled) return;
  input.value = current.value;
  input.click();
}

function onNativeInput(event: Event): void {
  const color = normalizeHex((event.target as HTMLInputElement).value);
  if (color && color !== normalizeHex(props.modelValue)) emit("update:modelValue", color);
}

function onNativeChange(event: Event): void {
  const color = normalizeHex((event.target as HTMLInputElement).value);
  if (color) emit("change", color);
}
</script>

<template>
  <div
    ref="rootRef"
    class="ui-color"
    :class="[
      `ui-color--${size}`,
      { 'ui-color--compact': compact, 'is-open': isOpen, 'is-focused': hexFocused && !compact, 'is-disabled': disabled },
    ]"
  >
    <button
      :id="compact ? id : undefined"
      ref="swatchRef"
      type="button"
      class="ui-color__swatch"
      :style="{ '--ui-swatch': current }"
      :aria-label="`${name}：${current}，打开色板`"
      aria-haspopup="dialog"
      :aria-expanded="isOpen"
      :aria-controls="isOpen ? popoverId : undefined"
      :disabled="disabled"
      @click="onSwatchClick"
    />
    <input
      v-if="!compact"
      :id="id"
      class="ui-color__hex"
      type="text"
      maxlength="7"
      autocomplete="off"
      spellcheck="false"
      :aria-label="`${name}（HEX）`"
      :value="draft"
      :disabled="disabled"
      @input="onHexInput"
      @focus="onHexFocus"
      @blur="onHexBlur"
      @keydown="onHexKeydown"
    />
    <input
      ref="nativeRef"
      class="ui-color__native"
      type="color"
      tabindex="-1"
      aria-hidden="true"
      :value="current"
      :disabled="disabled"
      @input="onNativeInput"
      @change="onNativeChange"
    />

    <Teleport to="body">
      <Transition name="ui-pop">
        <div
          v-if="isOpen"
          :id="popoverId"
          ref="popoverRef"
          class="ui-color__popover"
          role="dialog"
          :aria-label="`选择${name}`"
          @keydown="onPopoverKeydown"
          @focusout="onPopoverFocusOut"
        >
          <div class="ui-color__grid" role="group" aria-label="常用颜色">
            <button
              v-for="color in palette"
              :key="color"
              type="button"
              class="ui-color__chip"
              :class="{ 'is-selected': color === current }"
              :style="{ '--ui-chip': color }"
              :aria-label="color"
              :aria-pressed="color === current"
              @click="pick(color)"
            />
          </div>
          <input
            v-if="compact"
            class="ui-color__hex ui-color__hex--popover"
            type="text"
            maxlength="7"
            autocomplete="off"
            spellcheck="false"
            :aria-label="`${name}（HEX）`"
            :value="draft"
            @input="onHexInput"
            @focus="onHexFocus"
            @blur="onHexBlur"
            @keydown="onHexKeydown"
          />
          <button type="button" class="ui-color__custom" @click="openNativePicker">
            <Palette :size="14" :stroke-width="1.75" />
            <span>自定义…</span>
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.ui-color {
  --_h: var(--control-h-md);
  --_swatch: 20px;
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
  height: var(--_h);
  padding: 0 var(--space-2) 0 4px;
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-color--sm {
  --_h: var(--control-h-sm);
  --_swatch: 18px;
}

.ui-color:hover:not(.is-disabled):not(:focus-within) {
  border-color: var(--border-strong);
}

.ui-color.is-focused {
  box-shadow: var(--focus-ring);
}

.ui-color--compact {
  display: inline-flex;
  justify-content: center;
  width: var(--_h);
  padding: 0;
}

.ui-color.is-open {
  border-color: var(--border-strong);
}

.ui-color__swatch {
  flex-shrink: 0;
  width: var(--_swatch);
  height: var(--_swatch);
  padding: 0;
  margin: 0;
  background: var(--ui-swatch);
  border: 0;
  border-radius: var(--radius-xs);
  outline: none;
  box-shadow: inset 0 0 0 1px var(--border-strong);
  cursor: default;
  transition: box-shadow var(--dur-1) var(--ease-out);
}

.ui-color__swatch:hover:not(:disabled) {
  box-shadow:
    inset 0 0 0 1px var(--border-strong),
    0 0 0 2px var(--surface-5);
}

.ui-color__swatch.ui-color__swatch:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--border-strong),
    var(--focus-ring);
}

.ui-color__hex {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0;
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--fs-sm);
  color: var(--text-1);
  text-transform: lowercase;
  background: transparent;
  border: 0;
  outline: none;
  box-shadow: none;
}

.ui-color__hex.ui-color__hex:focus-visible {
  outline: none;
  box-shadow: none;
}

.ui-color__native {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  margin: 0;
  border: 0;
  opacity: 0;
  pointer-events: none;
}

.ui-color.is-disabled {
  opacity: 0.45;
}

.ui-color.is-disabled .ui-color__swatch,
.ui-color.is-disabled .ui-color__hex {
  cursor: not-allowed;
}

/* ---------- 弹出层 ---------- */

.ui-color__popover {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--surface-2);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  outline: none;
}

.ui-color__grid {
  display: grid;
  grid-template-columns: repeat(5, 24px);
  gap: var(--space-1-5);
}

.ui-color__chip {
  width: 24px;
  height: 24px;
  padding: 0;
  margin: 0;
  background: var(--ui-chip);
  border: 0;
  border-radius: var(--radius-xs);
  outline: none;
  box-shadow: inset 0 0 0 1px var(--border-strong);
  cursor: default;
  transition:
    transform var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.ui-color__chip:hover {
  transform: scale(1.08);
}

.ui-color__chip.is-selected {
  box-shadow:
    inset 0 0 0 1px var(--border-strong),
    0 0 0 2px var(--surface-2),
    0 0 0 4px var(--accent);
}

.ui-color__chip.ui-color__chip:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--border-strong),
    var(--focus-ring);
}

.ui-color__hex--popover {
  flex: none;
  height: var(--control-h-sm);
  padding: 0 var(--space-2);
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
}

.ui-color__hex--popover:focus {
  border-color: var(--accent-ring);
}

.ui-color__custom {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  width: 100%;
  height: var(--control-h-sm);
  padding: 0 var(--space-2);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-sm);
  color: var(--text-2);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  transition:
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out);
}

.ui-color__custom:hover {
  color: var(--text-1);
  background: var(--surface-4);
}

.ui-color__custom.ui-color__custom:focus-visible {
  box-shadow: var(--focus-ring);
}
</style>
