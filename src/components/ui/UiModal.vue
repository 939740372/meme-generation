<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { X } from "@lucide/vue";
import UiIconButton from "./UiIconButton.vue";
import { getFocusable } from "./dom";
import { pushDismissLayer } from "./usePopover";

defineOptions({ inheritAttrs: false });

type CloseReason = "escape" | "backdrop" | "close-button" | "footer";

const props = withDefaults(
  defineProps<{
    /** v-model:open */
    open: boolean;
    title: string;
    description?: string;
    /** 面板宽度：数字为 px，或任意 CSS 长度；默认 420。 */
    width?: number | string;
    /** 点击遮罩关闭，默认 true。 */
    closeOnBackdrop?: boolean;
    /** Esc 关闭，默认 true（为 false 时 Esc 仍被弹窗消费，不会穿透到页面）。 */
    closeOnEsc?: boolean;
    /** 右上角关闭按钮，默认 true。 */
    showClose?: boolean;
  }>(),
  { description: undefined, width: 420, closeOnBackdrop: true, closeOnEsc: true, showClose: true },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  close: [reason: CloseReason];
  /** 进入动画结束 */
  opened: [];
  /** 离开动画结束（适合在此重置表单） */
  closed: [];
}>();

const uid = useId();
const titleId = `${uid}-title`;
const descriptionId = `${uid}-description`;
const panelRef = ref<HTMLElement | null>(null);
const panelWidth = computed(() => (typeof props.width === "number" ? `${props.width}px` : props.width));

let returnFocusTo: HTMLElement | null = null;
let releaseLayer: (() => void) | null = null;
let pointerDownOnBackdrop = false;
let restoreTimer: number | undefined;

function requestClose(reason: CloseReason): void {
  emit("update:open", false);
  emit("close", reason);
}

/** 打开后聚焦：[data-autofocus] / [autofocus] → 首个可聚焦元素（跳过关闭按钮）→ 面板本身。 */
function focusInitial(): void {
  const panel = panelRef.value;
  if (!panel) return;
  const preferred = panel.querySelector<HTMLElement>("[data-autofocus], [autofocus]");
  const focusables = getFocusable(panel);
  const target = preferred ?? focusables.find((el) => !el.closest(".ui-modal__close")) ?? focusables[0] ?? panel;
  target.focus({ preventScroll: true });
}

function activate(): void {
  window.clearTimeout(restoreTimer);
  restoreTimer = undefined;
  const active = document.activeElement;
  returnFocusTo = active instanceof HTMLElement && active !== document.body ? active : null;
  releaseLayer?.();
  releaseLayer = pushDismissLayer(() => {
    if (props.closeOnEsc) requestClose("escape");
  });
  void nextTick(focusInitial);
}

function deactivate(): void {
  if (!releaseLayer) return;
  releaseLayer();
  releaseLayer = null;
  const target = returnFocusTo;
  returnFocusTo = null;
  const root = panelRef.value?.parentElement ?? null;
  // 延后到下一个任务再归还焦点：在输入框里按回车提交并关闭时，同一次按键的 keypress
  // 不会落到触发按钮上把弹窗再次打开。若焦点已被用户移到弹窗外的其他元素则不抢。
  window.clearTimeout(restoreTimer);
  restoreTimer = window.setTimeout(() => {
    restoreTimer = undefined;
    if (!target?.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body && !root?.contains(active)) return;
    target.focus({ preventScroll: true });
  }, 0);
}

watch(
  () => props.open,
  (open) => (open ? activate() : deactivate()),
  { immediate: true },
);

onBeforeUnmount(deactivate);

/** 简单焦点陷阱：Tab / Shift+Tab 在面板内循环。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Tab") return;
  const panel = panelRef.value;
  if (!panel) return;
  const focusables = getFocusable(panel);
  if (focusables.length === 0) {
    event.preventDefault();
    panel.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === panel)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/** 只有在遮罩上按下并抬起才算点击遮罩（避免从面板内拖选文字到外面时误关）。 */
function onBackdropPointerDown(event: PointerEvent): void {
  pointerDownOnBackdrop = event.target === event.currentTarget;
}

function onBackdropClick(event: MouseEvent): void {
  const shouldClose = props.closeOnBackdrop && pointerDownOnBackdrop && event.target === event.currentTarget;
  pointerDownOnBackdrop = false;
  if (shouldClose) requestClose("backdrop");
}

defineExpose({ close: () => requestClose("footer") });
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-fade" @after-enter="emit('opened')" @after-leave="emit('closed')">
      <div
        v-if="open"
        class="ui-modal"
        data-ui-modal
        @pointerdown="onBackdropPointerDown"
        @click="onBackdropClick"
      >
        <div
          v-bind="$attrs"
          ref="panelRef"
          class="ui-modal__panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-describedby="description || $slots.description ? descriptionId : undefined"
          tabindex="-1"
          :style="{ '--ui-modal-w': panelWidth }"
          @keydown="onKeydown"
        >
          <header class="ui-modal__header">
            <div class="ui-modal__heading">
              <h2 :id="titleId" class="ui-modal__title">
                <slot name="title">{{ title }}</slot>
              </h2>
              <p v-if="description || $slots.description" :id="descriptionId" class="ui-modal__description">
                <slot name="description">{{ description }}</slot>
              </p>
            </div>
            <UiIconButton
              v-if="showClose"
              class="ui-modal__close"
              label="关闭"
              size="sm"
              :icon="X"
              :tooltip="false"
              @click="requestClose('close-button')"
            />
          </header>
          <div v-if="$slots.default" class="ui-modal__body">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="ui-modal__footer">
            <slot name="footer" :close="() => requestClose('footer')" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ui-modal {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  background: var(--scrim);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}

.ui-modal__panel {
  --ui-modal-w: 420px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: min(var(--ui-modal-w), 100%);
  max-height: 100%;
  padding: var(--space-5);
  color: var(--text-1);
  background: var(--surface-2);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  outline: none;
  transition:
    transform var(--dur-2) var(--ease-out),
    opacity var(--dur-2) var(--ease-out);
}

.ui-modal__panel.ui-modal__panel:focus-visible {
  box-shadow: var(--shadow-lg);
}

.ui-modal.ui-fade-enter-from .ui-modal__panel,
.ui-modal.ui-fade-leave-to .ui-modal__panel {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

.ui-modal__header {
  display: flex;
  flex-shrink: 0;
  align-items: flex-start;
  gap: var(--space-3);
}

.ui-modal__heading {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding-top: 2px;
}

.ui-modal__title {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
}

.ui-modal__description {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-2);
}

.ui-modal__close {
  margin: -4px -6px 0 0;
}

.ui-modal__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  /* 内缩 4px 再用负外边距抵消：滚动容器不裁掉控件的焦点环 */
  padding: var(--space-1);
  margin: calc(var(--space-1) * -1);
  overflow-y: auto;
  font-size: var(--fs-md);
  line-height: var(--lh-normal);
  color: var(--text-2);
}

.ui-modal__footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-1);
}
</style>
