// src/state 中逐帧编辑器的状态流程测试（frames.ts / workspace.ts / render.ts / history.ts）：`pnpm test:unit`。
// 通过 tests/support/tauriMock.ts 替换 Tauri IPC，不启动 FFmpeg；导出结果由 Rust 测试覆盖。
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { calls, callsOf, fakeFrameSet, handlers, installTauriMock, settle, sleep } from "./support/tauriMock.ts";

installTauriMock();

const frames = await import("../src/state/frames.ts");
const workspace = await import("../src/state/workspace.ts");
const render = await import("../src/state/render.ts");
const history = await import("../src/state/history.ts");
const session = await import("../src/state/session.ts");
const media = await import("../src/state/media.ts");
const timeline = await import("../src/state/timeline.ts");
const exportSettings = await import("../src/state/exportSettings.ts");
const textLayers = await import("../src/state/textLayers.ts");
const effects = await import("../src/state/effects.ts");
const crop = await import("../src/state/crop.ts");
const sticker = await import("../src/state/sticker.ts");
const audio = await import("../src/state/audio.ts");
const ui = await import("../src/state/ui.ts");

const VIDEO = "/videos/sample.mp4";

/** extract_frames 的帧数（null = 按计划推算 (end − start) × fps）。 */
let extractedFrameCount: number | null = null;
let extractionSeq = 0;

function defaultHandlers(): void {
  handlers.clear();
  handlers.set("extract_frames", (args) => {
    const plan = args.plan as { startSecs: number; endSecs: number; fps: number };
    const count = extractedFrameCount ?? Math.round((plan.endSecs - plan.startSecs) * plan.fps);
    extractionSeq += 1;
    return fakeFrameSet({
      taskId: String(args.taskId),
      dir: `/tmp/frames/${String(args.taskId)}-${extractionSeq}`,
      startSecs: plan.startSecs,
      fps: plan.fps,
      frameCount: count,
    });
  });
  handlers.set("release_frames", () => null);
  handlers.set("cancel_render", () => {
    throw { code: "TASK_NOT_FOUND", message: "" };
  });
  handlers.set("render_gif", () => "render-1");
  handlers.set("media_probe", (args) => ({
    path: String(args.path),
    fileName: "other.mp4",
    format: "mp4",
    durationSecs: 8,
    width: 1280,
    height: 720,
    fps: 30,
    hasAudio: true,
  }));
}

function loadVideo(options: { start?: number; end?: number; fps?: number } = {}): void {
  media.media.value = {
    path: VIDEO,
    fileName: "sample.mp4",
    format: "mp4",
    durationSecs: 30,
    width: 1280,
    height: 720,
    fps: 30,
    hasAudio: true,
  };
  media.inputPath.value = VIDEO;
  exportSettings.outputPath.value = "/out/sample.gif";
  exportSettings.outputWidth.value = 320;
  exportSettings.fps.value = options.fps ?? 12;
  timeline.startSecs.value = options.start ?? 0;
  timeline.endSecs.value = options.end ?? 3;
  effects.currentVideoFilter.value = "none";
  crop.useCrop.value = false;
}

async function enterFrames(): Promise<void> {
  await frames.enterFrameMode();
  await settle();
  assert.equal(frames.frameMode.value, "frames");
  assert.equal(frames.frameExtraction.value.status, "ready");
}

beforeEach(() => {
  calls.length = 0;
  extractedFrameCount = null;
  defaultHandlers();
  loadVideo();
  textLayers.useText.value = false;
  textLayers.textLayers.value = [
    {
      id: "layer-1",
      text: "输入文字",
      x: 20,
      y: 40,
      size: 28,
      color: "#ffffff",
      strokeWidth: 2,
      strokeColor: "#000000",
      useBox: false,
      boxColor: "#000000",
      boxOpacity: 0.6,
      visible: true,
      rotation: 0,
      arcRadius: 0,
      isItalic: false,
      shadowOffset: 0,
      shadowColor: "#000000",
    },
  ];
  session.status.value = "ready";
  session.errorMessage.value = "";
  session.taskId.value = null;
});

afterEach(async () => {
  frames.pauseFrames();
  frames.resetFrameEditor();
  await settle();
});

describe("extraction lifecycle", () => {
  test("entering frame mode extracts once and reuses a fresh set", async () => {
    await enterFrames();
    assert.equal(frames.frameCount.value, 36);
    frames.exitFrameMode();
    await enterFrames();
    assert.equal(callsOf("extract_frames").length, 1, "unchanged baseline reuses the set");
  });

  test("a re-extraction releases the superseded set and a late result is released too", async () => {
    await enterFrames();
    const firstDir = frames.frameSet.value!.dir;
    // 慢的抽帧：被更新的参数取代后才返回
    let resolveSlow: (value: unknown) => void = () => {};
    const fast = handlers.get("extract_frames")!;
    handlers.set("extract_frames", (args) => new Promise((resolve) => (resolveSlow = () => resolve(fast(args)))));
    const slow = frames.retryFrameExtraction();
    await settle();
    handlers.set("extract_frames", fast);
    exportSettings.fps.value = 10;
    const ok = await frames.startExtraction();
    assert.equal(ok, true);
    assert.equal(frames.frameCount.value, 30);
    assert.ok(callsOf("release_frames").some((args) => args.dir === firstDir), "old set released on adopt");
    resolveSlow(null);
    assert.equal(await slow, false);
    await settle();
    const released = callsOf("release_frames").map((args) => String(args.dir));
    assert.equal(released.length, 2, "late result of the superseded job is released");
    assert.ok(callsOf("cancel_render").length >= 1, "superseded job is cancelled");
    assert.notEqual(released[1], frames.frameSet.value!.dir);
  });
});

describe("selection follows playback (FR-04)", () => {
  test("pausing leaves the selection on the frame on screen", async () => {
    await enterFrames();
    frames.selectFrame(0);
    frames.selectFrame(4, { extend: true });
    frames.playFrames();
    await sleep(300);
    frames.pauseFrames();
    const current = frames.currentFrame.value;
    assert.ok(current > 0, "playback advanced");
    assert.deepEqual(frames.selection.value, { start: current, end: current });
    assert.equal(frames.selectionInfo.value?.start, current);
    assert.equal(frames.setSelectionSkipped(true), true);
    assert.deepEqual([...frames.resolvedFrameEdits.value.skipped.keys()], [current]);
  });
});

describe("stale or failed frame sets are not editable (UI-1)", () => {
  test("missing frame files stop playback, hide the selection and block navigation and edits", async () => {
    await enterFrames();
    frames.selectFrame(3);
    frames.playFrames();
    assert.equal(frames.isFramePlaying.value, true);
    frames.reportFrameImageError();
    assert.equal(frames.isFramePlaying.value, false);
    assert.equal(frames.frameExtraction.value.status, "failed");
    assert.equal(frames.selectionInfo.value, null);
    const before = frames.currentFrame.value;
    frames.stepFrame(1);
    frames.goToLastFrame();
    assert.equal(frames.currentFrame.value, before);
    frames.playFrames();
    assert.equal(frames.isFramePlaying.value, false);
    assert.equal(frames.setSelectionSkipped(true), false);
    assert.equal(frames.addTextForSelection(), null);
    assert.equal(frames.hasFrameEdits.value, false);
    // 重新抽帧后恢复
    assert.equal(await frames.retryFrameExtraction(), true);
    assert.notEqual(frames.selectionInfo.value, null);
  });

  test("starting an extraction stops frame playback", async () => {
    await enterFrames();
    frames.playFrames();
    let resolve: (value: unknown) => void = () => {};
    const fast = handlers.get("extract_frames")!;
    handlers.set("extract_frames", (args) => new Promise((r) => (resolve = () => r(fast(args)))));
    const pending = frames.retryFrameExtraction();
    assert.equal(frames.isFramePlaying.value, false);
    assert.equal(frames.selectionInfo.value, null);
    await settle();
    resolve(null);
    assert.equal(await pending, true);
  });
});

describe("timing limits (STATE-4)", () => {
  test("un-skipping frames whose dormant holds would exceed 3600 output frames is refused", async () => {
    loadVideo({ start: 0, end: 20, fps: 30 });
    await enterFrames();
    assert.equal(frames.frameCount.value, 600);
    const select = (a: number, b: number) => {
      frames.selectFrame(a);
      frames.selectFrame(b, { extend: true });
    };
    select(0, 29);
    assert.equal(frames.setSelectionHold(60), true); // 600 + 30 × 59 = 2370
    assert.equal(frames.setSelectionSkipped(true), true); // 定格暂不生效：570
    select(30, 59);
    assert.equal(frames.setSelectionHold(60), true); // 570 + 1770 = 2340
    select(0, 29);
    assert.equal(frames.setSelectionSkipped(false), false, "would be 600 + 3540 = 4140");
    assert.equal(ui.toastTone.value, "error");
    assert.equal(frames.outputFrameCount.value, 2340);
    select(0, 0);
    assert.equal(frames.setSelectionSkipped(false), true, "one frame back: 2340 + 60 = 2400");
  });
});

describe("display helpers without an exact frame set (STATE-2)", () => {
  test("a layer on the real last frame is not reported as ignored when only the estimate is known", () => {
    loadVideo({ start: 0.5, end: 1.54, fps: 10 });
    textLayers.useText.value = true;
    textLayers.textLayers.value[0].frameSpan = { startMs: 1500, endMs: 1500 };
    assert.equal(frames.frameTiming.value.exact, false);
    assert.equal(frames.frameTiming.value.frameCount, 10);
    assert.equal(frames.outOfRangeTextLayerCount.value, 0);
    assert.deepEqual(frames.layerFrameNumbers(textLayers.textLayers.value[0]), { from: 10, to: 10 });
    assert.equal(frames.needsFrameSetForExport.value, true, "export calibrates and includes it");
    // 真正在片段之外的图层仍被报告
    textLayers.textLayers.value[0].frameSpan = { startMs: 5000, endMs: 6000 };
    assert.equal(frames.outOfRangeTextLayerCount.value, 1);
    assert.equal(frames.layerFrameNumbers(textLayers.textLayers.value[0]), null);
  });
});

describe("exact preview cancellation (contract-3)", () => {
  test("dismissing an exact preview cancels its FFmpeg task", async () => {
    await enterFrames();
    let release: (value: unknown) => void = () => {};
    handlers.set("render_frame_preview", () => new Promise((resolve) => (release = resolve)));
    handlers.set("cancel_render", () => {
      release("data:image/png;base64,");
      return null;
    });
    frames.requestExactPreview();
    await sleep(260);
    const [request] = callsOf("render_frame_preview");
    assert.ok(request, "preview requested after the debounce");
    assert.match(String(request.taskId), /^[A-Za-z0-9_-]{1,64}$/);
    frames.dismissExactPreview();
    assert.deepEqual(
      callsOf("cancel_render").map((args) => args.taskId),
      [request.taskId],
    );
    await settle();
    assert.equal(frames.exactPreview.value, null, "the cancelled result is discarded");
    // 已完成的预览不再取消
    handlers.set("render_frame_preview", () => "data:image/png;base64,AAAA");
    frames.requestExactPreview();
    await sleep(260);
    await settle();
    assert.equal(frames.exactPreview.value?.dataUrl, "data:image/png;base64,AAAA");
    frames.dismissExactPreview();
    assert.equal(callsOf("cancel_render").length, 1);
  });
});

describe("export retry after FRAME_EDITS_STALE (STATE-1)", () => {
  test("a re-check that blocks the export ends in failed, not a stuck rendering status", async () => {
    await enterFrames();
    frames.selectFrame(0);
    frames.selectFrame(34, { extend: true });
    assert.equal(frames.setSelectionSkipped(true), true); // 只保留第 36 帧
    frames.exitFrameMode();
    let renders = 0;
    handlers.set("render_gif", () => {
      renders += 1;
      throw { code: "FRAME_EDITS_STALE", message: "帧集已过期" };
    });
    // 源文件变短：重新抽帧只剩 20 帧，全部被跳过
    extractedFrameCount = 20;
    await render.startRender();
    assert.equal(renders, 1);
    assert.equal(callsOf("extract_frames").length, 2, "recalibrated once");
    assert.equal(session.status.value, "failed");
    assert.equal(session.isBusy.value, false);
    assert.equal(workspace.canRender.value, true);
    assert.notEqual(session.errorMessage.value, "");
  });

  test("a successful re-check retries the export once", async () => {
    await enterFrames();
    frames.selectFrame(2);
    frames.setSelectionSkipped(true);
    frames.exitFrameMode();
    let renders = 0;
    handlers.set("render_gif", () => {
      renders += 1;
      if (renders === 1) throw { code: "FRAME_EDITS_STALE", message: "" };
      return "render-2";
    });
    await render.startRender();
    assert.equal(renders, 2);
    assert.equal(session.status.value, "rendering");
    assert.equal(session.taskId.value, "render-2");
    const plans = callsOf("render_gif").map((args) => args.plan as { frameEdits?: { skippedFrames: number[] } });
    assert.deepEqual(plans[1].frameEdits?.skippedFrames, [2]);
  });
});

describe("history 载入参数 (STATE-3 / contract-1 / UI-4)", () => {
  const otherPlan = () => ({
    ...workspace.buildRenderPlan(),
    inputPath: "/videos/other.mp4",
    textOverlay: null,
    textLayers: null,
  });

  test("loading a plan of another video without text turns kept ranged layers into all-frame layers", async () => {
    textLayers.useText.value = true;
    textLayers.textLayers.value[0].frameSpan = { startMs: 667, endMs: 833 };
    const plan = otherPlan();
    await history.loadHistoryPlan({
      id: "h1",
      fileName: "other.gif",
      filePath: "/out/other.gif",
      outputBytes: 1,
      timestamp: 1,
      plan,
    });
    assert.equal(media.inputPath.value, "/videos/other.mp4");
    assert.equal(textLayers.useText.value, false);
    assert.equal(textLayers.textLayers.value[0].frameSpan, undefined);
  });

  test("loading a plan of the same video keeps ranged layers", async () => {
    textLayers.useText.value = true;
    textLayers.textLayers.value[0].frameSpan = { startMs: 667, endMs: 833 };
    const plan = { ...workspace.buildRenderPlan(), textOverlay: null, textLayers: null };
    await history.loadHistoryPlan({ id: "h2", fileName: "a", filePath: "/out/a.gif", outputBytes: 1, timestamp: 1, plan });
    assert.deepEqual(textLayers.textLayers.value[0].frameSpan, { startMs: 667, endMs: 833 });
  });

  test("loading parameters in frame mode returns to clip mode first", async () => {
    await enterFrames();
    const plan = { ...workspace.buildRenderPlan(), fps: 30, endSecs: 25 };
    await history.loadHistoryPlan({ id: "h3", fileName: "a", filePath: "/out/a.gif", outputBytes: 1, timestamp: 1, plan });
    assert.equal(frames.frameMode.value, "clip");
    await sleep(350);
    assert.equal(callsOf("extract_frames").length, 1, "no forced re-extraction in frame mode");
  });
});

/** feature/modern-desktop-ui 的 buildRenderPlan（逐字复制），用于确认没有逐帧内容时计划逐字节不变。 */
function legacyBuildRenderPlan(): Record<string, unknown> {
  const l0 = textLayers.textLayers.value;
  const finalOut = exportSettings.ensureFormatExtension(
    exportSettings.outputPath.value.trim(),
    exportSettings.exportFormat.value,
  );
  const activeLayers = l0
    .filter((l) => l.visible && l.text.trim().length > 0)
    .map((l) => ({
      id: l.id,
      text: l.text,
      x: Number(l.x),
      y: Number(l.y),
      size: Number(l.size),
      color: l.color,
      strokeWidth: Number(l.strokeWidth),
      strokeColor: l.strokeColor,
      useBox: Boolean(l.useBox),
      boxColor: l.boxColor,
      boxOpacity: Number(l.boxOpacity),
      visible: true,
      rotation: l.rotation ? Number(l.rotation) : 0,
      arcRadius: l.arcRadius ? Number(l.arcRadius) : 0,
      isItalic: Boolean(l.isItalic),
      shadowOffset: l.shadowOffset ? Number(l.shadowOffset) : 0,
      shadowColor: l.shadowColor || "#000000",
    }));
  const adj = effects.imageAdjustments;
  return {
    inputPath: media.inputPath.value,
    outputPath: finalOut,
    format: exportSettings.exportFormat.value,
    includeAudio: exportSettings.includeAudio.value,
    hwAccel: exportSettings.hwAccelPolicy.value,
    startSecs: Number(timeline.startSecs.value),
    endSecs: Number(timeline.endSecs.value),
    crop: crop.useCrop.value ? { ...crop.crop } : null,
    outputWidth: Number(exportSettings.outputWidth.value),
    fps: Number(exportSettings.fps.value),
    quality: exportSettings.currentQuality.value,
    videoFilter: effects.currentVideoFilter.value !== "none" ? effects.currentVideoFilter.value : undefined,
    imageAdjustments: effects.hasActiveAdjustments.value
      ? {
          brightness: Number(adj.brightness),
          contrast: Number(adj.contrast),
          saturation: Number(adj.saturation),
          sharpen: Number(adj.sharpen),
          blur: Number(adj.blur),
          hue: Number(adj.hue),
          vignette: Boolean(adj.vignette),
        }
      : null,
    textOverlay: textLayers.useText.value && activeLayers.length > 0 ? activeLayers[0] : null,
    textLayers: textLayers.useText.value && activeLayers.length > 0 ? activeLayers : null,
    imageOverlay:
      sticker.useImage.value && sticker.imagePath.value
        ? {
            path: sticker.imagePath.value,
            x: Number(sticker.imageX.value),
            y: Number(sticker.imageY.value),
            width: Number(sticker.imageWidth.value),
          }
        : null,
    hasAudio: media.media.value?.hasAudio ?? true,
    bgmOverlay: audio.bgmOverlay.value,
    sourceWidth: media.media.value?.width,
    sourceHeight: media.media.value?.height,
  };
}

describe("plans without frame edits are unchanged (STATE-5)", () => {
  test("buildRenderPlan equals the UI-branch plan byte for byte", async () => {
    const cases: Array<() => void> = [
      () => {},
      () => {
        textLayers.useText.value = true;
        effects.currentVideoFilter.value = "slow05x";
        crop.useCrop.value = true;
      },
      () => {
        textLayers.useText.value = true;
        exportSettings.exportFormat.value = "mp4";
        exportSettings.outputPath.value = "/out/sample.mp4";
      },
    ];
    for (const apply of cases) {
      apply();
      assert.equal(JSON.stringify(workspace.buildRenderPlan()), JSON.stringify(legacyBuildRenderPlan()));
    }
    // 逐帧修改都在当前片段之外（暂不生效）：计划仍不含 frameEdits
    exportSettings.exportFormat.value = "gif";
    exportSettings.outputPath.value = "/out/sample.gif";
    await enterFrames();
    frames.selectFrame(5);
    frames.setSelectionSkipped(true);
    frames.exitFrameMode();
    timeline.startSecs.value = 1;
    assert.equal(frames.needsFrameSetForExport.value, false);
    assert.equal(JSON.stringify(workspace.buildRenderPlan()), JSON.stringify(legacyBuildRenderPlan()));
  });
});

describe("templates in frame mode (UI-4)", () => {
  test("keepExportPreset applies the text style but not the locked export preset", async () => {
    const templates = await import("../src/state/templates.ts");
    const { BUILTIN_TEMPLATES } = await import("../src/lib/templates.ts");
    // 自定义模板保存的是 PRESETS 中的预设 id
    const tpl = { ...BUILTIN_TEMPLATES[0], suggestedPresetId: "wechat-small" };
    exportSettings.outputWidth.value = 480;
    exportSettings.fps.value = 15;
    await enterFrames();
    const before = { fps: exportSettings.fps.value, width: exportSettings.outputWidth.value };
    templates.applyTemplate(tpl, { keepExportPreset: true });
    assert.deepEqual({ fps: exportSettings.fps.value, width: exportSettings.outputWidth.value }, before);
    assert.equal(textLayers.useText.value, true);
    await sleep(350);
    assert.equal(callsOf("extract_frames").length, 1, "no forced re-extraction");
    frames.exitFrameMode();
    templates.applyTemplate(tpl);
    assert.notDeepEqual({ fps: exportSettings.fps.value, width: exportSettings.outputWidth.value }, before);
  });
});
