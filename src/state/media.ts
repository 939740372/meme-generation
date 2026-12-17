// 当前导入的源视频及其派生信息。
import { computed, ref } from "vue";
import type { MediaInfo } from "@/lib/desktop";

export const media = ref<MediaInfo | null>(null);
export const inputPath = ref("");

export function getMediaScaleFactor(): number {
  if (!media.value || media.value.width <= 0) return 1;
  return Math.max(0.5, Math.min(4.0, media.value.width / 480));
}

export const mediaDuration = computed(() => media.value?.durationSecs ?? 0);
export const mediaDurationLabel = computed(() =>
  media.value ? `${media.value.durationSecs.toFixed(2)} 秒` : "—",
);
export const mediaFpsLabel = computed(() =>
  media.value?.fps ? `${media.value.fps.toFixed(2)} 帧/秒` : "未知帧率",
);
