// 当前导入的源媒体（视频 / 图片 / 动图）及其派生信息。
import { computed, ref } from "vue";
import type { MediaInfo, MediaKind } from "@/lib/desktop";

export const media = ref<MediaInfo | null>(null);
export const inputPath = ref("");

export function isDirectFrameMediaKind(kind: MediaKind | undefined): boolean {
  return kind === "image" || kind === "animated-image";
}

export const isStaticImage = computed(() => media.value?.mediaKind === "image");
export const isAnimatedImage = computed(() => media.value?.mediaKind === "animated-image");

export function getMediaScaleFactor(): number {
  if (!media.value || media.value.width <= 0) return 1;
  return Math.max(0.5, Math.min(4.0, media.value.width / 480));
}

export const mediaDuration = computed(() => media.value?.durationSecs ?? 0);
export const mediaDurationLabel = computed(() => {
  if (!media.value) return "—";
  if (media.value.mediaKind === "image") return "静态图片";
  return `${media.value.durationSecs.toFixed(2)} 秒`;
});
export const mediaFpsLabel = computed(() => {
  if (!media.value) return "未知帧率";
  if (media.value.mediaKind === "image") return "单帧";
  if (media.value.fps > 0) return `${media.value.fps.toFixed(2)} 帧/秒`;
  if (media.value.frameCount && media.value.frameCount > 0) return `${media.value.frameCount} 帧`;
  return "未知帧率";
});
