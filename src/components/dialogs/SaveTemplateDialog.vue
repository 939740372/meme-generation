<script setup lang="ts">
// 存为模板弹窗（原 App.vue R14，L4805–4847）。不接收 props、不发出事件，直接读写 @/state。
// 打开：openSaveTemplateModal()（预填名称、打开弹窗、nextTick 后 templateNameInputRef.value?.focus()）。
// 关闭：取消按钮 / 右上角关闭 / 点击遮罩 / Esc（UiModal，design §12）→ isSaveTemplateModalOpen = false。
import { UiButton, UiField, UiModal, UiTextField } from "@/components/ui";
import {
  confirmSaveTemplate,
  isSaveTemplateModalOpen,
  newTemplateName,
  templateNameInputRef,
  text,
  textBoxColor,
  textColor,
  textSize,
  textStrokeColor,
  textStrokeWidth,
  textUseBox,
} from "@/state";
</script>

<template>
  <UiModal
    v-model:open="isSaveTemplateModalOpen"
    title="存为我的排版模板"
    description="将当前文字的字号、前景色、描边、底框及相对位置保存为模板，可在后续任意视频中一键套用。"
  >
    <div class="preview-row">
      <span class="preview-row__label">当前排版效果：</span>
      <!-- 预览色值来自用户内容（功能性颜色），公式与原 L4818–4822 一致 -->
      <div
        class="preview-row__pill"
        :style="{
          color: textColor,
          background: textUseBox ? `${textBoxColor}aa` : 'rgba(0,0,0,0.6)',
          border: textStrokeWidth > 0 ? `1px solid ${textStrokeColor}` : '1px solid rgba(255,255,255,0.15)',
        }"
      >
        {{ text || '示例台词' }} ({{ textSize }}px)
      </div>
    </div>

    <UiField label="模板名称">
      <template #default="{ id }">
        <!-- templateNameInputRef 指向 UiTextField 实例，其暴露的 focus() 聚焦内部 <input>（templates.ts 只调用 .focus()） -->
        <UiTextField
          :id="id"
          ref="templateNameInputRef"
          v-model="newTemplateName"
          :maxlength="20"
          placeholder="例如：吐槽大白话、影视经典字幕"
          data-autofocus
          @keydown.enter="confirmSaveTemplate"
        />
      </template>
    </UiField>

    <template #footer>
      <UiButton variant="secondary" @click="isSaveTemplateModalOpen = false">取消</UiButton>
      <UiButton variant="primary" :disabled="!newTemplateName.trim()" @click="confirmSaveTemplate">保存模板</UiButton>
    </template>
  </UiModal>
</template>

<style scoped>
.preview-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2) var(--space-2-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.preview-row__label {
  flex-shrink: 0;
  font-size: var(--fs-sm);
  color: var(--text-3);
  white-space: nowrap;
}

/* 内容预览：颜色/底色/描边由 :style 按用户样式给出；这里只定外形 */
.preview-row__pill {
  min-width: 0;
  max-width: 100%;
  padding: var(--space-0-5) var(--space-1-5);
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-normal);
  white-space: nowrap;
  text-overflow: ellipsis;
  border-radius: var(--radius-xs);
}
</style>
