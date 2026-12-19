<script setup lang="ts">
// 检查器外壳（原 App.vue R7：aside.controls-panel L3441 + nav.inspector-tabs L3442–3479 + div.inspector-body L3481）。
// 不接收 props、不发出事件：直接读写 @/state 中的模块级状态（唯一数据源）。
// 四个分栏沿用原 v-if / v-else-if 链（L3483 / 3719 / 3929 / 4078）：切换时旧分栏卸载，折叠状态等保存在 state 中。
import { computed, ref, watch } from "vue";
import { Download, Frame, Sticker, Type } from "@lucide/vue";
import { UiTabs, type UiTabItem } from "@/components/ui";
import {
  activeInspectorTab,
  bgmPath,
  currentVideoFilter,
  exportFormat,
  hasActiveAdjustments,
  imagePath,
  useCrop,
  useImage,
  useText,
  type InspectorTab,
} from "@/state";
import CanvasInspector from "@/components/inspector/CanvasInspector.vue";
import TextInspector from "@/components/inspector/TextInspector.vue";
import MediaInspector from "@/components/inspector/MediaInspector.vue";
import ExportInspector from "@/components/inspector/ExportInspector.vue";

const inspectorTabs = computed<UiTabItem<InspectorTab>[]>(() => [
  {
    value: "canvas",
    label: "画面",
    icon: Frame,
    // 原 L3450：裁切、画风特效或画质精修任一生效时显示状态点
    dot: useCrop.value || currentVideoFilter.value !== "none" || hasActiveAdjustments.value,
  },
  {
    value: "text",
    label: "文字",
    icon: Type,
    // 原 L3459
    dot: useText.value,
  },
  {
    value: "media",
    // 原标签“贴纸·音效”放不下四等分标签，改为“素材”，原文案保留在悬停提示中
    label: "素材",
    title: "贴纸 · 音效",
    icon: Sticker,
    // 原 L3468
    dot: Boolean((useImage.value && imagePath.value) || bgmPath.value),
  },
  {
    value: "export",
    label: "导出",
    icon: Download,
    // 原 L3477：small.tab-format-tag
    badge: exportFormat.value.toUpperCase(),
  },
]);

// 切换分栏时滚动区回到顶部（新内容从头开始阅读）
const bodyRef = ref<HTMLElement | null>(null);
watch(
  activeInspectorTab,
  () => {
    if (bodyRef.value) bodyRef.value.scrollTop = 0;
  },
  { flush: "post" },
);
</script>

<template>
  <aside class="inspector-panel" aria-label="属性检查器">
    <header class="inspector-panel__header">
      <UiTabs
        v-model="activeInspectorTab"
        :tabs="inspectorTabs"
        size="sm"
        block
        id-prefix="inspector"
        aria-label="编辑属性分类"
      />
    </header>

    <div
      :id="`inspector-panel-${activeInspectorTab}`"
      ref="bodyRef"
      class="inspector-panel__body"
      role="tabpanel"
      :aria-labelledby="`inspector-tab-${activeInspectorTab}`"
    >
      <CanvasInspector v-if="activeInspectorTab === 'canvas'" />
      <TextInspector v-else-if="activeInspectorTab === 'text'" />
      <MediaInspector v-else-if="activeInspectorTab === 'media'" />
      <ExportInspector v-else-if="activeInspectorTab === 'export'" />
    </div>
  </aside>
</template>

<style scoped>
.inspector-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-1);
  border-left: 1px solid var(--border-subtle);
}

.inspector-panel__header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  height: 44px;
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
}

.inspector-panel__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--space-3);
  /* 常驻滚动条槽：内容超出可视高度时不因出现滚动条而横向跳动 */
  scrollbar-gutter: stable;
}
</style>
