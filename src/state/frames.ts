// 逐帧模式状态（docs/features/frame-editor/design.md §2.1、§4.3）：模式、帧集与抽帧任务、选区、
// 逐帧编辑（源时间键）、逐帧播放、精确渲染，以及导出前的帧集校准与 RenderPlan 换算。
//
// 分层：本模块位于第 5 层（依赖 ui / session / media / timeline / crop / exportSettings / textLayers /
// effects / playback），keyboard、drafts、workspace、history、queue、render 依赖本模块。精确渲染需要完整
// 导出计划，而 buildRenderPlan 位于更高层的 workspace.ts：由 workspace 在模块加载时调用
// registerFramePlanBuilder(buildRenderPlan) 注入，避免导入环。
//
// 帧号约定：除注明“显示序号”外，所有帧号都是源顺序帧号 k（0 起，与抽帧文件序号一致）。
// 显示顺序在倒放预设下反向：显示序号（1 起）= displayIndex(k) + 1。
import { computed, effectScope, ref, shallowRef, watch, type EffectScope } from "vue";
import type { AdjustmentPreset, FrameEffectChoice, InspectorTab } from "@/lib/catalog";
import {
  cancelRender,
  DesktopCommandError,
  extractFrames,
  getVideoAssetUrl,
  onFramesProgress,
  parseCommandError,
  releaseFrames,
  renderFramePreview,
  type CropArea,
  type FrameEdits,
  type FrameEffect,
  type FrameSetResult,
  type FrameSpan,
  type ImageAdjustments,
  type RenderPlan,
  type TextOverlay,
} from "@/lib/desktop";
import { readableError } from "@/lib/format";
import {
  ADJUSTMENT_KEYS,
  MAX_FRAME_COUNT,
  MAX_OUTPUT_FRAMES,
  MIN_HOLD_REPEAT,
  buildFrameEdits,
  clampFrameIndex,
  clampHoldRepeat,
  clearFramesEdits,
  cloneFrameEdits,
  colourPresetKey,
  cssFilterForAdjustments,
  cssFilterForEffect,
  displayIndex,
  displayOrder,
  effectiveHoldRepeat,
  emptyFrameEdits,
  estimateFrameCount,
  formatFrameRangeLabel,
  formatFrameTime,
  frameDurationMs,
  frameEditsFromPlan,
  frameForSourceMs,
  frameGeometry,
  isFrameEditsEmpty,
  isReversePreset,
  joinCssFilters,
  normalizeSpan,
  playbackSequence as buildPlaybackSequence,
  rangeToSpan,
  resolveFrameEdits,
  resolveFrameSequence,
  roundHalfAwayFromZero,
  sampleFps,
  sanitizeAdjustments,
  sanitizeFrameEdits,
  sourceMsForFrame,
  spanCoversFrame,
  spanToRange,
  speedClass,
  timingMaps,
  timingSummary,
  updateFrameEdits,
  type AdjustmentKey,
  type FrameEditsBySource,
  type FrameGeometry,
  type FrameOverrideEdit,
  type FrameSetBasis,
  type FrameTiming,
  type PlaybackStep,
  type ResolvedFrameEdits,
} from "@/lib/frameMath";
import type { CanvasTextLayer } from "@/lib/templates";
import { crop, useCrop } from "./crop";
import { currentVideoFilter, imageAdjustments } from "./effects";
import { currentQuality, exportFormat, fps, hwAccelPolicy, outputWidth } from "./exportSettings";
import { inputPath, media } from "./media";
import { pausePreview, playheadMs } from "./playback";
import { isDesktop } from "./session";
import {
  addTextLayerForFrames,
  isLayerVisibleAt,
  MAX_TEXT_LAYERS,
  setLayerFrameSpan,
  textLayers,
  useText,
} from "./textLayers";
import { endSecs, startSecs } from "./timeline";
import { activeInspectorTab, confirmAction, showToast } from "./ui";

/* ==========================================================================
 * 状态
 * ======================================================================== */

export type FrameMode = "clip" | "frames";

/** 当前模式：剪辑 / 逐帧。切换请用 enterFrameMode / exitFrameMode / setFrameMode。 */
export const frameMode = ref<FrameMode>("clip");

/** 当前帧集（抽帧结果，整体替换、非深度响应）。逐帧模式之外也保留，作为缓存。 */
export const frameSet = shallowRef<FrameSetResult | null>(null);

export type FrameExtractionStatus = "idle" | "extracting" | "ready" | "failed";

export interface FrameExtractionState {
  status: FrameExtractionStatus;
  /** 0–100 */
  progress: number;
  /** 进度说明（“正在抽取画面帧… 45%”）或结果说明（“已取消抽帧。”） */
  message: string;
  /** 进行中的抽帧任务 id（cancel_render 用） */
  taskId: string | null;
  /** status 为 failed 时的中文错误信息 */
  error: string;
}

/** 抽帧任务状态（FrameStage：extracting → 进度卡片 + 取消；failed → 错误 + “重新抽帧”）。 */
export const frameExtraction = ref<FrameExtractionState>(idleExtraction());

/** 当前帧（源顺序帧号）。 */
export const currentFrame = ref(0);
/** 所选区间（源顺序帧号，start ≤ end；在显示顺序上同样连续）。 */
export const selection = ref<{ start: number; end: number }>({ start: 0, end: 0 });
/** Shift 扩展选区的锚点（源顺序帧号）。 */
export const selectionAnchor = ref(0);

/** 胶片条槽位（显示顺序）。 */
export interface FilmSlot {
  /** 在胶片条中的显示下标（0 起）。 */
  slotIndex: number;
  /** 指向的源顺序帧号（0..frameCount-1）。 */
  sourceFrame: number;
  /** 在源顺序序列中的下标（0 起）。 */
  sourcePos: number;
}

/** 当前激活的胶片条槽位下标（显示顺序，0 起）。 */
export const activeSlotIndex = ref(0);
/** 胶片条 Shift 扩展选区锚点（显示顺序下标）。 */
export const selectionAnchorSlot = ref(0);
/** 当前选中的胶片条槽位下标列表（显示顺序，升序去重，支持不连续多选）。 */
export const selectedSlots = ref<number[]>([0]);
/** 帧剪贴板（按显示顺序存储已复制的源顺序帧号）。 */
export const frameClipboard = ref<number[]>([]);

interface SequenceUndoEntry {
  edits: FrameEditsBySource;
  activeSlot: number;
  selected: number[];
}

const MAX_SEQUENCE_UNDO = 30;
const sequenceUndoStack = ref<SequenceUndoEntry[]>([]);

/** 逐帧编辑（源时间毫秒为键，草稿持久化），修改请用下方的选区编辑方法。 */
export const frameEditsBySource = ref<FrameEditsBySource>(emptyFrameEdits());

/** 逐帧播放中。 */
export const isFramePlaying = ref(false);
/** 循环播放（FrameTransport 的 Repeat 开关，默认开启）。 */
export const frameLoop = ref(true);

export interface ExactPreviewState {
  /** 渲染的源顺序帧号 */
  frame: number;
  /** PNG data URL（loading 时为空） */
  dataUrl: string;
  loading: boolean;
  /** 失败时的中文错误信息 */
  error: string;
}

/** 精确渲染结果；null = 未显示。切帧或任何会改变导出计划的编辑后自动退出。 */
export const exactPreview = ref<ExactPreviewState | null>(null);

/** 逐帧舞台自己的 SVG 锐化滤镜 id（剪辑舞台的 studio-sharpen-filter 必须全局唯一）。 */
export const FRAME_SHARPEN_FILTER_ID = "frame-sharpen-filter";

/* ---------- 帧集基准参数 ---------- */

interface ExtractionParams {
  inputPath: string;
  startSecs: number;
  endSecs: number;
  fps: number;
  /** 视频预设键（"none" 表示无） */
  videoFilter: string;
  crop: CropArea | null;
  outputWidth: number;
  sourceWidth: number;
  sourceHeight: number;
}

interface FrameSetMeta {
  /** 抽帧时的完整基准参数键（frameSetParamsKey） */
  paramsKey: string;
  /** 只含决定帧号的参数（输入、起止、帧率、速度类型），与 Rust 帧集签名的输入一致 */
  numberingKey: string;
  params: ExtractionParams;
}

const frameSetMeta = shallowRef<FrameSetMeta | null>(null);

function currentExtractionParams(): ExtractionParams {
  return {
    inputPath: inputPath.value,
    startSecs: Number(startSecs.value),
    endSecs: Number(endSecs.value),
    fps: Number(fps.value),
    videoFilter: currentVideoFilter.value,
    crop: useCrop.value ? { x: crop.x, y: crop.y, width: crop.width, height: crop.height } : null,
    outputWidth: Number(outputWidth.value),
    sourceWidth: media.value?.width ?? 0,
    sourceHeight: media.value?.height ?? 0,
  };
}

function numberingKeyOf(params: ExtractionParams): string {
  return JSON.stringify([
    params.inputPath,
    roundHalfAwayFromZero(params.startSecs * 1000),
    roundHalfAwayFromZero(params.endSecs * 1000),
    params.fps,
    speedClass(params.videoFilter),
  ]);
}

function paramsKeyOf(params: ExtractionParams): string {
  return JSON.stringify([
    numberingKeyOf(params),
    params.crop ? [params.crop.x, params.crop.y, params.crop.width, params.crop.height] : null,
    params.outputWidth,
    colourPresetKey(params.videoFilter),
  ]);
}

/**
 * 当前基准参数键：输入、起止（毫秒）、帧率、速度类型、裁切、输出宽度、颜色预设。与帧集抽取时的键不同即为过期
 * （倒放与格式不在键内：倒放只改变显示顺序，格式不影响帧号）。
 */
export const frameSetParamsKey = computed(() => paramsKeyOf(currentExtractionParams()));
const frameNumberingKey = computed(() => numberingKeyOf(currentExtractionParams()));

/** 帧集按当前全部基准参数抽取（逐帧模式可直接复用）。 */
export const isFrameSetFresh = computed(
  () => Boolean(frameSet.value && frameSetMeta.value && frameSetMeta.value.paramsKey === frameSetParamsKey.value),
);

const isFrameSetNumberingFresh = computed(
  () =>
    Boolean(frameSet.value && frameSetMeta.value && frameSetMeta.value.numberingKey === frameNumberingKey.value),
);

/**
 * 导出可用的帧集基准（帧数 + 签名 + 时间基准）：只要求决定帧号的参数未变（裁切/宽度/颜色预设只改变画面）。
 * 为 null 时导出前需要 ensureFreshFrameSet()。
 */
export const exportFrameBasis = computed<FrameSetBasis | null>(() => {
  const set = frameSet.value;
  if (!set || !isFrameSetNumberingFresh.value) return null;
  return {
    startSecs: set.startSecs,
    sampleFps: set.sampleFps,
    frameCount: set.frameCount,
    signature: set.signature,
  };
});

/* ==========================================================================
 * 派生
 * ======================================================================== */

/** 当前帧集帧数 N（没有帧集时为 0）。 */
export const frameCount = computed(() => frameSet.value?.frameCount ?? 0);

/** 倒放预设：胶片条与“第 i 帧”按输出顺序反向。 */
export const isFrameReversed = computed(() => isReversePreset(currentVideoFilter.value));

/**
 * 帧号 ↔ 源时间换算的时间基准：逐帧模式（或帧号仍有效的帧集）用帧集本身；否则按当前参数推算
 * （exact = false，帧数为预计值，只用于剪辑模式中的范围提示）。
 */
export const frameTiming = computed<FrameTiming & { exact: boolean }>(() => {
  const set = frameSet.value;
  if (set && (isFrameSetNumberingFresh.value || frameMode.value === "frames")) {
    return {
      startSecs: set.startSecs,
      sampleFps: set.sampleFps,
      frameCount: set.frameCount,
      exact: isFrameSetNumberingFresh.value,
    };
  }
  const sfps = sampleFps(Number(fps.value), currentVideoFilter.value);
  return {
    startSecs: Number(startSecs.value),
    sampleFps: sfps,
    frameCount: estimateFrameCount(Number(startSecs.value), Number(endSecs.value), sfps),
    exact: false,
  };
});

/** 胶片条顺序：按显示顺序排列的源顺序帧号。 */
export const frameDisplayOrder = computed(() => displayOrder(frameCount.value, isFrameReversed.value));

/** 源顺序帧号 → 显示序号（1 起）。 */
export function frameDisplayNumber(k: number): number {
  return displayIndex(k, frameCount.value, isFrameReversed.value) + 1;
}

/** 显示序号（1 起）→ 源顺序帧号（钳制到帧集内）。 */
export function frameForDisplayNumber(displayNumber: number): number {
  const n = frameCount.value;
  return displayIndex(clampFrameIndex(displayNumber - 1, n), n, isFrameReversed.value);
}

/** 每帧图片的 asset URL（按源顺序帧号索引），用于 <img :src>。 */
export const frameImageUrls = computed(() => frameSet.value?.frames.map((frame) => getVideoAssetUrl(frame.path)) ?? []);

/** 帧 k 的源时间（毫秒）。 */
export function frameSourceMs(k: number): number {
  const set = frameSet.value;
  const fromSet = set?.frames[k]?.sourceMs;
  if (fromSet !== undefined) return fromSet;
  const timing = frameTiming.value;
  return sourceMsForFrame(timing.startSecs, k, timing.sampleFps);
}

/** 当前帧的源时间（毫秒），FrameTransport 用 formatFrameTime 显示为“0:01.30”。 */
export const currentFrameSourceMs = computed(() => frameSourceMs(currentFrame.value));

/** 输出中每帧的时长（毫秒），slow05x 为 2000 / fps。 */
export const frameStepMs = computed(() => frameDurationMs(Number(fps.value), currentVideoFilter.value));

/** 逐帧编辑在当前时间基准上的解析结果（冲突规则见 frameMath.resolveAnchors）。 */
export const resolvedFrameEdits = computed<ResolvedFrameEdits>(() =>
  resolveFrameEdits(frameEditsBySource.value, frameTiming.value),
);

/** 胶片条自定义帧序列（源顺序帧号）；null 表示未编辑顺序、沿用原始 0..N-1。 */
export const resolvedFrameSequence = computed<number[] | null>(() =>
  resolveFrameSequence(frameEditsBySource.value, frameTiming.value),
);

/** 是否处于胶片条自定义帧序列模式（发生过删除、复制粘贴或重排）。 */
export const hasCustomSequence = computed(() => resolvedFrameSequence.value !== null);

/** 胶片条显示的全部槽位（按显示顺序排列：倒放时反向）。 */
export const visibleSlots = computed<FilmSlot[]>(() => {
  const seq = resolvedFrameSequence.value;
  if (seq && seq.length > 0) {
    const rev = isFrameReversed.value;
    const len = seq.length;
    const slots: FilmSlot[] = [];
    for (let i = 0; i < len; i += 1) {
      const sourcePos = rev ? len - 1 - i : i;
      slots.push({ slotIndex: i, sourceFrame: seq[sourcePos], sourcePos });
    }
    return slots;
  }
  return frameDisplayOrder.value.map((sourceFrame, slotIndex) => ({
    slotIndex,
    sourceFrame,
    sourcePos: sourceFrame,
  }));
});

/** 胶片条当前显示的槽位总数。 */
export const stripSlotCount = computed(() => visibleSlots.value.length);
/** 当前已选中的胶片条槽位数。 */
export const selectedSlotCount = computed(() => selectedSlots.value.length);
/** 帧剪贴板中的帧数。 */
export const frameClipboardCount = computed(() => frameClipboard.value.length);
/** 是否有可撤销的胶片序列编辑步数。 */
export const canUndoSequence = computed(() => sequenceUndoStack.value.length > 0);

const timingStats = computed(() => {
  const seq = resolvedFrameSequence.value;
  if (seq && seq.length > 0) {
    const resolved = resolvedFrameEdits.value;
    let outputFrames = 0;
    for (const k of seq) {
      outputFrames += Math.max(1, resolved.holds.get(k)?.repeat ?? 1);
    }
    return { keptFrames: seq.length, outputFrames };
  }
  return timingSummary(frameTiming.value.frameCount, resolvedFrameEdits.value);
});

/** 存在任何逐帧编辑（含超出当前范围、暂不生效的编辑）。 */
export const hasFrameEdits = computed(() => !isFrameEditsEmpty(frameEditsBySource.value));

/** 保留帧数（帧数 − 生效的跳过帧数；自定义帧序列时等于序列槽位数）。 */
export const keptFrameCount = computed(() => timingStats.value.keptFrames);

/** 输出帧数 = 保留帧数 + Σ(定格 − 1)。 */
export const outputFrameCount = computed(() => timingStats.value.outputFrames);

/** 输出时长（毫秒）。 */
export const outputDurationMs = computed(() => outputFrameCount.value * frameStepMs.value);

/** 存在生效的跳过、定格或自定义帧序列（MP4 原声提示用）。 */
export const hasTimingEdits = computed(() => {
  if (hasCustomSequence.value) return true;
  const maps = timingMaps(resolvedFrameEdits.value);
  return maps.skipped.size > 0 || maps.holds.size > 0;
});

/** 有画质/特效/跳过/定格修改的帧数（“已修改 K 帧”徽标；逐帧文字不计入）。 */
export const editedFrameCount = computed(() => {
  const resolved = resolvedFrameEdits.value;
  const edited = new Set<number>([...resolved.overrides.keys(), ...resolved.skipped.keys()]);
  for (const frame of resolved.holds.keys()) {
    if (effectiveHoldRepeat(resolved, frame) >= MIN_HOLD_REPEAT) edited.add(frame);
  }
  return edited.size;
});

/** 源时间超出当前截取范围、暂停生效的逐帧编辑数（按源时间去重）。 */
export const outOfRangeEditCount = computed(() => resolvedFrameEdits.value.outOfRangeCount);

/**
 * 只用于显示的范围换算：帧号有效时按真实帧数；只有预计值时真实帧数可能多 1 帧，按 N + 1 换算，
 * 避免落在真实末帧上的图层被误报为“导出时忽略”（导出前会校准并包含它）。
 */
function displaySpanRange(span: FrameSpan, timing: FrameTiming & { exact: boolean }): { start: number; end: number } | null {
  const count = timing.exact ? timing.frameCount : timing.frameCount + 1;
  return spanToRange(span, timing.startSecs, timing.sampleFps, count);
}

/** 显示范围与当前片段没有交集、导出时被剔除的文字图层数。 */
export const outOfRangeTextLayerCount = computed(() => {
  const timing = frameTiming.value;
  return textLayers.value.filter((layer) => layer.frameSpan && displaySpanRange(layer.frameSpan, timing) === null)
    .length;
});

/** 带胶片条槽位下标的播放步。 */
export interface StripPlaybackStep extends PlaybackStep {
  slotIndex: number;
}

/** 输出顺序的播放序列（自定义序列按胶片条顺序播放；否则按跳帧/定格/倒放生成）。 */
export const playbackSequence = computed<StripPlaybackStep[]>(() => {
  const slots = visibleSlots.value;
  const stepMs = frameStepMs.value;
  if (hasCustomSequence.value) {
    const resolved = resolvedFrameEdits.value;
    const steps: StripPlaybackStep[] = [];
    for (const slot of slots) {
      const repeat = Math.max(1, resolved.holds.get(slot.sourceFrame)?.repeat ?? 1);
      for (let r = 0; r < repeat; r += 1) {
        steps.push({ frame: slot.sourceFrame, slotIndex: slot.slotIndex, durationMs: stepMs });
      }
    }
    return steps;
  }
  const maps = timingMaps(resolvedFrameEdits.value);
  const reverse = isFrameReversed.value;
  const n = frameCount.value;
  return buildPlaybackSequence(n, {
    skipped: maps.skipped,
    holds: maps.holds,
    reverse,
    frameDurationMs: stepMs,
  }).map((step) => ({
    ...step,
    slotIndex: displayIndex(step.frame, n, reverse),
  }));
});

/**
 * 当前片段可能覆盖的源时间窗口（毫秒）。没有帧号有效的帧集时只能按预计值判断：真实帧数可能比预计多 1 帧、
 * 锚点按整毫秒取整，所以前后各留 1.5 帧余量（宁可多校准一次，也不漏掉落在边界帧上的修改）。
 */
function clipSourceWindowMs(): { lo: number; hi: number } {
  const sfps = sampleFps(Number(fps.value), currentVideoFilter.value);
  const margin = sfps > 0 ? 1500 / sfps : 0;
  return { lo: Number(startSecs.value) * 1000 - margin, hi: Number(endSecs.value) * 1000 + margin };
}

/** 存在作用于当前片段的逐帧修改（跳过 / 定格 / 特效 / 单独画质 / 自定义序列）；超出范围、暂停生效的修改不算。 */
const hasApplicableFrameEdits = computed(() => {
  if (exportFrameBasis.value) {
    const resolved = resolvedFrameEdits.value;
    return (
      hasCustomSequence.value ||
      resolved.overrides.size > 0 ||
      resolved.skipped.size > 0 ||
      resolved.holds.size > 0
    );
  }
  const { lo, hi } = clipSourceWindowMs();
  const edits = frameEditsBySource.value;
  if (edits.sequence && edits.sequence.some((ms) => ms >= lo && ms <= hi)) return true;
  return [edits.overrides, edits.skipped, edits.holds].some((record) =>
    Object.keys(record).some((key) => {
      const ms = Number(key);
      return ms >= lo && ms <= hi;
    }),
  );
});

/** 存在会参与导出、且显示范围与当前片段有交集的逐帧文字图层。 */
const hasApplicableRangedText = computed(() => {
  if (!useText.value) return false;
  const basis = exportFrameBasis.value;
  const { lo, hi } = clipSourceWindowMs();
  return textLayers.value.some((layer) => {
    if (!layer.visible || layer.text.trim().length === 0 || !layer.frameSpan) return false;
    if (basis) return spanToRange(layer.frameSpan, basis.startSecs, basis.sampleFps, basis.frameCount) !== null;
    const span = normalizeSpan(layer.frameSpan);
    return span.endMs >= lo && span.startMs <= hi;
  });
});

/**
 * 导出 / 加入队列前必须有帧号有效的帧集：有作用于当前片段的逐帧修改或逐帧文字（FR-16：超出范围的修改暂停生效，
 * 不触发校准，也不受 600 帧上限限制）。为 false 时导出计划不含 frameEdits，逐帧文字图层被剔除。
 */
export const needsFrameSetForExport = computed(() => hasApplicableFrameEdits.value || hasApplicableRangedText.value);

/** 逐帧模式锁定截取范围、帧率、裁切、输出宽度/尺寸预设与视频预设（design §2.1）。 */
export const isFrameModeLocked = computed(() => frameMode.value === "frames");

/** 锁定控件的统一 tooltip 文案（画布 / 导出 / 时间轴 / 舞台工具栏共用）。 */
export const FRAME_LOCK_HINT = "逐帧模式中锁定，返回剪辑模式修改";

/** 有可浏览的帧集：已抽帧且不在抽帧中 / 失败状态（胶片条与播控共用）。 */
export const hasBrowsableFrames = computed(() => {
  const status = frameExtraction.value.status;
  return Boolean(frameSet.value) && frameCount.value > 0 && status !== "extracting" && status !== "failed";
});

export interface FrameModeAvailability {
  available: boolean;
  /** 不可用时的 tooltip 文案 */
  reason: string;
  /** 按当前参数预计的帧数 */
  estimatedFrames: number;
}

/** “逐帧”分段按钮是否可用及原因（design §2.1）。 */
export const frameModeAvailability = computed<FrameModeAvailability>(() => {
  const estimatedFrames = estimateFrameCount(
    Number(startSecs.value),
    Number(endSecs.value),
    sampleFps(Number(fps.value), currentVideoFilter.value),
  );
  if (!isDesktop.value) {
    return { available: false, reason: "需要桌面端", estimatedFrames };
  }
  if (!media.value || !inputPath.value) {
    return { available: false, reason: "先导入文件", estimatedFrames };
  }
  if (estimatedFrames > MAX_FRAME_COUNT) {
    return {
      available: false,
      reason: `预计 ${estimatedFrames} 帧，超过 ${MAX_FRAME_COUNT} 帧上限：请缩短截取范围或降低帧率`,
      estimatedFrames,
    };
  }
  return { available: true, reason: "", estimatedFrames };
});

/** 逐帧舞台几何：输出画面尺寸与输出像素 ↔ 源像素换算（frameMath.outputToSourcePoint）。 */
export const frameStageGeometry = computed<(FrameGeometry & { outputWidth: number; outputHeight: number }) | null>(
  () => {
    const set = frameSet.value;
    const meta = frameSetMeta.value;
    if (!set || !meta) return null;
    return {
      ...frameGeometry(set.width, meta.params.crop, meta.params.sourceWidth),
      outputWidth: set.width,
      outputHeight: set.height,
    };
  },
);

/* ---------- 每帧的效果与标记 ---------- */

export interface FrameBadges {
  /** 有逐帧文字（带显示范围的图层）覆盖该帧 */
  text: boolean;
  /** 单独调整画质 */
  adjust: boolean;
  /** 单帧特效 */
  effect: FrameEffect | null;
  /** 导出时跳过 */
  skipped: boolean;
  /** 生效的定格倍数（1 = 不定格） */
  hold: number;
}

const NO_BADGES: FrameBadges = { text: false, adjust: false, effect: null, skipped: false, hold: 1 };

/** 按源顺序帧号索引的标记表（胶片条一次计算）。 */
export const frameBadgeList = computed<FrameBadges[]>(() => {
  const n = frameCount.value;
  const timing = frameTiming.value;
  const resolved = resolvedFrameEdits.value;
  const textRanges = useText.value
    ? textLayers.value
        .filter((layer) => layer.visible && layer.text.trim().length > 0 && layer.frameSpan)
        .map((layer) => spanToRange(layer.frameSpan!, timing.startSecs, timing.sampleFps, timing.frameCount))
        .filter((range): range is { start: number; end: number } => range !== null)
    : [];
  const list: FrameBadges[] = [];
  for (let k = 0; k < n; k += 1) {
    const edit = resolved.overrides.get(k)?.edit;
    list.push({
      text: textRanges.some((range) => k >= range.start && k <= range.end),
      adjust: Boolean(edit?.adjustments),
      effect: edit?.effect ?? null,
      skipped: resolved.skipped.has(k),
      hold: effectiveHoldRepeat(resolved, k),
    });
  }
  return list;
});

/** 帧 k 的编辑标记（文字 / 画质 / 特效 / 跳过 / 定格）。 */
export function frameBadges(k: number): FrameBadges {
  return frameBadgeList.value[k] ?? NO_BADGES;
}

function globalAdjustments(): Required<ImageAdjustments> {
  return sanitizeAdjustments({ ...imageAdjustments }) ?? { ...imageAdjustments };
}

/** 帧 k 实际使用的画质：有单独画质时用覆盖值，否则用全局画质（副本）。 */
export function effectiveAdjustments(k: number): Required<ImageAdjustments> {
  const override = resolvedFrameEdits.value.overrides.get(k)?.edit.adjustments;
  return override ? { ...override } : globalAdjustments();
}

/** 帧 k 的单帧特效（无为 null）。 */
export function frameEffect(k: number): FrameEffect | null {
  return resolvedFrameEdits.value.overrides.get(k)?.edit.effect ?? null;
}

/**
 * 帧 k 的 CSS 近似（画质 + 单帧特效；颜色预设已烘焙在抽出的帧里）。锐化引用 sharpenFilterId 指向的 SVG 滤镜，
 * 其 kernelMatrix 用 sharpenKernelMatrixFor(effectiveAdjustments(k).sharpen)；暗角由 effectiveAdjustments(k).vignette
 * 决定的叠加层表现。
 */
export function frameCssFilter(k: number, sharpenFilterId: string = FRAME_SHARPEN_FILTER_ID): string {
  return joinCssFilters(
    cssFilterForAdjustments(effectiveAdjustments(k), sharpenFilterId),
    cssFilterForEffect(frameEffect(k)),
  );
}

/* ---------- 文字图层与帧 ---------- */

/** 图层的显示范围是否覆盖帧 k（不看显隐开关；没有 frameSpan = 全部帧）。 */
export function isLayerOnFrame(layer: CanvasTextLayer, k: number): boolean {
  return spanCoversFrame(layer.frameSpan, k, frameTiming.value);
}

/** 逐帧舞台在帧 k 上绘制的文字图层（与导出一致：文字开启、图层可见、内容非空、范围覆盖 k）。 */
export function layersVisibleOnFrame(k: number): CanvasTextLayer[] {
  if (!useText.value) return [];
  return textLayers.value.filter((layer) => layer.visible && layer.text.trim().length > 0 && isLayerOnFrame(layer, k));
}

/** 剪辑模式画布：图层在当前播放头（playheadMs）是否显示。 */
export function isLayerVisibleAtPlayhead(layer: CanvasTextLayer): boolean {
  const sourceFrameMs = 1000 / sampleFps(Number(fps.value) || 1, currentVideoFilter.value);
  return isLayerVisibleAt(layer, playheadMs.value, sourceFrameMs);
}

/** 图层显示范围的显示序号（1 起，from ≤ to）；全部帧或与当前片段没有交集时为 null（徽标“9–11”）。 */
export function layerFrameNumbers(layer: CanvasTextLayer): { from: number; to: number } | null {
  if (!layer.frameSpan) return null;
  const timing = frameTiming.value;
  const range = displaySpanRange(layer.frameSpan, timing);
  if (!range || timing.frameCount < 1) return null;
  const n = timing.frameCount;
  const a = displayIndex(clampFrameIndex(range.start, n), n, isFrameReversed.value) + 1;
  const b = displayIndex(clampFrameIndex(range.end, n), n, isFrameReversed.value) + 1;
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

/** 用显示序号（1 起）设置图层显示范围：起止颠倒时交换，超出帧数时钳制。 */
export function setLayerFrameNumbers(layerId: string, from: number, to: number): void {
  const timing = frameTiming.value;
  const n = timing.frameCount;
  if (n < 1) return;
  const a = displayIndex(clampFrameIndex(from - 1, n), n, isFrameReversed.value);
  const b = displayIndex(clampFrameIndex(to - 1, n), n, isFrameReversed.value);
  setLayerFrameSpan(
    layerId,
    rangeToSpan({ start: Math.min(a, b), end: Math.max(a, b) }, timing.startSecs, timing.sampleFps),
  );
  dismissExactPreview();
}

/** “使用当前选择”：图层显示范围 = 当前选区。 */
export function setLayerFrameSpanToSelection(layerId: string): void {
  if (!frameSet.value || !hasBrowsableFrames.value) return;
  const timing = frameTiming.value;
  setLayerFrameSpan(layerId, rangeToSpan(selection.value, timing.startSecs, timing.sampleFps));
  dismissExactPreview();
}

/** “全部帧”：清除图层显示范围。 */
export function setLayerAllFrames(layerId: string): void {
  setLayerFrameSpan(layerId, null);
  dismissExactPreview();
}

function outputCentreInSource(): { x: number; y: number } {
  const params = frameSetMeta.value?.params ?? currentExtractionParams();
  if (params.crop) {
    return { x: params.crop.x + params.crop.width / 2, y: params.crop.y + params.crop.height / 2 };
  }
  return { x: (params.sourceWidth || 480) / 2, y: (params.sourceHeight || 270) / 2 };
}

/**
 * “为所选帧添加文字”：新图层显示范围 = 当前选区，放在输出画面中央并设为当前图层（不切换检查器 Tab）。
 * 达到 16 个图层时提示并返回 null，否则返回新图层 id。
 */
export function addTextForSelection(): string | null {
  if (!frameSet.value || !hasBrowsableFrames.value) return null;
  if (textLayers.value.length >= MAX_TEXT_LAYERS) {
    showToast(`文字图层最多 ${MAX_TEXT_LAYERS} 个`, "error");
    return null;
  }
  const timing = frameTiming.value;
  const id = addTextLayerForFrames(
    rangeToSpan(selection.value, timing.startSecs, timing.sampleFps),
    outputCentreInSource(),
  );
  dismissExactPreview();
  return id;
}

/* ---------- 选区信息（FrameInspector） ---------- */

export type TriState = "on" | "off" | "mixed";

export interface FrameSelectionInfo {
  /** 源顺序帧号区间 */
  start: number;
  end: number;
  count: number;
  /** 显示序号（1 起，from ≤ to） */
  fromNumber: number;
  toNumber: number;
  /** “第 9–11 帧（3 帧）” / “第 9 帧” */
  label: string;
  /** 源时间范围（毫秒） */
  startMs: number;
  endMs: number;
  /** “0:00.90 – 0:01.10”（单帧时只有一个时间） */
  timeLabel: string;
  /** 导出时跳过 */
  skip: TriState;
  /** 定格倍数（只看未跳过的帧；1 = 不定格） */
  hold: number | "mixed";
  /** 所选帧全部被跳过：定格下拉禁用 */
  holdDisabled: boolean;
  /** 单帧特效 */
  effect: FrameEffectChoice | "mixed";
  /** 单独调整画质（off = 跟随全局） */
  override: TriState;
  /** 滑块显示的画质值：当前帧（在选区内时）或选区内第一个有覆盖的帧，否则为全局值 */
  adjustments: Required<ImageAdjustments>;
  /** 所选帧实际画质取值不同的参数 */
  adjustmentsMixed: AdjustmentKey[];
  /** 选区内有任何逐帧编辑（“清除所选修改”可用） */
  hasEdits: boolean;
}

function triState(onCount: number, total: number): TriState {
  if (onCount === 0) return "off";
  return onCount === total ? "on" : "mixed";
}

/** 所选帧的信息与取值（多帧取值不同时为 mixed）；没有帧集时为 null。 */
export const selectionInfo = computed<FrameSelectionInfo | null>(() => {
  const n = frameCount.value;
  // 抽帧中 / 失败 / 帧文件丢失时旧帧集不可见，不能再编辑它（检查器显示对应的空状态）
  if (n < 1 || !hasBrowsableFrames.value) return null;
  const slots = visibleSlots.value;
  const chosenSlots = selectedSlots.value.filter((idx) => idx >= 0 && idx < slots.length);
  const uniqueSourceFrames =
    chosenSlots.length > 0
      ? Array.from(new Set(chosenSlots.map((idx) => slots[idx].sourceFrame))).sort((a, b) => a - b)
      : (() => {
          const s = clampFrameIndex(selection.value.start, n);
          const e = clampFrameIndex(selection.value.end, n);
          const list: number[] = [];
          for (let k = Math.min(s, e); k <= Math.max(s, e); k += 1) list.push(k);
          return list;
        })();
  const start = uniqueSourceFrames[0] ?? 0;
  const end = uniqueSourceFrames[uniqueSourceFrames.length - 1] ?? start;
  const resolved = resolvedFrameEdits.value;
  const reverse = isFrameReversed.value;
  const global = globalAdjustments();

  let skipped = 0;
  let overridden = 0;
  let edited = false;
  const holds = new Set<number>();
  const effects = new Set<FrameEffectChoice>();
  let lead: Required<ImageAdjustments> | null = null;
  const values: Required<ImageAdjustments>[] = [];
  for (const k of uniqueSourceFrames) {
    const edit = resolved.overrides.get(k)?.edit;
    const isSkipped = !hasCustomSequence.value && resolved.skipped.has(k);
    if (isSkipped) skipped += 1;
    else holds.add(effectiveHoldRepeat(resolved, k));
    if (edit?.adjustments) {
      overridden += 1;
      if (!lead || k === currentFrame.value) lead = edit.adjustments;
    }
    effects.add(edit?.effect ?? "none");
    values.push(edit?.adjustments ?? global);
    if (edit || isSkipped || resolved.holds.has(k)) edited = true;
  }
  const slotCount = chosenSlots.length > 0 ? chosenSlots.length : uniqueSourceFrames.length;
  const isContiguousSlots =
    chosenSlots.length <= 1 || chosenSlots[chosenSlots.length - 1] - chosenSlots[0] + 1 === chosenSlots.length;
  const fromNumber = chosenSlots.length > 0 ? chosenSlots[0] + 1 : Math.min(displayIndex(start, n, reverse) + 1, displayIndex(end, n, reverse) + 1);
  const toNumber =
    chosenSlots.length > 0
      ? chosenSlots[chosenSlots.length - 1] + 1
      : Math.max(displayIndex(start, n, reverse) + 1, displayIndex(end, n, reverse) + 1);
  const label = isContiguousSlots
    ? formatFrameRangeLabel(fromNumber, toNumber)
    : `已选 ${slotCount} 帧（跳选）`;
  const startMs = frameSourceMs(start);
  const endMs = frameSourceMs(end);
  const adjustmentsMixed = ADJUSTMENT_KEYS.filter((key) => values.some((value) => value[key] !== values[0][key]));
  return {
    start,
    end,
    count: slotCount,
    fromNumber,
    toNumber,
    label,
    startMs,
    endMs,
    timeLabel: start === end ? formatFrameTime(startMs) : `${formatFrameTime(startMs)} – ${formatFrameTime(endMs)}`,
    skip: triState(skipped, uniqueSourceFrames.length),
    hold: holds.size > 1 ? "mixed" : (holds.values().next().value ?? 1),
    holdDisabled: skipped === uniqueSourceFrames.length,
    effect: effects.size > 1 ? "mixed" : (effects.values().next().value ?? "none"),
    override: triState(overridden, uniqueSourceFrames.length),
    adjustments: { ...(lead ?? global) },
    adjustmentsMixed,
    hasEdits: edited,
  };
});

/* ==========================================================================
 * 精确渲染的计划来源（workspace.ts 注册）
 * ======================================================================== */

let framePlanBuilder: (() => RenderPlan) | null = null;

/** workspace.ts 在模块加载时注册 buildRenderPlan（本模块层级更低，不能直接导入 workspace）。 */
export function registerFramePlanBuilder(builder: () => RenderPlan): void {
  framePlanBuilder = builder;
}

/* ==========================================================================
 * 模式切换
 * ======================================================================== */

let previousInspectorTab: InspectorTab | null = null;

function restoreInspectorTab(): void {
  const tab = previousInspectorTab;
  previousInspectorTab = null;
  activeInspectorTab.value = tab && tab !== "frames" ? tab : "canvas";
}

/**
 * 进入逐帧模式：停止视频播放，检查器切到“帧”Tab（记住进入前的 Tab）；帧集未过期时直接复用，否则抽帧
 * （进度见 frameExtraction）。不可用时提示 frameModeAvailability.reason。
 */
export async function enterFrameMode(): Promise<void> {
  if (frameMode.value === "frames") return;
  const availability = frameModeAvailability.value;
  if (!availability.available) {
    showToast(availability.reason, "info");
    return;
  }
  ensureFrameWatchers();
  pausePreview();
  previousInspectorTab = activeInspectorTab.value;
  activeInspectorTab.value = "frames";
  frameMode.value = "frames";
  dismissExactPreview();
  if (frameSet.value && isFrameSetFresh.value) {
    clampSelectionToFrameSet();
    frameExtraction.value = { ...idleExtraction(), status: "ready", progress: 100 };
    return;
  }
  await startExtraction();
}

/** 退出逐帧模式：停止逐帧播放、退出精确渲染、取消仅为逐帧模式进行的抽帧，检查器回到进入前的 Tab；帧集保留。 */
export function exitFrameMode(): void {
  if (frameMode.value !== "frames") return;
  pauseFrames();
  dismissExactPreview();
  if (reextractTimer) {
    clearTimeout(reextractTimer);
    reextractTimer = null;
  }
  if (activeJob && !activeJob.forExport) {
    abandonJob(activeJob, "cancelled");
    frameExtraction.value = frameSet.value
      ? { ...idleExtraction(), status: "ready", progress: 100 }
      : { ...idleExtraction(), message: "已取消抽帧。" };
  }
  frameMode.value = "clip";
  restoreInspectorTab();
}

/** UiSegmented [剪辑 | 逐帧] 的写入入口。 */
export function setFrameMode(mode: FrameMode): void {
  if (mode === "frames") void enterFrameMode();
  else exitFrameMode();
}

/* ==========================================================================
 * 抽帧任务
 * ======================================================================== */

type ExtractionOutcome = "ok" | "failed" | "cancelled" | "superseded";

interface ExtractionJob {
  taskId: string;
  paramsKey: string;
  numberingKey: string;
  params: ExtractionParams;
  /** 有导出/加入队列在等待该任务：退出逐帧模式时不取消 */
  forExport: boolean;
  cancelled: ExtractionOutcome | null;
  listeners: Set<(progress: number, message: string) => void>;
  promise: Promise<ExtractionOutcome>;
}

let activeJob: ExtractionJob | null = null;
let frameTaskSeq = 0;

function idleExtraction(): FrameExtractionState {
  return { status: "idle", progress: 0, message: "", taskId: null, error: "" };
}

/** 每次抽帧使用新的 taskId（[A-Za-z0-9_-]{1,64}）：提前到达的取消会在 Rust 保留 10 秒。 */
function newFrameTaskId(): string {
  frameTaskSeq += 1;
  return `frames-${Date.now().toString(36)}-${frameTaskSeq.toString(36)}`;
}

/** 抽帧只需要基础链参数（时间范围、裁切、宽度、帧率、视频预设、格式决定的缩放取整、硬件解码）。 */
function buildExtractionPlan(params: ExtractionParams): RenderPlan {
  return {
    inputPath: params.inputPath,
    outputPath: "",
    format: exportFormat.value,
    hwAccel: hwAccelPolicy.value,
    startSecs: params.startSecs,
    endSecs: params.endSecs,
    crop: params.crop ? { ...params.crop } : null,
    outputWidth: params.outputWidth,
    fps: params.fps,
    quality: currentQuality.value,
    videoFilter: params.videoFilter !== "none" ? params.videoFilter : undefined,
    imageAdjustments: null,
    textOverlay: null,
    textLayers: null,
    imageOverlay: null,
    sourceWidth: params.sourceWidth || undefined,
    sourceHeight: params.sourceHeight || undefined,
  };
}

function releaseQuietly(dir: string): Promise<void> {
  return releaseFrames(dir).catch(() => {});
}

function abandonJob(job: ExtractionJob, reason: ExtractionOutcome): void {
  job.cancelled = reason;
  if (activeJob === job) activeJob = null;
  try {
    // 命令尚未登记该 taskId 时 Rust 返回 TASK_NOT_FOUND，但取消会保留 10 秒，随后到达的抽帧直接取消。
    void cancelRender(job.taskId).catch(() => {});
  } catch {
    // 非桌面端：没有进行中的任务
  }
}

function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

async function runExtraction(job: ExtractionJob): Promise<ExtractionOutcome> {
  let unlisten: (() => void) | null = null;
  try {
    try {
      unlisten = await onFramesProgress((event) => {
        if (event.taskId !== job.taskId || activeJob !== job) return;
        const progress = clampPercent(event.progress);
        const message = `正在抽取画面帧… ${Math.round(progress)}%`;
        frameExtraction.value = { ...frameExtraction.value, progress, message };
        job.listeners.forEach((listener) => listener(progress, message));
      });
    } catch {
      // 没有进度事件也能完成抽帧
    }
    if (job.cancelled) return job.cancelled;
    const result = await extractFrames(buildExtractionPlan(job.params), job.taskId);
    if (job.cancelled || activeJob !== job) {
      // 已被取消或被新的抽帧取代：命令返回后 Rust 不再管理该目录，由前端释放
      void releaseQuietly(result.dir);
      return job.cancelled ?? "superseded";
    }
    adoptFrameSet(result, job);
    frameExtraction.value = {
      status: "ready",
      progress: 100,
      message: `已抽取 ${result.frameCount} 帧。`,
      taskId: null,
      error: "",
    };
    return "ok";
  } catch (error) {
    if (job.cancelled || activeJob !== job) return job.cancelled ?? "superseded";
    const code = error instanceof DesktopCommandError ? error.code : parseCommandError(error).code;
    if (code === "CANCELLED") {
      frameExtraction.value = { ...idleExtraction(), message: "已取消抽帧。" };
      return "cancelled";
    }
    pauseFrames();
    frameExtraction.value = { ...idleExtraction(), status: "failed", error: readableError(error) };
    return "failed";
  } finally {
    unlisten?.();
    if (activeJob === job) activeJob = null;
  }
}

function extract(options: {
  forExport?: boolean;
  onProgress?: (progress: number, message: string) => void;
}): Promise<ExtractionOutcome> {
  const params = currentExtractionParams();
  const paramsKey = paramsKeyOf(params);
  const running = activeJob;
  if (running && !running.cancelled && running.paramsKey === paramsKey) {
    if (options.forExport) running.forExport = true;
    if (options.onProgress) running.listeners.add(options.onProgress);
    return running.promise;
  }
  if (running) abandonJob(running, "superseded");

  const availability = frameModeAvailability.value;
  if (!availability.available) {
    frameExtraction.value = { ...idleExtraction(), status: "failed", error: availability.reason };
    return Promise.resolve("failed");
  }
  const job: ExtractionJob = {
    taskId: newFrameTaskId(),
    paramsKey,
    numberingKey: numberingKeyOf(params),
    params,
    forExport: Boolean(options.forExport),
    cancelled: null,
    listeners: new Set(options.onProgress ? [options.onProgress] : []),
    promise: Promise.resolve<ExtractionOutcome>("failed"),
  };
  activeJob = job;
  // 抽帧中旧帧集不再显示：停止逐帧播放与精确渲染
  pauseFrames();
  dismissExactPreview();
  frameExtraction.value = {
    status: "extracting",
    progress: 0,
    message: "正在抽取画面帧… 0%",
    taskId: job.taskId,
    error: "",
  };
  job.promise = runExtraction(job);
  return job.promise;
}

/**
 * 按当前参数抽帧（“重新抽帧”也调用它）。同一参数的抽帧正在进行时复用；参数不同则取消旧任务。
 * 成功后替换帧集并释放旧目录，当前帧与选区按源时间映射到新帧集。返回是否成功。
 */
export async function startExtraction(): Promise<boolean> {
  return (await extract({})) === "ok";
}

/** “重新抽帧”（抽帧失败或帧文件丢失后）。 */
export function retryFrameExtraction(): Promise<boolean> {
  return startExtraction();
}

/** 取消进行中的抽帧（cancel_render(taskId)）；逐帧模式中没有可用帧集时回到剪辑模式。 */
export function cancelExtraction(): void {
  const job = activeJob;
  if (!job) return;
  abandonJob(job, "cancelled");
  frameExtraction.value = isFrameSetFresh.value
    ? { ...idleExtraction(), status: "ready", progress: 100, message: "已取消抽帧。" }
    : { ...idleExtraction(), message: "已取消抽帧。" };
  if (frameMode.value === "frames" && !isFrameSetFresh.value) exitFrameMode();
}

/**
 * 导出/加入队列前调用：确保帧集的帧号对当前参数有效，必要时重新抽帧（onProgress 报告进度）。
 * 返回 false 表示抽帧失败（frameExtraction.status === "failed"，错误见 frameExtraction.error）或被取消。
 */
export async function ensureFreshFrameSet(
  options: { onProgress?: (progress: number, message: string) => void } = {},
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (exportFrameBasis.value) return true;
    const outcome = await extract({ forExport: true, onProgress: options.onProgress });
    if (outcome === "failed" || outcome === "cancelled") return false;
  }
  return Boolean(exportFrameBasis.value);
}

/** Rust 判定帧集过期（FRAME_EDITS_STALE，如源文件被修改）：下次导出或进入逐帧模式时重新抽帧。 */
export function invalidateFrameSet(): void {
  const meta = frameSetMeta.value;
  if (meta) frameSetMeta.value = { ...meta, paramsKey: "", numberingKey: "" };
}

function adoptFrameSet(result: FrameSetResult, job: ExtractionJob): void {
  const previous = frameSet.value;
  pauseFrames();
  dismissExactPreview();
  const remap = previous
    ? (k: number) =>
        clampFrameIndex(
          frameForSourceMs(
            sourceMsForFrame(previous.startSecs, clampFrameIndex(k, previous.frameCount), previous.sampleFps),
            result.startSecs,
            result.sampleFps,
          ),
          result.frameCount,
        )
    : null;
  const before = { current: currentFrame.value, anchor: selectionAnchor.value, ...selection.value };
  frameSet.value = result;
  frameSetMeta.value = { paramsKey: job.paramsKey, numberingKey: job.numberingKey, params: job.params };
  if (previous && previous.dir !== result.dir) void releaseQuietly(previous.dir);
  if (remap) {
    const a = remap(before.start);
    const b = remap(before.end);
    currentFrame.value = remap(before.current);
    selectionAnchor.value = remap(before.anchor);
    selection.value = { start: Math.min(a, b), end: Math.max(a, b) };
    syncSlotSelectionFromSource();
  } else {
    const first = displayIndex(0, result.frameCount, isFrameReversed.value);
    currentFrame.value = first;
    selectionAnchor.value = first;
    selection.value = { start: first, end: first };
    activeSlotIndex.value = 0;
    selectionAnchorSlot.value = 0;
    selectedSlots.value = result.frameCount > 0 ? [0] : [];
  }
}

function syncSlotSelectionFromSource(): void {
  const slots = visibleSlots.value;
  if (slots.length === 0) {
    activeSlotIndex.value = 0;
    selectionAnchorSlot.value = 0;
    selectedSlots.value = [];
    return;
  }
  const activeIdx = slots.findIndex((s) => s.sourceFrame === currentFrame.value);
  const clampedActive = activeIdx >= 0 ? activeIdx : 0;
  const anchorIdx = slots.findIndex((s) => s.sourceFrame === selectionAnchor.value);
  activeSlotIndex.value = clampedActive;
  selectionAnchorSlot.value = anchorIdx >= 0 ? anchorIdx : clampedActive;
  const matched: number[] = [];
  for (const s of slots) {
    if (s.sourceFrame >= selection.value.start && s.sourceFrame <= selection.value.end) {
      matched.push(s.slotIndex);
    }
  }
  selectedSlots.value = matched.length > 0 ? matched : [clampedActive];
}

function syncSourceSelectionFromSlots(): void {
  const slots = visibleSlots.value;
  if (slots.length === 0) {
    currentFrame.value = 0;
    selectionAnchor.value = 0;
    selection.value = { start: 0, end: 0 };
    return;
  }
  const active = clampFrameIndex(activeSlotIndex.value, slots.length);
  activeSlotIndex.value = active;
  const valid = Array.from(
    new Set(selectedSlots.value.filter((i) => i >= 0 && i < slots.length)),
  ).sort((a, b) => a - b);
  selectedSlots.value = valid.length > 0 ? valid : [active];
  const anchorSlot = clampFrameIndex(selectionAnchorSlot.value, slots.length);
  selectionAnchorSlot.value = anchorSlot;

  const activeSource = slots[active].sourceFrame;
  const anchorSource = slots[anchorSlot].sourceFrame;
  const sources = selectedSlots.value.map((i) => slots[i].sourceFrame);
  currentFrame.value = activeSource;
  selectionAnchor.value = anchorSource;
  selection.value = {
    start: Math.min(...sources),
    end: Math.max(...sources),
  };
}

function clampSelectionToFrameSet(): void {
  const n = frameCount.value;
  const a = clampFrameIndex(selection.value.start, n);
  const b = clampFrameIndex(selection.value.end, n);
  currentFrame.value = clampFrameIndex(currentFrame.value, n);
  selectionAnchor.value = clampFrameIndex(selectionAnchor.value, n);
  selection.value = { start: Math.min(a, b), end: Math.max(a, b) };
  syncSlotSelectionFromSource();
}

/** 释放当前帧集目录（release_frames）并清空帧集。 */
export async function releaseCurrentFrameSet(): Promise<void> {
  const set = frameSet.value;
  pauseFrames();
  dismissExactPreview();
  frameSet.value = null;
  frameSetMeta.value = null;
  if (frameExtraction.value.status !== "extracting") frameExtraction.value = idleExtraction();
  if (set) await releaseQuietly(set.dir);
}

/**
 * 更换视频 / 重置工作区：取消抽帧、退出逐帧模式、释放帧目录、重置选区；clearEdits（默认 true）时清空逐帧编辑。
 * 文字图层的显示范围由调用方处理（textLayers.clearLayerFrameSpans）。
 */
export function resetFrameEditor(options: { clearEdits?: boolean } = {}): void {
  if (activeJob) abandonJob(activeJob, "cancelled");
  if (reextractTimer) {
    clearTimeout(reextractTimer);
    reextractTimer = null;
  }
  pauseFrames();
  dismissExactPreview();
  if (frameMode.value === "frames") {
    frameMode.value = "clip";
    restoreInspectorTab();
  }
  previousInspectorTab = null;
  void releaseCurrentFrameSet();
  frameExtraction.value = idleExtraction();
  currentFrame.value = 0;
  selectionAnchor.value = 0;
  selection.value = { start: 0, end: 0 };
  activeSlotIndex.value = 0;
  selectionAnchorSlot.value = 0;
  selectedSlots.value = [0];
  if (options.clearEdits !== false) {
    frameEditsBySource.value = emptyFrameEdits();
    sequenceUndoStack.value = [];
    frameClipboard.value = [];
  }
}

/** 帧图片加载失败（抽帧目录被外部删除）：舞台显示失败占位与“重新抽帧”。 */
export function reportFrameImageError(): void {
  if (frameExtraction.value.status === "extracting" || frameExtraction.value.status === "failed") return;
  pauseFrames();
  dismissExactPreview();
  frameExtraction.value = {
    ...idleExtraction(),
    status: "failed",
    error: "抽帧文件已丢失（临时目录可能已被清理），请重新抽帧。",
  };
}

/* ==========================================================================
 * 选区与导航
 * ======================================================================== */

/** 点击选择胶片条槽位；extend（Shift）扩展连续区间；toggle（Cmd/Ctrl）跳选或取消单个槽位。 */
export function selectSlot(slotIndex: number, options: { extend?: boolean; toggle?: boolean } = {}): void {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return;
  pauseFrames();
  const target = clampFrameIndex(slotIndex, slots.length);
  if (options.toggle) {
    const set = new Set(selectedSlots.value);
    if (set.has(target)) {
      if (set.size > 1) {
        set.delete(target);
        const remaining = Array.from(set).sort((a, b) => a - b);
        selectedSlots.value = remaining;
        const nextActive = remaining[remaining.length - 1];
        activeSlotIndex.value = nextActive;
        selectionAnchorSlot.value = nextActive;
      }
    } else {
      set.add(target);
      selectedSlots.value = Array.from(set).sort((a, b) => a - b);
      activeSlotIndex.value = target;
      selectionAnchorSlot.value = target;
    }
  } else if (options.extend) {
    const anchor = clampFrameIndex(selectionAnchorSlot.value, slots.length);
    const lo = Math.min(anchor, target);
    const hi = Math.max(anchor, target);
    const range: number[] = [];
    for (let i = lo; i <= hi; i += 1) range.push(i);
    selectedSlots.value = range;
    activeSlotIndex.value = target;
  } else {
    selectedSlots.value = [target];
    activeSlotIndex.value = target;
    selectionAnchorSlot.value = target;
  }
  syncSourceSelectionFromSlots();
}

/** 全选当前胶片条的全部槽位（Cmd/Ctrl + A）。 */
export function selectAllSlots(): void {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return;
  pauseFrames();
  selectedSlots.value = slots.map((s) => s.slotIndex);
  syncSourceSelectionFromSlots();
}

/** 点击选择帧 k（源顺序帧号）；extend（Shift+点击）时从锚点扩展选区。会暂停逐帧播放。 */
export function selectFrame(k: number, options: { extend?: boolean } = {}): void {
  const n = frameCount.value;
  if (n < 1 || !hasBrowsableFrames.value) return;
  const slots = visibleSlots.value;
  const target = clampFrameIndex(k, n);
  const slotIdx = slots.findIndex((s) => s.sourceFrame === target);
  if (slotIdx >= 0) {
    selectSlot(slotIdx, { extend: options.extend });
    return;
  }
  pauseFrames();
  if (options.extend) {
    const anchor = clampFrameIndex(selectionAnchor.value, n);
    selection.value = { start: Math.min(anchor, target), end: Math.max(anchor, target) };
  } else {
    selectionAnchor.value = target;
    selection.value = { start: target, end: target };
  }
  currentFrame.value = target;
  syncSlotSelectionFromSource();
}

/** 按显示顺序移动当前槽位（← = −1，→ = +1）；extend（Shift）时扩展选区。 */
export function stepFrame(delta: number, options: { extend?: boolean } = {}): void {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return;
  const target = clampFrameIndex(activeSlotIndex.value + Math.trunc(delta), slots.length);
  selectSlot(target, options);
}

/** 首帧（显示顺序第 1 帧，Home）。 */
export function goToFirstFrame(options: { extend?: boolean } = {}): void {
  if (visibleSlots.value.length < 1 || !hasBrowsableFrames.value) return;
  selectSlot(0, options);
}

/** 末帧（显示顺序最后一帧，End）。 */
export function goToLastFrame(options: { extend?: boolean } = {}): void {
  const len = visibleSlots.value.length;
  if (len < 1 || !hasBrowsableFrames.value) return;
  selectSlot(len - 1, options);
}

/** 选区收拢到当前槽位。 */
export function collapseSelection(): void {
  const active = clampFrameIndex(activeSlotIndex.value, visibleSlots.value.length);
  selectedSlots.value = visibleSlots.value.length > 0 ? [active] : [];
  selectionAnchorSlot.value = active;
  syncSourceSelectionFromSlots();
}

/** Esc（逐帧模式，弹出层已由控件库处理）：依次退出精确渲染 → 选区收拢到当前帧。返回是否处理了按键。 */
export function handleFrameEscape(): boolean {
  if (frameMode.value !== "frames") return false;
  if (exactPreview.value) {
    dismissExactPreview();
    return true;
  }
  if (selectedSlots.value.length > 1 || selection.value.start !== selection.value.end) {
    collapseSelection();
    return true;
  }
  return false;
}

/* ==========================================================================
 * 胶片条帧序列操作（删除 / 复制 / 粘贴到前·后 / 原地复制 / 拖拽排序 / 撤销 / 重置）
 * ======================================================================== */

function pushSequenceUndo(): void {
  sequenceUndoStack.value = [
    ...sequenceUndoStack.value.slice(-(MAX_SEQUENCE_UNDO - 1)),
    {
      edits: cloneFrameEdits(frameEditsBySource.value),
      activeSlot: activeSlotIndex.value,
      selected: [...selectedSlots.value],
    },
  ];
}

function targetSlotIndices(explicitSlot?: number): number[] {
  const len = visibleSlots.value.length;
  if (len < 1) return [];
  if (explicitSlot !== undefined) {
    const clamped = clampFrameIndex(explicitSlot, len);
    if (!selectedSlots.value.includes(clamped)) return [clamped];
  }
  const valid = selectedSlots.value.filter((i) => i >= 0 && i < len).sort((a, b) => a - b);
  return valid.length > 0 ? valid : [clampFrameIndex(activeSlotIndex.value, len)];
}

function commitDisplaySequence(
  nextDisplayFrames: number[],
  nextActiveSlot: number,
  nextSelectedSlots: number[],
): boolean {
  const timing = editTiming();
  if (!timing) return false;
  if (nextDisplayFrames.length < 1) {
    showToast("至少需要保留 1 帧，不能删除全部帧", "error");
    return false;
  }
  // 校验含定格展开后的总输出帧数不超过上限
  const resolved = resolvedFrameEdits.value;
  let totalOutput = 0;
  for (const k of nextDisplayFrames) {
    totalOutput += Math.max(1, resolved.holds.get(k)?.repeat ?? 1);
  }
  if (totalOutput > MAX_OUTPUT_FRAMES) {
    showToast(`操作后导出总帧数将达到 ${totalOutput}，超过 ${MAX_OUTPUT_FRAMES} 帧上限`, "error");
    return false;
  }
  pauseFrames();
  pushSequenceUndo();

  const sourceOrder = isFrameReversed.value ? [...nextDisplayFrames].reverse() : nextDisplayFrames;
  const nextEdits = cloneFrameEdits(frameEditsBySource.value);
  nextEdits.sequence = sourceOrder.map((k) => sourceMsForFrame(timing.startSecs, k, timing.sampleFps));
  // 删除的帧已从序列移除，清空旧的 skipped 标记避免混淆
  nextEdits.skipped = {};
  commitEdits(nextEdits);

  const clampedActive = clampFrameIndex(nextActiveSlot, nextDisplayFrames.length);
  const clampedSelected = Array.from(
    new Set(nextSelectedSlots.filter((i) => i >= 0 && i < nextDisplayFrames.length)),
  ).sort((a, b) => a - b);
  activeSlotIndex.value = clampedActive;
  selectionAnchorSlot.value = clampedActive;
  selectedSlots.value = clampedSelected.length > 0 ? clampedSelected : [clampedActive];
  syncSourceSelectionFromSlots();
  return true;
}

/** 复制所选帧（或指定单帧）到帧剪贴板（按显示顺序）。 */
export function copySelectedSlots(explicitSlot?: number): number {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return 0;
  const indices = targetSlotIndices(explicitSlot);
  if (indices.length === 0) return 0;
  frameClipboard.value = indices.map((i) => slots[i].sourceFrame);
  showToast(`已复制 ${frameClipboard.value.length} 帧，选择目标位置后可粘贴到前或后`);
  return frameClipboard.value.length;
}

/** 将帧剪贴板内容粘贴到当前帧（或指定槽位）之前或之后。 */
export function pasteClipboardSlots(position: "before" | "after", targetSlot?: number): boolean {
  const slots = visibleSlots.value;
  const clip = frameClipboard.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return false;
  if (clip.length === 0) {
    showToast("剪贴板为空，请先复制要插入的帧", "info");
    return false;
  }
  const anchor = clampFrameIndex(targetSlot ?? activeSlotIndex.value, slots.length);
  const insertAt = position === "before" ? anchor : anchor + 1;
  const next = slots.map((s) => s.sourceFrame);
  next.splice(insertAt, 0, ...clip);
  const pastedSelection = Array.from({ length: clip.length }, (_, offset) => insertAt + offset);
  if (!commitDisplaySequence(next, insertAt, pastedSelection)) return false;
  showToast(`已粘贴 ${clip.length} 帧到第 ${anchor + 1} 帧${position === "before" ? "之前" : "之后"}`);
  return true;
}

/** 原地复制所选帧（或指定槽位）并紧跟在选区之后插入。 */
export function duplicateSelectedSlots(explicitSlot?: number): boolean {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return false;
  const indices = targetSlotIndices(explicitSlot);
  if (indices.length === 0) return false;
  const copied = indices.map((i) => slots[i].sourceFrame);
  const insertAt = indices[indices.length - 1] + 1;
  const next = slots.map((s) => s.sourceFrame);
  next.splice(insertAt, 0, ...copied);
  const duplicatedSelection = Array.from({ length: copied.length }, (_, offset) => insertAt + offset);
  if (!commitDisplaySequence(next, insertAt, duplicatedSelection)) return false;
  showToast(`已原地复制 ${copied.length} 帧`);
  return true;
}

/** 删除所选帧（或指定槽位）；至少保留 1 帧。 */
export function deleteSelectedSlots(explicitSlot?: number): boolean {
  const slots = visibleSlots.value;
  if (slots.length < 1 || !hasBrowsableFrames.value) return false;
  const indices = targetSlotIndices(explicitSlot);
  if (indices.length === 0) return false;
  const removeSet = new Set(indices);
  const next = slots.filter((s) => !removeSet.has(s.slotIndex)).map((s) => s.sourceFrame);
  if (next.length < 1) {
    showToast("至少需要保留 1 帧，不能删除全部帧", "error");
    return false;
  }
  const nextActive = Math.min(indices[0], next.length - 1);
  if (!commitDisplaySequence(next, nextActive, [nextActive])) return false;
  showToast(`已删除 ${indices.length} 帧（可撤销）`);
  return true;
}

/** 将所选帧（或指定槽位）作为一个整体移动到 insertBeforeIndex 位置（用于拖拽排序与移至首/尾）。 */
export function moveSelectedSlotsTo(insertBeforeIndex: number, explicitSlot?: number): boolean {
  const slots = visibleSlots.value;
  if (slots.length < 2 || !hasBrowsableFrames.value) return false;
  const indices = targetSlotIndices(explicitSlot);
  if (indices.length === 0 || indices.length >= slots.length) return false;

  const clampedTarget = Math.max(0, Math.min(slots.length, Math.round(insertBeforeIndex)));
  const movingSet = new Set(indices);
  const movingFrames = indices.map((i) => slots[i].sourceFrame);
  const remaining: number[] = [];
  let adjustedInsert = clampedTarget;
  for (let i = 0; i < slots.length; i += 1) {
    if (movingSet.has(i)) {
      if (i < clampedTarget) adjustedInsert -= 1;
    } else {
      remaining.push(slots[i].sourceFrame);
    }
  }
  const next = [...remaining];
  next.splice(adjustedInsert, 0, ...movingFrames);
  // 若移动后序列未变化，不写入撤销栈
  if (next.every((frame, i) => frame === slots[i].sourceFrame)) return false;

  const movedSelection = Array.from({ length: movingFrames.length }, (_, offset) => adjustedInsert + offset);
  if (!commitDisplaySequence(next, adjustedInsert, movedSelection)) return false;
  return true;
}

/** 撤销上一步胶片条帧序列操作（Cmd/Ctrl + Z）。 */
export function undoSequenceEdit(): boolean {
  const prev = sequenceUndoStack.value[sequenceUndoStack.value.length - 1];
  if (!prev) return false;
  pauseFrames();
  sequenceUndoStack.value = sequenceUndoStack.value.slice(0, -1);
  commitEdits(prev.edits);
  const len = visibleSlots.value.length;
  activeSlotIndex.value = clampFrameIndex(prev.activeSlot, len);
  selectionAnchorSlot.value = activeSlotIndex.value;
  selectedSlots.value = prev.selected.filter((i) => i >= 0 && i < len);
  if (selectedSlots.value.length === 0 && len > 0) selectedSlots.value = [activeSlotIndex.value];
  syncSourceSelectionFromSlots();
  showToast("已撤销上一步帧操作");
  return true;
}

/** 恢复原始帧顺序（清除胶片条删除/复制/排序记录，保留单帧特效与画质，可撤销）。 */
export function resetFrameSequence(): boolean {
  if (!hasCustomSequence.value) return false;
  pauseFrames();
  pushSequenceUndo();
  const nextEdits = cloneFrameEdits(frameEditsBySource.value);
  delete nextEdits.sequence;
  commitEdits(nextEdits);
  activeSlotIndex.value = 0;
  selectionAnchorSlot.value = 0;
  selectedSlots.value = visibleSlots.value.length > 0 ? [0] : [];
  syncSourceSelectionFromSlots();
  showToast("已恢复原始帧顺序");
  return true;
}

/* ==========================================================================
 * 逐帧播放（按输出节奏：跳过、定格、变速、倒放）
 * ======================================================================== */

let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let playbackPosition = 0;
let nextStepAt = 0;

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function schedulePlaybackTick(): void {
  playbackTimer = setTimeout(playbackTick, Math.max(0, nextStepAt - now()));
}

/**
 * 帧 frame 在播放序列中的位置；不在序列中（被跳过）时返回“下一个可播放帧的前一位”，
 * 这样下一步正好播放显示顺序上的后一帧。
 */
function playbackPositionOf(steps: PlaybackStep[], frame: number): number {
  const exact = steps.findIndex((step) => step.frame === frame);
  if (exact >= 0) return exact;
  const n = frameCount.value;
  const reverse = isFrameReversed.value;
  const shown = displayIndex(frame, n, reverse);
  const after = steps.findIndex((step) => displayIndex(step.frame, n, reverse) > shown);
  return after < 0 ? steps.length - 1 : after - 1;
}

/** 播放中当前帧前进：选区随之收拢到当前槽位，暂停后检查器与编辑作用于画面上的帧。 */
function showPlaybackFrame(frame: number, slotIndex?: number): void {
  currentFrame.value = frame;
  selectionAnchor.value = frame;
  if (selection.value.start !== frame || selection.value.end !== frame) selection.value = { start: frame, end: frame };
  const slots = visibleSlots.value;
  if (slots.length > 0) {
    const resolvedSlot =
      slotIndex !== undefined && slotIndex >= 0 && slotIndex < slots.length
        ? slotIndex
        : Math.max(0, slots.findIndex((s) => s.sourceFrame === frame));
    activeSlotIndex.value = resolvedSlot;
    selectionAnchorSlot.value = resolvedSlot;
    if (selectedSlots.value.length !== 1 || selectedSlots.value[0] !== resolvedSlot) {
      selectedSlots.value = [resolvedSlot];
    }
  }
}

function playbackTick(): void {
  playbackTimer = null;
  if (!isFramePlaying.value) return;
  const steps = playbackSequence.value;
  if (!frameSet.value || !hasBrowsableFrames.value || steps.length === 0) {
    pauseFrames();
    return;
  }
  if (
    steps[playbackPosition]?.frame !== currentFrame.value ||
    (hasCustomSequence.value && steps[playbackPosition]?.slotIndex !== activeSlotIndex.value)
  ) {
    // 播放中修改了跳过/定格/帧序列：按当前槽位或当前帧重新对齐
    const bySlot = steps.findIndex((step) => step.slotIndex === activeSlotIndex.value);
    playbackPosition = bySlot >= 0 ? bySlot : playbackPositionOf(steps, currentFrame.value);
  }
  let next = playbackPosition + 1;
  if (next >= steps.length) {
    if (!frameLoop.value) {
      pauseFrames();
      return;
    }
    next = 0;
  }
  playbackPosition = next;
  showPlaybackFrame(steps[next].frame, steps[next].slotIndex);
  // 后台标签页被节流后不补放积压的帧
  nextStepAt = Math.max(nextStepAt, now() - 250) + steps[next].durationMs;
  schedulePlaybackTick();
}

/** 从当前帧开始按输出顺序播放；当前帧是输出末帧时从头播放。所有帧都被跳过时不播放。 */
export function playFrames(): void {
  const steps = playbackSequence.value;
  if (!frameSet.value || !hasBrowsableFrames.value || steps.length === 0) return;
  dismissExactPreview();
  if (playbackTimer) clearTimeout(playbackTimer);
  const current = currentFrame.value;
  const curSlot = activeSlotIndex.value;
  let position: number;
  if (
    hasCustomSequence.value
      ? curSlot === steps[steps.length - 1].slotIndex
      : current === steps[steps.length - 1].frame
  ) {
    // 停在输出末帧：从头播放
    position = 0;
  } else {
    const exact = hasCustomSequence.value
      ? steps.findIndex((step) => step.slotIndex === curSlot)
      : steps.findIndex((step) => step.frame === current);
    // 当前帧被跳过：从显示顺序上的后一帧开始（后面没有可播放帧时从头开始）
    position = exact >= 0 ? exact : (playbackPositionOf(steps, current) + 1) % steps.length;
  }
  playbackPosition = position;
  isFramePlaying.value = true;
  showPlaybackFrame(steps[position].frame, steps[position].slotIndex);
  nextStepAt = now() + steps[position].durationMs;
  schedulePlaybackTick();
}

/** 暂停逐帧播放（停在当前帧）。 */
export function pauseFrames(): void {
  if (playbackTimer) {
    clearTimeout(playbackTimer);
    playbackTimer = null;
  }
  isFramePlaying.value = false;
}

/** 播放 / 暂停（空格）。 */
export function toggleFramePlayback(): void {
  if (isFramePlaying.value) pauseFrames();
  else playFrames();
}

/* ==========================================================================
 * 逐帧编辑（作用于所选每一帧）
 * ======================================================================== */

function selectionFrames(): number[] {
  const slots = visibleSlots.value;
  if (slots.length > 0 && selectedSlots.value.length > 0) {
    const unique = new Set<number>();
    for (const idx of selectedSlots.value) {
      if (idx >= 0 && idx < slots.length) unique.add(slots[idx].sourceFrame);
    }
    if (unique.size > 0) return Array.from(unique).sort((a, b) => a - b);
  }
  const n = frameCount.value;
  if (n < 1) return [];
  const start = clampFrameIndex(selection.value.start, n);
  const end = clampFrameIndex(selection.value.end, n);
  const list: number[] = [];
  for (let k = Math.min(start, end); k <= Math.max(start, end); k += 1) list.push(k);
  return list;
}

/** 编辑使用的时间基准：当前帧集（逐帧模式）。 */
function editTiming(): FrameTiming | null {
  const set = frameSet.value;
  if (!set || !hasBrowsableFrames.value) return null;
  return { startSecs: set.startSecs, sampleFps: set.sampleFps, frameCount: set.frameCount };
}

function commitEdits(next: FrameEditsBySource): void {
  frameEditsBySource.value = next;
  dismissExactPreview();
}

/** 导出时跳过所选帧（true）或取消跳过；会跳过全部帧时提示并返回 false。 */
export function setSelectionSkipped(skipped: boolean): boolean {
  const timing = editTiming();
  if (!timing) return false;
  const next = updateFrameEdits(frameEditsBySource.value, "skipped", selectionFrames(), timing, () =>
    skipped ? true : undefined,
  );
  const summary = timingSummary(timing.frameCount, resolveFrameEdits(next, timing));
  if (skipped && summary.keptFrames < 1) {
    showToast("至少需要保留 1 帧，不能跳过全部帧", "error");
    return false;
  }
  // 取消跳过会让这些帧上暂不生效的定格重新生效：与定格一样检查输出帧数上限
  if (!skipped && summary.outputFrames > MAX_OUTPUT_FRAMES) {
    showToast(
      `取消跳过后导出总帧数将达到 ${summary.outputFrames}，超过 ${MAX_OUTPUT_FRAMES} 帧上限，请先降低这些帧的定格倍数`,
      "error",
    );
    return false;
  }
  commitEdits(next);
  return true;
}

/**
 * 所选未跳过帧的定格倍数（总显示次数，1 = 不定格，上限 60）；输出总帧数会超过 3600 时提示并返回 false。
 * 被跳过的帧不定格（下拉禁用）。
 */
export function setSelectionHold(repeat: number): boolean {
  const timing = editTiming();
  if (!timing) return false;
  const value = clampHoldRepeat(repeat);
  const resolved = resolvedFrameEdits.value;
  const frames = selectionFrames().filter((k) => !resolved.skipped.has(k));
  if (frames.length === 0) return false;
  const next = updateFrameEdits(frameEditsBySource.value, "holds", frames, timing, () =>
    value >= MIN_HOLD_REPEAT ? value : undefined,
  );
  const { outputFrames } = timingSummary(timing.frameCount, resolveFrameEdits(next, timing));
  if (outputFrames > MAX_OUTPUT_FRAMES) {
    showToast(`导出总帧数将达到 ${outputFrames}，超过 ${MAX_OUTPUT_FRAMES} 帧上限，请降低定格倍数`, "error");
    return false;
  }
  commitEdits(next);
  return true;
}

function updateOverrides(update: (current: FrameOverrideEdit | undefined) => FrameOverrideEdit | undefined): void {
  const timing = editTiming();
  if (!timing) return;
  commitEdits(
    updateFrameEdits(frameEditsBySource.value, "overrides", selectionFrames(), timing, (current) => {
      const edit = update(current ? { ...current } : undefined);
      return edit && (edit.adjustments || edit.effect) ? edit : undefined;
    }),
  );
}

/** 所选帧的单帧特效（"none" / null = 无）。 */
export function setSelectionEffect(effect: FrameEffectChoice | null): void {
  updateOverrides((current) => {
    const edit: FrameOverrideEdit = current ?? {};
    if (effect && effect !== "none") edit.effect = effect;
    else delete edit.effect;
    return edit;
  });
}

/** “单独调整画质”开关：开启时以全局画质为初值（已有覆盖的帧保持），关闭 = 跟随全局。 */
export function setSelectionOverrideEnabled(enabled: boolean): void {
  updateOverrides((current) => {
    const edit: FrameOverrideEdit = current ?? {};
    if (enabled) edit.adjustments = edit.adjustments ?? globalAdjustments();
    else delete edit.adjustments;
    return edit;
  });
}

/** 设置所选帧的一项画质（没有覆盖的帧先以全局画质为初值）；值按 Rust 范围取整钳制。 */
export function setSelectionAdjustment<K extends AdjustmentKey>(key: K, value: Required<ImageAdjustments>[K]): void {
  updateOverrides((current) => {
    const edit: FrameOverrideEdit = current ?? {};
    edit.adjustments = sanitizeAdjustments({ ...(edit.adjustments ?? globalAdjustments()), [key]: value });
    return edit;
  });
}

/** 画质预设快捷项：把预设值写入所选每一帧的覆盖。 */
export function applyAdjustmentPresetToSelection(preset: AdjustmentPreset): void {
  updateOverrides((current) => ({ ...(current ?? {}), adjustments: sanitizeAdjustments(preset.values) }));
}

/** “恢复全局”：所选帧的覆盖值恢复为当前全局画质（仍保持单独调整）。 */
export function resetSelectionAdjustmentsToGlobal(): void {
  updateOverrides((current) =>
    current?.adjustments ? { ...current, adjustments: globalAdjustments() } : current,
  );
}

/**
 * 清除逐帧修改（跳过、定格、单帧特效、单独画质）：selection = 所选帧；all = 全部（含超出当前范围的修改）。
 * 文字图层不受影响。
 */
export function clearFrameEdits(scope: "selection" | "all"): void {
  if (scope === "all") {
    commitEdits(emptyFrameEdits());
    return;
  }
  const timing = editTiming();
  if (!timing) return;
  commitEdits(clearFramesEdits(frameEditsBySource.value, selectionFrames(), timing));
}

/** “清除全部逐帧修改”（危险按钮）：二次确认后清除。返回是否已清除。 */
export async function confirmClearAllFrameEdits(): Promise<boolean> {
  if (!hasFrameEdits.value) return false;
  const confirmed = await confirmAction({
    title: "清除全部逐帧修改",
    message:
      "将清除所有帧的跳过、定格、单帧特效与单独画质（包括超出当前截取范围的修改）。文字图层不受影响。此操作无法撤销。",
    confirmLabel: "全部清除",
    danger: true,
  });
  if (confirmed) {
    clearFrameEdits("all");
    showToast("已清除全部逐帧修改");
  }
  return confirmed;
}

/* ==========================================================================
 * RenderPlan / 草稿换算
 * ======================================================================== */

/**
 * 当前逐帧编辑 → RenderPlan.frameEdits：用帧号有效的帧集（exportFrameBasis）换算，丢弃超出范围的编辑；
 * 没有可发送的修改时为 null（force：计划里有带 frameRange 的图层，必须携带帧集信息）。没有有效帧集时为 null。
 */
export function buildFrameEditsForPlan(options: { force?: boolean } = {}): FrameEdits | null {
  const basis = exportFrameBasis.value;
  if (!basis) return null;
  return buildFrameEdits(frameEditsBySource.value, basis, options);
}

/** 历史/队列“载入参数”：用计划自身的 startSecs / fps / videoFilter 把帧号反算为源时间（替换当前编辑）。 */
export function restoreFrameEditsFromPlan(plan: RenderPlan): void {
  const planSampleFps = sampleFps(Number(plan.fps), plan.videoFilter);
  commitEdits(frameEditsFromPlan(plan.frameEdits, Number(plan.startSecs), planSampleFps));
}

/** 计划中图层的显示范围：优先用保存的 frameSpan，否则用 frameRange 按计划的时间基准反算；全部帧为 undefined。 */
export function frameSpanFromPlanLayer(layer: TextOverlay, plan: RenderPlan): FrameSpan | undefined {
  const span = layer.frameSpan;
  if (span && Number.isFinite(span.startMs) && Number.isFinite(span.endMs)) return normalizeSpan(span);
  if (layer.frameRange && plan.frameEdits) {
    return rangeToSpan(layer.frameRange, Number(plan.startSecs), sampleFps(Number(plan.fps), plan.videoFilter));
  }
  return undefined;
}

/** 草稿保存：逐帧编辑的深拷贝；没有编辑时为 undefined（不写入草稿）。 */
export function frameEditsForDraft(): FrameEditsBySource | undefined {
  return hasFrameEdits.value ? cloneFrameEdits(frameEditsBySource.value) : undefined;
}

/** 草稿恢复：校验并替换逐帧编辑（旧草稿没有该字段时清空）。 */
export function restoreFrameEditsFromDraft(raw: unknown): void {
  frameEditsBySource.value = sanitizeFrameEdits(raw);
}

/* ==========================================================================
 * 精确渲染（FFmpeg 单帧）
 * ======================================================================== */

const EXACT_PREVIEW_DEBOUNCE_MS = 200;
let exactPreviewSeq = 0;
let exactPreviewTimer: ReturnType<typeof setTimeout> | null = null;
/** 进行中的 render_frame_preview 的 taskId（退出或被新请求取代时 cancel_render）。 */
let exactPreviewTaskId: string | null = null;

/** 退出精确渲染：丢弃进行中的请求结果并停止其 FFmpeg 进程。 */
export function dismissExactPreview(): void {
  exactPreviewSeq += 1;
  if (exactPreviewTimer) {
    clearTimeout(exactPreviewTimer);
    exactPreviewTimer = null;
  }
  const running = exactPreviewTaskId;
  exactPreviewTaskId = null;
  if (running) {
    try {
      // 已结束时 Rust 返回 TASK_NOT_FOUND，忽略
      void cancelRender(running).catch(() => {});
    } catch {
      // 非桌面端：没有进行中的任务
    }
  }
  if (exactPreview.value) exactPreview.value = null;
}

/**
 * “FFmpeg 精确渲染当前帧”：立即显示加载态，防抖后用完整导出计划请求 render_frame_preview；过期响应
 * （切帧、编辑、再次请求）被丢弃。切帧或任何编辑后自动退出。
 */
export function requestExactPreview(): void {
  if (!frameSet.value) return;
  ensureFrameWatchers();
  pauseFrames();
  dismissExactPreview();
  const frame = currentFrame.value;
  if (!exportFrameBasis.value || !isFrameSetFresh.value) {
    exactPreview.value = { frame, dataUrl: "", loading: false, error: "帧集已过期，请重新抽帧后再精确渲染。" };
    return;
  }
  const seq = exactPreviewSeq;
  exactPreview.value = { frame, dataUrl: "", loading: true, error: "" };
  exactPreviewTimer = setTimeout(() => {
    exactPreviewTimer = null;
    void runExactPreview(seq, frame);
  }, EXACT_PREVIEW_DEBOUNCE_MS);
}

async function runExactPreview(seq: number, frame: number): Promise<void> {
  if (seq !== exactPreviewSeq) return;
  if (!framePlanBuilder) {
    exactPreview.value = { frame, dataUrl: "", loading: false, error: "导出计划尚未就绪，请稍后重试。" };
    return;
  }
  const taskId = `preview-${Date.now().toString(36)}-${++frameTaskSeq}`;
  exactPreviewTaskId = taskId;
  try {
    const dataUrl = await renderFramePreview(framePlanBuilder(), frame, taskId);
    if (exactPreviewTaskId === taskId) exactPreviewTaskId = null;
    if (seq !== exactPreviewSeq || exactPreview.value?.frame !== frame) return;
    exactPreview.value = { frame, dataUrl, loading: false, error: "" };
  } catch (error) {
    if (exactPreviewTaskId === taskId) exactPreviewTaskId = null;
    // 被取代或退出的请求（含被取消的 CANCELLED）不显示结果
    if (seq !== exactPreviewSeq || exactPreview.value?.frame !== frame) return;
    exactPreview.value = { frame, dataUrl: "", loading: false, error: readableError(error) };
    const code = error instanceof DesktopCommandError ? error.code : parseCommandError(error).code;
    if (code === "FRAME_EDITS_STALE") {
      invalidateFrameSet();
      if (frameMode.value === "frames") void startExtraction();
    }
  }
}

/* ==========================================================================
 * 监听器（首次进入逐帧模式时在独立作用域中创建）
 * ======================================================================== */

let frameWatchScope: EffectScope | null = null;
let reextractTimer: ReturnType<typeof setTimeout> | null = null;

function exactPreviewKey(): string {
  let plan = "";
  try {
    plan = framePlanBuilder ? JSON.stringify(framePlanBuilder()) : "";
  } catch {
    plan = "";
  }
  return `${currentFrame.value}|${plan}`;
}

function ensureFrameWatchers(): void {
  if (frameWatchScope) return;
  frameWatchScope = effectScope(true);
  frameWatchScope.run(() => {
    // 精确渲染：切帧或任何改变导出计划的修改（逐帧编辑、文字、画质、贴纸、格式……）后自动退出
    watch(
      () => (exactPreview.value ? exactPreviewKey() : null),
      (key, previous) => {
        if (key !== null && previous !== null && key !== previous) dismissExactPreview();
      },
    );
    // 逐帧模式中基准参数被程序修改（套用模板的推荐预设、载入历史参数等）：防抖后重新抽帧
    watch(frameSetParamsKey, () => {
      if (frameMode.value !== "frames" || isFrameSetFresh.value) return;
      if (reextractTimer) clearTimeout(reextractTimer);
      reextractTimer = setTimeout(() => {
        reextractTimer = null;
        if (frameMode.value === "frames" && !isFrameSetFresh.value) void startExtraction();
      }, 300);
    });
  });
}
