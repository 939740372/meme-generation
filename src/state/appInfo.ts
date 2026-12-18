// 应用信息与远程版本更新检查。
import { computed, ref } from "vue";
import {
  checkGitHubUpdate,
  GITHUB_RELEASES_URL,
  openExternalUrl,
  type DesktopInfo,
  type UpdateInfo,
} from "@/lib/desktop";
import { isUpdateModalOpen, showToast } from "./ui";

export const desktopInfo = ref<DesktopInfo | null>(null);

// 远程版本更新检查状态
export const updateInfo = ref<UpdateInfo | null>(null);
export const isCheckingUpdate = ref(false);
export const appVersion = computed(() => desktopInfo.value?.version || "0.1.0");
export const hasNewVersion = computed(() => Boolean(updateInfo.value?.hasUpdate));

export async function handleCheckUpdate(silent = false): Promise<void> {
  if (isCheckingUpdate.value) return;
  isCheckingUpdate.value = true;
  try {
    const info = await checkGitHubUpdate(
      appVersion.value,
      desktopInfo.value?.platform || ""
    );
    updateInfo.value = info;
    if (info.hasUpdate) {
      if (!silent) {
        isUpdateModalOpen.value = true;
      } else {
        showToast(`发现新版本 v${info.latestVersion}，点击右上角版本号可一键更新`, "info");
      }
    } else if (!silent) {
      isUpdateModalOpen.value = true;
      showToast(`当前已是最新版本 (v${appVersion.value})`);
    }
  } catch {
    if (!silent) {
      isUpdateModalOpen.value = true;
      showToast("无法连接 GitHub 检查更新，可直接前往 Releases 页面查看", "error");
    }
  } finally {
    isCheckingUpdate.value = false;
  }
}

export async function handleDownloadUpdate(): Promise<void> {
  const targetUrl = updateInfo.value?.downloadUrl || GITHUB_RELEASES_URL;
  await openExternalUrl(targetUrl);
  showToast("已在浏览器中打开安装包下载链接");
}

export async function handleOpenReleasesPage(): Promise<void> {
  const pageUrl = updateInfo.value?.releasePageUrl || GITHUB_RELEASES_URL;
  await openExternalUrl(pageUrl);
}

export const runtimeLabel = computed(() =>
  desktopInfo.value
    ? "已连接 Tauri"
    : "浏览器预览",
);
