<script setup lang="ts">
// 通用二次确认弹窗（frame-editor design §2.1“二次确认”）。在 App.vue 挂载一次，由 state/ui.ts 的
// confirmAction({ title, message, confirmLabel, cancelLabel, danger }) 打开，结果经 resolveConfirm() 回传：
// - 确认按钮 → resolveConfirm(true)；打开时焦点落在确认按钮上（data-autofocus）。
// - 取消按钮 / 右上角关闭 / Esc / 点击遮罩 → resolveConfirm(false)（UiModal 发出 update:open(false)）。
// - Enter：焦点在确认按钮上时由按钮原生激活；焦点在面板空白处时由 onPanelKeydown 确认；
//   焦点在取消、关闭等其他按钮上时由该按钮自行响应（不会把“取消”上的回车变成确认）。
// 应用级快捷键（空格播放、逐帧方向键）在弹窗打开期间由 keyboard.ts 通过 hasDismissLayer() 跳过。
import { TriangleAlert } from "@lucide/vue";
import { UiButton, UiModal } from "@/components/ui";
import { confirmState, resolveConfirm } from "@/state";

/** UiModal 请求关闭（Esc、遮罩、右上角关闭）：视为取消。 */
function onOpenChange(open: boolean): void {
  if (!open) resolveConfirm(false);
}

/** 会自行响应回车的元素：交给它们处理，避免同一次按键既激活按钮又确认。 */
const ENTER_OWNER_SELECTOR = "button, a[href], input, textarea, select, [role='button'], [contenteditable='true']";

function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.repeat) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target?.closest(ENTER_OWNER_SELECTOR)) return;
  event.preventDefault();
  resolveConfirm(true);
}
</script>

<template>
  <!-- UiModal 不继承属性：@keydown 落在面板上（与面板自身的焦点陷阱监听合并） -->
  <UiModal
    :open="confirmState.open"
    :title="confirmState.title"
    :description="confirmState.message || undefined"
    :width="400"
    @update:open="onOpenChange"
    @keydown="onPanelKeydown"
  >
    <template #title>
      <span class="confirm-title">
        <TriangleAlert
          v-if="confirmState.danger"
          class="confirm-title__icon"
          :size="16"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <span class="confirm-title__text">{{ confirmState.title }}</span>
      </span>
    </template>

    <template #footer>
      <UiButton variant="secondary" @click="resolveConfirm(false)">{{ confirmState.cancelLabel }}</UiButton>
      <UiButton :variant="confirmState.danger ? 'danger' : 'primary'" data-autofocus @click="resolveConfirm(true)">
        {{ confirmState.confirmLabel }}
      </UiButton>
    </template>
  </UiModal>
</template>

<style scoped>
.confirm-title {
  display: inline-flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
}

/* 与标题首行（14px × 1.25 ≈ 17.5px）垂直居中 */
.confirm-title__icon {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--danger);
}

.confirm-title__text {
  min-width: 0;
}
</style>
