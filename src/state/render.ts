// 单个导出任务的启动/取消，以及桌面端渲染事件分发（单任务 / 批量队列）。
import { ref } from "vue";
import type { TaskStatus } from "@/lib/catalog";
import {
  cancelRender,
  listenForRenderEvents,
  parseCommandError,
  renderGif,
  type RenderPlan,
} from "@/lib/desktop";
import { readableError, readableRenderError } from "@/lib/format";
import { exportFormat, outputPath } from "./exportSettings";
import { cancelExtraction, invalidateFrameSet } from "./frames";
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
import { buildRenderPlan, canRender, isPreparingFrameExport, prepareFrameExport } from "./workspace";

export const stopListening = ref<(() => void) | null>(null);

/** 当前单个导出实际提交的计划（完成后写入历史）。 */
let renderingPlan: RenderPlan | null = null;

export async function startRender(): Promise<void> {
  if (!canRender.value) {
    errorMessage.value = "请先选择文件、输出路径，并确认参数完整。";
    return;
  }

  // 新一次单个导出开始：重置导出结果卡片的关闭状态（供后续界面使用）
  exportResultDismissed.value = false;
  errorMessage.value = "";
  progress.value = 0;
  outputBytes.value = 0;

  // 逐帧修改：必要时重新抽帧校准，并做全部跳过 / 帧数上限 / MP4 原声确认等检查
  if (!(await prepareFrameExport("export"))) {
    return;
  }

  // Rust 判定帧集过期（如源文件在抽帧后被修改）时重新校准并自动重试一次
  for (let attempt = 0; ; attempt += 1) {
    status.value = "rendering";
    progress.value = 0;
    statusMessage.value = "正在启动 FFmpeg…";
    try {
      const plan = buildRenderPlan();
      outputPath.value = plan.outputPath;
      renderingPlan = plan;
      taskId.value = await renderGif(plan);
      return;
    } catch (error) {
      if (attempt === 0 && parseCommandError(error).code === "FRAME_EDITS_STALE") {
        invalidateFrameSet();
        renderingPlan = null;
        // 重新校准期间不保持“正在渲染”：prepareFrameExport 结束后恢复的是这里的状态
        status.value = "ready";
        statusMessage.value = "帧集已过期，正在重新校准逐帧修改…";
        if (await prepareFrameExport("export", { skipConfirm: true })) {
          continue;
        }
        // 校准失败或取消时 prepareFrameExport 已写入 failed / cancelled；其余（全部跳过、超过帧数上限）在这里结束
        const after = status.value as TaskStatus;
        if (after !== "failed" && after !== "cancelled") {
          status.value = "failed";
          statusMessage.value = "源视频已变化，重新校准后无法导出，导出没有开始。";
          errorMessage.value = "重新抽帧后逐帧修改不再适用（例如全部帧被跳过或超过帧数上限），请检查逐帧修改后重试。";
        }
        return;
      }
      renderingPlan = null;
      status.value = "failed";
      statusMessage.value = "FFmpeg 没有启动成功。";
      errorMessage.value = readableError(error);
      return;
    }
  }
}

export async function stopRender(): Promise<void> {
  // 导出前的逐帧校准（重新抽帧）中：取消抽帧，导出不会开始
  if (isPreparingFrameExport.value) {
    statusMessage.value = "正在取消…";
    cancelExtraction();
    return;
  }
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
            await addHistoryRecord(event.outputPath, event.outputBytes, item.plan);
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
        const renderedPlan = renderingPlan ?? undefined;
        renderingPlan = null;
        await addHistoryRecord(event.outputPath, event.outputBytes, renderedPlan);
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
