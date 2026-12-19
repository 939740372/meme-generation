// 裁切区域与裁切比例预设。
import { reactive, ref, watch } from "vue";
import { media } from "./media";

export const useCrop = ref(false);
export const crop = reactive({ x: 0, y: 0, width: 480, height: 270 });

export function cropCenter(): void {
  if (!media.value) return;
  crop.width = Math.min(crop.width, media.value.width);
  crop.height = Math.min(crop.height, media.value.height);
  crop.x = Math.max(0, Math.min(media.value.width - crop.width, Math.floor((media.value.width - crop.width) / 2)));
  crop.y = Math.max(0, Math.min(media.value.height - crop.height, Math.floor((media.value.height - crop.height) / 2)));
}

export function cropReset(): void {
  if (!media.value) return;
  crop.x = 0;
  crop.y = 0;
  crop.width = media.value.width;
  crop.height = media.value.height;
}

export function cropSquare(): void {
  if (!media.value) return;
  const side = Math.min(media.value.width, media.value.height);
  crop.width = side;
  crop.height = side;
  cropCenter();
}

export function crop16x9(): void {
  if (!media.value) return;
  const videoAspect = media.value.width / media.value.height;
  const targetAspect = 16 / 9;
  if (videoAspect >= targetAspect) {
    crop.height = media.value.height;
    crop.width = Math.round(crop.height * targetAspect);
  } else {
    crop.width = media.value.width;
    crop.height = Math.round(crop.width / targetAspect);
  }
  cropCenter();
}

export function crop9x16(): void {
  if (!media.value) return;
  const videoAspect = media.value.width / media.value.height;
  const targetAspect = 9 / 16;
  if (videoAspect >= targetAspect) {
    crop.height = media.value.height;
    crop.width = Math.round(crop.height * targetAspect);
  } else {
    crop.width = media.value.width;
    crop.height = Math.round(crop.width / targetAspect);
  }
  cropCenter();
}

export function crop4x3(): void {
  if (!media.value) return;
  const videoAspect = media.value.width / media.value.height;
  const targetAspect = 4 / 3;
  if (videoAspect >= targetAspect) {
    crop.height = media.value.height;
    crop.width = Math.round(crop.height * targetAspect);
  } else {
    crop.width = media.value.width;
    crop.height = Math.round(crop.width / targetAspect);
  }
  cropCenter();
}

// 在 App setup 中调用（保持原监听器的创建时机与组件作用域）：裁切区域越界时收拢到视频尺寸内。
export function installCropWatchers(): void {
  watch(
    [() => crop.x, () => crop.y, () => crop.width, () => crop.height],
    ([x, y, w, h]) => {
      if (!media.value) return;
      const maxW = media.value.width;
      const maxH = media.value.height;
      if (w > maxW) crop.width = maxW;
      if (h > maxH) crop.height = maxH;
      if (crop.width > 0 && x + crop.width > maxW) {
        crop.x = Math.max(0, maxW - crop.width);
      }
      if (crop.height > 0 && y + crop.height > maxH) {
        crop.y = Math.max(0, maxH - crop.height);
      }
    }
  );
}
