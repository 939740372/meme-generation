import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  openUrl as openerOpenUrl,
  revealItemInDir as openerRevealItemInDir,
} from "@tauri-apps/plugin-opener";

export interface DesktopInfo {
  version: string;
  platform: string;
}

export type MediaKind = "video" | "animated-image" | "image";

export interface MediaInfo {
  path: string;
  fileName: string;
  format: string;
  durationSecs: number;
  width: number;
  height: number;
  fps: number;
  hasAudio?: boolean;
  mediaKind?: MediaKind;
  frameCount?: number | null;
}

export interface CropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextOverlay {
  id?: string;
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  strokeWidth?: number;
  strokeColor?: string;
  useBox?: boolean;
  boxColor?: string;
  boxOpacity?: number;
  visible?: boolean;
  rotation?: number;
  arcRadius?: number;
  isItalic?: boolean;
  shadowOffset?: number;
  shadowColor?: string;
  /** 源顺序帧号闭区间（发给 Rust）；只在计划带 frameEdits 时有效，否则 Rust 返回 INVALID_FRAME_EDITS。 */
  frameRange?: FrameRange | null;
  /** 源视频时间锚点（毫秒，前端用于历史/队列恢复；Rust 忽略）。 */
  frameSpan?: FrameSpan | null;
}

export interface ImageOverlay {
  path: string;
  x: number;
  y: number;
  width: number;
}

export interface BuiltinSticker {
  id: string;
  name: string;
  category: "classic" | "emotion" | "bubble";
  path: string;
  dataUrl: string;
  defaultWidth: number;
}

export interface BgmOverlay {
  path: string;
  volume?: number;
  origVolume?: number;
}

export interface BuiltinSfx {
  id: string;
  name: string;
  category: "reaction" | "drama" | "funny" | string;
  path: string;
  dataUrl: string;
  duration: number;
}

export type ExportFormat = "gif" | "webp" | "avif" | "mp4";

export type HwAccelPolicy = "auto" | "disabled";

export interface HardwareAccelerationInfo {
  supported: boolean;
  engine: string;
  encoder: string;
  description: string;
}

export interface ImageAdjustments {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  sharpen?: number;
  blur?: number;
  hue?: number;
  vignette?: boolean;
}

export interface RenderPlan {
  inputPath: string;
  outputPath: string;
  startSecs: number;
  endSecs: number;
  crop: CropArea | null;
  outputWidth: number;
  fps: number;
  quality?: "low" | "medium" | "high";
  /** 可选精细压缩画质（10~100）；缺省时按 quality 三档编码。 */
  qualityLevel?: number;
  textOverlay: TextOverlay | null;
  textLayers?: TextOverlay[] | null;
  imageOverlay: ImageOverlay | null;
  format?: ExportFormat;
  videoFilter?: string;
  imageAdjustments?: ImageAdjustments | null;
  includeAudio?: boolean;
  hwAccel?: HwAccelPolicy;
  hasAudio?: boolean;
  bgmOverlay?: BgmOverlay | null;
  sourceWidth?: number;
  sourceHeight?: number;
  /** 逐帧修改（帧号形式 + 帧集签名）；没有逐帧修改时不出现该字段。 */
  frameEdits?: FrameEdits | null;
}

/* ---------- 逐帧模式（docs/features/frame-editor/design.md §4.1、§5） ---------- */

/** 源顺序帧号闭区间；仅在 RenderPlan 带 frameEdits 时有效。 */
export interface FrameRange {
  start: number;
  end: number;
}

/** 源视频时间（毫秒）闭区间；仅前端使用的编辑锚点。 */
export interface FrameSpan {
  startMs: number;
  endMs: number;
}

/** 单帧特效（叠加在画质之上，design §4.6）。 */
export type FrameEffect = "grayscale" | "invert" | "vintage" | "contrast";

/** 单帧画质覆盖（覆盖全局画质）和/或单帧特效。 */
export interface FrameOverride {
  frame: number;
  adjustments?: ImageAdjustments | null;
  effect?: FrameEffect | null;
}

/** 定格：该帧总显示次数 repeat（2..=60）。 */
export interface FrameHold {
  frame: number;
  repeat: number;
}

/** 随 RenderPlan 发送的逐帧修改（源顺序帧号）。frameCount / signature 必须原样取自抽帧结果。 */
export interface FrameEdits {
  /** 抽帧得到的真实帧数 N。 */
  frameCount: number;
  /** 抽帧返回的帧集签名（不透明字符串，不要构造或解析）。 */
  signature: string;
  overrides: FrameOverride[];
  skippedFrames: number[];
  holds: FrameHold[];
  /** 可选自定义帧序列（源顺序帧号数组，支持删帧、跨位置复制粘贴与重排）。 */
  frameSequence?: number[];
}

export interface ExtractedFrame {
  index: number;
  path: string;
  sourceMs: number;
}

export interface FrameSetResult {
  taskId: string;
  dir: string;
  width: number;
  height: number;
  fps: number;
  sampleFps: number;
  startSecs: number;
  frameCount: number;
  signature: string;
  frames: ExtractedFrame[];
}

export interface FramesProgress {
  taskId: string;
  progress: number;
  message: string;
}

export interface ExportRecord {
  id: string;
  fileName: string;
  filePath: string;
  outputBytes: number;
  timestamp: number;
  previewUrl?: string;
  plan: RenderPlan;
}

export interface RenderProgress {
  taskId: string;
  stage: "starting" | "rendering" | "finalizing";
  progress: number;
  message: string;
}

export interface RenderCompleted {
  taskId: string;
  outputPath: string;
  outputBytes: number;
}

export interface RenderFailed {
  taskId: string;
  code: string;
  message: string;
}

export interface RenderCancelled {
  taskId: string;
  message: string;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: unknown;
}

export function isDesktopRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return Boolean((window as TauriWindow).__TAURI_INTERNALS__);
}

function requireDesktopRuntime(): void {
  if (!isDesktopRuntime()) {
    throw new Error("请使用 Tauri 桌面模式访问本地文件并导出 GIF。");
  }
}

export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  if (!isDesktopRuntime()) {
    return null;
  }

  return invoke<DesktopInfo>("get_app_info");
}

export async function greetCreator(name: string): Promise<string> {
  if (!isDesktopRuntime()) {
    return "欢迎回来，" + name + "。";
  }

  return invoke<string>("greet", { name });
}

export const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi", "m4v"] as const;
export const IMAGE_AND_ANIMATED_EXTENSIONS = [
  "gif",
  "webp",
  "png",
  "jpg",
  "jpeg",
  "bmp",
  "apng",
  "avif",
] as const;
export const ALL_MEDIA_EXTENSIONS = [
  ...VIDEO_EXTENSIONS,
  ...IMAGE_AND_ANIMATED_EXTENSIONS,
] as const;

const SUPPORTED_MEDIA_EXT_SET = new Set<string>(ALL_MEDIA_EXTENSIONS);

export function isSupportedMediaPath(filePath: string): boolean {
  const clean = filePath.trim();
  if (!clean) return false;
  const lastSep = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const fileName = lastSep >= 0 ? clean.slice(lastSep + 1) : clean;
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) return false;
  return SUPPORTED_MEDIA_EXT_SET.has(fileName.slice(dotIdx + 1).toLowerCase());
}

export type FileDropEvent =
  | { type: "enter"; paths: string[] }
  | { type: "over" }
  | { type: "drop"; paths: string[] }
  | { type: "leave" };

/** 监听 Tauri 窗口原生文件拖放事件（非桌面环境返回空清理函数）。 */
export async function listenForFileDrop(
  handler: (event: FileDropEvent) => void,
): Promise<UnlistenFn> {
  if (!isDesktopRuntime()) {
    return () => {};
  }
  return getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "enter") {
      handler({ type: "enter", paths: payload.paths });
    } else if (payload.type === "over") {
      handler({ type: "over" });
    } else if (payload.type === "drop") {
      handler({ type: "drop", paths: payload.paths });
    } else {
      handler({ type: "leave" });
    }
  });
}

export async function pickMedia(): Promise<string | null> {
  requireDesktopRuntime();

  const selected = await open({
    multiple: false,
    directory: false,
    filters: [
      {
        name: "全部支持的文件（视频 / 图片 / 动图）",
        extensions: [...VIDEO_EXTENSIONS, ...IMAGE_AND_ANIMATED_EXTENSIONS],
      },
      {
        name: "图片与动图",
        extensions: [...IMAGE_AND_ANIMATED_EXTENSIONS],
      },
      {
        name: "视频",
        extensions: [...VIDEO_EXTENSIONS],
      },
    ],
  });

  return typeof selected === "string" ? selected : null;
}

export async function pickVideo(): Promise<string | null> {
  return pickMedia();
}

export async function pickPng(): Promise<string | null> {
  requireDesktopRuntime();

  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "PNG 图案", extensions: ["png"] }],
  });

  return typeof selected === "string" ? selected : null;
}

export async function pickGifOutput(defaultPath?: string): Promise<string | null> {
  return pickMediaOutput(defaultPath, "gif");
}

export async function pickMediaOutput(
  defaultPath?: string,
  format: ExportFormat = "gif",
): Promise<string | null> {
  requireDesktopRuntime();

  const filterMap: Record<ExportFormat, { name: string; extensions: string[] }> = {
    gif: { name: "GIF 经典动图", extensions: ["gif"] },
    webp: { name: "WebP 动图", extensions: ["webp"] },
    avif: { name: "AVIF 新一代动图", extensions: ["avif"] },
    mp4: { name: "MP4 视频表情", extensions: ["mp4"] },
  };

  const prioritized = [
    filterMap[format],
    ...Object.entries(filterMap)
      .filter(([k]) => k !== format)
      .map(([, v]) => v),
  ];

  return save({
    defaultPath,
    filters: prioritized,
  });
}

export function probeMedia(path: string): Promise<MediaInfo> {
  requireDesktopRuntime();
  return invoke<MediaInfo>("media_probe", { path });
}

export function renderGif(plan: RenderPlan): Promise<string> {
  requireDesktopRuntime();
  return invoke<string>("render_gif", { plan });
}

export function cancelRender(taskId: string): Promise<void> {
  requireDesktopRuntime();
  return invoke("cancel_render", { taskId });
}

/* ---------- 逐帧模式命令（frame-editor design §5） ---------- */

/**
 * 桌面命令失败：`code` 为 Rust AppError 的错误码（浏览器中为 `DESKTOP_REQUIRED`），
 * `message` 为可直接展示的中文说明，`detail` 为 Rust 返回的原始说明（可能是 FFmpeg 的英文报错）。
 */
export class DesktopCommandError extends Error {
  readonly code: string;
  readonly detail: string;

  constructor(code: string, message: string, detail = "") {
    super(message);
    this.name = "DesktopCommandError";
    this.code = code;
    this.detail = detail;
  }
}

/** 从 invoke 的拒绝值（Rust AppError `{ code, message }`、字符串或 Error）中取出错误码与说明。 */
export function parseCommandError(error: unknown): { code: string; message: string } {
  if (typeof error === "string") {
    return { code: "UNKNOWN", message: error };
  }
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown };
    return {
      code: typeof record.code === "string" && record.code ? record.code : "UNKNOWN",
      message: typeof record.message === "string" ? record.message : "",
    };
  }
  return { code: "UNKNOWN", message: "" };
}

export type FrameCommand = "extract" | "release" | "preview";

const FRAMES_DESKTOP_REQUIRED = "逐帧模式需要在 Tauri 桌面端使用。";

function withDetail(base: string, detail: string): string {
  return detail ? `${base}：${detail}` : `${base}，请检查视频文件后重试。`;
}

/** 逐帧命令错误码 → 中文说明；Rust 说明本身是中文且带具体数值时直接沿用。 */
export function readableFrameCommandError(command: FrameCommand, code: string, detail: string): string {
  switch (code) {
    case "DESKTOP_REQUIRED":
      return FRAMES_DESKTOP_REQUIRED;
    case "INVALID_TASK_ID":
      return "抽帧任务编号无效或正在使用，请重新抽帧。";
    case "TOO_MANY_FRAMES":
      return detail || "片段超过 600 帧上限，请缩短截取范围或降低帧率。";
    case "NO_FRAMES":
      return "所选片段没有可用的画面帧，请调整截取范围后重试。";
    case "CANCELLED":
      return command === "preview" ? "单帧渲染已取消。" : "抽帧已取消。";
    case "FFMPEG_FAILED":
      return withDetail(command === "preview" ? "FFmpeg 单帧渲染失败" : "FFmpeg 抽帧失败", detail);
    case "FFMPEG_UNAVAILABLE":
      return "无法启动 FFmpeg，请确认已下载 sidecar 或设置 FFMPEG_BINARY。";
    case "INVALID_FRAMES_DIR":
      return "只能释放本次运行创建的抽帧目录。";
    case "RELEASE_FAILED":
      return detail || "无法删除抽帧目录。";
    case "FRAME_OUT_OF_RANGE":
      return "该帧超出当前片段的帧范围，请重新抽帧后再试。";
    case "TIMEOUT":
      return "单帧渲染超过 30 秒，已停止。";
    case "FRAME_EDITS_STALE":
      return "逐帧修改所基于的帧集已过期（源文件、截取范围、帧率或速度已变化），请重新抽帧。";
    case "INVALID_FRAME_EDITS":
      return detail || "逐帧修改无效，请检查跳过、定格与文字显示范围。";
    case "ALL_FRAMES_SKIPPED":
      return "至少需要保留 1 帧，不能跳过全部帧。";
    case "TEMP_DIR_UNAVAILABLE":
      return "无法创建或写入临时抽帧目录，请检查磁盘空间和权限。";
    case "INPUT_NOT_FOUND":
      return "找不到源文件，它可能已被移动或删除。";
    case "TASK_FAILED":
      return "后台任务异常结束，请重试。";
    default:
      if (detail) return detail;
      if (command === "extract") return "抽帧失败，请检查视频文件后重试。";
      if (command === "preview") return "单帧精确渲染失败，请稍后重试。";
      return "无法释放抽帧目录。";
  }
}

function toFrameCommandError(command: FrameCommand, error: unknown): DesktopCommandError {
  if (error instanceof DesktopCommandError) return error;
  const { code, message } = parseCommandError(error);
  return new DesktopCommandError(code, readableFrameCommandError(command, code, message), message);
}

function requireFramesDesktop(): void {
  if (!isDesktopRuntime()) {
    throw new DesktopCommandError("DESKTOP_REQUIRED", FRAMES_DESKTOP_REQUIRED);
  }
}

/**
 * 抽取计划片段的全部画面帧（JPEG，文件序号 = 源顺序帧号）。每次调用必须使用新的 taskId
 * （`[A-Za-z0-9_-]{1,64}`）；用 `cancelRender(taskId)` 取消。每次都返回新目录，旧帧集需自行 `releaseFrames`。
 * 失败时以 DesktopCommandError 拒绝。
 */
export async function extractFrames(plan: RenderPlan, taskId: string): Promise<FrameSetResult> {
  requireFramesDesktop();
  try {
    return await invoke<FrameSetResult>("extract_frames", { plan, taskId });
  } catch (error) {
    throw toFrameCommandError("extract", error);
  }
}

/** 删除 extractFrames 返回的帧目录（目录已不存在时视为成功）。 */
export async function releaseFrames(dir: string): Promise<void> {
  requireFramesDesktop();
  try {
    await invoke("release_frames", { dir });
  } catch (error) {
    throw toFrameCommandError("release", error);
  }
}

/**
 * 以导出滤镜链（不含帧时序、倒放与 GIF 调色板）渲染源顺序第 frameIndex 帧，返回 PNG data URL。
 * 传入 taskId（`[A-Za-z0-9_-]{1,64}`，每次新建）时可用 `cancelRender(taskId)` 取消，命令随后以 CANCELLED 失败。
 */
export async function renderFramePreview(plan: RenderPlan, frameIndex: number, taskId?: string): Promise<string> {
  requireFramesDesktop();
  try {
    return await invoke<string>("render_frame_preview", taskId ? { plan, frameIndex, taskId } : { plan, frameIndex });
  } catch (error) {
    throw toFrameCommandError("preview", error);
  }
}

/** 订阅抽帧进度事件（所有任务；调用方按 taskId 过滤）。返回取消订阅函数。 */
export async function onFramesProgress(
  callback: (event: FramesProgress) => void,
): Promise<() => void> {
  requireFramesDesktop();
  try {
    return await listen<FramesProgress>("frames_progress", (event) => callback(event.payload));
  } catch (error) {
    throw toFrameCommandError("extract", error);
  }
}

export async function listenForRenderEvents(
  handlers: {
    onProgress: (event: RenderProgress) => void;
    onCompleted: (event: RenderCompleted) => void;
    onFailed: (event: RenderFailed) => void;
    onCancelled: (event: RenderCancelled) => void;
  },
): Promise<() => void> {
  requireDesktopRuntime();

  const unlisteners: UnlistenFn[] = await Promise.all([
    listen<RenderProgress>("render_progress", (event) =>
      handlers.onProgress(event.payload),
    ),
    listen<RenderCompleted>("render_completed", (event) =>
      handlers.onCompleted(event.payload),
    ),
    listen<RenderFailed>("render_failed", (event) =>
      handlers.onFailed(event.payload),
    ),
    listen<RenderCancelled>("render_cancelled", (event) =>
      handlers.onCancelled(event.payload),
    ),
  ]);

  return () => {
    unlisteners.forEach((unlisten) => unlisten());
  };
}

export async function revealFileInDir(path: string): Promise<void> {
  requireDesktopRuntime();
  await openerRevealItemInDir(path);
}

export async function copyFileToClipboard(path: string): Promise<boolean> {
  let fileCopied = false;
  if (isDesktopRuntime()) {
    try {
      await invoke("copy_file_to_clipboard", { path });
      fileCopied = true;
    } catch {
      // ignore
    }
  }
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(path);
    }
  } catch {
    // ignore
  }
  return fileCopied;
}

export async function readFileAsDataUrl(path: string): Promise<string | null> {
  if (!isDesktopRuntime()) {
    return null;
  }
  try {
    return await invoke<string>("read_file_as_data_url", { path });
  } catch {
    return null;
  }
}

export async function getBuiltinStickers(): Promise<BuiltinSticker[]> {
  if (!isDesktopRuntime()) {
    return [];
  }
  try {
    return await invoke<BuiltinSticker[]>("get_builtin_stickers");
  } catch {
    return [];
  }
}

export async function getBuiltinSfx(): Promise<BuiltinSfx[]> {
  if (!isDesktopRuntime()) {
    return [];
  }
  try {
    return await invoke<BuiltinSfx[]>("get_builtin_sfx");
  } catch {
    return [];
  }
}

export async function pickAudioFile(): Promise<string | null> {
  if (!isDesktopRuntime()) {
    return null;
  }
  const selected = await open({
    multiple: false,
    filters: [
      {
        name: "Audio Files",
        extensions: ["mp3", "wav", "m4a", "aac", "ogg"],
      },
    ],
  });
  if (!selected || Array.isArray(selected)) {
    return null;
  }
  return selected;
}

export async function getHardwareAccelerationInfo(): Promise<HardwareAccelerationInfo> {
  if (!isDesktopRuntime()) {
    return {
      supported: false,
      engine: "None",
      encoder: "libx264",
      description: "非桌面环境，使用软件压制",
    };
  }
  try {
    return await invoke<HardwareAccelerationInfo>("get_hardware_acceleration_info");
  } catch {
    return {
      supported: false,
      engine: "None",
      encoder: "libx264",
      description: "探测失败，自动使用 CPU 软件压制",
    };
  }
}

export async function extractVideoFrame(
  path: string,
  timeSecs: number,
  maxWidth?: number
): Promise<string> {
  if (!isDesktopRuntime() || !path) {
    return "";
  }
  try {
    return await invoke<string>("extract_video_frame", {
      path,
      timeSecs,
      maxWidth,
    });
  } catch {
    return "";
  }
}

export function getVideoAssetUrl(filePath: string): string {
  if (!filePath || !isDesktopRuntime()) {
    return "";
  }
  try {
    return convertFileSrc(filePath);
  } catch {
    return "";
  }
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  downloadUrl: string;
  assetName: string;
  releasePageUrl: string;
}

const GITHUB_REPO = "939740372/meme-generation";
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const GITHUB_ACTIONS_URL = `https://github.com/${GITHUB_REPO}/actions`;

export function compareSemver(current: string, latest: string): number {
  const clean = (v: string): number[] =>
    v
      .trim()
      .replace(/^[vV]/, "")
      .split("-")[0]
      .split(".")
      .map((part) => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const curParts = clean(current);
  const latParts = clean(latest);
  const len = Math.max(curParts.length, latParts.length, 3);
  for (let i = 0; i < len; i++) {
    const c = curParts[i] ?? 0;
    const l = latParts[i] ?? 0;
    if (l > c) return 1;
    if (l < c) return -1;
  }
  return 0;
}

export async function checkGitHubUpdate(
  currentVersion: string,
  platformStr = ""
): Promise<UpdateInfo> {
  const fallback: UpdateInfo = {
    hasUpdate: false,
    currentVersion,
    latestVersion: currentVersion,
    releaseName: `v${currentVersion}`,
    releaseNotes: "",
    publishedAt: "",
    downloadUrl: GITHUB_RELEASES_URL,
    assetName: "",
    releasePageUrl: GITHUB_RELEASES_URL,
  };

  const response = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    {
      headers: {
        Accept: "application/vnd.github+json",
      },
    }
  );

  if (response.status === 404) {
    // 仓库尚未创建首个 Release
    return fallback;
  }
  if (!response.ok) {
    throw new Error(`检查更新失败 (HTTP ${response.status})`);
  }

  const data = await response.json();
  const tagName = String(data.tag_name || "").trim();
  if (!tagName) {
    return fallback;
  }

  const latestVersion = tagName.replace(/^[vV]/, "");
  const hasUpdate = compareSemver(currentVersion, latestVersion) > 0;
  const releasePageUrl = String(data.html_url || GITHUB_RELEASES_URL);
  const assets: Array<{ name?: string; browser_download_url?: string }> =
    Array.isArray(data.assets) ? data.assets : [];

  const lowerPlat = (
    platformStr ||
    (typeof navigator !== "undefined" ? navigator.userAgent : "")
  ).toLowerCase();
  const isWindows = lowerPlat.includes("windows") || lowerPlat.includes("win");
  const isMac =
    lowerPlat.includes("macos") ||
    lowerPlat.includes("mac") ||
    lowerPlat.includes("darwin");

  let matchedAsset: { name?: string; browser_download_url?: string } | undefined;
  if (isWindows) {
    matchedAsset =
      assets.find((a) => a.name?.toLowerCase().endsWith("-setup.exe")) ||
      assets.find((a) => a.name?.toLowerCase().endsWith(".exe")) ||
      assets.find((a) => a.name?.toLowerCase().endsWith(".msi"));
  } else if (isMac) {
    matchedAsset = assets.find((a) => a.name?.toLowerCase().endsWith(".dmg"));
  }
  if (!matchedAsset && assets.length > 0) {
    matchedAsset = assets[0];
  }

  return {
    hasUpdate,
    currentVersion,
    latestVersion,
    releaseName: String(data.name || tagName),
    releaseNotes: String(data.body || "包含性能优化、画质精修与跨平台体验改进。"),
    publishedAt: String(data.published_at || ""),
    downloadUrl: String(matchedAsset?.browser_download_url || releasePageUrl),
    assetName: String(matchedAsset?.name || ""),
    releasePageUrl,
  };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  if (isDesktopRuntime()) {
    try {
      await openerOpenUrl(url);
      return;
    } catch {
      // fallback to window.open
    }
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
