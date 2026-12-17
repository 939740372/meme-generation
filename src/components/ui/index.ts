/**
 * 表情工坊 UI 控件库（API 说明见同目录 README.md）。
 *
 *   import { UiButton, UiSelect, vTooltip } from "@/components/ui";
 *
 * 依赖全局样式 src/styles/tokens.css + src/styles/base.css；
 * 本目录不依赖 src/state 或任何业务模块。
 */

export { default as UiBadge } from "./UiBadge.vue";
export { default as UiButton } from "./UiButton.vue";
export { default as UiCheckbox } from "./UiCheckbox.vue";
export { default as UiColorField } from "./UiColorField.vue";
export { default as UiEmptyState } from "./UiEmptyState.vue";
export { default as UiField } from "./UiField.vue";
export { default as UiIconButton } from "./UiIconButton.vue";
export { default as UiKbd } from "./UiKbd.vue";
export { default as UiMenu } from "./UiMenu.vue";
export { default as UiModal } from "./UiModal.vue";
export { default as UiNumberField } from "./UiNumberField.vue";
export { default as UiProgress } from "./UiProgress.vue";
export { default as UiSection } from "./UiSection.vue";
export { default as UiSegmented } from "./UiSegmented.vue";
export { default as UiSelect } from "./UiSelect.vue";
export { default as UiSlider } from "./UiSlider.vue";
export { default as UiSpinner } from "./UiSpinner.vue";
export { default as UiSplitButton } from "./UiSplitButton.vue";
export { default as UiSwitch } from "./UiSwitch.vue";
export { default as UiTabs } from "./UiTabs.vue";
export { default as UiTextField } from "./UiTextField.vue";

export { vTooltip } from "./tooltip";
export type { TooltipOptions, TooltipPlacement, TooltipValue } from "./tooltip";

export { hasDismissLayer, pushDismissLayer, usePopover } from "./usePopover";
export type { PopoverCloseReason, PopoverPlacement, UsePopoverOptions, UsePopoverReturn } from "./usePopover";

export type {
  UiButtonVariant,
  UiIcon,
  UiMenuItem,
  UiSegmentedOption,
  UiSelectOption,
  UiSize,
  UiTabItem,
  UiTone,
  UiValue,
} from "./types";
