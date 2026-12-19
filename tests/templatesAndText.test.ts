// 内置模板导出预设与小尺寸视频文字坐标的单元测试：`pnpm test:unit`。
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { installTauriMock } from "./support/tauriMock.ts";

installTauriMock();

const { PRESETS } = await import("../src/lib/catalog.ts");
const { BUILTIN_TEMPLATES } = await import("../src/lib/templates.ts");
const templates = await import("../src/state/templates.ts");
const exportSettings = await import("../src/state/exportSettings.ts");
const media = await import("../src/state/media.ts");
const textLayers = await import("../src/state/textLayers.ts");
const workspace = await import("../src/state/workspace.ts");
const ui = await import("../src/state/ui.ts");

function setMediaDimensions(width: number, height: number): void {
  media.media.value = {
    path: "/videos/tiny.mp4",
    fileName: "tiny.mp4",
    format: "mp4",
    durationSecs: 3,
    width,
    height,
    fps: 15,
    hasAudio: false,
  };
  media.inputPath.value = "/videos/tiny.mp4";
  exportSettings.outputPath.value = "/videos/tiny-meme.gif";
}

beforeEach(() => {
  setMediaDimensions(480, 270);
  exportSettings.applyPreset(PRESETS[0]); // wechat-small (240px, 10fps, low)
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
  textLayers.activeLayerId.value = "layer-1";
  ui.toastText.value = "";
});

afterEach(() => {
  ui.clearToastTimer();
});

describe("builtin templates export presets", () => {
  test("every builtin template references an existing preset id", () => {
    const presetIds = new Set(PRESETS.map((p) => p.id));
    for (const tpl of BUILTIN_TEMPLATES) {
      assert.ok(tpl.suggestedPresetId, `${tpl.id} should define suggestedPresetId`);
      assert.ok(presetIds.has(tpl.suggestedPresetId), `${tpl.id} preset "${tpl.suggestedPresetId}" must exist`);
    }
  });

  test("applying builtin templates updates export preset width, fps and quality", () => {
    const subtitles = BUILTIN_TEMPLATES.find((t) => t.id === "builtin-subtitles-bar")!;
    templates.applyTemplate(subtitles);
    assert.equal(exportSettings.selectedPresetId.value, "wechat-large");
    assert.equal(exportSettings.outputWidth.value, 320);
    assert.equal(exportSettings.fps.value, 12);
    assert.equal(exportSettings.currentQuality.value, "medium");

    const headline = BUILTIN_TEMPLATES.find((t) => t.id === "builtin-impact-headline")!;
    templates.applyTemplate(headline);
    assert.equal(exportSettings.selectedPresetId.value, "hd-social");
    assert.equal(exportSettings.outputWidth.value, 480);
    assert.equal(exportSettings.fps.value, 15);
    assert.equal(exportSettings.currentQuality.value, "high");
  });

  test("keepExportPreset skips changing preset and notifies user", () => {
    const headline = BUILTIN_TEMPLATES.find((t) => t.id === "builtin-impact-headline")!;
    templates.applyTemplate(headline, { keepExportPreset: true });
    assert.equal(exportSettings.selectedPresetId.value, "wechat-small");
    assert.equal(exportSettings.outputWidth.value, 240);
    assert.match(ui.toastText.value, /未改变尺寸与帧率/);
  });
});

describe("addTextLayer coordinates on small videos", () => {
  test("keeps x and y non-negative on tiny videos (48x24 and 16x16)", () => {
    for (const [w, h] of [
      [48, 24],
      [16, 16],
    ] as const) {
      setMediaDimensions(w, h);
      textLayers.addTextLayer();
      const added = textLayers.textLayers.value[textLayers.textLayers.value.length - 1];
      assert.ok(added.x >= 0, `expected x >= 0 for ${w}x${h}, got ${added.x}`);
      assert.ok(added.y >= 0, `expected y >= 0 for ${w}x${h}, got ${added.y}`);
      assert.ok(added.x <= Math.max(0, w - 20), `expected x <= ${Math.max(0, w - 20)} for ${w}x${h}, got ${added.x}`);
    }
  });

  test("keeps y non-negative on wide but very short videos (1280x80)", () => {
    setMediaDimensions(1280, 80);
    textLayers.addTextLayer();
    const added = textLayers.textLayers.value[textLayers.textLayers.value.length - 1];
    assert.equal(added.y, 0);
    assert.ok(added.x >= 0);
  });

  test("buildRenderPlan clamps negative or fractional layer coordinates to non-negative integers", () => {
    textLayers.useText.value = true;
    textLayers.textLayers.value[0].x = -12.4;
    textLayers.textLayers.value[0].y = -4.8;
    const plan = workspace.buildRenderPlan();
    assert.equal(plan.textLayers?.[0].x, 0);
    assert.equal(plan.textLayers?.[0].y, 0);
    assert.equal(plan.textOverlay?.x, 0);
    assert.equal(plan.textOverlay?.y, 0);
  });
});
