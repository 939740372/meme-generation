import type { Component } from "vue";

/** 控件尺寸，对应 --control-h-sm / --control-h-md / --control-h-lg（26 / 30 / 36px）。 */
export type UiSize = "sm" | "md" | "lg";

/** 选项值类型。UiSegmented / UiSelect / UiTabs 以泛型 `T extends UiValue` 推断具体联合类型。 */
export type UiValue = string | number;

/** 图标：传入 `@lucide/vue` 的图标组件（如 `Crop`），也可传任意组件。 */
export type UiIcon = Component;

export type UiButtonVariant = "primary" | "secondary" | "ghost" | "tonal" | "danger" | "danger-ghost";

export type UiTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

export interface UiSegmentedOption<T extends UiValue = UiValue> {
  value: T;
  label?: string;
  icon?: UiIcon;
  /** 第二行说明文字（如格式的“体积小”），存在时控件自动变为双行高度。 */
  hint?: string;
  badge?: string | number;
  disabled?: boolean;
  /** 悬停提示；无 label 的纯图标选项同时用作可读名称。 */
  title?: string;
}

export interface UiSelectOption<T extends UiValue = UiValue> {
  value: T;
  label: string;
  description?: string;
  icon?: UiIcon;
  disabled?: boolean;
}

export interface UiMenuItem {
  key: string;
  label: string;
  icon?: UiIcon;
  /** 快捷键提示文本，如 "⌘E"。 */
  shortcut?: string;
  description?: string;
  danger?: boolean;
  disabled?: boolean;
  /** 在此项上方绘制分隔线。 */
  divided?: boolean;
}

export interface UiTabItem<T extends UiValue = UiValue> {
  value: T;
  label: string;
  icon?: UiIcon;
  badge?: string | number;
  /** 状态圆点（如“已启用”）：有图标时叠在图标右上角（不占宽度），否则跟在文字后；可与 badge 同时使用。 */
  dot?: boolean;
  disabled?: boolean;
  title?: string;
}
