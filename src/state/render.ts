// 单个导出任务的启动/取消，以及桌面端渲染事件分发（单任务 / 批量队列）。
import { ref } from "vue";
import { cancelRender, listenForRenderEvents, renderGif } from "@/lib/desktop";
import { readableError, readableRenderError } from "@/lib/format";
import { exportFormat, outputPath } from "./exportSettings";
import { addHistoryRecord } from "./history";
import {
  activeQueueItemId,
  isQueueRunning,
  queueItems,
  queueTaskId,
  runQueueScheduler,
  saveQueueToStorage,
} from "./queue";
import {
  errorMessage,
  isDesktop,
  outputBytes,
  progress,
  status,
  statusMessage,
  taskId,
} from "./session";
import { exportResultDismissed } from "./ui";
import { buildRenderPlan, canRender } from "./workspace";

export const stopListening = ref<(() => void) | null>(null);

export async function startRender(): Promise<void> {
  if (!canRender.value) {
    errorMessage.value = "请先选择视频、输出路径，并确认参数完整。";
    return;
  }

  // 新一次单个导出开始：重置导出结果卡片的关闭状态（供后续界面使用）
  exportResultDismissed.value = false;
  errorMessage.value = "";
  progress.value = 0;
  outputBytes.value = 0;
  status.value = "rendering";
  statusMessage.value = "正在启动 FFmpeg…";

  try {
    const plan = buildRenderPlan();
    outputPath.value = plan.outputPath;
    taskId.value = await renderGif(plan);
  } catch (error) {
    status.value = "failed";
    statusMessage.value = "FFmpeg 没有启动成功。";
    errorMessage.value = readableError(error);
  }
}

export async function stopRender(): Promise<void> {
  if (!taskId.value) {
    return;
  }

  statusMessage.value = "正在取消…";
  try {
    await cancelRender(taskId.value);
  } catch (error) {
    errorMessage.value = readableError(error);
  }
}

export async function connectDesktopEvents(): Promise<void> {
  if (!isDesktop.value) {
    return;
  }

  try {
    stopListening.value = await listenForRenderEvents({
      onProgress: (event) => {
        // 队列任务事件
        if (queueTaskId.value && event.taskId === queueTaskId.value) {
          const item = queueItems.value.find((i) => i.id === activeQueueItemId.value);
          if (item) {
            item.progress = event.progress;
            item.stageMessage = event.message;
          }
          return;
        }

        if (taskId.value && event.taskId !== taskId.value) {
          return;
        }
        taskId.value = event.taskId;
        status.value = "rendering";
        progress.value = event.progress;
        statusMessage.value = event.message;
      },
      onCompleted: async (event) => {
        // 队列任务事件
        if (queueTaskId.value && event.taskId === queueTaskId.value) {
          const item = queueItems.value.find((i) => i.id === activeQueueItemId.value);
          if (item) {
            item.status = "completed";
            item.progress = 100;
            item.outputBytes = event.outputBytes;
            item.outputPath = event.outputPath;
            item.stageMessage = "已完成导出";
            saveQueueToStorage();
            await addHistoryRecord(event.outputPath, event.outputBytes);
          }
          queueTaskId.value = null;
          activeQueueItemId.value = null;
          if (isQueueRunning.value) {
            setTimeout(runQueueScheduler, 250);
          }
          return;
        }

        if (taskId.value && event.taskId !== taskId.value) {
          return;
        }
        taskId.value = event.taskId;
        status.value = "completed";
        progress.value = 100;
        outputBytes.value = event.outputBytes;
        outputPath.value = event.outputPath;
        const fmtLabel = exportFormat.value === "mp4" ? "MP4 微视频" : exportFormat.value === "avif" ? "AVIF" : exportFormat.value === "webp" ? "WebP" : "GIF";
        statusMessage.value = `${fmtLabel} 已导出，可以打开文件查看。`;
        await addHistoryRecord(event.outputPath, event.outputBytes);
      },
      onFailed: (event) => {
        // 队列任务事件
        if (queueTaskId.value && event.taskId === queueTaskId.value) {
          const item = queueItems.value.find((i) => i.id === activeQueueItemId.value);
          if (item) {
            item.status = "failed";
            item.stageMessage = "转码失败";
            item.errorMessage = readableRenderError(event.code, event.message);
            saveQueueToStorage();
          }
          queueTaskId.value = null;
          activeQueueItemId.value = null;
          if (isQueueRunning.value) {
            setTimeout(runQueueScheduler, 250);
          }
          return;
        }

        if (taskId.value && event.taskId !== taskId.value) {
          return;
        }
        taskId.value = event.taskId;
        status.value = "failed";
        statusMessage.value = "导出没有完成。";
        errorMessage.value = readableRenderError(event.code, event.message);
      },
      onCancelled: (event) => {
        // 队列任务事件
        if (queueTaskId.value && event.taskId === queueTaskId.value) {
          const item = queueItems.value.find((i) => i.id === activeQueueItemId.value);
          if (item) {
            item.status = "cancelled";
            item.stageMessage = "已取消";
            saveQueueToStorage();
          }
          queueTaskId.value = null;
          activeQueueItemId.value = null;
          if (isQueueRunning.value) {
            setTimeout(runQueueScheduler, 250);
          }
          return;
        }

        if (taskId.value && event.taskId !== taskId.value) {
          return;
        }
        taskId.value = event.taskId;
        status.value = "cancelled";
        progress.value = 0;
        statusMessage.value = event.message;
      },
    });
  } catch (error) {
    errorMessage.value = readableError(error);
  }
}
