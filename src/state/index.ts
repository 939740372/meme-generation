// 状态桶文件：App.vue 与组件统一 `import { … } from "@/state"`。
// 注意：src/state 内部模块之间只能相互直接导入，禁止导入本文件（保持依赖无环）。
export * from "@/lib/catalog";
export * from "@/lib/format";
export { getQueueStatusBadge } from "@/lib/queue";
// 逐帧换算的纯函数只按需转出（frameMath.playbackSequence 与 frames.ts 的同名 computed 冲突，不能 export *）。
export {
  ADJUSTMENT_KEYS,
  ADJUSTMENT_RANGES,
  FRAME_EFFECT_KEYS,
  MAX_FRAME_COUNT,
  MAX_HOLD_REPEAT,
  MAX_OUTPUT_FRAMES,
  MIN_HOLD_REPEAT,
  formatFrameRangeLabel,
  formatFrameTime,
  outputToSourceLength,
  outputToSourcePoint,
  sharpenKernelMatrixFor,
  sourceToOutputLength,
  sourceToOutputPoint,
  type AdjustmentKey,
  type FrameEditsBySource,
  type FrameGeometry,
  type PlaybackStep,
} from "@/lib/frameMath";

export * from "./ui";
export * from "./session";
export * from "./media";
export * from "./appInfo";
export * from "./timeline";
export * from "./crop";
export * from "./exportSettings";
export * from "./effects";
export * from "./textLayers";
export * from "./sticker";
export * from "./audio";
export * from "./playback";
export * from "./stage";
export * from "./frames";
export * from "./drafts";
export * from "./workspace";
export * from "./history";
export * from "./templates";
export * from "./queue";
export * from "./render";
export * from "./keyboard";
