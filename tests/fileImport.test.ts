// 通用文件导入（视频停留在剪辑模式；图片 / GIF / WebP 直接进入逐帧模式）单元测试：`pnpm test:unit`。
import { beforeEach, describe, test } from "node:test";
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
