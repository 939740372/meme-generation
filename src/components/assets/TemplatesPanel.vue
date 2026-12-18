<script setup lang="ts">
// 表情包排版模板（原 App.vue R13 Tab 2，L4494–4554）：横向卡片带 → 单列卡片（示例台词预览 + 名称/徽标 + 说明 + 操作）。
// “存为模板”按钮在 AssetPanel 头部（原抽屉头部 L4346–4355）。内置模板不可删除，自定义模板显示删除按钮。
import { Trash2, WandSparkles } from "@lucide/vue";
import { UiBadge, UiButton, UiIconButton, vTooltip } from "@/components/ui";
import { allTemplatesList, applyTemplate, handleDeleteTemplate, isFrameModeLocked } from "@/state";
</script>

<template>
  <div class="asset-pane">
    <ul class="template-list" aria-label="表情包模板">
      <li
        v-for="tpl in allTemplatesList"
        :key="tpl.id"
        class="template-card"
        :class="{ 'is-custom': tpl.category === 'custom' }"
      >
        <!-- 示例台词预览：颜色来自模板文字样式（用户内容色），绑定逐字沿用原 L4505–4513 -->
        <div class="template-card__preview">
          <div
            class="template-card__pill"
            :style="{
              color: tpl.textStyle.color,
              background: tpl.textStyle.useBox
                ? `${tpl.textStyle.boxColor}aa`
                : 'rgba(0,0,0,0.6)',
              border: tpl.textStyle.strokeWidth > 0
                ? `1px solid ${tpl.textStyle.strokeColor}`
                : '1px solid rgba(255,255,255,0.15)',
            }"
          >
            <span class="template-card__quote" aria-hidden="true">“</span>
            <span class="template-card__sample">{{ tpl.textStyle.defaultText || '示例排版' }}</span>
            <span class="template-card__quote" aria-hidden="true">”</span>
          </div>
        </div>

        <div class="template-card__body">
          <div class="template-card__title-row">
            <strong class="template-card__name">{{ tpl.name }}</strong>
            <UiBadge
              size="sm"
              shape="rounded"
              class="template-badge"
              :class="tpl.category === 'custom' ? 'badge-custom' : 'badge-builtin'"
              :tone="tpl.category === 'custom' ? 'info' : 'accent'"
            >
              {{ tpl.badge }}
            </UiBadge>
          </div>
          <p class="template-card__desc">{{ tpl.description }}</p>
          <div class="template-card__actions">
            <UiButton
              v-tooltip="'将此排版样式一键套用至当前画面'"
              class="template-card__apply"
              size="sm"
              variant="tonal"
              :icon="WandSparkles"
              @click="applyTemplate(tpl, { keepExportPreset: isFrameModeLocked })"
            >
              套用模板
            </UiButton>
            <UiIconButton
              v-if="tpl.category === 'custom'"
              :icon="Trash2"
              label="删除该自定义模板"
              size="sm"
              variant="danger-ghost"
              @click.stop="handleDeleteTemplate(tpl.id)"
            />
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.asset-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.template-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.template-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  transition: border-color var(--dur-1) var(--ease-out);
}

.template-card:hover {
  border-color: var(--border-strong);
}

/* 自定义模板（原 .is-custom：青色描边） */
.template-card.is-custom {
  border-color: var(--info-soft);
}

.template-card.is-custom:hover {
  border-color: var(--info);
}

/* ---------- 预览 ---------- */

.template-card__preview {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  padding: var(--space-1-5) var(--space-2-5);
  overflow: hidden;
  background: radial-gradient(circle at 50% 40%, var(--surface-3) 0%, var(--surface-stage) 100%);
  border-radius: var(--radius-sm);
}

.template-card__pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 92%;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  white-space: nowrap;
  border-radius: var(--radius-xs);
}

.template-card__sample {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.template-card__quote {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  opacity: 0.6;
}

/* ---------- 名称 / 说明 / 操作 ---------- */

.template-card__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
}

.template-card__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.template-card__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.template-card__desc {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
  overflow-wrap: anywhere;
}

.template-card__actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.template-card__apply {
  flex: 1 1 auto;
}
</style>
