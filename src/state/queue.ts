// 批量导出队列：持久化、FIFO 串行调度、重试/移除/清空、载入队列参数。
import { computed, ref } from "vue";
import { cancelRender, parseCommandError, renderGif } from "@/lib/desktop";
import { readableError } from "@/lib/format";
import {
  createQueueItem,
  deserializeQueue,
  QUEUE_STORAGE_KEY,
  serializeQueue,
  type QueueItem,
} from "@/lib/queue";
import { loadHistoryPlan } from "./history";
import { media } from "./media";
import { isDesktop, status } from "./session";
import { showToast } from "./ui";
import { buildRenderPlan, canRender, prepareFrameExport } from "./workspace";

/** 队列项的帧集签名已过期（源文件被修改）：计划需要按当前文件重新校准。 */
const QUEUE_FRAME_EDITS_STALE =
  "逐帧修改所基于的帧集已过期（源文件或参数已变化）：请载入该任务参数后重新加入队列。";

// 队列调度状态
export const queueItems = ref<QueueItem[]>([]);
export const isQueueRunning = ref(false);
export const activeQueueItemId = ref<string | null>(null);
export const queueTaskId = ref<string | null>(null);

export const pendingQueueCount = computed(
  () => queueItems.value.filter((i) => i.status === "pending").length
);
export const renderingQueueCount = computed(
  () => queueItems.value.filter((i) => i.status === "rendering").length
);
export const completedQueueCount = computed(
  () => queueItems.value.filter((i) => i.status === "completed").length
);
export const failedQueueCount = computed(
  () => queueItems.value.filter((i) => i.status === "failed").length
);
export const hasPendingQueueItems = computed(() => pendingQueueCount.value > 0);

// 队列数据持久化与调度逻辑
export function saveQueueToStorage(): void {
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, serializeQueue(queueItems.value));
  } catch {
    // ignore
  }
}

export function loadQueueFromStorage(): void {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return;
    queueItems.value = deserializeQueue(raw);
  } catch {
    // ignore
  }
}

/** 加入导出队列；有逐帧修改时先校准帧集并做导出前检查（workspace.prepareFrameExport）。 */
export async function addToQueue(): Promise<void> {
  if (!canRender.value) {
    showToast("请先选择文件并配置有效导出参数", "error");
    return;
  }
  if (!(await prepareFrameExport("queue"))) {
    return;
  }
  const plan = buildRenderPlan();
  const inputFileName = media.value?.path.split(/[\\/]/).pop() || "clip";
  const existingPaths = new Set(queueItems.value.map((i) => i.outputPath));
  const newItem = createQueueItem(plan, inputFileName, existingPaths);
  queueItems.value.push(newItem);
  saveQueueToStorage();
  showToast(`已加入导出队列 (第 ${queueItems.value.length} 个任务)`);
}

export async function startBatchQueue(): Promise<void> {
  if (!isDesktop.value) {
    showToast("请在桌面模式下使用批量导出", "info");
    return;
  }
  if (status.value === "rendering") {
    showToast("当前已有单个任务正在转码，请稍候", "info");
    return;
  }
  if (!hasPendingQueueItems.value) {
    showToast("队列中没有待处理任务", "info");
    return;
  }
  isQueueRunning.value = true;
  showToast(`开始批量转码，共 ${pendingQueueCount.value} 个待处理任务`);
  await runQueueScheduler();
}

export async function pauseBatchQueue(): Promise<void> {
  isQueueRunning.value = false;
  showToast("已暂停队列批量转码");
  if (queueTaskId.value) {
    try {
      await cancelRender(queueTaskId.value);
    } catch {
      // ignore
    }
  }
}

export async function runQueueScheduler(): Promise<void> {
  if (!isQueueRunning.value) {
    return;
  }
  if (activeQueueItemId.value) {
    return;
  }

  const nextItem = queueItems.value.find((i) => i.status === "pending");
  if (!nextItem) {
    isQueueRunning.value = false;
    activeQueueItemId.value = null;
    queueTaskId.value = null;
    showToast("批量导出任务已全部完成！");
    return;
  }

  nextItem.status = "rendering";
  nextItem.progress = 0;
  nextItem.stageMessage = "正在启动 FFmpeg…";
  nextItem.errorMessage = undefined;
  activeQueueItemId.value = nextItem.id;
  saveQueueToStorage();

  try {
    const tid = await renderGif(nextItem.plan);
    queueTaskId.value = tid;
  } catch (error) {
    nextItem.status = "failed";
    nextItem.stageMessage = "启动失败";
    nextItem.errorMessage =
      parseCommandError(error).code === "FRAME_EDITS_STALE" ? QUEUE_FRAME_EDITS_STALE : readableError(error);
    activeQueueItemId.value = null;
    queueTaskId.value = null;
    saveQueueToStorage();
    if (isQueueRunning.value) {
      setTimeout(runQueueScheduler, 300);
    }
  }
}

export function retryQueueItem(id: string): void {
  const item = queueItems.value.find((i) => i.id === id);
  if (!item) return;
  item.status = "pending";
  item.progress = 0;
  item.errorMessage = undefined;
  item.stageMessage = "等待开始";
  saveQueueToStorage();
  showToast(`已将「${item.title}」重置为待处理`);
  if (isQueueRunning.value && !activeQueueItemId.value) {
    runQueueScheduler();
  }
}

export async function removeQueueItem(id: string): Promise<void> {
  if (activeQueueItemId.value === id && queueTaskId.value) {
    try {
      await cancelRender(queueTaskId.value);
    } catch {
      // ignore
    }
    activeQueueItemId.value = null;
    queueTaskId.value = null;
  }
  queueItems.value = queueItems.value.filter((i) => i.id !== id);
  saveQueueToStorage();
  showToast("已从队列移除");
  if (isQueueRunning.value && !activeQueueItemId.value) {
    setTimeout(runQueueScheduler, 200);
  }
}

export function clearCompletedQueue(): void {
  queueItems.value = queueItems.value.filter((i) => i.status !== "completed");
  saveQueueToStorage();
  showToast("已清空已完成队列项");
}

export async function clearAllQueue(): Promise<void> {
  if (queueTaskId.value) {
    try {
      await cancelRender(queueTaskId.value);
    } catch {
      // ignore
    }
  }
  isQueueRunning.value = false;
  activeQueueItemId.value = null;
  queueTaskId.value = null;
  queueItems.value = [];
  saveQueueToStorage();
  showToast("已清空全部队列");
}

export async function loadQueuePlan(item: QueueItem): Promise<void> {
  await loadHistoryPlan({
    id: item.id,
    fileName: item.outputPath.split(/[\\/]/).pop() || "clip",
    filePath: item.outputPath,
    outputBytes: item.outputBytes || 0,
    timestamp: item.createdAt,
    plan: item.plan,
  });
}
