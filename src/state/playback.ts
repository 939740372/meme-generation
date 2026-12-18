// 视频预览播放：原生 <video> 片段循环播放，不支持的格式降级为抽帧预览。
import { ref, watch } from "vue";
import { extractVideoFrame, getVideoAssetUrl } from "@/lib/desktop";
import { currentVideoFilter } from "./effects";
import { inputPath } from "./media";
import { isDesktop } from "./session";
import { endSecs, startSecs } from "./timeline";
import { showToast } from "./ui";

// 视频画面与动态循环预览
// previewVideoRef 为模板 ref：App.vue 模板中 ref="previewVideoRef"
export const previewVideoRef = ref<HTMLVideoElement | null>(null);
export const videoAssetUrl = ref<string>("");
export const extractedFrameUrl = ref<string>("");
export const isPreviewPlaying = ref<boolean>(false);
export const isPreviewMuted = ref<boolean>(true);
export const isNativeVideoSupported = ref<boolean>(true);
export const isExtractingFrame = ref<boolean>(false);
let frameExtractTimer: ReturnType<typeof setTimeout> | null = null;

export async function refreshExtractedFrame(targetSecs?: number): Promise<void> {
  if (!inputPath.value || !isDesktop.value) return;
  const time = targetSecs !== undefined ? targetSecs : startSecs.value;
  if (isExtractingFrame.value) return;
  isExtractingFrame.value = true;
  try {
    const frame = await extractVideoFrame(inputPath.value, time, 640);
    if (frame) {
      extractedFrameUrl.value = frame;
    }
  } catch {
    // ignore
  } finally {
    isExtractingFrame.value = false;
  }
}

export function scheduleFrameRefresh(targetSecs?: number): void {
  if (frameExtractTimer) clearTimeout(frameExtractTimer);
  frameExtractTimer = setTimeout(() => {
    refreshExtractedFrame(targetSecs);
  }, 100);
}

export function setupVideoPreview(filePath: string): void {
  if (!filePath) {
    videoAssetUrl.value = "";
    extractedFrameUrl.value = "";
    isPreviewPlaying.value = false;
    return;
  }
  isNativeVideoSupported.value = true;
  videoAssetUrl.value = getVideoAssetUrl(filePath);
  refreshExtractedFrame(startSecs.value);
}

export function togglePlayPreview(): void {
  if (!previewVideoRef.value) {
    if (!isNativeVideoSupported.value) {
      showToast("当前格式已启用逐帧高清预览，拖动时间轴即可查看每一帧", "info");
    }
    return;
  }
  if (isPreviewPlaying.value) {
    previewVideoRef.value.pause();
    isPreviewPlaying.value = false;
  } else {
    if (previewVideoRef.value.currentTime < startSecs.value || previewVideoRef.value.currentTime >= endSecs.value) {
      previewVideoRef.value.currentTime = startSecs.value;
    }
    if (currentVideoFilter.value === "fast2x") {
      previewVideoRef.value.playbackRate = 2.0;
    } else if (currentVideoFilter.value === "slow05x") {
      previewVideoRef.value.playbackRate = 0.5;
    } else {
      previewVideoRef.value.playbackRate = 1.0;
    }
    previewVideoRef.value
      .play()
      .then(() => {
        isPreviewPlaying.value = true;
      })
      .catch(() => {
        isPreviewPlaying.value = false;
      });
  }
}

export function togglePreviewMute(): void {
  isPreviewMuted.value = !isPreviewMuted.value;
}

export function handleVideoTimeUpdate(): void {
  if (!previewVideoRef.value) return;
  const cur = previewVideoRef.value.currentTime;
  if (cur >= endSecs.value || cur < startSecs.value - 0.05) {
    previewVideoRef.value.currentTime = startSecs.value;
    if (isPreviewPlaying.value) {
      previewVideoRef.value.play().catch(() => {});
    }
  }
}

export function handleVideoLoadedMetadata(): void {
  if (previewVideoRef.value) {
    previewVideoRef.value.currentTime = startSecs.value;
  }
}

export function handleVideoError(): void {
  isNativeVideoSupported.value = false;
  isPreviewPlaying.value = false;
  refreshExtractedFrame(startSecs.value);
}

// 在 App setup 中调用（保持原监听器的创建时机与组件作用域）：拖动开始时间时同步暂停中的
// 视频位置，并防抖刷新抽帧预览。
export function installPlaybackWatchers(): void {
  watch(startSecs, (newVal) => {
    if (previewVideoRef.value && !isPreviewPlaying.value) {
      try {
        previewVideoRef.value.currentTime = newVal;
      } catch {
        // ignore
      }
    }
    scheduleFrameRefresh(newVal);
  });
}
