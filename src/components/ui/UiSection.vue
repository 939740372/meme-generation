<script setup lang="ts">
import { ref, useId, watch, type Component } from "vue";
import { ChevronRight } from "@lucide/vue";

const props = withDefaults(
  defineProps<{
    title: string;
    icon?: Component;
    description?: string;
    /** 可折叠（标题行变为按钮，左侧显示箭头）。 */
    collapsible?: boolean;
    /** 非折叠时把标题渲染为该 id 控件的 <label>（如头部的总开关 UiSwitch），点击标题即切换该控件。 */
    titleFor?: string;
    /** v-model:open；不绑定时组件自行维护展开状态（初始为 defaultOpen）。 */
    open?: boolean;
    defaultOpen?: boolean;
  }>(),
  {
    icon: undefined,
    description: undefined,
    collapsible: false,
    titleFor: undefined,
    open: undefined,
    defaultOpen: true,
  },
);

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const uid = useId();
const titleId = `${uid}-title`;
const bodyId = `${uid}-body`;
const innerOpen = ref(props.open ?? props.defaultOpen);

watch(
  () => props.open,
  (value) => {
    if (value !== undefined) innerOpen.value = value;
  },
);

function toggle(): void {
  const next = !innerOpen.value;
  innerOpen.value = next;
  emit("update:open", next);
}
</script>

<template>
  <section
    class="ui-section"
    :class="{ 'is-collapsible': collapsible, 'is-collapsed': collapsible && !innerOpen }"
    :aria-labelledby="titleId"
  >
    <header class="ui-section__header">
      <button
        v-if="collapsible"
        type="button"
        class="ui-section__heading ui-section__toggle"
        :aria-expanded="innerOpen"
        :aria-controls="bodyId"
        @click="toggle"
      >
        <ChevronRight class="ui-section__chevron" :size="14" :stroke-width="1.75" aria-hidden="true" />
        <component :is="icon" v-if="icon" class="ui-section__icon" :size="14" :stroke-width="1.75" />
        <span :id="titleId" class="ui-section__title">{{ title }}</span>
        <slot name="badge" />
      </button>
      <div v-else class="ui-section__heading">
        <component :is="icon" v-if="icon" class="ui-section__icon" :size="14" :stroke-width="1.75" />
        <h3 :id="titleId" class="ui-section__title">
          <label v-if="titleFor" :for="titleFor" class="ui-section__title-label">{{ title }}</label>
          <template v-else>{{ title }}</template>
        </h3>
        <slot name="badge" />
      </div>
      <div v-if="$slots.actions" class="ui-section__actions"><slot name="actions" /></div>
    </header>
    <p v-if="description && (!collapsible || innerOpen)" class="ui-section__description">{{ description }}</p>
    <div v-show="!collapsible || innerOpen" :id="bodyId" class="ui-section__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.ui-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--surface-2);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.ui-section__header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 36px;
  padding: var(--space-1-5) var(--space-3);
}

.ui-section__heading {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  padding: 0;
  margin: 0;
  font-family: inherit;
  color: var(--text-2);
  text-align: left;
  background: transparent;
  border: 0;
}

.ui-section__toggle {
  align-self: stretch;
  margin: calc(var(--space-1-5) * -1) calc(var(--space-3) * -1);
  margin-right: 0;
  padding: var(--space-1-5) 0 var(--space-1-5) var(--space-3);
  border-radius: var(--radius-md) 0 0 var(--radius-md);
  outline: none;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
  transition: color var(--dur-1) var(--ease-out);
}

.ui-section__toggle:hover {
  color: var(--text-1);
}

.ui-section__toggle.ui-section__toggle:focus-visible {
  box-shadow: var(--focus-ring);
}

.ui-section__chevron {
  margin-left: -2px;
  color: var(--text-3);
  transform: rotate(90deg);
  transition:
    transform var(--dur-2) var(--ease-out),
    color var(--dur-1) var(--ease-out);
}

.is-collapsed .ui-section__chevron {
  transform: rotate(0deg);
}

.ui-section__toggle:hover .ui-section__chevron {
  color: var(--text-2);
}

.ui-section__icon {
  color: var(--text-3);
}

.ui-section__title {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-tight);
  color: inherit;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ui-section__title-label {
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
}

.ui-section__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--space-1);
  margin-right: calc(var(--space-1) * -1);
}

.ui-section__description {
  padding: 0 var(--space-3);
  margin: calc(var(--space-1) * -1) 0 var(--space-1);
  font-size: var(--fs-sm);
  line-height: var(--lh-normal);
  color: var(--text-3);
}

.ui-section__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-0-5) var(--space-3) var(--space-3);
  animation: ui-fade-in var(--dur-2) var(--ease-out);
}
</style>
