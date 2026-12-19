// 逐帧模式的纯函数（docs/features/frame-editor/design.md §4.2、§2.1）：源时间 ↔ 帧号、采样帧率、显示顺序、
// 区间合并、播放序列、逐帧编辑（源时间键）的解析与计划换算、CSS 近似滤镜与坐标换算。
//
// 约束：
// - 只允许 `import type`：tests/frameMath.test.ts 由 Node 22 原生类型剥离直接运行（`pnpm test:unit`）；
// - 不使用 enum / namespace / 参数属性等需要转译的语法，不依赖响应式状态与 DOM；
// - 帧号/源时间的取整与 Rust 一致（f64::round，半数远离零）。
import type {
  FrameEdits,
  FrameEffect,
  FrameHold,
  FrameOverride,
  FrameRange,
  FrameSpan,
  ImageAdjustments,
} from "./desktop";

/* ---------- 上限（与 src-tauri/src/frame_edits.rs 一致） ---------- */

/** 帧集最多帧数。 */
export const MAX_FRAME_COUNT = 600;
/** 带逐帧修改的导出最多输出帧数（保留帧 + Σ(定格 − 1)）。 */
export const MAX_OUTPUT_FRAMES = 3600;
/** 定格倍数 = 该帧总显示次数；1 表示不定格。 */
export const MIN_HOLD_REPEAT = 2;
export const MAX_HOLD_REPEAT = 60;
/** 单帧特效键（Rust 规范顺序）。 */
export const FRAME_EFFECT_KEYS: readonly FrameEffect[] = ["grayscale", "invert", "vintage", "contrast"];

/* ---------- 取整、采样帧率与时间换算 ---------- */

/** Rust `f64::round` 语义：半数远离零；不返回 -0。 */
export function roundHalfAwayFromZero(value: number): number {
  const rounded = value < 0 ? -Math.round(-value) : Math.round(value);
  return rounded === 0 ? 0 : rounded;
}

export type SpeedClass = "fast2x" | "slow05x" | "normal";

/** 视频预设的速度类型（倒放与颜色预设不改变帧集）。 */
export function speedClass(videoFilter?: string | null): SpeedClass {
  const key = (videoFilter ?? "").trim().toLowerCase();
  if (key === "fast2x") return "fast2x";
  if (key === "slow05x") return "slow05x";
  return "normal";
}

/** 视频预设中烘焙进抽帧画面的颜色预设键；不是颜色预设时为 "none"。 */
export function colourPresetKey(videoFilter?: string | null): string {
  const key = (videoFilter ?? "").trim().toLowerCase();
  return (FRAME_EFFECT_KEYS as readonly string[]).includes(key) ? key : "none";
}

/** 视频预设是否为倒放（胶片条按输出顺序反向展示）。 */
export function isReversePreset(videoFilter?: string | null): boolean {
  return (videoFilter ?? "").trim().toLowerCase() === "reverse";
}

/** 帧在源视频中的采样率：fast2x → fps / 2，其余 → fps。 */
export function sampleFps(fps: number, videoFilter?: string | null): number {
  return speedClass(videoFilter) === "fast2x" ? fps / 2 : fps;
}

/** 输出中每帧的时长（毫秒）：slow05x → 2000 / fps，其余 → 1000 / fps。 */
export function frameDurationMs(fps: number, videoFilter?: string | null): number {
  return (speedClass(videoFilter) === "slow05x" ? 2000 : 1000) / fps;
}

/** 帧 k 的源时间（毫秒）：round((startSecs + k / sampleFps) × 1000)，与 Rust frame_source_ms 相同。 */
export function sourceMsForFrame(startSecs: number, k: number, sampleFps: number): number {
  const ms = (startSecs + k / sampleFps) * 1000;
  return Number.isFinite(ms) ? roundHalfAwayFromZero(ms) : 0;
}

/** 源时间（毫秒）对应的帧号：round((ms / 1000 − startSecs) × sampleFps)；可能落在帧集之外。 */
export function frameForSourceMs(ms: number, startSecs: number, sampleFps: number): number {
  const index = (ms / 1000 - startSecs) * sampleFps;
  return Number.isFinite(index) ? roundHalfAwayFromZero(index) : Number.NaN;
}

/**
 * 预计帧数 max(1, round((endSecs − startSecs) × sampleFps))，只用于“是否超过 600 帧”的前置判断；
 * 真实帧数以抽帧结果为准（可能多 1 帧）。
 */
export function estimateFrameCount(startSecs: number, endSecs: number, sampleFps: number): number {
  const estimate = roundHalfAwayFromZero((endSecs - startSecs) * sampleFps);
  return Number.isFinite(estimate) && estimate >= 1 ? estimate : 1;
}

/** 帧号钳制到 [0, frameCount − 1]（frameCount < 1 时返回 0）。 */
export function clampFrameIndex(k: number, frameCount: number): number {
  if (!(frameCount >= 1) || !Number.isFinite(k)) return 0;
  return Math.min(frameCount - 1, Math.max(0, Math.round(k)));
}

/* ---------- 区间换算 ---------- */

/**
 * 源时间锚点是整数毫秒（Rust sourceMs 已取整，误差 ≤ 0.5 ms），换算到帧单位后的容差：0.0005 × sampleFps，
 * 外加 1e-6 浮点余量。design §4.2 写的 ±1e-6 不足以吸收毫秒取整：30fps 第 2 帧的锚点 67 ms 换算为
 * 2.01 帧，ceil(2.01 − 1e-6) = 3 会丢掉起始帧。
 */
export function anchorTolerance(sampleFps: number): number {
  return 0.0005 * Math.abs(sampleFps) + 1e-6;
}

/** 起止颠倒时交换，并取整为毫秒。 */
export function normalizeSpan(span: FrameSpan): FrameSpan {
  const a = Math.round(span.startMs);
  const b = Math.round(span.endMs);
  return a <= b ? { startMs: a, endMs: b } : { startMs: b, endMs: a };
}

/**
 * 文字 frameSpan → frameRange：start = ceil(x(startMs) − tol)，end = floor(x(endMs) + tol)，
 * x(ms) = (ms / 1000 − startSecs) × sampleFps，tol 见 anchorTolerance；结果与 [0, N−1] 求交，交集为空返回 null。
 */
export function spanToRange(
  span: FrameSpan,
  startSecs: number,
  sampleFps: number,
  frameCount: number,
): FrameRange | null {
  if (!(frameCount >= 1) || !(sampleFps > 0)) return null;
  if (!Number.isFinite(span.startMs) || !Number.isFinite(span.endMs)) return null;
  const lo = Math.min(span.startMs, span.endMs);
  const hi = Math.max(span.startMs, span.endMs);
  const tol = anchorTolerance(sampleFps);
  const start = Math.max(0, Math.ceil((lo / 1000 - startSecs) * sampleFps - tol));
  const end = Math.min(frameCount - 1, Math.floor((hi / 1000 - startSecs) * sampleFps + tol));
  return Number.isFinite(start) && Number.isFinite(end) && start <= end ? { start, end } : null;
}

/** frameRange → frameSpan（两端帧的源时间）；起止颠倒时交换。 */
export function rangeToSpan(range: FrameRange, startSecs: number, sampleFps: number): FrameSpan {
  const lo = Math.min(range.start, range.end);
  const hi = Math.max(range.start, range.end);
  return {
    startMs: sourceMsForFrame(startSecs, lo, sampleFps),
    endMs: sourceMsForFrame(startSecs, hi, sampleFps),
  };
}

/** 帧集的时间基准：帧 k 的源时间 = startSecs + k / sampleFps，共 frameCount 帧。 */
export interface FrameTiming {
  startSecs: number;
  sampleFps: number;
  frameCount: number;
}

/** 文字图层（frameSpan 为空 = 全部帧）是否覆盖帧 k。 */
export function spanCoversFrame(span: FrameSpan | null | undefined, k: number, timing: FrameTiming): boolean {
  if (!span) return true;
  const range = spanToRange(span, timing.startSecs, timing.sampleFps, timing.frameCount);
  return range !== null && k >= range.start && k <= range.end;
}

/**
 * 剪辑模式播放头 ms 是否落在 frameSpan 内：区间为 [startMs, endMs + frameMs)，frameMs 为一帧在源视频中的
 * 时长（1000 / sampleFps），使只有一帧的范围也能在播放中出现；frameSpan 为空 = 全部时间。
 */
export function spanContainsTime(span: FrameSpan | null | undefined, ms: number, frameMs = 0): boolean {
  if (!span) return true;
  const lo = Math.min(span.startMs, span.endMs);
  const hi = Math.max(span.startMs, span.endMs);
  return ms >= lo - 0.5 && ms < hi + Math.max(frameMs, 1);
}

/* ---------- 显示顺序 ---------- */

/** 源顺序帧号 → 显示顺序（倒放时反向）。该映射是对合：同一函数也把显示序号换回源顺序帧号。 */
export function displayIndex(k: number, frameCount: number, reverse: boolean): number {
  return reverse ? frameCount - 1 - k : k;
}

/** 按显示顺序排列的源顺序帧号（胶片条 v-for）。 */
export function displayOrder(frameCount: number, reverse: boolean): number[] {
  const order: number[] = [];
  for (let d = 0; d < frameCount; d += 1) order.push(displayIndex(d, frameCount, reverse));
  return order;
}

/** 毫秒 → “分:秒.百分秒”，如 1300 → "0:01.30"（百分秒向下取整，负数按 0）。 */
export function formatFrameTime(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0;
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const centis = Math.floor((safe % 1000) / 10);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

/** 显示序号（1 起）区间标签：“第 9–11 帧（3 帧）”或“第 9 帧”。 */
export function formatFrameRangeLabel(fromNumber: number, toNumber: number): string {
  const a = Math.min(fromNumber, toNumber);
  const b = Math.max(fromNumber, toNumber);
  return a === b ? `第 ${a} 帧` : `第 ${a}–${b} 帧（${b - a + 1} 帧）`;
}

/* ---------- 区间合并与播放序列 ---------- */

/** 帧号（任意顺序、可重复）合并为升序闭区间，与 Rust merge_runs 相同。 */
export function mergeRuns(frames: Iterable<number>): FrameRange[] {
  const sorted = Array.from(new Set(frames)).sort((a, b) => a - b);
  const runs: FrameRange[] = [];
  for (const frame of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.end + 1 === frame) {
      last.end = frame;
    } else {
      runs.push({ start: frame, end: frame });
    }
  }
  return runs;
}

/** 定格倍数取整并钳制到 [1, 60]（1 = 不定格）。 */
export function clampHoldRepeat(repeat: number): number {
  if (!Number.isFinite(repeat)) return 1;
  return Math.min(MAX_HOLD_REPEAT, Math.max(1, Math.round(repeat)));
}

export interface PlaybackStep {
  /** 源顺序帧号。 */
  frame: number;
  durationMs: number;
}

export interface PlaybackOptions {
  skipped?: ReadonlySet<number>;
  /** 帧号 → 总显示次数（≤ 1 表示不定格）；被跳过的帧上的定格不生效。 */
  holds?: ReadonlyMap<number, number>;
  reverse?: boolean;
  frameDurationMs: number;
}

/**
 * 输出顺序的播放序列（与导出的帧时序一致）：排除跳过的帧，定格帧按总显示次数重复，倒放时整体反序；
 * 每一步的时长都是 frameDurationMs。序列长度 = 输出帧数。
 */
export function playbackSequence(frameCount: number, options: PlaybackOptions): PlaybackStep[] {
  const steps: PlaybackStep[] = [];
  for (let k = 0; k < frameCount; k += 1) {
    if (options.skipped?.has(k)) continue;
    const repeat = clampHoldRepeat(options.holds?.get(k) ?? 1);
    for (let r = 0; r < repeat; r += 1) {
      steps.push({ frame: k, durationMs: options.frameDurationMs });
    }
  }
  if (options.reverse) steps.reverse();
  return steps;
}

/* ---------- 逐帧编辑（源时间键） ---------- */

/** 单帧画质覆盖（完整 7 项）和/或单帧特效。 */
export interface FrameOverrideEdit {
  adjustments?: Required<ImageAdjustments>;
  effect?: FrameEffect;
}

/**
 * 逐帧编辑，键为源视频时间（整数毫秒），草稿中持久化。被跳过的帧上的定格保留但不生效
 * （取消跳过后恢复），与 Rust “跳过的帧不能定格”的校验一致：发送时只发跳过。
 */
export interface FrameEditsBySource {
  overrides: Record<number, FrameOverrideEdit>;
  skipped: Record<number, true>;
  holds: Record<number, number>;
  /** 可选自定义帧序列（源时间毫秒数组，按源顺序存储）；缺省表示原始帧顺序。 */
  sequence?: number[];
}

export type FrameEditCategory = "overrides" | "skipped" | "holds";

export function emptyFrameEdits(): FrameEditsBySource {
  return { overrides: {}, skipped: {}, holds: {} };
}

export function isFrameEditsEmpty(edits: FrameEditsBySource): boolean {
  return (
    Object.keys(edits.overrides).length === 0 &&
    Object.keys(edits.skipped).length === 0 &&
    Object.keys(edits.holds).length === 0 &&
    (!edits.sequence || edits.sequence.length === 0)
  );
}

export type AdjustmentKey = keyof ImageAdjustments;

export const ADJUSTMENT_KEYS: readonly AdjustmentKey[] = [
  "brightness",
  "contrast",
  "saturation",
  "sharpen",
  "blur",
  "hue",
  "vignette",
];

/** 画质参数取值范围（与 Rust validate_image_adjustments 一致）。 */
export const ADJUSTMENT_RANGES: Record<Exclude<AdjustmentKey, "vignette">, { min: number; max: number }> = {
  brightness: { min: -100, max: 100 },
  contrast: { min: -100, max: 100 },
  saturation: { min: -100, max: 100 },
  sharpen: { min: 0, max: 100 },
  blur: { min: 0, max: 100 },
  hue: { min: -180, max: 180 },
};

export function neutralAdjustments(): Required<ImageAdjustments> {
  return { brightness: 0, contrast: 0, saturation: 0, sharpen: 0, blur: 0, hue: 0, vignette: false };
}

/** 任意输入 → 合法的完整画质参数（整数、钳制到 Rust 接受的范围）；不是对象时返回 undefined。 */
export function sanitizeAdjustments(raw: unknown): Required<ImageAdjustments> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const source = raw as Record<string, unknown>;
  const result = neutralAdjustments();
  for (const key of Object.keys(ADJUSTMENT_RANGES) as Array<keyof typeof ADJUSTMENT_RANGES>) {
    const value = Number(source[key] ?? 0);
    const { min, max } = ADJUSTMENT_RANGES[key];
    result[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : 0;
  }
  result.vignette = Boolean(source.vignette);
  return result;
}

export function isFrameEffect(value: unknown): value is FrameEffect {
  return typeof value === "string" && (FRAME_EFFECT_KEYS as readonly string[]).includes(value);
}

function sanitizeOverride(raw: unknown): FrameOverrideEdit | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const source = raw as { adjustments?: unknown; effect?: unknown };
  const edit: FrameOverrideEdit = {};
  const adjustments = sanitizeAdjustments(source.adjustments);
  if (adjustments) edit.adjustments = adjustments;
  if (isFrameEffect(source.effect)) edit.effect = source.effect;
  return edit.adjustments || edit.effect ? edit : undefined;
}

function msKey(key: string): number | null {
  const ms = Number(key);
  return Number.isInteger(ms) && ms >= 0 ? ms : null;
}

/** 草稿等外部数据 → 合法的 FrameEditsBySource（丢弃非法键与值；定格钳制到 2..=60）。 */
export function sanitizeFrameEdits(raw: unknown): FrameEditsBySource {
  const edits = emptyFrameEdits();
  if (!raw || typeof raw !== "object") return edits;
  const source = raw as { overrides?: unknown; skipped?: unknown; holds?: unknown; sequence?: unknown };
  if (source.overrides && typeof source.overrides === "object") {
    for (const [key, value] of Object.entries(source.overrides as Record<string, unknown>)) {
      const ms = msKey(key);
      const edit = sanitizeOverride(value);
      if (ms !== null && edit) edits.overrides[ms] = edit;
    }
  }
  if (source.skipped && typeof source.skipped === "object") {
    for (const [key, value] of Object.entries(source.skipped as Record<string, unknown>)) {
      const ms = msKey(key);
      if (ms !== null && value === true) edits.skipped[ms] = true;
    }
  }
  if (source.holds && typeof source.holds === "object") {
    for (const [key, value] of Object.entries(source.holds as Record<string, unknown>)) {
      const ms = msKey(key);
      const repeat = clampHoldRepeat(Number(value));
      if (ms !== null && repeat >= MIN_HOLD_REPEAT) edits.holds[ms] = repeat;
    }
  }
  if (Array.isArray(source.sequence)) {
    const seq = source.sequence
      .map((item) => Number(item))
      .filter((ms) => Number.isFinite(ms) && ms >= 0)
      .map((ms) => Math.round(ms))
      .slice(0, MAX_OUTPUT_FRAMES);
    if (seq.length > 0) edits.sequence = seq;
  }
  return edits;
}

/** 深拷贝（草稿保存、批量修改前的副本）。 */
export function cloneFrameEdits(edits: FrameEditsBySource): FrameEditsBySource {
  const copy = emptyFrameEdits();
  for (const [key, edit] of Object.entries(edits.overrides)) {
    const next: FrameOverrideEdit = {};
    if (edit.adjustments) next.adjustments = { ...edit.adjustments };
    if (edit.effect) next.effect = edit.effect;
    copy.overrides[Number(key)] = next;
  }
  for (const key of Object.keys(edits.skipped)) copy.skipped[Number(key)] = true;
  for (const [key, repeat] of Object.entries(edits.holds)) copy.holds[Number(key)] = repeat;
  if (edits.sequence && edits.sequence.length > 0) copy.sequence = [...edits.sequence];
  return copy;
}

/** 将源时间表示的自定义帧序列换算为当前帧集内的源顺序帧号；未定义或全越界时返回 null。 */
export function resolveFrameSequence(edits: FrameEditsBySource, timing: FrameTiming): number[] | null {
  if (!edits.sequence || edits.sequence.length === 0 || timing.frameCount < 1) return null;
  const resolved: number[] = [];
  for (const ms of edits.sequence) {
    const frame = frameForSourceMs(ms, timing.startSecs, timing.sampleFps);
    if (frame >= 0 && frame < timing.frameCount) resolved.push(frame);
  }
  return resolved.length > 0 ? resolved : null;
}

function anchorBeats(candidate: number, incumbent: number, canonical: number): boolean {
  const dc = Math.abs(candidate - canonical);
  const di = Math.abs(incumbent - canonical);
  return dc < di || (dc === di && candidate < incumbent);
}

/** 按帧号分组源时间锚点；超出 [0, N−1] 的锚点不出现在结果中。 */
export function anchorsByFrame(anchors: Iterable<number>, timing: FrameTiming): Map<number, number[]> {
  const groups = new Map<number, number[]>();
  for (const ms of anchors) {
    const frame = frameForSourceMs(ms, timing.startSecs, timing.sampleFps);
    if (!(frame >= 0 && frame < timing.frameCount)) continue;
    const group = groups.get(frame);
    if (group) group.push(ms);
    else groups.set(frame, [ms]);
  }
  return groups;
}

export interface AnchorResolution {
  /** 帧号 → 生效的锚点（毫秒）。 */
  byFrame: Map<number, number>;
  /** 换算到 [0, N−1] 之外的锚点（暂停生效）。 */
  outOfRange: number[];
  /** 与同一帧的其他锚点冲突而不生效的锚点。 */
  shadowed: number[];
}

/**
 * 把源时间锚点换算为当前帧集的帧号（frameForSourceMs）。冲突规则：多个锚点落在同一帧时，离该帧源时间
 * （sourceMsForFrame）最近的锚点生效，距离相同取较早（较小）的锚点；结果与遍历顺序无关。
 */
export function resolveAnchors(anchors: Iterable<number>, timing: FrameTiming): AnchorResolution {
  const byFrame = new Map<number, number>();
  const outOfRange: number[] = [];
  const shadowed: number[] = [];
  for (const ms of anchors) {
    const frame = frameForSourceMs(ms, timing.startSecs, timing.sampleFps);
    if (!(frame >= 0 && frame < timing.frameCount)) {
      outOfRange.push(ms);
      continue;
    }
    const incumbent = byFrame.get(frame);
    if (incumbent === undefined) {
      byFrame.set(frame, ms);
    } else if (anchorBeats(ms, incumbent, sourceMsForFrame(timing.startSecs, frame, timing.sampleFps))) {
      byFrame.set(frame, ms);
      shadowed.push(incumbent);
    } else {
      shadowed.push(ms);
    }
  }
  return { byFrame, outOfRange, shadowed };
}

function keysOf(record: Record<number, unknown>): number[] {
  return Object.keys(record).map(Number);
}

/** 逐帧编辑在某个帧集上的解析结果（帧号 → 生效锚点与值）。 */
export interface ResolvedFrameEdits {
  overrides: Map<number, { ms: number; edit: FrameOverrideEdit }>;
  skipped: Map<number, number>;
  /** 含被跳过帧上的定格（不生效）；生效的定格见 effectiveHoldRepeat。 */
  holds: Map<number, { ms: number; repeat: number }>;
  /** 换算到帧集之外的不同锚点数（三类合并按毫秒去重）。 */
  outOfRangeCount: number;
}

export function resolveFrameEdits(edits: FrameEditsBySource, timing: FrameTiming): ResolvedFrameEdits {
  const overrides = resolveAnchors(keysOf(edits.overrides), timing);
  const skipped = resolveAnchors(keysOf(edits.skipped), timing);
  const holds = resolveAnchors(keysOf(edits.holds), timing);
  const outOfRange = new Set([...overrides.outOfRange, ...skipped.outOfRange, ...holds.outOfRange]);
  const resolved: ResolvedFrameEdits = {
    overrides: new Map(),
    skipped: new Map(),
    holds: new Map(),
    outOfRangeCount: outOfRange.size,
  };
  for (const [frame, ms] of overrides.byFrame) resolved.overrides.set(frame, { ms, edit: edits.overrides[ms] });
  for (const [frame, ms] of skipped.byFrame) resolved.skipped.set(frame, ms);
  for (const [frame, ms] of holds.byFrame) {
    resolved.holds.set(frame, { ms, repeat: clampHoldRepeat(edits.holds[ms]) });
  }
  return resolved;
}

/** 帧 k 实际生效的定格倍数（被跳过或未定格为 1）。 */
export function effectiveHoldRepeat(resolved: ResolvedFrameEdits, k: number): number {
  if (resolved.skipped.has(k)) return 1;
  return resolved.holds.get(k)?.repeat ?? 1;
}

/** 生效的跳过帧集合与定格表（供 playbackSequence 使用）。 */
export function timingMaps(resolved: ResolvedFrameEdits): {
  skipped: Set<number>;
  holds: Map<number, number>;
} {
  const skipped = new Set(resolved.skipped.keys());
  const holds = new Map<number, number>();
  for (const [frame, hold] of resolved.holds) {
    if (!skipped.has(frame) && hold.repeat >= MIN_HOLD_REPEAT) holds.set(frame, hold.repeat);
  }
  return { skipped, holds };
}

/** 保留帧数与输出帧数（保留帧 + Σ(定格 − 1)），与 Rust normalize_frame_edits 相同。 */
export function timingSummary(
  frameCount: number,
  resolved: ResolvedFrameEdits,
): { keptFrames: number; outputFrames: number } {
  const { skipped, holds } = timingMaps(resolved);
  const keptFrames = Math.max(0, frameCount - skipped.size);
  let outputFrames = keptFrames;
  for (const repeat of holds.values()) outputFrames += repeat - 1;
  return { keptFrames, outputFrames };
}

/** 帧集签名与时间基准：只有 RenderPlan 的起止/帧率/速度与签名一致时，帧号才对 Rust 有效。 */
export interface FrameSetBasis extends FrameTiming {
  signature: string;
}

/**
 * 源时间键 → RenderPlan.frameEdits（帧号形式）：按 resolveAnchors 的冲突规则取值，丢弃超出帧集的编辑，
 * 跳过与定格冲突时只发跳过，定格钳制到 2..=60。没有可发送的修改且未指定 force 时返回 null
 * （force：计划中有带 frameRange 的文字图层，必须携带帧集信息）。
 */
export function buildFrameEdits(
  edits: FrameEditsBySource,
  basis: FrameSetBasis,
  options: { force?: boolean } = {},
): FrameEdits | null {
  const resolved = resolveFrameEdits(edits, basis);
  const overrides: FrameOverride[] = [];
  for (const frame of Array.from(resolved.overrides.keys()).sort((a, b) => a - b)) {
    const { edit } = resolved.overrides.get(frame)!;
    const entry: FrameOverride = { frame };
    if (edit.adjustments) entry.adjustments = { ...edit.adjustments };
    if (edit.effect) entry.effect = edit.effect;
    if (entry.adjustments || entry.effect) overrides.push(entry);
  }
  const { skipped, holds: holdMap } = timingMaps(resolved);
  const rawSeq = resolveFrameSequence(edits, basis);
  let frameSequence: number[] | undefined;
  if (rawSeq) {
    const expanded: number[] = [];
    for (const frame of rawSeq) {
      const repeat = resolved.holds.get(frame)?.repeat ?? 1;
      for (let r = 0; r < Math.max(1, repeat); r += 1) expanded.push(frame);
    }
    frameSequence = expanded;
  }
  const skippedFrames = frameSequence ? [] : Array.from(skipped).sort((a, b) => a - b);
  const holds: FrameHold[] = frameSequence
    ? []
    : Array.from(holdMap)
        .sort((a, b) => a[0] - b[0])
        .map(([frame, repeat]) => ({ frame, repeat }));
  if (
    !options.force &&
    overrides.length === 0 &&
    skippedFrames.length === 0 &&
    holds.length === 0 &&
    !frameSequence
  ) {
    return null;
  }
  return {
    frameCount: basis.frameCount,
    signature: basis.signature,
    overrides,
    skippedFrames,
    holds,
    ...(frameSequence ? { frameSequence } : {}),
  };
}

/** RenderPlan.frameEdits（帧号）→ 源时间键：用计划自身的 startSecs 与采样帧率反算（历史/队列“载入参数”）。 */
export function frameEditsFromPlan(
  frameEdits: FrameEdits | null | undefined,
  startSecs: number,
  planSampleFps: number,
): FrameEditsBySource {
  const edits = emptyFrameEdits();
  if (!frameEdits || !(planSampleFps > 0)) return edits;
  const ms = (frame: number) => sourceMsForFrame(startSecs, frame, planSampleFps);
  const valid = (frame: unknown): frame is number =>
    Number.isInteger(frame) && (frame as number) >= 0 && (frame as number) < frameEdits.frameCount;
  for (const entry of frameEdits.overrides ?? []) {
    if (!valid(entry.frame)) continue;
    const edit = sanitizeOverride(entry);
    if (edit) edits.overrides[ms(entry.frame)] = edit;
  }
  for (const frame of frameEdits.skippedFrames ?? []) {
    if (valid(frame)) edits.skipped[ms(frame)] = true;
  }
  for (const hold of frameEdits.holds ?? []) {
    const repeat = clampHoldRepeat(hold.repeat);
    if (valid(hold.frame) && repeat >= MIN_HOLD_REPEAT) edits.holds[ms(hold.frame)] = repeat;
  }
  if (Array.isArray(frameEdits.frameSequence) && frameEdits.frameSequence.length > 0) {
    const seq = frameEdits.frameSequence.filter(valid).map(ms);
    if (seq.length > 0) edits.sequence = seq;
  }
  return edits;
}

type CategoryValue<C extends FrameEditCategory> = FrameEditsBySource[C][number];

/**
 * 修改一类编辑在若干帧上的值，返回新对象（不修改入参）。每个帧号先删除该类别中换算到该帧的全部锚点
 * （含冲突中未生效的锚点，避免它们在删除后“浮现”），再把 update 的返回值写到该帧的规范源时间
 * （sourceMsForFrame）；返回 undefined 表示清除。超出帧集的帧号被忽略。
 */
export function updateFrameEdits<C extends FrameEditCategory>(
  edits: FrameEditsBySource,
  category: C,
  frames: Iterable<number>,
  timing: FrameTiming,
  update: (current: CategoryValue<C> | undefined, frame: number) => CategoryValue<C> | undefined,
): FrameEditsBySource {
  const next = cloneFrameEdits(edits);
  const map = next[category] as Record<number, CategoryValue<C>>;
  const groups = anchorsByFrame(keysOf(map), timing);
  const winners = resolveAnchors(keysOf(map), timing).byFrame;
  for (const frame of new Set(frames)) {
    if (!(Number.isInteger(frame) && frame >= 0 && frame < timing.frameCount)) continue;
    const winner = winners.get(frame);
    const current = winner === undefined ? undefined : map[winner];
    for (const ms of groups.get(frame) ?? []) delete map[ms];
    const value = update(current, frame);
    if (value !== undefined) map[sourceMsForFrame(timing.startSecs, frame, timing.sampleFps)] = value;
  }
  return next;
}

/** 清除若干帧上的全部逐帧编辑（三类），返回新对象。 */
export function clearFramesEdits(
  edits: FrameEditsBySource,
  frames: Iterable<number>,
  timing: FrameTiming,
): FrameEditsBySource {
  const targets = Array.from(frames);
  let next = updateFrameEdits(edits, "overrides", targets, timing, () => undefined);
  next = updateFrameEdits(next, "skipped", targets, timing, () => undefined);
  return updateFrameEdits(next, "holds", targets, timing, () => undefined);
}

/* ---------- CSS 近似（预览不等于导出；导出以 FFmpeg 为准） ---------- */

/** 剪辑模式舞台中唯一的 SVG 锐化滤镜 id（PreviewStage）。逐帧舞台需使用自己的 id。 */
export const STUDIO_SHARPEN_FILTER_ID = "studio-sharpen-filter";

/** 画质参数的 CSS 滤镜片段，剪辑模式与逐帧模式共用（剪辑模式结果逐字节保持不变）。 */
export function adjustmentFilterParts(
  adjustments: ImageAdjustments,
  sharpenFilterId: string = STUDIO_SHARPEN_FILTER_ID,
): string[] {
  const brightness = adjustments.brightness ?? 0;
  const contrast = adjustments.contrast ?? 0;
  const saturation = adjustments.saturation ?? 0;
  const hue = adjustments.hue ?? 0;
  const blur = adjustments.blur ?? 0;
  const sharpen = adjustments.sharpen ?? 0;
  const filters: string[] = [];
  if (brightness !== 0) {
    const bPct = Math.max(20, Math.round(100 + brightness * 0.65));
    filters.push(`brightness(${bPct}%)`);
  }
  if (contrast !== 0) {
    const cPct = Math.max(10, Math.round(100 + contrast));
    filters.push(`contrast(${cPct}%)`);
  }
  if (saturation !== 0) {
    const sPct =
      saturation >= 0 ? Math.round(100 + saturation * 1.5) : Math.max(0, Math.round(100 + saturation));
    filters.push(`saturate(${sPct}%)`);
  }
  if (hue !== 0) {
    filters.push(`hue-rotate(${hue}deg)`);
  }
  if (blur > 0) {
    const px = ((blur / 100) * 8).toFixed(2);
    filters.push(`blur(${px}px)`);
  }
  if (sharpen > 0) {
    filters.push(`url(#${sharpenFilterId})`);
  }
  return filters;
}

/** 画质参数的 CSS filter 值；无调整时为 "none"。暗角不属于 filter，由叠加层表现（vignette）。 */
export function cssFilterForAdjustments(
  adjustments: ImageAdjustments,
  sharpenFilterId: string = STUDIO_SHARPEN_FILTER_ID,
): string {
  const parts = adjustmentFilterParts(adjustments, sharpenFilterId);
  return parts.length > 0 ? parts.join(" ") : "none";
}

/** 锐化强度 0..100 → SVG feConvolveMatrix 的 kernelMatrix（与剪辑模式相同的公式）。 */
export function sharpenKernelMatrixFor(sharpen: number): string {
  const k = Number(((sharpen / 100) * 1.6).toFixed(3));
  const center = Number((1 + 4 * k).toFixed(3));
  const neg = Number((-k).toFixed(3));
  return `0 ${neg} 0 ${neg} ${center} ${neg} 0 ${neg} 0`;
}

/** 单帧特效的 CSS 近似；无特效为 "none"。 */
export function cssFilterForEffect(effect: FrameEffect | null | undefined): string {
  switch (effect) {
    case "grayscale":
      return "grayscale(1)";
    case "invert":
      return "invert(1)";
    case "vintage":
      return "sepia(.9)";
    case "contrast":
      return "contrast(1.6) saturate(1.4)";
    default:
      return "none";
  }
}

/** 依次合并 CSS filter 值（忽略空值与 "none"）；全部为空时为 "none"。 */
export function joinCssFilters(...filters: Array<string | null | undefined>): string {
  const parts = filters.filter((filter): filter is string => Boolean(filter) && filter !== "none");
  return parts.length > 0 ? parts.join(" ") : "none";
}

/* ---------- 坐标换算（舞台显示输出像素帧，文字/贴纸坐标仍存源像素） ---------- */

/** 输出像素 ↔ 源像素：x_src = originX + x_out / scale，scale = 输出宽 / 裁切宽。 */
export interface FrameGeometry {
  originX: number;
  originY: number;
  scale: number;
}

export function frameGeometry(
  outputWidth: number,
  crop: { x: number; y: number; width: number; height: number } | null,
  sourceWidth: number,
): FrameGeometry {
  const cropWidth = crop ? crop.width : sourceWidth;
  return {
    originX: crop ? crop.x : 0,
    originY: crop ? crop.y : 0,
    scale: cropWidth > 0 && outputWidth > 0 ? outputWidth / cropWidth : 1,
  };
}

export function outputToSourcePoint(
  point: { x: number; y: number },
  geometry: FrameGeometry,
): { x: number; y: number } {
  return {
    x: geometry.originX + point.x / geometry.scale,
    y: geometry.originY + point.y / geometry.scale,
  };
}

export function sourceToOutputPoint(
  point: { x: number; y: number },
  geometry: FrameGeometry,
): { x: number; y: number } {
  return {
    x: (point.x - geometry.originX) * geometry.scale,
    y: (point.y - geometry.originY) * geometry.scale,
  };
}

/** 长度（字号、描边、贴纸宽度）：size_src = size_out / scale。 */
export function outputToSourceLength(length: number, geometry: FrameGeometry): number {
  return length / geometry.scale;
}

export function sourceToOutputLength(length: number, geometry: FrameGeometry): number {
  return length * geometry.scale;
}
