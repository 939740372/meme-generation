// 通用文件导入（视频停留在剪辑模式；图片 / GIF / WebP 直接进入逐帧模式）单元测试：`pnpm test:unit`。
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { calls, callsOf, fakeFrameSet, handlers, installTauriMock, settle } from "./support/tauriMock.ts";

installTauriMock();

const desktop = await import("../src/lib/desktop.ts");
const workspace = await import("../src/state/workspace.ts");
const frames = await import("../src/state/frames.ts");
const media = await import("../src/state/media.ts");
const playback = await import("../src/state/playback.ts");
const timeline = await import("../src/state/timeline.ts");
const exportSettings = await import("../src/state/exportSettings.ts");
const session = await import("../src/state/session.ts");
const ui = await import("../src/state/ui.ts");

function setupBaseHandlers(selectedPath: string, probed: desktop.MediaInfo): void {
  handlers.clear();
  handlers.set("plugin:dialog|open", () => selectedPath);
  handlers.set("media_probe", () => probed);
  handlers.set("extract_video_frame", () => "data:image/jpeg;base64,/9j/4AAQ");
  handlers.set("release_frames", () => null);
  handlers.set("extract_frames", (args) => {
    const plan = args.plan as { startSecs: number; endSecs: number; fps: number };
    const count =
      probed.mediaKind === "image"
        ? 1
        : Math.max(1, Math.round((plan.endSecs - plan.startSecs) * plan.fps));
    return fakeFrameSet({
      taskId: String(args.taskId),
      dir: `/tmp/frames/${String(args.taskId)}`,
      startSecs: plan.startSecs,
      fps: plan.fps,
      frameCount: count,
    });
  });
}

beforeEach(() => {
  calls.length = 0;
  frames.resetFrameEditor();
  media.media.value = null;
  media.inputPath.value = "";
  timeline.startSecs.value = 0;
  timeline.endSecs.value = 3;
  session.status.value = "idle";
  session.errorMessage.value = "";
  ui.toastText.value = "";
});

afterEach(() => {
  ui.clearToastTimer();
});

describe("file import routing and defaults", () => {
  test("pickMedia offers combined, image/animated, and video filters", async () => {
    handlers.clear();
    handlers.set("plugin:dialog|open", () => null);
    await desktop.pickMedia();
    const dialogCalls = callsOf("plugin:dialog|open");
    assert.equal(dialogCalls.length, 1);
    const options = dialogCalls[0].options as { filters: Array<{ name: string; extensions: string[] }> };
    assert.equal(options.filters.length, 3);
    const allExt = new Set(options.filters[0].extensions);
    for (const ext of ["mp4", "mov", "gif", "webp", "png", "jpg", "jpeg", "apng", "avif"]) {
      assert.ok(allExt.has(ext), `combined filter should include ${ext}`);
    }
  });

  test("importing a video stays in clip mode and does not auto-extract frames", async () => {
    setupBaseHandlers("/videos/clip.mp4", {
      path: "/videos/clip.mp4",
      fileName: "clip.mp4",
      format: "mov,mp4,m4a,3gp,3g2,mj2",
      durationSecs: 10,
      width: 1280,
      height: 720,
      fps: 30,
      hasAudio: true,
      mediaKind: "video",
    });

    await workspace.chooseFile();
    await settle();

    assert.equal(frames.frameMode.value, "clip");
    assert.equal(callsOf("extract_frames").length, 0);
    assert.equal(playback.isNativeVideoSupported.value, true);
    assert.equal(timeline.startSecs.value, 0);
    assert.equal(timeline.endSecs.value, 3);
    assert.equal(media.mediaDurationLabel.value, "10.00 秒");
    assert.equal(media.mediaFpsLabel.value, "30.00 帧/秒");
  });

  test("importing a static image enters frame mode directly with 1 frame and preserves small width", async () => {
    timeline.startSecs.value = 2; // ensure startSecs resets to 0
    setupBaseHandlers("/images/meme.png", {
      path: "/images/meme.png",
      fileName: "meme.png",
      format: "png_pipe",
      durationSecs: 1,
      width: 180,
      height: 180,
      fps: 0,
      hasAudio: false,
      mediaKind: "image",
      frameCount: 1,
    });

    await workspace.chooseFile();
    await settle();

    assert.equal(frames.frameMode.value, "frames");
    assert.equal(callsOf("extract_frames").length, 1);
    assert.equal(frames.frameCount.value, 1);
    assert.equal(playback.isNativeVideoSupported.value, false);
    assert.equal(timeline.startSecs.value, 0);
    assert.equal(timeline.endSecs.value, 1);
    assert.equal(exportSettings.outputWidth.value, 180);
    assert.equal(media.mediaDurationLabel.value, "静态图片");
    assert.equal(media.mediaFpsLabel.value, "单帧");
  });

  test("importing an animated GIF or WebP enters frame mode directly and keeps full duration and native fps", async () => {
    timeline.startSecs.value = 1.5;
    setupBaseHandlers("/images/dance.webp", {
      path: "/images/dance.webp",
      fileName: "dance.webp",
      format: "webp_anim",
      durationSecs: 4.5,
      width: 240,
      height: 240,
      fps: 10,
      hasAudio: false,
      mediaKind: "animated-image",
      frameCount: 45,
    });

    await workspace.chooseFile();
    await settle();

    assert.equal(frames.frameMode.value, "frames");
    assert.equal(callsOf("extract_frames").length, 1);
    assert.equal(frames.frameCount.value, 45);
    assert.equal(playback.isNativeVideoSupported.value, false);
    assert.equal(timeline.startSecs.value, 0);
    assert.equal(timeline.endSecs.value, 4.5);
    assert.equal(exportSettings.fps.value, 10);
    assert.equal(exportSettings.outputWidth.value, 240);
  });
});

describe("drag-and-drop file import", () => {
  test("isSupportedMediaPath validates video, image and animated extensions across OS path styles", () => {
    for (const p of [
      "/Users/demo/video.MP4",
      "C:\\Users\\demo\\clip.mov",
      "/tmp/sticker.png",
      "/tmp/photo.JPEG",
      "/tmp/meme.gif",
      "/tmp/anim.webp",
      "/tmp/anim.apng",
      "/tmp/anim.avif",
    ]) {
      assert.equal(desktop.isSupportedMediaPath(p), true, `expected ${p} to be supported`);
    }
    for (const p of ["", "/tmp/readme.txt", "C:\\docs\\report.pdf", "/tmp/folder", "/tmp/.hidden"]) {
      assert.equal(desktop.isSupportedMediaPath(p), false, `expected ${p} to be unsupported`);
    }
  });

  test("dropping a video loads it in clip mode", async () => {
    setupBaseHandlers("/videos/drop.mp4", {
      path: "/videos/drop.mp4",
      fileName: "drop.mp4",
      format: "mov,mp4,m4a,3gp,3g2,mj2",
      durationSecs: 6,
      width: 640,
      height: 360,
      fps: 24,
      hasAudio: true,
      mediaKind: "video",
    });

    await workspace.handleDroppedPaths(["/videos/drop.mp4"]);
    await settle();

    assert.equal(media.inputPath.value, "/videos/drop.mp4");
    assert.equal(frames.frameMode.value, "clip");
    assert.equal(callsOf("extract_frames").length, 0);
  });

  test("dropping mixed files picks the first supported image/gif and enters frame mode", async () => {
    setupBaseHandlers("/images/cat.webp", {
      path: "/images/cat.webp",
      fileName: "cat.webp",
      format: "webp_anim",
      durationSecs: 2,
      width: 200,
      height: 200,
      fps: 10,
      hasAudio: false,
      mediaKind: "animated-image",
      frameCount: 20,
    });

    await workspace.handleDroppedPaths(["/tmp/notes.txt", "/images/cat.webp", "/videos/other.mp4"]);
    await settle();

    assert.equal(media.inputPath.value, "/images/cat.webp");
    assert.equal(frames.frameMode.value, "frames");
    assert.equal(frames.frameCount.value, 20);
  });

  test("dropping unsupported files shows error toast without disturbing current media", async () => {
    setupBaseHandlers("/videos/keep.mp4", {
      path: "/videos/keep.mp4",
      fileName: "keep.mp4",
      format: "mov,mp4,m4a,3gp,3g2,mj2",
      durationSecs: 5,
      width: 640,
      height: 360,
      fps: 30,
      hasAudio: true,
      mediaKind: "video",
    });
    await workspace.handleDroppedPaths(["/videos/keep.mp4"]);
    await settle();
    calls.length = 0;

    await workspace.handleDroppedPaths(["/tmp/readme.txt"]);
    assert.equal(media.inputPath.value, "/videos/keep.mp4");
    assert.equal(callsOf("media_probe").length, 0);
    assert.match(ui.toastText.value, /不支持该文件格式/);
  });

  test("dropping while busy ignores the drop and notifies the user", async () => {
    session.status.value = "rendering";
    await workspace.handleDroppedPaths(["/images/cat.png"]);
    assert.equal(callsOf("media_probe").length, 0);
    assert.match(ui.toastText.value, /正在处理任务/);
  });
});
