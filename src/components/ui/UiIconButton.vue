<script setup lang="ts">
import { computed, type Component } from "vue";
import UiButton from "./UiButton.vue";
import { vTooltip, type TooltipPlacement } from "./tooltip";
import type { UiButtonVariant, UiSize } from "./types";

const props = withDefaults(
  defineProps<{
    /** 必填：可读名称（aria-label），默认同时作为悬停提示。 */
    label: string;
    /** 图标组件（也可用默认插槽传入图标）。 */
    icon?: Component;
    size?: UiSize;
    variant?: UiButtonVariant;
    pressed?: boolean;
    disabled?: boolean;
    loading?: boolean;
    type?: "button" | "submit" | "reset";
    /** 提示中显示的快捷键，如 "Space"。 */
    shortcut?: string;
    /** 是否显示悬停提示，默认 true。 */
    tooltip?: boolean;
    tooltipPlacement?: TooltipPlacement;
  }>(),
  {
    icon: undefined,
    size: "md",
    variant: "ghost",
    pressed: undefined,
    disabled: false,
    loading: false,
    type: "button",
    shortcut: undefined,
    tooltip: true,
    tooltipPlacement: "top",
  },
);

const emit = defineEmits<{ click: [event: MouseEvent] }>();

const iconSize = computed(() => (props.size === "sm" ? 14 : props.size === "lg" ? 18 : 16));
const tooltipValue = computed(() =>
  props.tooltip ? { text: props.label, shortcut: props.shortcut, placement: props.tooltipPlacement } : null,
);
</script>

<template>
  <UiButton
    v-tooltip="tooltipValue"
    class="ui-icon-btn"
    square
    :variant="variant"
    :size="size"
    :pressed="pressed"
    :disabled="disabled"
    :loading="loading"
    :type="type"
    :aria-label="label"
    @click="emit('click', $event)"
  >
    <slot>
      <component :is="icon" v-if="icon" :size="iconSize" :stroke-width="1.75" />
    </slot>
  </UiButton>
</template>
