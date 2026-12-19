// 导出压缩画质（三档切换 + 精细滑块 + 预设联动 + 导出计划序列化）单元测试：`pnpm test:unit`。
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { installTauriMock } from "./support/tauriMock.ts";

installTauriMock();

const { PRESETS, QUALITY_TIER_LEVEL } = await import("../src/lib/catalog.ts");
const exportSettings = await import("../src/state/exportSettings.ts");
const media = await import("../src/state/media.ts");
const workspace = await import("../src/state/workspace.ts");

beforeEach(() => {
  media.media.value = {
    path: "/videos/clip.mp4",
    fileName: "clip.mp4",
    format: "mov,mp4,m4a,3gp,3g2,mj2",
    durationSecs: 5,
    width: 640,
    height: 360,
    fps: 30,
    hasAudio: true,
    mediaKind: "video",
  };
  media.inputPath.value = "/videos/clip.mp4";
  exportSettings.outputPath.value = "/videos/clip-meme.gif";
  exportSettings.applyPreset(PRESETS[1]); // wechat-large (320, 12, medium)
});

describe("export compression quality controls", () => {
  test("applyPreset sets tier default and omits qualityLevel from RenderPlan", () => {
    assert.equal(exportSettings.selectedPresetId.value, "wechat-large");
    assert.equal(exportSettings.currentQuality.value, "medium");
    assert.equal(exportSettings.customQualityLevel.value, null);
    assert.equal(exportSettings.effectiveQualityLevel.value, QUALITY_TIER_LEVEL.medium);

    const plan = workspace.buildRenderPlan();
    assert.equal(plan.quality, "medium");
    assert.equal("qualityLevel" in plan, false);
  });

  test("setQualityTier switches tier and updates preset match", () => {
    exportSettings.setQualityTier("low");
    assert.equal(exportSettings.currentQuality.value, "low");
    assert.equal(exportSettings.customQualityLevel.value, null);
    assert.equal(exportSettings.effectiveQualityLevel.value, QUALITY_TIER_LEVEL.low);
    assert.equal(exportSettings.selectedPresetId.value, "custom");

    // Returning to medium with 320px/12fps re-matches wechat-large
    exportSettings.setQualityTier("medium");
    assert.equal(exportSettings.selectedPresetId.value, "wechat-large");
  });

  test("setQualityLevel sets custom slider level, syncs nearest tier, and serializes into RenderPlan", () => {
    exportSettings.setQualityLevel(60);
    assert.equal(exportSettings.customQualityLevel.value, 60);
    assert.equal(exportSettings.effectiveQualityLevel.value, 60);
    assert.equal(exportSettings.currentQuality.value, "medium");
    assert.equal(exportSettings.selectedPresetId.value, "custom");

    const plan = workspace.buildRenderPlan();
    assert.equal(plan.quality, "medium");
    assert.equal(plan.qualityLevel, 60);

    // Snapping to a tier canonical value clears customQualityLevel
    exportSettings.setQualityLevel(QUALITY_TIER_LEVEL.medium);
    assert.equal(exportSettings.customQualityLevel.value, null);
    assert.equal(exportSettings.selectedPresetId.value, "wechat-large");
  });

  test("setQualityLevel clamps out-of-range values to 10..100", () => {
    exportSettings.setQualityLevel(3);
    assert.equal(exportSettings.customQualityLevel.value, 10);
    assert.equal(exportSettings.currentQuality.value, "low");

    exportSettings.setQualityLevel(140);
    assert.equal(exportSettings.customQualityLevel.value, 100);
    assert.equal(exportSettings.currentQuality.value, "high");
  });
});
