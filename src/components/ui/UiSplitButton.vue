<script setup lang="ts">
import { computed, type Component } from "vue";
import { ChevronDown } from "@lucide/vue";
import UiButton from "./UiButton.vue";
import UiMenu from "./UiMenu.vue";
import type { PopoverPlacement } from "./usePopover";
import type { UiMenuItem, UiSize } from "./types";

const props = withDefaults(
  defineProps<{
    variant?: "primary" | "secondary" | "tonal" | "danger";
    size?: UiSize;
    disabled?: boolean;
    /** 只禁用主按钮，下拉菜单仍可打开（菜单项各自的 disabled 照常生效）。 */
    mainDisabled?: boolean;
    /** 主按钮加载中（下拉部分仍可用，除非 disabled / menuDisabled）。 */
    loading?: boolean;
    items: UiMenuItem[];
    /** 主按钮前置图标（也可用 #icon 插槽）。 */
    icon?: Component;
    /** 下拉按钮的可读名称。 */
    menuLabel?: string;
    menuDisabled?: boolean;
    menuPlacement?: PopoverPlacement;
  }>(),
  {
    variant: "primary",
    size: "md",
    disabled: false,
    mainDisabled: false,
    loading: false,
    icon: undefined,
    menuLabel: "更多选项",
    menuDisabled: false,
    menuPlacement: "bottom-end",
  },
);

const emit = defineEmits<{
  click: [event: MouseEvent];
  select: [key: string];
}>();

const toggleDisabled = computed(() => props.disabled || props.menuDisabled || props.items.length === 0);
const chevronSize = computed(() => (props.size === "sm" ? 14 : 16));
</script>

<template>
  <div class="ui-split" :class="[`ui-split--${variant}`, `ui-split--${size}`]">
    <UiButton
      class="ui-split__main"
      :variant="variant"
      :size="size"
      :disabled="disabled || mainDisabled"
      :loading="loading"
      :icon="icon"
      @click="emit('click', $event)"
    >
      <template v-if="$slots.icon" #icon><slot name="icon" /></template>
      <slot />
    </UiButton>
    <UiMenu
      class="ui-split__menu"
      :items="items"
      :placement="menuPlacement"
      :disabled="toggleDisabled"
      @select="emit('select', $event)"
    >
      <template #default="{ triggerProps }">
        <UiButton
          class="ui-split__toggle"
          :variant="variant"
          :size="size"
          square
          :disabled="toggleDisabled"
          :aria-label="menuLabel"
          v-bind="triggerProps"
        >
          <ChevronDown :size="chevronSize" :stroke-width="1.75" />
        </UiButton>
      </template>
    </UiMenu>
  </div>
</template>

<style scoped>
.ui-split {
  display: inline-flex;
  align-items: stretch;
  vertical-align: middle;
}

.ui-split .ui-split__main {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.ui-split .ui-split__toggle {
  width: calc(var(--_h) - 4px);
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

/* 实色变体：两段之间留 1px 深色缝隙作为分隔线 */
.ui-split--primary .ui-split__menu,
.ui-split--danger .ui-split__menu {
  margin-left: 1px;
}

/* 描边/浅色变体：合并相邻描边，或以细线分隔 */
.ui-split--secondary .ui-split__menu {
  margin-left: -1px;
}

.ui-split--tonal .ui-split__menu {
  margin-left: 1px;
}
</style>
