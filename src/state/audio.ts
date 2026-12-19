// 背景音乐 / 音效混流与试听。
import { computed, ref } from "vue";
import {
  pickAudioFile,
  readFileAsDataUrl,
  type BgmOverlay,
  type BuiltinSfx,
} from "@/lib/desktop";
import { exportFormat, setExportFormat } from "./exportSettings";
import { activeInspectorTab, showToast } from "./ui";

// 音频混流与音效状态
export const builtinSfxList = ref<BuiltinSfx[]>([]);
export const selectedSfxCategory = ref<"all" | "reaction" | "drama" | "funny">("all");
export const bgmPath = ref("");
export const bgmName = ref("");
export const bgmDuration = ref(0);
export const bgmVolume = ref(100);
export const origAudioVolume = ref(100);
export const playingSfxId = ref<string | null>(null);
export const isPlayingActiveBgm = ref(false);
export const localBgmDataUrl = ref<string>("");
let sfxAudioPlayer: HTMLAudioElement | null = null;

export const filteredSfxList = computed(() => {
  if (selectedSfxCategory.value === "all") {
    return builtinSfxList.value;
  }
  return builtinSfxList.value.filter((s) => s.category === selectedSfxCategory.value);
});

export const reactionSfxCount = computed(
  () => builtinSfxList.value.filter((s) => s.category === "reaction").length
);
export const dramaSfxCount = computed(
  () => builtinSfxList.value.filter((s) => s.category === "drama").length
);
export const funnySfxCount = computed(
  () => builtinSfxList.value.filter((s) => s.category === "funny").length
);

export const bgmOverlay = computed<BgmOverlay | null>(() => {
  if (!bgmPath.value.trim()) {
    return null;
  }
  return {
    path: bgmPath.value,
    volume: bgmVolume.value / 100,
    origVolume: origAudioVolume.value / 100,
  };
});

export function togglePlaySfx(sfx: BuiltinSfx): void {
  if (playingSfxId.value === sfx.id) {
    if (sfxAudioPlayer) {
      sfxAudioPlayer.pause();
      sfxAudioPlayer.currentTime = 0;
    }
    playingSfxId.value = null;
    return;
  }
  if (sfxAudioPlayer) {
    sfxAudioPlayer.pause();
  }
  isPlayingActiveBgm.value = false;
  sfxAudioPlayer = new Audio(sfx.dataUrl);
  sfxAudioPlayer.volume = Math.min(1.0, bgmVolume.value / 100);
  playingSfxId.value = sfx.id;
  sfxAudioPlayer.play().catch(() => {});
  sfxAudioPlayer.onended = () => {
    playingSfxId.value = null;
  };
}

export async function togglePlayActiveBgm(): Promise<void> {
  if (isPlayingActiveBgm.value) {
    if (sfxAudioPlayer) {
      sfxAudioPlayer.pause();
      sfxAudioPlayer.currentTime = 0;
    }
    isPlayingActiveBgm.value = false;
    return;
  }
  if (!bgmPath.value) return;
  if (sfxAudioPlayer) {
    sfxAudioPlayer.pause();
  }
  playingSfxId.value = null;
  const matched = builtinSfxList.value.find((s) => s.path === bgmPath.value);
  let src = matched ? matched.dataUrl : localBgmDataUrl.value;
  if (!src && bgmPath.value) {
    try {
      src = (await readFileAsDataUrl(bgmPath.value)) || "";
      localBgmDataUrl.value = src;
    } catch {
      src = "";
    }
  }
  if (!src) {
    showToast("无法读取音频试听", "error");
    return;
  }
  sfxAudioPlayer = new Audio(src);
  sfxAudioPlayer.volume = Math.min(1.0, bgmVolume.value / 100);
  isPlayingActiveBgm.value = true;
  sfxAudioPlayer.play().catch(() => {
    isPlayingActiveBgm.value = false;
  });
  sfxAudioPlayer.onended = () => {
    isPlayingActiveBgm.value = false;
  };
}

export function applySfx(sfx: BuiltinSfx): void {
  if (exportFormat.value !== "mp4") {
    setExportFormat("mp4");
    showToast("已自动切换为 MP4 短视频格式以承载音效", "info");
  }
  bgmPath.value = sfx.path;
  bgmName.value = sfx.name;
  bgmDuration.value = sfx.duration;
  localBgmDataUrl.value = sfx.dataUrl;
  activeInspectorTab.value = "media";
  showToast(`已选用音效：${sfx.name}`);
}

export async function handlePickAudio(): Promise<void> {
  const file = await pickAudioFile();
  if (file) {
    if (exportFormat.value !== "mp4") {
      setExportFormat("mp4");
      showToast("已自动切换为 MP4 短视频格式以承载音频", "info");
    }
    bgmPath.value = file;
    const slashIdx = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
    bgmName.value = slashIdx >= 0 ? file.slice(slashIdx + 1) : file;
    bgmDuration.value = 0;
    readFileAsDataUrl(file).then((dataUrl) => {
      if (dataUrl) localBgmDataUrl.value = dataUrl;
    }).catch(() => {});
    showToast(`已选用自定义音频：${bgmName.value}`);
  }
}

export function clearBgm(): void {
  bgmPath.value = "";
  bgmName.value = "";
  bgmDuration.value = 0;
  localBgmDataUrl.value = "";
  if (sfxAudioPlayer) {
    sfxAudioPlayer.pause();
  }
  playingSfxId.value = null;
  isPlayingActiveBgm.value = false;
  showToast("已清除背景音乐 / 音效");
}

// 暂停当前试听（原 resetWorkspace 中直接操作 sfxAudioPlayer 的逻辑）
export function pauseSfxAudioPlayer(): void {
  if (sfxAudioPlayer) {
    sfxAudioPlayer.pause();
  }
}

// 卸载时释放试听播放器（原 onBeforeUnmount 中的逻辑）
export function disposeSfxAudioPlayer(): void {
  if (sfxAudioPlayer) {
    sfxAudioPlayer.pause();
    sfxAudioPlayer = null;
  }
}
