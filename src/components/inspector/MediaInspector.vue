<script setup lang="ts">
// 检查器 · 素材分栏（原 App.vue R10，L3929–4075）：透明表情贴纸 + 配乐与音效混流。
// 不接收 props、不发出事件，直接读写 @/state 中的模块级状态（唯一数据源）。
// 是否渲染本分栏（activeInspectorTab === 'media'）由 InspectorPanel 决定。
import {
  ArrowRightLeft,
  AudioLines,
  ChevronRight,
  Crosshair,
  FileAudio,
  ImagePlus,
  Pause,
  Play,
  Sticker,
  Volume2,
  X,
} from "@lucide/vue";
import {
  UiBadge,
  UiButton,
  UiIconButton,
  UiNumberField,
  UiSection,
  UiSlider,
  UiSwitch,
  vTooltip,
} from "@/components/ui";
import {
  applySticker,
  bgmDuration,
  bgmName,
  bgmPath,
  bgmVolume,
  builtinStickers,
  chooseImage,
  clearBgm,
  clearImage,
  exportFormat,
  handlePickAudio,
  imagePath,
  imagePreviewUrl,
  imageWidth,
  imageX,
  imageY,
  includeAudio,
  isPlayingActiveBgm,
  openSfxDrawer,
  openStickersDrawer,
  origAudioVolume,
  scaleImageTo,
  setExportFormat,
  showExactStickerCoords,
  togglePlayActiveBgm,
  useImage,
} from "@/state";
</script>

<template>
  <div class="inspector-pane">
    <!-- 透明表情贴纸（原 L3931–3992） -->
    <UiSection title="透明表情贴纸" :icon="Sticker">
      <template #actions>
        <UiSwitch v-model="useImage" size="sm" aria-label="启用透明表情贴纸" />
      </template>

      <div v-if="useImage && imagePath" class="sticker-editor">
        <div class="sticker-file">
          <img v-if="imagePreviewUrl" :src="imagePreviewUrl" class="sticker-file__thumb" alt="贴纸" />
          <span v-else class="sticker-file__thumb sticker-file__thumb--badge">PNG</span>
          <span class="sticker-file__name">{{ imagePath.split(/[\\/]/).pop() }}</span>
          <UiIconButton :icon="X" label="移除贴图" size="sm" @click="clearImage" />
        </div>

        <div class="sticker-scale">
          <span class="sticker-scale__label">
            尺寸
            <span class="sticker-scale__value">{{ imageWidth }}px</span>
          </span>
          <div class="sticker-scale__buttons" role="group" aria-label="贴纸尺寸预设">
            <UiButton size="sm" class="sticker-scale__btn" @click="scaleImageTo(0.6)">60%</UiButton>
            <UiButton size="sm" class="sticker-scale__btn" @click="scaleImageTo(1.0)">100%</UiButton>
            <UiButton size="sm" class="sticker-scale__btn" @click="scaleImageTo(1.5)">150%</UiButton>
          </div>
        </div>

        <div class="coords">
          <UiButton
            variant="ghost"
            size="sm"
            block
            class="coords__toggle"
            :icon="Crosshair"
            :aria-expanded="showExactStickerCoords"
            @click="showExactStickerCoords = !showExactStickerCoords"
          >
            精确位置与宽度
            <template #trailing>
              <span class="coords__readout">X: {{ imageX }}, Y: {{ imageY }}</span>
              <ChevronRight
                class="coords__chevron"
                :class="{ 'is-open': showExactStickerCoords }"
                :size="14"
                :stroke-width="1.75"
              />
            </template>
          </UiButton>
          <div v-if="showExactStickerCoords" class="coords__grid">
            <UiNumberField v-model="imageX" prefix="X" :min="0" :step="1" size="sm" aria-label="贴纸 X 坐标" />
            <UiNumberField v-model="imageY" prefix="Y" :min="0" :step="1" size="sm" aria-label="贴纸 Y 坐标" />
            <UiNumberField
              v-model="imageWidth"
              prefix="W"
              :min="20"
              :max="3840"
              :step="1"
              size="sm"
              aria-label="贴纸宽度"
            />
          </div>
        </div>
      </div>
      <p v-else class="pane-note">点击下方热门贴纸即可直接叠加到画面中央，或导入本地透明 PNG：</p>

      <!-- 内嵌贴纸快捷点选网格 -->
      <div v-if="builtinStickers.length > 0" class="sticker-grid">
        <button
          v-for="st in builtinStickers.slice(0, 8)"
          :key="st.id"
          v-tooltip="`点击叠加「${st.name}」`"
          type="button"
          class="sticker-tile"
          :class="{ 'is-active': useImage && imagePath === st.path }"
          :aria-pressed="useImage && imagePath === st.path"
          @click="applySticker(st)"
        >
          <img :src="st.dataUrl" alt="" class="sticker-tile__img" />
          <span class="sticker-tile__name">{{ st.name }}</span>
        </button>
      </div>

      <div class="button-pair">
        <UiButton size="sm" block :icon="Sticker" @click="openStickersDrawer">全部贴纸</UiButton>
        <UiButton size="sm" block :icon="ImagePlus" @click="chooseImage">{{ imagePath ? "换 PNG" : "本地 PNG" }}</UiButton>
      </div>
    </UiSection>

    <!-- 配乐与音效混流（原 L3995–4074） -->
    <UiSection title="配乐与音效混流" :icon="AudioLines">
      <template #actions>
        <UiButton
          v-if="exportFormat !== 'mp4'"
          v-tooltip="'声音需要 MP4 短视频格式承载，点击一键切换'"
          variant="tonal"
          size="sm"
          :icon="ArrowRightLeft"
          @click="setExportFormat('mp4')"
        >
          切换为 MP4 启用声音
        </UiButton>
        <UiBadge v-else tone="success" size="sm" dot>MP4 声画同步</UiBadge>
      </template>

      <UiSwitch v-model="includeAudio" size="sm" label-position="start">
        <span class="switch-label">
          <Volume2 class="switch-label__icon" :size="14" :stroke-width="1.75" />
          保留原视频声音
        </span>
      </UiSwitch>
      <!-- 原 L4018 的音量徽标与 L4021 的滑块同为 v-if="includeAudio"，读数并入滑块标签行 -->
      <UiSlider v-if="includeAudio" v-model="origAudioVolume" :min="0" :max="200" :step="5" label="原声音量" unit="%" />

      <div class="bgm">
        <span class="bgm__title">叠加搞笑音效 / BGM</span>
        <div class="button-pair">
          <UiButton size="sm" block :icon="AudioLines" @click="openSfxDrawer">音效库</UiButton>
          <UiButton size="sm" block :icon="FileAudio" @click="handlePickAudio">本地音频…</UiButton>
        </div>

        <div v-if="bgmPath" class="bgm-card">
          <UiIconButton
            :icon="isPlayingActiveBgm ? Pause : Play"
            :label="isPlayingActiveBgm ? '暂停试听' : '试听当前音效'"
            variant="tonal"
            size="sm"
            @click="togglePlayActiveBgm"
          />
          <div class="bgm-card__meta">
            <span v-tooltip="bgmName" class="bgm-card__name">{{ bgmName }}</span>
            <span v-if="bgmDuration > 0" class="bgm-card__duration">{{ bgmDuration }}s</span>
          </div>
          <UiIconButton :icon="X" label="清除已选音效" size="sm" @click="clearBgm" />
        </div>

        <UiSlider v-if="bgmPath" v-model="bgmVolume" :min="0" :max="200" :step="5" label="音效音量" unit="%" />
      </div>
    </UiSection>
  </div>
</template>

<style scoped>
.inspector-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.pane-note {
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

/* ---------- 已选贴纸 ---------- */

.sticker-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-2-5);
  min-width: 0;
}

.sticker-file {
  display: flex;
  align-items: center;
  gap: var(--space-2-5);
  min-width: 0;
  padding: var(--space-1-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

/* 透明 PNG 缩略图：棋盘格底（功能性背景，仅用令牌色） */
.sticker-file__thumb {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  object-fit: contain;
  background-color: var(--surface-3);
  background-image: conic-gradient(
    var(--surface-4) 25%,
    transparent 0 50%,
    var(--surface-4) 0 75%,
    transparent 0
  );
  background-size: 8px 8px;
  border-radius: var(--radius-xs);
}

.sticker-file__thumb--badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  color: var(--text-2);
  background-image: none;
}

.sticker-file__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sticker-scale {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
}

.sticker-scale__label {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1-5);
  min-width: 0;
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  color: var(--text-2);
  white-space: nowrap;
}

.sticker-scale__value {
  font-weight: var(--fw-regular);
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
}

.sticker-scale__buttons {
  display: inline-flex;
  flex-shrink: 0;
  gap: var(--space-1);
}

.sticker-scale__btn {
  min-width: 46px;
  font-variant-numeric: tabular-nums;
}

/* ---------- 精确位置（折叠） ---------- */

.coords {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

/* 幽灵按钮做成整行披露触发器：左对齐，读数与箭头靠右；外扩到与内容左缘对齐 */
.coords__toggle.coords__toggle {
  width: auto;
  margin-inline: calc(var(--space-2) * -1);
  padding-left: var(--space-2);
  padding-right: var(--space-2);
  justify-content: flex-start;
}

.coords__toggle :deep(.ui-btn__trailing) {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  margin-left: auto;
}

.coords__readout {
  font-size: var(--fs-sm);
  font-weight: var(--fw-regular);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.coords__chevron {
  color: var(--text-3);
  transition: transform var(--dur-2) var(--ease-out);
}

.coords__chevron.is-open {
  transform: rotate(90deg);
}

.coords__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

/* ---------- 热门贴纸网格 ---------- */

.sticker-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-1-5);
}

.sticker-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-1-5) var(--space-1);
  margin: 0;
  font-family: inherit;
  font-size: var(--fs-xs);
  line-height: var(--lh-tight);
  color: var(--text-2);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color var(--dur-1) var(--ease-out),
    border-color var(--dur-1) var(--ease-out),
    color var(--dur-1) var(--ease-out),
    box-shadow var(--dur-1) var(--ease-out);
}

.sticker-tile:hover {
  color: var(--text-1);
  background: var(--surface-3);
  border-color: var(--border-default);
}

.sticker-tile:active {
  background: var(--surface-4);
}

.sticker-tile.sticker-tile:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.sticker-tile.is-active {
  color: var(--accent-text);
  background: var(--accent-soft);
  border-color: var(--accent);
}

.sticker-tile__img {
  width: 32px;
  height: 32px;
  object-fit: contain;
  pointer-events: none;
}

.sticker-tile__name {
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.button-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

/* ---------- 配乐与音效 ---------- */

.switch-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
}

.switch-label__icon {
  color: var(--text-3);
}

.bgm {
  display: flex;
  flex-direction: column;
  gap: var(--space-2-5);
  min-width: 0;
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

.bgm__title {
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
  color: var(--text-2);
}

.bgm-card {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-1-5);
  background: var(--surface-1);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.bgm-card__meta {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.bgm-card__name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-md);
  color: var(--text-1);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.bgm-card__duration {
  flex-shrink: 0;
  font-size: var(--fs-sm);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
</style>
