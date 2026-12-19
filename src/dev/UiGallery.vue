<script setup lang="ts">
/**
 * 开发模式控件预览页：`pnpm dev` 后访问 http://localhost:1420/#ui-gallery
 * （生产构建不包含本文件，见 src/main.ts）。
 */
import { onBeforeUnmount, onMounted, reactive, ref } from "vue";
import {
  AudioLines,
  Bold,
  Copy,
  Crop,
  Download,
  Eye,
  Film,
  FolderOpen,
  Frame,
  Image,
  Inbox,
  Italic,
  LayoutTemplate,
  ListPlus,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Sun,
  Trash2,
  Type,
  Upload,
  WandSparkles,
  Zap,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiCheckbox,
  UiColorField,
  UiEmptyState,
  UiField,
  UiIconButton,
  UiKbd,
  UiMenu,
  UiModal,
  UiNumberField,
  UiProgress,
  UiSection,
  UiSegmented,
  UiSelect,
  UiSlider,
  UiSpinner,
  UiSplitButton,
  UiSwitch,
  UiTabs,
  UiTextField,
  vTooltip,
  type UiMenuItem,
  type UiSegmentedOption,
  type UiSelectOption,
  type UiTabItem,
} from "@/components/ui";

type ExportFormat = "gif" | "webp" | "avif" | "mp4";
type InspectorTab = "canvas" | "text" | "media" | "export";

/* ---------- 演示数据 ---------- */

const formatOptions: UiSegmentedOption<ExportFormat>[] = [
  { value: "gif", label: "GIF", hint: "兼容最好" },
  { value: "webp", label: "WebP", hint: "体积小" },
  { value: "avif", label: "AVIF", hint: "画质高" },
  { value: "mp4", label: "MP4", hint: "带声音", badge: "新" },
];
const ratioOptions: UiSegmentedOption<string>[] = [
  { value: "free", label: "自由" },
  { value: "1:1", label: "1:1" },
  { value: "4:3", label: "4:3" },
  { value: "16:9", label: "16:9" },
  { value: "9:16", label: "9:16", disabled: true },
];
const alignOptions: UiSegmentedOption<string>[] = [
  { value: "bold", icon: Bold, title: "粗体" },
  { value: "italic", icon: Italic, title: "斜体" },
  { value: "eye", icon: Eye, title: "显示图层" },
];
const layerOptions: UiSegmentedOption<number>[] = [
  { value: 1, label: "图层 1", icon: Type },
  { value: 2, label: "图层 2", icon: Type },
  { value: 3, label: "贴纸", icon: Sticker, badge: 2 },
];
const presetOptions: UiSelectOption<string>[] = [
  { value: "wechat-small", label: "微信小图", description: "240px · 10fps · 体积最小", icon: Zap },
  { value: "wechat-large", label: "微信大图", description: "320px · 12fps · 推荐", icon: Sparkles },
  { value: "hd-social", label: "高清社交", description: "480px · 15fps · 画质优先", icon: WandSparkles },
  { value: "lite", label: "极速预览", description: "180px · 8fps", disabled: true },
  { value: "custom", label: "自定义", icon: SlidersHorizontal },
];
const fontOptions: UiSelectOption<string>[] = [
  "苹方 PingFang SC",
  "思源黑体 Source Han Sans",
  "微软雅黑 Microsoft YaHei",
  "Helvetica Neue",
  "Impact",
  "Inter",
  "JetBrains Mono",
  "Noto Sans CJK SC",
  "Arial Black",
  "Georgia",
  "Menlo",
  "Comic Sans MS",
].map((label) => ({ value: label, label }));
const inspectorTabs: UiTabItem<InspectorTab>[] = [
  { value: "canvas", label: "画面", icon: Frame, dot: true },
  { value: "text", label: "文字", icon: Type },
  { value: "media", label: "素材", icon: Image, badge: 2 },
  { value: "export", label: "导出", icon: Download, badge: "GIF" },
];
const exportMenu: UiMenuItem[] = [
  { key: "queue", label: "加入批量队列", icon: ListPlus, shortcut: "⌘⇧E" },
  { key: "location", label: "更改保存位置…", icon: FolderOpen },
  { key: "copy", label: "复制上次导出", icon: Copy, disabled: true },
];
const moreMenu: UiMenuItem[] = [
  { key: "duplicate", label: "复制图层", icon: Copy, shortcut: "⌘D" },
  { key: "template", label: "存为模板…", icon: Save, description: "保存文字样式与排版" },
  { key: "disabled", label: "导出图层（即将推出）", icon: Upload, disabled: true },
  { key: "delete", label: "删除图层", icon: Trash2, danger: true, divided: true, shortcut: "⌫" },
];

/* ---------- 演示状态 ---------- */

const state = reactive({
  pressed: true,
  playing: false,
  crop: true,
  vignette: false,
  hw: true,
  audio: true,
  agree: false,
  partial: true,
  format: "gif" as ExportFormat,
  ratio: "16:9",
  align: "bold",
  layer: 1,
  preset: "wechat-large" as string | null,
  font: null as string | null,
  brightness: 12,
  contrast: 0,
  hue: -30,
  opacity: 0.6,
  volume: 100,
  x: 24,
  y: 48,
  width: 320,
  fps: 12,
  start: 1.5,
  color: "#ffe14d",
  stroke: "#000000",
  box: "#7c6cff",
  text: "我真的会谢",
  search: "",
  path: "/Users/me/Movies/表情包/猫猫震惊.gif",
  note: "",
  tab: "canvas" as InspectorTab,
  tabSm: "canvas" as InspectorTab,
  sectionOpen: true,
  progress: 42,
});

const lastAction = ref("—");
const saveOpen = ref(false);
const confirmOpen = ref(false);
const templateName = ref("");
const exporting = ref(false);

function log(message: string): void {
  lastAction.value = `${message} · ${new Date().toLocaleTimeString()}`;
}

function confirmSave(): void {
  if (!templateName.value.trim()) return;
  log(`已保存模板「${templateName.value.trim()}」`);
  saveOpen.value = false;
}

function toggleExport(): void {
  exporting.value = !exporting.value;
  log(exporting.value ? "开始导出" : "取消导出");
}

/* 模拟应用级快捷键：忽略 defaultPrevented / 长按 / 输入框（design §12）。 */
const globalKeys = ref<string[]>([]);
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.repeat) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
  const label = event.key === " " ? "空格 → 播放/暂停" : event.key === "Escape" ? "Esc → 收起素材面板" : "";
  if (label) globalKeys.value = [`${label}（焦点：${target?.className || target?.tagName}）`, ...globalKeys.value].slice(0, 3);
}
onMounted(() => window.addEventListener("keydown", onWindowKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onWindowKeydown));
</script>

<template>
  <div class="gallery">
    <header class="gallery__header">
      <div class="brand"><span class="brand__mark" />表情工坊 · UI Gallery</div>
      <span class="muted">design tokens · 21 controls · v-tooltip · usePopover</span>
      <span class="spacer" />
      <span class="muted">最近操作：<b class="tabular-nums">{{ lastAction }}</b></span>
    </header>

    <div class="keylog">
      <UiKbd>Space</UiKbd><UiKbd>Esc</UiKbd>
      <span>应用级快捷键模拟（被控件消费的按键不会出现在这里）：</span>
      <span v-if="!globalKeys.length" class="muted">暂无</span>
      <span v-for="(item, index) in globalKeys" :key="index" class="keylog__item">{{ item }}</span>
    </div>

    <main class="gallery__grid">
      <UiSection title="按钮 Button" :icon="Sparkles">
        <div class="row">
          <UiButton variant="primary" :icon="Download">导出 GIF</UiButton>
          <UiButton>次要按钮</UiButton>
          <UiButton variant="ghost">幽灵</UiButton>
          <UiButton variant="tonal" :icon="WandSparkles">色调</UiButton>
          <UiButton variant="danger">删除</UiButton>
          <UiButton variant="danger-ghost" :icon="Trash2">清空</UiButton>
        </div>
        <div class="row">
          <UiButton size="sm" :icon="Upload">sm 26</UiButton>
          <UiButton size="md" :icon="Upload">md 30</UiButton>
          <UiButton size="lg" variant="primary" :icon="Upload">lg 36 导入视频</UiButton>
          <UiButton :trailing-icon="MoreHorizontal">后置图标</UiButton>
        </div>
        <div class="row">
          <UiButton loading>加载中</UiButton>
          <UiButton variant="primary" loading>导出中…</UiButton>
          <UiButton disabled>禁用</UiButton>
          <UiButton variant="primary" disabled>禁用主按钮</UiButton>
          <UiButton :pressed="state.pressed" :icon="Crop" @click="state.pressed = !state.pressed">切换（pressed）</UiButton>
        </div>
        <UiButton block variant="secondary" :icon="FolderOpen" @click="log('block 按钮')">block：占满宽度</UiButton>
      </UiSection>

      <UiSection title="图标按钮 IconButton · v-tooltip" :icon="Sparkles">
        <div class="row">
          <UiIconButton :icon="state.playing ? Pause : Play" label="播放/暂停" shortcut="Space" :pressed="state.playing" @click="state.playing = !state.playing" />
          <UiIconButton :icon="Crop" label="裁切" variant="secondary" />
          <UiIconButton :icon="Download" label="导出" variant="primary" shortcut="⌘E" />
          <UiIconButton :icon="Trash2" label="删除" variant="danger-ghost" />
          <UiIconButton :icon="RotateCcw" label="重置" disabled />
          <UiIconButton :icon="Save" label="保存中" loading />
        </div>
        <div class="row">
          <UiIconButton :icon="LayoutTemplate" label="sm 26" size="sm" />
          <UiIconButton :icon="LayoutTemplate" label="md 30" />
          <UiIconButton :icon="LayoutTemplate" label="lg 36" size="lg" />
          <UiIconButton :icon="Sticker" label="右侧提示" tooltip-placement="right" />
          <UiIconButton :icon="AudioLines" label="下方提示" tooltip-placement="bottom" />
          <span v-tooltip="{ text: '任意元素都可使用 v-tooltip', shortcut: '⌘K' }" class="chip" tabindex="0">悬停 / Tab 聚焦我</span>
        </div>
      </UiSection>

      <UiSection title="分体按钮 SplitButton · 菜单 Menu" :icon="Sparkles">
        <div class="row">
          <UiSplitButton :items="exportMenu" :icon="Download" @click="log('导出 GIF')" @select="log(`菜单：${$event}`)">导出 GIF</UiSplitButton>
          <UiSplitButton variant="secondary" :items="exportMenu" @click="log('次要分体')" @select="log(`菜单：${$event}`)">保存</UiSplitButton>
          <UiSplitButton :items="exportMenu" loading>导出中</UiSplitButton>
          <UiSplitButton :items="exportMenu" disabled>禁用</UiSplitButton>
        </div>
        <div class="row">
          <UiMenu :items="moreMenu" aria-label="图层操作" @select="log(`菜单：${$event}`)">
            <template #default="{ triggerProps }">
              <UiButton v-bind="triggerProps" :trailing-icon="MoreHorizontal">更多操作</UiButton>
            </template>
          </UiMenu>
          <UiMenu :items="moreMenu" placement="bottom-end" @select="log(`菜单：${$event}`)">
            <template #default="{ triggerProps }">
              <UiIconButton v-bind="triggerProps" :icon="MoreHorizontal" label="更多（右对齐）" variant="secondary" />
            </template>
          </UiMenu>
        </div>
      </UiSection>

      <UiSection title="开关 Switch · 勾选 Checkbox" :icon="Sparkles">
        <div class="row">
          <UiSwitch v-model="state.crop" label="启用裁切" />
          <UiSwitch v-model="state.vignette" size="sm" label="暗角（sm）" />
          <UiSwitch :model-value="true" disabled label="禁用·开" />
          <UiSwitch :model-value="false" disabled label="禁用·关" />
        </div>
        <UiSwitch v-model="state.hw" label="硬件加速" description="使用 VideoToolbox 编码，速度更快" label-position="start" />
        <div class="row">
          <UiCheckbox v-model="state.audio" label="包含原声" />
          <UiCheckbox v-model="state.agree" label="未勾选" />
          <UiCheckbox v-model="state.partial" :indeterminate="state.partial" label="半选" />
          <UiCheckbox :model-value="true" disabled label="禁用" />
        </div>
      </UiSection>

      <UiSection title="分段 Segmented" :icon="Sparkles">
        <UiSegmented v-model="state.format" :options="formatOptions" block aria-label="导出格式" />
        <UiSegmented v-model="state.ratio" :options="ratioOptions" block aria-label="裁切比例" />
        <div class="row">
          <UiSegmented v-model="state.layer" :options="layerOptions" aria-label="图层" />
          <UiSegmented v-model="state.align" :options="alignOptions" aria-label="样式" />
        </div>
        <div class="row">
          <UiSegmented v-model="state.ratio" :options="ratioOptions" size="sm" aria-label="比例 sm" />
          <UiSegmented v-model="state.ratio" :options="ratioOptions" disabled aria-label="禁用" />
        </div>
      </UiSection>

      <UiSection title="下拉 Select" :icon="Sparkles">
        <UiField label="导出预设">
          <template #default="{ id }">
            <UiSelect :id="id" v-model="state.preset" :options="presetOptions" block />
          </template>
        </UiField>
        <UiField label="字体（可滚动，可首字母检索）" hint="聚焦后直接键入字母快速定位">
          <template #default="{ id }">
            <UiSelect :id="id" v-model="state.font" :options="fontOptions" placeholder="选择字体" block />
          </template>
        </UiField>
        <div class="row">
          <UiSelect v-model="state.preset" :options="presetOptions" size="sm" aria-label="预设 sm" />
          <UiSelect v-model="state.preset" :options="presetOptions" disabled aria-label="禁用" />
        </div>
      </UiSection>

      <UiSection title="滑块 Slider" :icon="Sparkles">
        <UiSlider v-model="state.brightness" :min="-100" :max="100" label="亮度（双向，双击归零）" :icon="Sun" bipolar :default-value="0" />
        <UiSlider v-model="state.contrast" :min="-100" :max="100" label="对比度" bipolar :default-value="0" />
        <UiSlider v-model="state.hue" :min="-180" :max="180" :step="5" label="色相" unit="°" bipolar :default-value="0" />
        <UiSlider v-model="state.opacity" :min="0.1" :max="1" :step="0.05" label="底框不透明度" :format="(v) => `${Math.round(v * 100)}%`" :default-value="0.6" />
        <UiSlider v-model="state.volume" :min="0" :max="200" :step="5" label="禁用" unit="%" disabled />
      </UiSection>

      <UiSection title="数字 NumberField" :icon="Sparkles">
        <div class="grid-2">
          <UiNumberField v-model="state.x" prefix="X" suffix="px" :min="0" aria-label="X" />
          <UiNumberField v-model="state.y" prefix="Y" suffix="px" :min="0" aria-label="Y" />
          <UiNumberField v-model="state.width" prefix="W" suffix="px" :min="32" :max="1920" aria-label="宽度" @change="log(`宽度提交：${$event}`)" />
          <UiNumberField v-model="state.fps" suffix="fps" :min="1" :max="60" aria-label="帧率" />
          <UiNumberField v-model="state.start" suffix="s" :min="0" :step="0.1" :precision="1" size="sm" aria-label="开始" />
          <UiNumberField :model-value="480" suffix="px" disabled aria-label="禁用" />
        </div>
        <p class="hint">失焦/回车提交并钳制；↑↓ 步进（Shift ×10）；Esc 撤销；悬停显示步进按钮（可按住连续）。</p>
      </UiSection>

      <UiSection title="颜色 ColorField" :icon="Sparkles">
        <div class="grid-2">
          <UiColorField v-model="state.color" aria-label="文字颜色" />
          <UiColorField v-model="state.stroke" size="sm" aria-label="描边颜色" />
        </div>
        <div class="row">
          <UiColorField v-model="state.box" compact aria-label="底框颜色" />
          <UiColorField v-model="state.box" compact size="sm" aria-label="底框颜色 sm" />
          <UiColorField model-value="#32ade6" compact disabled aria-label="禁用" />
          <span class="muted tabular-nums">{{ state.color }} · {{ state.stroke }} · {{ state.box }}</span>
        </div>
      </UiSection>

      <UiSection title="文本 TextField" :icon="Sparkles">
        <UiTextField v-model="state.text" :maxlength="80" show-count clearable placeholder="输入文字" />
        <UiTextField v-model="state.search" placeholder="搜索贴纸" clearable size="sm">
          <template #prefix><Search :size="14" :stroke-width="1.75" /></template>
        </UiTextField>
        <div class="row row--nowrap">
          <UiTextField v-model="state.path" mono readonly aria-label="输出路径" />
          <UiIconButton :icon="FolderOpen" label="选择保存位置" variant="secondary" />
        </div>
        <UiTextField v-model="state.note" multiline :rows="2" :maxlength="120" show-count placeholder="多行文本（备注）" />
        <div class="grid-2">
          <UiTextField model-value="" invalid placeholder="校验失败" />
          <UiTextField model-value="禁用" disabled />
        </div>
      </UiSection>

      <UiSection title="标签页 Tabs" :icon="Sparkles">
        <UiTabs v-model="state.tab" :tabs="inspectorTabs" block aria-label="检查器" />
        <UiTabs v-model="state.tabSm" :tabs="inspectorTabs.slice(0, 3)" size="sm" aria-label="小号" />
        <p class="hint">←→ / Home / End 切换（自动激活）；当前：{{ state.tab }}</p>
      </UiSection>

      <UiSection v-model:open="state.sectionOpen" title="分组 Section · 字段 Field" :icon="Crop" collapsible description="可折叠分组卡片；标题行右侧放操作。">
        <template #badge><UiBadge size="sm" tone="accent">已启用</UiBadge></template>
        <template #actions>
          <UiIconButton :icon="RotateCcw" label="重置" size="sm" />
        </template>
        <UiField label="标签 + 控件（纵向）" hint="说明文字：12px / text-3">
          <template #aside><span class="tabular-nums">320 × 240</span></template>
          <template #default="{ id }"><UiTextField :id="id" model-value="右侧 aside 插槽放读数" /></template>
        </UiField>
        <UiField label="行内（自然宽度）" inline>
          <UiSwitch v-model="state.audio" aria-label="行内开关" />
        </UiField>
        <UiField label="行内（固定标签宽）" inline label-width="96px">
          <template #default="{ id }"><UiNumberField :id="id" v-model="state.fps" suffix="fps" :min="1" :max="60" /></template>
        </UiField>
      </UiSection>

      <UiSection title="徽标 Badge · 快捷键 Kbd" :icon="Sparkles">
        <div class="row">
          <UiBadge>neutral</UiBadge>
          <UiBadge tone="accent">accent</UiBadge>
          <UiBadge tone="success" dot>已完成</UiBadge>
          <UiBadge tone="warning" dot>等待中</UiBadge>
          <UiBadge tone="danger" dot>失败</UiBadge>
          <UiBadge tone="info" dot pulse>渲染中</UiBadge>
        </div>
        <div class="row">
          <UiBadge size="sm">3</UiBadge>
          <UiBadge size="sm" tone="accent">12</UiBadge>
          <UiBadge size="sm" shape="rounded" tone="info">WebP</UiBadge>
          <UiBadge size="sm" shape="rounded">GIF</UiBadge>
          <UiBadge tone="success" dot />
          <UiBadge tone="accent" dot pulse />
          <UiKbd>Space</UiKbd>
          <UiKbd :keys="['⌘', '⇧', 'E']" />
          <UiKbd size="md">Esc</UiKbd>
        </div>
      </UiSection>

      <UiSection title="进度 Progress · Spinner" :icon="Sparkles">
        <UiProgress :value="state.progress" label="导出进度" />
        <UiSlider v-model="state.progress" :min="0" :max="100" label="拖动修改进度" unit="%" />
        <UiProgress :value="100" tone="success" size="sm" label="完成" />
        <UiProgress :value="68" tone="danger" size="sm" label="失败" />
        <UiProgress indeterminate label="准备中" />
        <div class="row">
          <UiSpinner :size="14" /><UiSpinner /><UiSpinner :size="20" /><UiSpinner :size="28" class="accent" />
        </div>
      </UiSection>

      <UiSection title="弹窗 Modal · 空状态 EmptyState" :icon="Sparkles">
        <div class="row">
          <UiButton :icon="Save" @click="saveOpen = true">存为模板…</UiButton>
          <UiButton variant="danger-ghost" :icon="Trash2" @click="confirmOpen = true">清空队列…</UiButton>
        </div>
        <UiEmptyState :icon="Inbox" title="队列是空的" description="在导出菜单中选择“加入批量队列”，即可批量渲染多个版本。" size="sm">
          <template #actions><UiButton size="sm" variant="tonal" :icon="ListPlus">加入当前设置</UiButton></template>
        </UiEmptyState>
      </UiSection>

      <UiSection title="组合预览：顶栏 · 检查器 · 状态栏" :icon="LayoutTemplate" class="span-2">
        <div class="mock">
          <div class="mock__topbar">
            <div class="brand"><span class="brand__mark" />表情工坊</div>
            <div class="mock__media">
              <Film :size="14" :stroke-width="1.75" />
              <span class="mock__file">猫猫震惊.mp4</span>
              <UiBadge size="sm" shape="rounded">1920×1080</UiBadge>
              <UiBadge size="sm" shape="rounded">00:12.4</UiBadge>
              <UiButton size="sm" variant="ghost">更换</UiButton>
            </div>
            <span class="spacer" />
            <UiIconButton :icon="RotateCcw" label="重置工作区" tooltip-placement="bottom" />
            <UiBadge tone="accent" dot>v0.2.0 可更新</UiBadge>
            <UiButton v-if="exporting" variant="danger" size="md" @click="toggleExport">取消导出</UiButton>
            <UiSplitButton v-else :items="exportMenu" :icon="Download" @click="toggleExport" @select="log(`菜单：${$event}`)">导出 GIF</UiSplitButton>
          </div>
          <div class="mock__body">
            <div class="mock__stage"><UiEmptyState :icon="Film" title="导入一段视频开始创作" description="支持 MP4 / MOV / WebM，拖入窗口或点击下方按钮。"><template #actions><UiButton variant="primary" size="lg" :icon="Upload">导入视频</UiButton></template></UiEmptyState></div>
            <aside class="mock__inspector">
              <UiTabs v-model="state.tab" :tabs="inspectorTabs" block aria-label="检查器（预览）" />
              <UiSection title="裁切" :icon="Crop">
                <template #actions><UiSwitch v-model="state.crop" size="sm" aria-label="启用裁切" /></template>
                <UiSegmented v-model="state.ratio" :options="ratioOptions" block size="sm" aria-label="比例" />
                <div class="grid-2">
                  <UiNumberField v-model="state.x" prefix="X" size="sm" :min="0" aria-label="X" />
                  <UiNumberField v-model="state.y" prefix="Y" size="sm" :min="0" aria-label="Y" />
                </div>
              </UiSection>
              <UiSection title="画质" :icon="SlidersHorizontal" collapsible>
                <template #badge><UiBadge size="sm" tone="accent">3</UiBadge></template>
                <UiSlider v-model="state.brightness" :min="-100" :max="100" label="亮度" bipolar :default-value="0" />
                <UiSlider v-model="state.hue" :min="-180" :max="180" :step="5" label="色相" unit="°" bipolar :default-value="0" />
              </UiSection>
              <UiSection title="文字样式" :icon="Type">
                <div class="grid-2">
                  <UiColorField v-model="state.color" size="sm" aria-label="文字颜色" />
                  <UiNumberField v-model="state.width" suffix="px" size="sm" :min="8" :max="512" aria-label="字号" />
                </div>
              </UiSection>
            </aside>
          </div>
          <div class="mock__statusbar">
            <UiBadge :tone="exporting ? 'info' : 'success'" dot :pulse="exporting" size="sm">{{ exporting ? "导出中 42%" : "就绪" }}</UiBadge>
            <UiProgress class="mock__progress" :value="42" size="sm" :class="{ 'is-hidden': !exporting }" label="导出进度" />
            <span class="spacer" />
            <span class="muted tabular-nums">GIF · 320px · 12fps</span>
            <span class="muted"><Zap :size="12" :stroke-width="1.75" /> VideoToolbox</span>
          </div>
        </div>
      </UiSection>
    </main>

    <UiModal v-model:open="saveOpen" title="存为我的模板" description="保存当前文字样式与排版，之后可在模板库一键套用。" @closed="templateName = ''">
      <UiField label="模板名称" hint="最多 20 个字，回车保存">
        <template #default="{ id }">
          <UiTextField :id="id" v-model="templateName" :maxlength="20" show-count data-autofocus placeholder="例如：震惊体" @keydown.enter="confirmSave" />
        </template>
      </UiField>
      <UiField label="分类（弹窗内的下拉）">
        <UiSelect v-model="state.preset" :options="presetOptions" block aria-label="分类" />
      </UiField>
      <template #footer="{ close }">
        <UiButton variant="ghost" @click="close">取消</UiButton>
        <UiButton variant="primary" :disabled="!templateName.trim()" @click="confirmSave">保存</UiButton>
      </template>
    </UiModal>

    <UiModal v-model:open="confirmOpen" title="清空导出队列？" description="队列中 3 个未完成的任务将被移除，此操作无法撤销。" :width="380">
      <template #footer="{ close }">
        <UiButton variant="ghost" @click="close">取消</UiButton>
        <UiButton variant="danger" @click="confirmOpen = false; log('已清空队列')">清空</UiButton>
      </template>
    </UiModal>
  </div>
</template>

<style scoped>
.gallery {
  height: 100%;
  overflow-y: auto;
  color: var(--text-1);
  background: var(--surface-0);
}

.gallery__header {
  position: sticky;
  top: 0;
  z-index: var(--z-panel);
  display: flex;
  align-items: center;
  gap: var(--space-4);
  height: var(--topbar-h);
  padding: 0 var(--space-5);
  background: var(--surface-1);
  border-bottom: 1px solid var(--border-subtle);
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--fs-lg);
  font-weight: var(--fw-semibold);
  white-space: nowrap;
}

.brand__mark {
  width: 20px;
  height: 20px;
  background: var(--brand-gradient);
  border-radius: var(--radius-sm);
  box-shadow: var(--highlight-top);
}

.spacer {
  flex: 1;
}

.muted {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--fs-sm);
  color: var(--text-3);
}

.muted b {
  font-weight: var(--fw-medium);
  color: var(--text-2);
}

.keylog {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-5);
  font-size: var(--fs-sm);
  color: var(--text-2);
  background: var(--surface-1);
  border-bottom: 1px solid var(--border-subtle);
}

.keylog__item {
  padding: 2px var(--space-2);
  color: var(--warning);
  background: var(--warning-soft);
  border-radius: var(--radius-xs);
}

.gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(420px, 1fr));
  align-items: start;
  gap: var(--space-4);
  max-width: 1440px;
  padding: var(--space-5);
  margin: 0 auto;
}

.span-2 {
  grid-column: 1 / -1;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.row--nowrap {
  flex-wrap: nowrap;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}

.hint {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--text-3);
}

.chip {
  padding: var(--space-1) var(--space-2);
  font-size: var(--fs-sm);
  color: var(--text-2);
  background: var(--surface-3);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
}

.accent {
  color: var(--accent);
}

/* ---------- 组合预览 ---------- */

.mock {
  overflow: hidden;
  background: var(--surface-0);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
}

.mock__topbar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  height: var(--topbar-h);
  padding: 0 var(--space-3);
  background: var(--surface-1);
  border-bottom: 1px solid var(--border-subtle);
}

.mock__media {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--control-h-md);
  padding: 0 var(--space-1) 0 var(--space-2-5);
  color: var(--text-2);
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-full);
}

.mock__file {
  font-weight: var(--fw-medium);
  color: var(--text-1);
}

.mock__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--inspector-w);
  height: 460px;
}

.mock__stage {
  display: grid;
  place-items: center;
  margin: var(--space-3);
  background: var(--surface-stage);
  border-radius: var(--radius-md);
}

.mock__inspector {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  overflow-y: auto;
  background: var(--surface-1);
  border-left: 1px solid var(--border-subtle);
}

.mock__statusbar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  height: var(--statusbar-h);
  padding: 0 var(--space-3);
  background: var(--surface-1);
  border-top: 1px solid var(--border-subtle);
}

.mock__progress {
  width: 160px;
}

.mock__progress.is-hidden {
  visibility: hidden;
}
</style>
