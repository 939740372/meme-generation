// 会话级任务状态：导入/导出状态机、进度、错误信息与运行环境判断。
import { computed, ref } from "vue";
import type { TaskStatus } from "@/lib/catalog";
import { isDesktopRuntime } from "@/lib/desktop";

// 草稿恢复守卫（原 App.vue 中的 `let isRestoringDraft`）。ES 模块的导入方无法重新赋值
// 导出的 let，因此改为可变对象。它不是响应式的，语义与原变量完全一致：恢复草稿期间为
// true，由文字图层代理 setter、useImage 监听回调与草稿暂存读取。
export const restoreGuard = { active: false };

export const status = ref<TaskStatus>("idle");
export const progress = ref(0);
export const statusMessage = ref("选择一个视频开始制作。");
export const errorMessage = ref("");
export const taskId = ref<string | null>(null);
export const outputBytes = ref(0);

export const isDesktop = computed(() => isDesktopRuntime());
export const isBusy = computed(() => status.value === "probing" || status.value === "rendering");
export const statusLabel = computed(() => {
  const labels: Record<TaskStatus, string> = {
    idle: "等待导入",
    probing: "读取媒体信息",
    ready: "可以导出",
    rendering: "正在渲染",
    completed: "导出完成",
    failed: "导出失败",
    cancelled: "已取消",
  };
  return labels[status.value];
});
