<script setup lang="ts">
import { computed, type Component } from "vue";
import UiSpinner from "./UiSpinner.vue";
import type { UiButtonVariant, UiSize } from "./types";

const props = withDefaults(
  defineProps<{
    variant?: UiButtonVariant;
    size?: UiSize;
    type?: "button" | "submit" | "reset";
    /** 占满父容器宽度。 */
    block?: boolean;
    /** 方形（宽 = 高），用于纯图标按钮。 */
    square?: boolean;
    /** 加载中：禁用并以 Spinner 替换前置图标。 */
    loading?: boolean;
    disabled?: boolean;
    /** 切换按钮状态；传入后渲染 aria-pressed，true 时显示选中样式。 */
    pressed?: boolean;
    /** 前置图标组件（也可用 #icon 插槽）。 */
    icon?: Component;
    /** 后置图标组件（也可用 #trailing 插槽）。 */
    trailingIcon?: Component;
  }>(),
  {
    variant: "secondary",
    size: "md",
    type: "button",
    block: false,
    square: false,
    loading: false,
    disabled: false,
    pressed: undefined,
    icon: undefined,
    trailingIcon: undefined,
  },
);

const emit = defineEmits<{ click: [event: MouseEvent] }>();

const iconSize = computed(() => (props.size === "sm" ? 14 : props.size === "lg" && props.square ? 18 : 16));
const isInactive = computed(() => props.disabled || props.loading);

function onClick(event: MouseEvent): void {
  if (isInactive.value) {
    event.preventDefault();
    return;
  }
  emit("click", event);
}
</script>

<template>
  <button
    class="ui-btn"
    :class="[
      `ui-btn--${variant}`,
      `ui-btn--${size}`,
      {
        'ui-btn--block': block,
        'ui-btn--square': square,
        'has-icon': loading || icon || $slots.icon,
        'is-loading': loading,
        'is-pressed': pressed === true,
      },
    ]"
    :type="type"
    :disabled="isInactive"
    :aria-pressed="pressed"
    :aria-busy="loading || undefined"
    @click="onClick"
  >
    <UiSpinner v-if="loading" class="ui-btn__icon" :size="iconSize" />
    <span v-else-if="$slots.icon" class="ui-btn__icon"><slot name="icon" /></span>
    <component :is="icon" v-else-if="icon" class="ui-btn__icon" :size="iconSize" :stroke-width="1.75" />
    <span v-if="$slots.default && !(square && loading)" class="ui-btn__label"><slot /></span>
    <span v-if="$slots.trailing" class="ui-btn__trailing"><slot name="trailing" /></span>
    <component
      :is="trailingIcon"
      v-else-if="trailingIcon"
      class="ui-btn__trailing"
      :size="iconSize"
      :stroke-width="1.75"
    />
  </button>
</template>

<style scoped>
.ui-btn {
  --_h: var(--control-h-md);
  --_px: var(--space-3);
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: var(--space-1-5);
  min-width: 0;
  height: var(--_h);
  padding: 0 var(--_px);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  line-height: 1;
  letter-spacing: 0;
  white-space: nowrap;
  text-decoration: none;
  vertical-align: middle;
  color: var(--text-1);
  background: var(--surface-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  outline: none;
  box-shadow: var(--highlight-top);
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out),
    opacity var(--dur-1) var(--ease-out);
}

/* ---------- 尺寸 ---------- */

.ui-btn--sm {
  --_h: var(--control-h-sm);
  --_px: var(--space-2-5);
  gap: 5px;
  font-size: var(--fs-sm);
}

.ui-btn--lg {
  --_h: var(--control-h-lg);
  --_px: var(--space-4);
  gap: var(--space-2);
  border-radius: var(--radius-md);
}

/* 有前置图标时左侧内边距略收，视觉上更居中 */
.ui-btn.has-icon:not(.ui-btn--square) {
  padding-left: calc(var(--_px) - 2px);
}

.ui-btn--block {
  display: flex;
  width: 100%;
}

.ui-btn--square {
  width: var(--_h);
  padding: 0;
}

.ui-btn__icon,
.ui-btn__trailing {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}

.ui-btn__trailing {
  color: var(--text-3);
}

.ui-btn__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ui-btn--square .ui-btn__label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

/* ---------- 变体：secondary（默认） ---------- */

.ui-btn--secondary:hover:not(:disabled) {
  background: var(--surface-4);
}

.ui-btn--secondary:active:not(:disabled) {
  background: var(--surface-5);
  box-shadow: none;
}

/* ---------- primary ---------- */

.ui-btn--primary {
  color: var(--text-on-accent);
  background: var(--accent);
  border-color: var(--border-default);
  box-shadow:
    inset 0 1px 0 var(--border-default),
    var(--shadow-sm);
}

.ui-btn--primary .ui-btn__trailing {
  color: inherit;
}

.ui-btn--primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.ui-btn--primary:active:not(:disabled) {
  background: var(--accent-active);
  box-shadow: none;
}

/* ---------- ghost ---------- */

.ui-btn--ghost {
  color: var(--text-2);
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.ui-btn--ghost:hover:not(:disabled) {
  color: var(--text-1);
  background: var(--surface-4);
}

.ui-btn--ghost:active:not(:disabled) {
  color: var(--text-1);
  background: var(--surface-5);
}

/* ---------- tonal ---------- */

.ui-btn--tonal {
  color: var(--accent-text);
  background: var(--accent-soft);
  border-color: transparent;
  box-shadow: none;
}

.ui-btn--tonal .ui-btn__trailing {
  color: inherit;
}

.ui-btn--tonal:hover:not(:disabled) {
  background:
    linear-gradient(var(--accent-softer), var(--accent-softer)),
    var(--accent-soft);
}

.ui-btn--tonal:active:not(:disabled) {
  background:
    linear-gradient(var(--accent-soft), var(--accent-soft)),
    var(--accent-soft);
}

/* ---------- danger ---------- */

.ui-btn--danger {
  color: var(--text-on-accent);
  background: var(--danger);
  border-color: var(--border-default);
  box-shadow:
    inset 0 1px 0 var(--border-default),
    var(--shadow-sm);
}

.ui-btn--danger .ui-btn__trailing {
  color: inherit;
}

.ui-btn--danger:hover:not(:disabled) {
  background: var(--danger-hover);
}

.ui-btn--danger:active:not(:disabled) {
  background: var(--danger);
  box-shadow: none;
  opacity: 0.9;
}

/* ---------- danger-ghost（破坏性次要操作：删除、清空） ---------- */

.ui-btn--danger-ghost {
  color: var(--text-2);
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.ui-btn--danger-ghost:hover:not(:disabled) {
  color: var(--danger);
  background: var(--danger-soft);
}

.ui-btn--danger-ghost:active:not(:disabled) {
  color: var(--danger-hover);
  background: var(--danger-soft);
}

/* ---------- 选中（pressed，适用于 secondary / ghost / tonal） ---------- */

.ui-btn--secondary.is-pressed,
.ui-btn--ghost.is-pressed,
.ui-btn--tonal.is-pressed {
  color: var(--accent-text);
  background: var(--accent-soft);
  border-color: transparent;
  box-shadow: none;
}

.ui-btn--secondary.is-pressed:hover:not(:disabled),
.ui-btn--ghost.is-pressed:hover:not(:disabled),
.ui-btn--tonal.is-pressed:hover:not(:disabled) {
  color: var(--accent-text);
  background:
    linear-gradient(var(--accent-softer), var(--accent-softer)),
    var(--accent-soft);
}

/* ---------- 焦点与禁用 ---------- */

.ui-btn.ui-btn:focus-visible {
  z-index: 1;
  outline: none;
  box-shadow: var(--focus-ring);
}

.ui-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ui-btn.is-loading:disabled {
  opacity: 0.8;
  cursor: progress;
}
</style>
