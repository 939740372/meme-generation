// src/lib/frameMath.ts 单元测试：`pnpm test:unit`（node --test，Node 22 原生类型剥离，无额外依赖）。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ADJUSTMENT_KEYS,
  FRAME_EFFECT_KEYS,
  MAX_FRAME_COUNT,
  MAX_HOLD_REPEAT,
  MAX_OUTPUT_FRAMES,
  MIN_HOLD_REPEAT,
  adjustmentFilterParts,
  anchorTolerance,
  anchorsByFrame,
  buildFrameEdits,
  clampFrameIndex,
  clampHoldRepeat,
  clearFramesEdits,
  cloneFrameEdits,
  colourPresetKey,
  cssFilterForAdjustments,
  cssFilterForEffect,
  displayIndex,
  displayOrder,
  effectiveHoldRepeat,
  emptyFrameEdits,
  estimateFrameCount,
  formatFrameRangeLabel,
  formatFrameTime,
  frameDurationMs,
  frameEditsFromPlan,
  frameForSourceMs,
  frameGeometry,
  isFrameEditsEmpty,
  isFrameEffect,
  isReversePreset,
  joinCssFilters,
  mergeRuns,
  neutralAdjustments,
  normalizeSpan,
  outputToSourceLength,
  outputToSourcePoint,
  playbackSequence,
  rangeToSpan,
  resolveAnchors,
  resolveFrameEdits,
  roundHalfAwayFromZero,
  sampleFps,
  sanitizeAdjustments,
  sanitizeFrameEdits,
  sharpenKernelMatrixFor,
  sourceMsForFrame,
  sourceToOutputLength,
  sourceToOutputPoint,
  spanContainsTime,
  spanCoversFrame,
  spanToRange,
  speedClass,
  timingMaps,
  timingSummary,
  updateFrameEdits,
  type FrameEditsBySource,
  type FrameSetBasis,
  type FrameTiming,
} from "../src/lib/frameMath.ts";

const FPS_VALUES = [1, 5, 7, 8, 10, 12, 15, 24, 25, 29, 30, 50, 60];
const SPEEDS = [undefined, "fast2x", "slow05x", "reverse", "grayscale"];
const STARTS = [0, 0.5, 1.23, 12.34, 59.99];

function frames(start: number, end: number): number[] {
  const list: number[] = [];
  for (let k = start; k <= end; k += 1) list.push(k);
  return list;
}

function timing(startSecs: number, fps: number, frameCount: number): FrameTiming {
  return { startSecs, sampleFps: fps, frameCount };
}

describe("rounding and speed classes", () => {
  test("roundHalfAwayFromZero matches Rust f64::round", () => {
    assert.equal(roundHalfAwayFromZero(2.5), 3);
    assert.equal(roundHalfAwayFromZero(-2.5), -3);
    assert.equal(roundHalfAwayFromZero(1.4999), 1);
    assert.equal(roundHalfAwayFromZero(0.49999999999999994), 0);
    assert.ok(Object.is(roundHalfAwayFromZero(-0.4), 0), "never returns -0");
    assert.ok(Object.is(roundHalfAwayFromZero(-0), 0));
  });

  test("speedClass / colourPresetKey / isReversePreset", () => {
    assert.equal(speedClass("fast2x"), "fast2x");
    assert.equal(speedClass(" SLOW05X "), "slow05x");
    assert.equal(speedClass("reverse"), "normal");
    assert.equal(speedClass(undefined), "normal");
    assert.equal(speedClass(null), "normal");
    assert.equal(colourPresetKey("grayscale"), "grayscale");
    assert.equal(colourPresetKey("Vintage"), "vintage");
    assert.equal(colourPresetKey("fast2x"), "none");
    assert.equal(colourPresetKey("none"), "none");
    assert.equal(colourPresetKey(undefined), "none");
    assert.equal(isReversePreset("reverse"), true);
    assert.equal(isReversePreset("fast2x"), false);
    assert.equal(isReversePreset(undefined), false);
  });

  test("sampleFps: fast2x samples at fps/2, everything else at fps", () => {
    assert.equal(sampleFps(10), 10);
    assert.equal(sampleFps(10, "fast2x"), 5);
    assert.equal(sampleFps(15, "fast2x"), 7.5);
    assert.equal(sampleFps(10, "slow05x"), 10);
    assert.equal(sampleFps(10, "reverse"), 10);
    assert.equal(sampleFps(12, "grayscale"), 12);
  });

  test("frameDurationMs: slow05x shows each frame twice as long", () => {
    assert.equal(frameDurationMs(10), 100);
    assert.equal(frameDurationMs(10, "fast2x"), 100);
    assert.equal(frameDurationMs(10, "slow05x"), 200);
    assert.equal(frameDurationMs(12, "reverse"), 1000 / 12);
    assert.equal(frameDurationMs(25, "slow05x"), 80);
  });

  test("limits mirror frame_edits.rs", () => {
    assert.equal(MAX_FRAME_COUNT, 600);
    assert.equal(MAX_OUTPUT_FRAMES, 3600);
    assert.equal(MIN_HOLD_REPEAT, 2);
    assert.equal(MAX_HOLD_REPEAT, 60);
    assert.deepEqual([...FRAME_EFFECT_KEYS], ["grayscale", "invert", "vintage", "contrast"]);
  });
});

describe("source time <-> frame index", () => {
  test("sourceMsForFrame = round((start + k / sampleFps) * 1000)", () => {
    assert.equal(sourceMsForFrame(1, 0, 10), 1000);
    assert.equal(sourceMsForFrame(1, 3, 10), 1300);
    assert.equal(sourceMsForFrame(0, 1, 30), 33);
    assert.equal(sourceMsForFrame(0, 2, 30), 67);
    assert.equal(sourceMsForFrame(0.5, 1, 7.5), 633);
    assert.equal(sourceMsForFrame(0, 0, 0), 0, "non-finite input yields 0");
  });

  test("frameForSourceMs inverts sourceMsForFrame for every rate, speed and start", () => {
    for (const fps of FPS_VALUES) {
      for (const speed of SPEEDS) {
        const sfps = sampleFps(fps, speed);
        for (const start of STARTS) {
          const n = Math.min(MAX_FRAME_COUNT, estimateFrameCount(start, start + 10, sfps) + 1);
          for (let k = 0; k < n; k += 1) {
            const ms = sourceMsForFrame(start, k, sfps);
            assert.equal(frameForSourceMs(ms, start, sfps), k, `fps=${fps} ${speed} start=${start} k=${k}`);
          }
        }
      }
    }
  });

  test("frameForSourceMs rounds to the nearest frame and can leave the set", () => {
    assert.equal(frameForSourceMs(1340, 1, 10), 3);
    assert.equal(frameForSourceMs(1360, 1, 10), 4);
    assert.equal(frameForSourceMs(1250, 1, 10), 3, "exact half rounds away from zero");
    assert.equal(frameForSourceMs(850, 1, 10), -2, "-1.5 rounds away from zero");
    assert.equal(frameForSourceMs(980, 1, 10), 0);
    assert.ok(Number.isNaN(frameForSourceMs(Number.NaN, 0, 10)));
  });

  test("estimateFrameCount = max(1, round((end - start) * sampleFps))", () => {
    assert.equal(estimateFrameCount(0, 2, 10), 20);
    assert.equal(estimateFrameCount(0.5, 1.54, 10), 10, "design example: real count is 11");
    assert.equal(estimateFrameCount(0, 60.04, 10), 600);
    assert.equal(estimateFrameCount(0, 2, sampleFps(10, "fast2x")), 10);
    assert.equal(estimateFrameCount(0, 1.25, 10), 13, "half rounds away from zero");
    assert.equal(estimateFrameCount(1, 1, 10), 1);
    assert.equal(estimateFrameCount(2, 1, 10), 1);
    assert.equal(estimateFrameCount(0, 0.04, 10), 1);
    assert.equal(estimateFrameCount(0, Number.NaN, 10), 1);
  });

  test("clampFrameIndex", () => {
    assert.equal(clampFrameIndex(-1, 10), 0);
    assert.equal(clampFrameIndex(12, 10), 9);
    assert.equal(clampFrameIndex(3.4, 10), 3);
    assert.equal(clampFrameIndex(0, 1), 0);
    assert.equal(clampFrameIndex(5, 0), 0);
    assert.equal(clampFrameIndex(Number.NaN, 10), 0);
  });
});

describe("spans and ranges", () => {
  test("design example: frames 9–11 at 10 fps", () => {
    assert.deepEqual(rangeToSpan({ start: 9, end: 11 }, 0, 10), { startMs: 900, endMs: 1100 });
    assert.deepEqual(spanToRange({ startMs: 900, endMs: 1100 }, 0, 10, 30), { start: 9, end: 11 });
  });

  test("round trip range -> span -> range for every rate, speed and start", () => {
    for (const fps of FPS_VALUES) {
      for (const speed of SPEEDS) {
        const sfps = sampleFps(fps, speed);
        for (const start of STARTS) {
          const n = Math.min(MAX_FRAME_COUNT, estimateFrameCount(start, start + 6, sfps) + 1);
          for (let a = 0; a < n; a += Math.max(1, Math.floor(n / 13))) {
            for (const b of [a, Math.min(n - 1, a + 1), Math.min(n - 1, a + 7), n - 1]) {
              const span = rangeToSpan({ start: a, end: b }, start, sfps);
              assert.deepEqual(
                spanToRange(span, start, sfps, n),
                { start: a, end: b },
                `fps=${fps} ${speed} start=${start} ${a}-${b}`,
              );
            }
          }
        }
      }
    }
  });

  test("millisecond anchors need more than ±1e-6 tolerance", () => {
    // 30 fps frame 2 sits at 66.667 ms and is anchored at 67 ms (2.01 frames).
    assert.deepEqual(spanToRange({ startMs: 67, endMs: 67 }, 0, 30, 10), { start: 2, end: 2 });
    assert.deepEqual(spanToRange({ startMs: 33, endMs: 33 }, 0, 30, 10), { start: 1, end: 1 });
    assert.ok(anchorTolerance(30) > 0.01 && anchorTolerance(30) < 0.02);
    assert.ok(anchorTolerance(60) < 0.05, "tolerance stays far below one frame");
  });

  test("intersects with [0, N-1] and returns null when empty", () => {
    assert.deepEqual(spanToRange({ startMs: 500, endMs: 1200 }, 1, 10, 30), { start: 0, end: 2 });
    assert.deepEqual(spanToRange({ startMs: 2500, endMs: 9000 }, 1, 10, 30), { start: 15, end: 29 });
    assert.equal(spanToRange({ startMs: 0, endMs: 800 }, 1, 10, 30), null, "entirely before the clip");
    assert.equal(spanToRange({ startMs: 1500, endMs: 2000 }, 0, 10, 10), null, "entirely after the clip");
    assert.equal(spanToRange({ startMs: 1020, endMs: 1080 }, 0, 10, 30), null, "between two frames");
    assert.deepEqual(spanToRange({ startMs: 0, endMs: 99999 }, 0, 10, 1), { start: 0, end: 0 }, "N = 1");
    assert.equal(spanToRange({ startMs: 0, endMs: 100 }, 0, 10, 0), null);
    assert.equal(spanToRange({ startMs: 0, endMs: 100 }, 0, 0, 10), null);
    assert.equal(spanToRange({ startMs: Number.NaN, endMs: 100 }, 0, 10, 10), null);
  });

  test("swapped spans and ranges are normalised", () => {
    assert.deepEqual(spanToRange({ startMs: 1100, endMs: 900 }, 0, 10, 30), { start: 9, end: 11 });
    assert.deepEqual(rangeToSpan({ start: 11, end: 9 }, 0, 10), { startMs: 900, endMs: 1100 });
    assert.deepEqual(normalizeSpan({ startMs: 1100.4, endMs: 899.6 }), { startMs: 900, endMs: 1100 });
  });

  test("spans stay attached to the same picture after an fps change", () => {
    // Made at 30 fps over frames 2–4 (67–133 ms); at 10 fps only frame 1 (100 ms) lies inside.
    const span = rangeToSpan({ start: 2, end: 4 }, 0, 30);
    assert.deepEqual(span, { startMs: 67, endMs: 133 });
    assert.deepEqual(spanToRange(span, 0, 10, 30), { start: 1, end: 1 });
    // fast2x halves the sample rate: 900–1100 ms at 10 fps fast2x (5 fps sampling) is frames 5–5.
    assert.deepEqual(spanToRange({ startMs: 900, endMs: 1100 }, 0, sampleFps(10, "fast2x"), 30), {
      start: 5,
      end: 5,
    });
  });

  test("spanCoversFrame", () => {
    const t = timing(0, 10, 30);
    assert.equal(spanCoversFrame(null, 5, t), true);
    assert.equal(spanCoversFrame(undefined, 5, t), true);
    assert.equal(spanCoversFrame({ startMs: 900, endMs: 1100 }, 9, t), true);
    assert.equal(spanCoversFrame({ startMs: 900, endMs: 1100 }, 11, t), true);
    assert.equal(spanCoversFrame({ startMs: 900, endMs: 1100 }, 12, t), false);
    assert.equal(spanCoversFrame({ startMs: 4000, endMs: 5000 }, 29, t), false);
  });

  test("spanContainsTime covers one source frame after the end", () => {
    const span = { startMs: 900, endMs: 1100 };
    assert.equal(spanContainsTime(null, 5), true);
    assert.equal(spanContainsTime(span, 899.6, 100), true);
    assert.equal(spanContainsTime(span, 899, 100), false);
    assert.equal(spanContainsTime(span, 1199, 100), true);
    assert.equal(spanContainsTime(span, 1200, 100), false);
    assert.equal(spanContainsTime({ startMs: 900, endMs: 900 }, 900.9), true, "at least 1 ms wide");
    assert.equal(spanContainsTime({ startMs: 900, endMs: 900 }, 901), false);
    assert.equal(spanContainsTime({ startMs: 1100, endMs: 900 }, 1000, 100), true, "swapped span");
  });
});

describe("display order and labels", () => {
  test("displayIndex reverses and is an involution", () => {
    assert.equal(displayIndex(0, 10, false), 0);
    assert.equal(displayIndex(0, 10, true), 9);
    assert.equal(displayIndex(9, 10, true), 0);
    assert.equal(displayIndex(0, 1, true), 0, "N = 1");
    for (let k = 0; k < 10; k += 1) {
      assert.equal(displayIndex(displayIndex(k, 10, true), 10, true), k);
    }
  });

  test("displayOrder", () => {
    assert.deepEqual(displayOrder(4, false), [0, 1, 2, 3]);
    assert.deepEqual(displayOrder(4, true), [3, 2, 1, 0]);
    assert.deepEqual(displayOrder(1, true), [0]);
    assert.deepEqual(displayOrder(0, true), []);
  });

  test("formatFrameTime", () => {
    assert.equal(formatFrameTime(0), "0:00.00");
    assert.equal(formatFrameTime(1300), "0:01.30");
    assert.equal(formatFrameTime(1309), "0:01.30");
    assert.equal(formatFrameTime(61234), "1:01.23");
    assert.equal(formatFrameTime(600000), "10:00.00");
    assert.equal(formatFrameTime(-5), "0:00.00");
    assert.equal(formatFrameTime(Number.NaN), "0:00.00");
  });

  test("formatFrameRangeLabel", () => {
    assert.equal(formatFrameRangeLabel(9, 11), "第 9–11 帧（3 帧）");
    assert.equal(formatFrameRangeLabel(11, 9), "第 9–11 帧（3 帧）");
    assert.equal(formatFrameRangeLabel(5, 5), "第 5 帧");
  });
});

describe("runs and playback", () => {
  test("mergeRuns", () => {
    assert.deepEqual(mergeRuns([]), []);
    assert.deepEqual(mergeRuns([3, 1, 2, 2, 7, 8, 10]), [
      { start: 1, end: 3 },
      { start: 7, end: 8 },
      { start: 10, end: 10 },
    ]);
    assert.deepEqual(mergeRuns(new Set([0])), [{ start: 0, end: 0 }]);
  });

  test("clampHoldRepeat", () => {
    assert.equal(clampHoldRepeat(0), 1);
    assert.equal(clampHoldRepeat(1), 1);
    assert.equal(clampHoldRepeat(2.4), 2);
    assert.equal(clampHoldRepeat(61), 60);
    assert.equal(clampHoldRepeat(Number.NaN), 1);
  });

  const order = (steps: { frame: number }[]) => steps.map((step) => step.frame);

  test("without edits every frame plays once", () => {
    const steps = playbackSequence(5, { frameDurationMs: 100 });
    assert.deepEqual(order(steps), [0, 1, 2, 3, 4]);
    assert.ok(steps.every((step) => step.durationMs === 100));
    assert.deepEqual(order(playbackSequence(1, { frameDurationMs: 100 })), [0], "N = 1");
  });

  test("speed presets only change the per-frame duration", () => {
    const slow = playbackSequence(3, { frameDurationMs: frameDurationMs(10, "slow05x") });
    assert.deepEqual(
      slow.map((step) => step.durationMs),
      [200, 200, 200],
    );
    const fast = playbackSequence(3, { frameDurationMs: frameDurationMs(10, "fast2x") });
    assert.deepEqual(
      fast.map((step) => step.durationMs),
      [100, 100, 100],
    );
  });

  test("skips are removed and holds repeat", () => {
    const steps = playbackSequence(5, {
      skipped: new Set([0, 1]),
      holds: new Map([[4, 3]]),
      frameDurationMs: 100,
    });
    assert.deepEqual(order(steps), [2, 3, 4, 4, 4]);
  });

  test("reverse applies after skipping and holding", () => {
    const steps = playbackSequence(5, {
      skipped: new Set([1]),
      holds: new Map([[4, 3]]),
      reverse: true,
      frameDurationMs: 100,
    });
    assert.deepEqual(order(steps), [4, 4, 4, 3, 2, 0]);
  });

  test("hold on the last frame and holds on skipped frames", () => {
    assert.deepEqual(order(playbackSequence(3, { holds: new Map([[2, 5]]), frameDurationMs: 100 })), [
      0, 1, 2, 2, 2, 2, 2,
    ]);
    assert.deepEqual(
      order(playbackSequence(5, { skipped: new Set([2]), holds: new Map([[2, 5]]), frameDurationMs: 100 })),
      [0, 1, 3, 4],
    );
  });

  test("all but one frame skipped, and all frames skipped", () => {
    assert.deepEqual(order(playbackSequence(4, { skipped: new Set([0, 1, 3]), frameDurationMs: 100 })), [2]);
    assert.deepEqual(
      order(playbackSequence(4, { skipped: new Set([0, 1, 3]), holds: new Map([[2, 2]]), frameDurationMs: 100 })),
      [2, 2],
    );
    assert.deepEqual(playbackSequence(2, { skipped: new Set([0, 1]), frameDurationMs: 100 }), []);
  });
});

describe("frame edits keyed by source time", () => {
  const t10: FrameSetBasis = { startSecs: 0, sampleFps: 10, frameCount: 30, signature: "v2:sig:30" };

  test("empty / clone / isFrameEditsEmpty", () => {
    const edits = emptyFrameEdits();
    assert.equal(isFrameEditsEmpty(edits), true);
    edits.holds[500] = 3;
    assert.equal(isFrameEditsEmpty(edits), false);
    const original: FrameEditsBySource = {
      overrides: { 100: { adjustments: { ...neutralAdjustments(), brightness: 20 }, effect: "invert" } },
      skipped: { 200: true },
      holds: { 300: 5 },
    };
    const copy = cloneFrameEdits(original);
    assert.deepEqual(copy, original);
    copy.overrides[100].adjustments!.brightness = 99;
    copy.skipped[400] = true;
    assert.equal(original.overrides[100].adjustments!.brightness, 20, "deep copy");
    assert.equal(original.skipped[400], undefined);
  });

  test("sanitizeAdjustments clamps to the Rust ranges", () => {
    assert.equal(sanitizeAdjustments(null), undefined);
    assert.equal(sanitizeAdjustments("x"), undefined);
    assert.deepEqual(sanitizeAdjustments({}), neutralAdjustments());
    assert.deepEqual(
      sanitizeAdjustments({ brightness: 150, contrast: -150, saturation: 10.6, sharpen: -5, blur: 101, hue: 999, vignette: 1 }),
      { brightness: 100, contrast: -100, saturation: 11, sharpen: 0, blur: 100, hue: 180, vignette: true },
    );
    assert.deepEqual(sanitizeAdjustments({ brightness: "abc" }), neutralAdjustments());
    assert.deepEqual([...ADJUSTMENT_KEYS].sort(), Object.keys(neutralAdjustments()).sort());
  });

  test("isFrameEffect", () => {
    for (const key of FRAME_EFFECT_KEYS) assert.equal(isFrameEffect(key), true);
    assert.equal(isFrameEffect("none"), false);
    assert.equal(isFrameEffect("fast2x"), false);
    assert.equal(isFrameEffect(undefined), false);
  });

  test("sanitizeFrameEdits drops invalid keys and values", () => {
    assert.deepEqual(sanitizeFrameEdits(undefined), emptyFrameEdits());
    assert.deepEqual(sanitizeFrameEdits("nope"), emptyFrameEdits());
    const edits = sanitizeFrameEdits({
      overrides: {
        100: { effect: "invert" },
        200: { effect: "none" },
        300: { adjustments: { brightness: 500 } },
        "-5": { effect: "grayscale" },
        "1.5": { effect: "grayscale" },
        abc: { effect: "grayscale" },
      },
      skipped: { 400: true, 500: "yes", 600: false },
      holds: { 700: 1, 800: 3, 900: 99, 1000: "x" },
    });
    assert.deepEqual(edits.overrides, {
      100: { effect: "invert" },
      300: { adjustments: { ...neutralAdjustments(), brightness: 100 } },
    });
    assert.deepEqual(edits.skipped, { 400: true });
    assert.deepEqual(edits.holds, { 800: 3, 900: 60 });
  });

  test("anchorsByFrame groups anchors and drops out-of-range ones", () => {
    const groups = anchorsByFrame([150, 250, 180, -500, 99999], timing(0, 5, 12));
    assert.deepEqual(groups.get(1)?.sort((a, b) => a - b), [150, 180, 250]);
    assert.equal(groups.size, 1);
  });

  test("resolveAnchors: nearest anchor wins, ties go to the earlier one, order-independent", () => {
    const t = timing(0, 5, 12); // frame 1 sits at 200 ms
    for (const anchors of [
      [150, 250],
      [250, 150],
    ]) {
      const resolution = resolveAnchors(anchors, t);
      assert.equal(resolution.byFrame.get(1), 150, "tie: earlier anchor");
      assert.deepEqual(resolution.shadowed, [250]);
    }
    for (const anchors of [
      [180, 250, 150],
      [150, 250, 180],
    ]) {
      const resolution = resolveAnchors(anchors, t);
      assert.equal(resolution.byFrame.get(1), 180);
      assert.deepEqual([...resolution.shadowed].sort((a, b) => a - b), [150, 250]);
    }
    const out = resolveAnchors([-100, 2500, 400], t);
    assert.deepEqual(out.outOfRange.sort((a, b) => a - b), [-100, 2500]);
    assert.deepEqual([...out.byFrame], [[2, 400]]);
  });

  test("resolveFrameEdits maps each category and counts distinct out-of-range anchors", () => {
    const edits: FrameEditsBySource = {
      overrides: { 100: { effect: "invert" }, 5000: { effect: "grayscale" } },
      skipped: { 200: true, 5000: true },
      holds: { 200: 4, 300: 3, 9000: 2 },
    };
    const resolved = resolveFrameEdits(edits, t10);
    assert.deepEqual([...resolved.overrides.keys()], [1]);
    assert.deepEqual([...resolved.skipped], [[2, 200]]);
    assert.deepEqual([...resolved.holds.keys()].sort((a, b) => a - b), [2, 3]);
    assert.equal(resolved.outOfRangeCount, 2, "5000 counted once, plus 9000");
    assert.equal(effectiveHoldRepeat(resolved, 2), 1, "a skipped frame never holds");
    assert.equal(effectiveHoldRepeat(resolved, 3), 3);
    assert.equal(effectiveHoldRepeat(resolved, 4), 1);
    const maps = timingMaps(resolved);
    assert.deepEqual([...maps.skipped], [2]);
    assert.deepEqual([...maps.holds], [[3, 3]]);
    assert.deepEqual(timingSummary(30, resolved), { keptFrames: 29, outputFrames: 31 });
  });

  test("timingSummary: all-but-one skipped and hold on the last kept frame", () => {
    const edits: FrameEditsBySource = { overrides: {}, skipped: { 0: true, 100: true, 300: true }, holds: { 200: 10 } };
    const resolved = resolveFrameEdits(edits, timing(0, 10, 4));
    assert.deepEqual(timingSummary(4, resolved), { keptFrames: 1, outputFrames: 10 });
    const all = resolveFrameEdits({ overrides: {}, skipped: { 0: true, 100: true }, holds: {} }, timing(0, 10, 2));
    assert.deepEqual(timingSummary(2, all), { keptFrames: 0, outputFrames: 0 });
  });

  test("buildFrameEdits returns null without edits unless forced", () => {
    assert.equal(buildFrameEdits(emptyFrameEdits(), t10), null);
    assert.deepEqual(buildFrameEdits(emptyFrameEdits(), t10, { force: true }), {
      frameCount: 30,
      signature: "v2:sig:30",
      overrides: [],
      skippedFrames: [],
      holds: [],
    });
    // Only out-of-range edits: nothing to send.
    assert.equal(buildFrameEdits({ overrides: {}, skipped: { 9000: true }, holds: {} }, t10), null);
  });

  test("buildFrameEdits: sorted, skip wins over hold, collisions resolved, signature passed through", () => {
    const brighter = { ...neutralAdjustments(), brightness: 30 };
    const edits: FrameEditsBySource = {
      overrides: {
        1500: { effect: "vintage" },
        100: { adjustments: brighter },
        // 1180 and 1220 both map to frame 12 (1200 ms): tie → the earlier anchor (1180) wins.
        1180: { effect: "invert" },
        1220: { effect: "grayscale" },
      },
      skipped: { 0: true, 700: true },
      holds: { 700: 5, 2900: 99, 300: 1 },
    };
    const planEdits = buildFrameEdits(edits, t10);
    assert.deepEqual(planEdits, {
      frameCount: 30,
      signature: "v2:sig:30",
      overrides: [
        { frame: 1, adjustments: brighter },
        { frame: 12, effect: "invert" },
        { frame: 15, effect: "vintage" },
      ],
      skippedFrames: [0, 7],
      holds: [{ frame: 29, repeat: 60 }],
    });
  });

  test("frameEditsFromPlan restores source times with the plan's own timing", () => {
    assert.deepEqual(frameEditsFromPlan(null, 0, 10), emptyFrameEdits());
    assert.deepEqual(
      frameEditsFromPlan(
        {
          frameCount: 20,
          signature: "s",
          overrides: [
            { frame: 3, effect: "contrast" },
            { frame: 4, adjustments: { brightness: 10 } },
            { frame: 25, effect: "invert" },
            { frame: 5, effect: null, adjustments: null },
          ],
          skippedFrames: [0, 1, 40],
          holds: [
            { frame: 19, repeat: 3 },
            { frame: 18, repeat: 1 },
          ],
        },
        1.5,
        sampleFps(10, "fast2x"),
      ),
      {
        overrides: {
          2100: { effect: "contrast" },
          2300: { adjustments: { ...neutralAdjustments(), brightness: 10 } },
        },
        skipped: { 1500: true, 1700: true },
        holds: { 5300: 3 },
      },
    );
  });

  test("plan round trip keeps every in-range edit on its frame", () => {
    const basis: FrameSetBasis = { startSecs: 1.23, sampleFps: sampleFps(24, "fast2x"), frameCount: 40, signature: "x" };
    const edits = emptyFrameEdits();
    const ms = (k: number) => sourceMsForFrame(basis.startSecs, k, basis.sampleFps);
    edits.overrides[ms(3)] = { effect: "grayscale" };
    edits.overrides[ms(39)] = { adjustments: { ...neutralAdjustments(), hue: -40, vignette: true } };
    edits.skipped[ms(0)] = true;
    edits.holds[ms(39)] = 10;
    const planEdits = buildFrameEdits(edits, basis);
    assert.ok(planEdits);
    assert.deepEqual(frameEditsFromPlan(planEdits, basis.startSecs, basis.sampleFps), edits);
  });

  test("updateFrameEdits writes canonical anchors and removes shadowed ones", () => {
    const t = timing(0, 5, 12); // frame k at 200·k ms
    const edits: FrameEditsBySource = { overrides: {}, skipped: { 150: true, 250: true }, holds: { 1000: 3 } };
    const unskipped = updateFrameEdits(edits, "skipped", [1], t, () => undefined);
    assert.deepEqual(unskipped.skipped, {}, "both anchors on frame 1 removed");
    assert.deepEqual(edits.skipped, { 150: true, 250: true }, "input not mutated");

    const seen: Array<number | undefined> = [];
    const held = updateFrameEdits(edits, "holds", [5, 6, 99, -1], t, (current, frame) => {
      seen.push(current);
      return frame === 5 ? (current ?? 1) + 2 : 2;
    });
    assert.deepEqual(seen, [3, undefined], "out-of-range frames are ignored");
    assert.deepEqual(held.holds, { 1000: 5, 1200: 2 });

    const withEffect = updateFrameEdits(edits, "overrides", [2, 3], t, () => ({ effect: "invert" }));
    assert.deepEqual(withEffect.overrides, { 400: { effect: "invert" }, 600: { effect: "invert" } });
  });

  test("clearFramesEdits clears every category on the given frames only", () => {
    const t = timing(0, 10, 30);
    const edits: FrameEditsBySource = {
      overrides: { 100: { effect: "invert" }, 900: { effect: "grayscale" } },
      skipped: { 200: true },
      holds: { 210: 3, 2000: 4 },
    };
    assert.deepEqual(clearFramesEdits(edits, frames(1, 2), t), {
      overrides: { 900: { effect: "grayscale" } },
      skipped: {},
      holds: { 2000: 4 },
    });
  });
});

describe("css approximations", () => {
  // The clip-mode implementation before the move (src/state/effects.ts), kept verbatim to prove
  // that combinedMediaFilterCss stays byte-identical.
  function legacyAdjustmentCss(a: Required<ReturnType<typeof neutralAdjustments>>): string[] {
    const filters: string[] = [];
    if (a.brightness !== 0) {
      const bPct = Math.max(20, Math.round(100 + a.brightness * 0.65));
      filters.push(`brightness(${bPct}%)`);
    }
    if (a.contrast !== 0) {
      const cPct = Math.max(10, Math.round(100 + a.contrast));
      filters.push(`contrast(${cPct}%)`);
    }
    if (a.saturation !== 0) {
      const sPct = a.saturation >= 0 ? Math.round(100 + a.saturation * 1.5) : Math.max(0, Math.round(100 + a.saturation));
      filters.push(`saturate(${sPct}%)`);
    }
    if (a.hue !== 0) {
      filters.push(`hue-rotate(${a.hue}deg)`);
    }
    if (a.blur > 0) {
      const px = ((a.blur / 100) * 8).toFixed(2);
      filters.push(`blur(${px}px)`);
    }
    if (a.sharpen > 0) {
      filters.push("url(#studio-sharpen-filter)");
    }
    return filters;
  }

  function legacyKernel(sharpen: number): string {
    const k = Number(((sharpen / 100) * 1.6).toFixed(3));
    const center = Number((1 + 4 * k).toFixed(3));
    const neg = Number((-k).toFixed(3));
    return `0 ${neg} 0 ${neg} ${center} ${neg} 0 ${neg} 0`;
  }

  test("adjustment CSS is byte-identical to the previous clip-mode output", () => {
    const values = [-100, -73, -1, 0, 1, 7, 33, 50, 99, 100];
    for (const brightness of values) {
      for (const saturation of values) {
        for (const blur of [0, 1, 32, 100]) {
          const adjustments = {
            ...neutralAdjustments(),
            brightness,
            contrast: -brightness,
            saturation,
            sharpen: blur === 32 ? 0 : blur,
            blur,
            hue: brightness === 0 ? 0 : -28,
          };
          assert.deepEqual(adjustmentFilterParts(adjustments), legacyAdjustmentCss(adjustments));
        }
      }
    }
    assert.equal(
      cssFilterForAdjustments({ brightness: 28, contrast: 12, saturation: 10, sharpen: 25, blur: 0, hue: 0 }),
      "brightness(118%) contrast(112%) saturate(115%) url(#studio-sharpen-filter)",
    );
    assert.equal(cssFilterForAdjustments(neutralAdjustments()), "none");
    assert.equal(cssFilterForAdjustments({}), "none");
    assert.equal(cssFilterForAdjustments({ sharpen: 10 }, "frame-sharpen"), "url(#frame-sharpen)");
    assert.equal(cssFilterForAdjustments({ vignette: true }), "none", "vignette is an overlay");
  });

  test("sharpenKernelMatrixFor matches the clip-mode kernel", () => {
    for (const sharpen of [0, 1, 25, 33, 65, 100]) {
      assert.equal(sharpenKernelMatrixFor(sharpen), legacyKernel(sharpen));
    }
    assert.equal(sharpenKernelMatrixFor(0), "0 0 0 0 1 0 0 0 0");
  });

  test("cssFilterForEffect", () => {
    assert.equal(cssFilterForEffect("grayscale"), "grayscale(1)");
    assert.equal(cssFilterForEffect("invert"), "invert(1)");
    assert.equal(cssFilterForEffect("vintage"), "sepia(.9)");
    assert.equal(cssFilterForEffect("contrast"), "contrast(1.6) saturate(1.4)");
    assert.equal(cssFilterForEffect(null), "none");
    assert.equal(cssFilterForEffect(undefined), "none");
  });

  test("joinCssFilters keeps the order and drops empty parts", () => {
    assert.equal(joinCssFilters("none", "brightness(110%)", "", null, undefined, "invert(1)"), "brightness(110%) invert(1)");
    assert.equal(joinCssFilters("none", undefined), "none");
    assert.equal(joinCssFilters(), "none");
  });
});

describe("coordinates", () => {
  test("crop + scale: x_src = crop.x + x_out / s", () => {
    const geometry = frameGeometry(320, { x: 100, y: 50, width: 640, height: 360 }, 1920);
    assert.deepEqual(geometry, { originX: 100, originY: 50, scale: 0.5 });
    assert.deepEqual(outputToSourcePoint({ x: 10, y: 20 }, geometry), { x: 120, y: 90 });
    assert.deepEqual(sourceToOutputPoint({ x: 120, y: 90 }, geometry), { x: 10, y: 20 });
    assert.equal(outputToSourceLength(24, geometry), 48);
    assert.equal(sourceToOutputLength(48, geometry), 24);
  });

  test("without crop the source width is the crop width", () => {
    const geometry = frameGeometry(480, null, 1920);
    assert.deepEqual(geometry, { originX: 0, originY: 0, scale: 0.25 });
    assert.deepEqual(outputToSourcePoint({ x: 100, y: 100 }, geometry), { x: 400, y: 400 });
  });

  test("round trips and degenerate sizes", () => {
    const geometry = frameGeometry(333, { x: 17, y: 9, width: 777, height: 500 }, 1280);
    for (const point of [
      { x: 0, y: 0 },
      { x: 12.5, y: 300 },
      { x: 332, y: 214 },
    ]) {
      const back = sourceToOutputPoint(outputToSourcePoint(point, geometry), geometry);
      assert.ok(Math.abs(back.x - point.x) < 1e-9 && Math.abs(back.y - point.y) < 1e-9);
    }
    assert.equal(frameGeometry(320, { x: 0, y: 0, width: 0, height: 0 }, 0).scale, 1);
    assert.equal(frameGeometry(0, null, 1920).scale, 1);
  });
});
