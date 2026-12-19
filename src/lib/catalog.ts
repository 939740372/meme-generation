// 纯常量与类型（由 App.vue 迁出）：不依赖任何响应式状态，供 state 模块与组件共同引用。
import type { FrameEffect } from "./desktop";

export type TaskStatus =
  | "idle"
  | "probing"
  | "ready"
  | "rendering"
  | "completed"
  | "failed"
  | "cancelled";

// 右侧属性检查器分栏（"frames" 仅在逐帧模式中出现，frame-editor design §2.1）
export type InspectorTab = "frames" | "canvas" | "text" | "media" | "export";

// 素材抽屉分栏
export type DrawerTab = "history" | "templates" | "stickers" | "queue" | "sfx";

export type PresetQuality = "low" | "medium" | "high";

/** 各画质档位对应的精细画质百分比（10 ~ 100）。 */
export const QUALITY_TIER_LEVEL: Record<PresetQuality, number> = {
  low: 45,
  medium: 75,
  high: 92,
};

export type ExportPresetId = "wechat-small" | "wechat-large" | "hd-social" | "lite";

export interface ExportPreset {
  id: ExportPresetId;
  name: string;
  badge: string;
  width: number;
  fps: number;
  quality: PresetQuality;
  description: string;
}

export const PRESETS: ExportPreset[] = [
  {
    id: "wechat-small",
    name: "微信表情",
    badge: "< 1MB",
    width: 240,
    fps: 10,
    quality: "low",
    description: "微信聊天窗口表情包，体积严格压缩",
  },
  {
    id: "wechat-large",
    name: "大表情",
    badge: "< 5MB",
    width: 320,
    fps: 12,
    quality: "medium",
    description: "微信大表情与动态贴纸，画质与体积均衡",
  },
  {
    id: "hd-social",
    name: "高清动图",
    badge: "高清",
    width: 480,
    fps: 15,
    quality: "high",
    description: "Discord、Twitter、小红书高清分享",
  },
  {
    id: "lite",
    name: "轻量秒发",
    badge: "秒开",
    width: 180,
    fps: 8,
    quality: "low",
    description: "极小文件体积，弱网环境极速加载",
  },
];

// 画面画风与速度特效
export type VideoFilterKey =
  | "none"
  | "grayscale"
  | "contrast"
  | "vintage"
  | "invert"
  | "fast2x"
  | "slow05x"
  | "reverse";

export interface VideoFilterOption {
  key: VideoFilterKey;
  label: string;
  icon: string;
  badge: string;
  cssFilter: string;
}

export const VIDEO_FILTERS: VideoFilterOption[] = [
  { key: "none", label: "原色", icon: "✨", badge: "默认", cssFilter: "none" },
  { key: "grayscale", label: "黑白", icon: "🖤", badge: "致郁emo", cssFilter: "grayscale(100%)" },
  { key: "contrast", label: "高反差", icon: "⚡", badge: "戏剧感", cssFilter: "contrast(160%) saturate(140%)" },
  { key: "vintage", label: "复古", icon: "🎞️", badge: "港片暖色", cssFilter: "sepia(55%) contrast(110%)" },
  { key: "invert", label: "反色", icon: "🧪", badge: "精神污染", cssFilter: "invert(100%)" },
  { key: "fast2x", label: "2x加速", icon: "🚀", badge: "鬼畜魔性", cssFilter: "none" },
  { key: "slow05x", label: "0.5x慢放", icon: "🐢", badge: "慢速特写", cssFilter: "none" },
  { key: "reverse", label: "倒放", icon: "⏪", badge: "物理逆转", cssFilter: "none" },
];

export interface AdjustmentPreset {
  id: string;
  label: string;
  icon: string;
  values: {
    brightness: number;
    contrast: number;
    saturation: number;
    sharpen: number;
    blur: number;
    hue: number;
    vignette: boolean;
  };
}

export const ADJUSTMENT_PRESETS: AdjustmentPreset[] = [
  {
    id: "hd-sharpen",
    label: "高清锐化",
    icon: "✨",
    values: { brightness: 6, contrast: 15, saturation: 12, sharpen: 65, blur: 0, hue: 0, vignette: false },
  },
  {
    id: "brighten",
    label: "提亮去暗",
    icon: "☀️",
    values: { brightness: 28, contrast: 12, saturation: 10, sharpen: 25, blur: 0, hue: 0, vignette: false },
  },
  {
    id: "vivid",
    label: "浓郁鲜艳",
    icon: "🔥",
    values: { brightness: 5, contrast: 22, saturation: 48, sharpen: 30, blur: 0, hue: 0, vignette: false },
  },
  {
    id: "cyber-cool",
    label: "赛博冷调",
    icon: "❄️",
    values: { brightness: 4, contrast: 25, saturation: 25, sharpen: 35, blur: 0, hue: -28, vignette: true },
  },
  {
    id: "soft-blur",
    label: "柔焦朦胧",
    icon: "🌫️",
    values: { brightness: 8, contrast: -8, saturation: -10, sharpen: 0, blur: 32, hue: 0, vignette: true },
  },
];

// 逐帧模式：单帧特效（FrameInspector 的 UiSegmented）与定格倍数（UiSelect），frame-editor design §2.1
export type FrameEffectChoice = FrameEffect | "none";

export interface FrameEffectOption {
  key: FrameEffectChoice;
  label: string;
}

export const FRAME_EFFECT_OPTIONS: FrameEffectOption[] = [
  { key: "none", label: "无" },
  { key: "grayscale", label: "黑白" },
  { key: "invert", label: "反色" },
  { key: "vintage", label: "复古" },
  { key: "contrast", label: "高反差" },
];

export interface FrameHoldOption {
  /** 该帧总显示次数；1 = 不定格 */
  value: number;
  label: string;
}

export const FRAME_HOLD_OPTIONS: FrameHoldOption[] = [
  { value: 1, label: "×1 不定格" },
  { value: 2, label: "×2" },
  { value: 3, label: "×3" },
  { value: 5, label: "×5" },
  { value: 10, label: "×10" },
];
