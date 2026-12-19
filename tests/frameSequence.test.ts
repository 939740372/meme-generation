// 胶片条逐帧操作（单选/区间选/Cmd多选/全选、删除、复制粘贴、原地复制、拖拽重排、撤销重置、计划换算）单元测试：`pnpm test:unit`。
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { calls, fakeFrameSet, handlers, installTauriMock, settle } from "./support/tauriMock.ts";

installTauriMock();

const frames = await import("../src/state/frames.ts");
const workspace = await import("../src/state/workspace.ts");
const media = await import("../src/state/media.ts");
const timeline = await import("../src/state/timeline.ts");
const exportSettings = await import("../src/state/exportSettings.ts");
const effects = await import("../src/state/effects.ts");
const crop = await import("../src/state/crop.ts");
const ui = await import("../src/state/ui.ts");
const frameMath = await import("../src/lib/frameMath.ts");

const VIDEO = "/videos/filmstrip-test.mp4";

function setupMock(frameCount = 6): void {
  handlers.clear();
  handlers.set("extract_frames", (args) => {
    const plan = args.plan as { startSecs: number; endSecs: number; fps: number };
    return fakeFrameSet({
      taskId: String(args.taskId),
      dir: `/tmp/frames/${String(args.taskId)}`,
      startSecs: plan.startSecs,
      fps: plan.fps,
      frameCount,
    });
  });
  handlers.set("release_frames", () => null);
  handlers.set("cancel_render", () => {
    throw { code: "TASK_NOT_FOUND", message: "" };
  });

  media.media.value = {
    path: VIDEO,
    fileName: "filmstrip-test.mp4",
    format: "mp4",
    durationSecs: 10,
    width: 640,
    height: 360,
    fps: 10,
    hasAudio: false,
    mediaKind: "video",
  };
  media.inputPath.value = VIDEO;
  exportSettings.outputPath.value = "/out/filmstrip-test.gif";
  exportSettings.outputWidth.value = 320;
  exportSettings.fps.value = 10;
  timeline.startSecs.value = 0;
  timeline.endSecs.value = frameCount / 10;
  effects.currentVideoFilter.value = "none";
  crop.useCrop.value = false;
}

async function enterFrames(frameCount = 6): Promise<void> {
  setupMock(frameCount);
  frames.resetFrameEditor();
  await frames.enterFrameMode();
  await settle();
  assert.equal(frames.frameMode.value, "frames");
  assert.equal(frames.frameCount.value, frameCount);
}

function visibleSourceFrames(): number[] {
  return frames.visibleSlots.value.map((s) => s.sourceFrame);
}

beforeEach(() => {
  calls.length = 0;
  ui.toastText.value = "";
  ui.toastTone.value = "success";
});

afterEach(() => {
  frames.resetFrameEditor();
});

describe("filmstrip slot selection (single, range, discontiguous toggle, select all)", () => {
  test("supports single click, Shift range extend, Cmd/Ctrl discontiguous toggle, and selectAllSlots", async () => {
    await enterFrames(6);
    assert.deepEqual(visibleSourceFrames(), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(frames.selectedSlots.value, [0]);

    // Single select slot 2
    frames.selectSlot(2);
    assert.equal(frames.activeSlotIndex.value, 2);
    assert.deepEqual(frames.selectedSlots.value, [2]);

    // Shift+Click slot 4 -> range [2, 3, 4]
    frames.selectSlot(4, { extend: true });
    assert.equal(frames.activeSlotIndex.value, 4);
    assert.deepEqual(frames.selectedSlots.value, [2, 3, 4]);

    // Cmd/Ctrl+Click slot 0 -> discontiguous [0, 2, 3, 4]
    frames.selectSlot(0, { toggle: true });
    assert.deepEqual(frames.selectedSlots.value, [0, 2, 3, 4]);
    assert.equal(frames.selectionInfo.value?.label, "已选 4 帧（跳选）");

    // Cmd/Ctrl+Click slot 3 again -> removes 3 -> [0, 2, 4]
    frames.selectSlot(3, { toggle: true });
    assert.deepEqual(frames.selectedSlots.value, [0, 2, 4]);

    // Select all
    frames.selectAllSlots();
    assert.deepEqual(frames.selectedSlots.value, [0, 1, 2, 3, 4, 5]);
    assert.equal(frames.selectedSlotCount.value, 6);
  });
});

describe("filmstrip delete, copy/paste, duplicate, and guards", () => {
  test("deletes single and discontiguous batches of frames and enforces 1-frame minimum", async () => {
    await enterFrames(6);

    // Delete single slot 1 -> [0, 2, 3, 4, 5]
    frames.selectSlot(1);
    assert.equal(frames.deleteSelectedSlots(), true);
    assert.deepEqual(visibleSourceFrames(), [0, 2, 3, 4, 5]);
    assert.equal(frames.hasCustomSequence.value, true);
    assert.equal(frames.activeSlotIndex.value, 1);

    // Discontiguous delete slots 0 and 3 (source frames 0 and 4) -> [2, 3, 5]
    frames.selectSlot(0);
    frames.selectSlot(3, { toggle: true });
    assert.equal(frames.deleteSelectedSlots(), true);
    assert.deepEqual(visibleSourceFrames(), [2, 3, 5]);

    // Attempt to delete all remaining frames -> blocked with error toast
    frames.selectAllSlots();
    assert.equal(frames.deleteSelectedSlots(), false);
    assert.deepEqual(visibleSourceFrames(), [2, 3, 5]);
    assert.equal(ui.toastTone.value, "error");
  });

  test("copies single or batch frames and pastes before/after any target slot", async () => {
    await enterFrames(5); // [0, 1, 2, 3, 4]

    // Select slots [1, 3] and copy
    frames.selectSlot(1);
    frames.selectSlot(3, { toggle: true });
    assert.equal(frames.copySelectedSlots(), 2);
    assert.deepEqual(frames.frameClipboard.value, [1, 3]);

    // Paste after slot 4 (end) -> [0, 1, 2, 3, 4, 1, 3]
    frames.selectSlot(4);
    assert.equal(frames.pasteClipboardSlots("after"), true);
    assert.deepEqual(visibleSourceFrames(), [0, 1, 2, 3, 4, 1, 3]);
    assert.deepEqual(frames.selectedSlots.value, [5, 6]);

    // Paste before slot 0 (front) -> [1, 3, 0, 1, 2, 3, 4, 1, 3]
    assert.equal(frames.pasteClipboardSlots("before", 0), true);
    assert.deepEqual(visibleSourceFrames(), [1, 3, 0, 1, 2, 3, 4, 1, 3]);
    assert.deepEqual(frames.selectedSlots.value, [0, 1]);
  });

  test("duplicates selected batch in place immediately after selection", async () => {
    await enterFrames(4); // [0, 1, 2, 3]

    frames.selectSlot(1);
    frames.selectSlot(2, { extend: true });
    assert.equal(frames.duplicateSelectedSlots(), true);
    assert.deepEqual(visibleSourceFrames(), [0, 1, 2, 1, 2, 3]);
    assert.deepEqual(frames.selectedSlots.value, [3, 4]);
  });

  test("blocks paste/duplicate when resulting output frames would exceed MAX_OUTPUT_FRAMES", async () => {
    await enterFrames(60);
    // Apply hold x60 on frame 0 -> 60 + 59 = 119 output frames initially
    // Copy all 60 frames, then paste repeatedly until blocked
    frames.selectAllSlots();
    frames.copySelectedSlots();
    // 60 + 59 * 60 = 3600 exactly fits; one more paste of 60 -> 3660 > 3600 must fail
    for (let i = 0; i < 59; i += 1) {
      assert.equal(frames.pasteClipboardSlots("after", frames.stripSlotCount.value - 1), true);
    }
    assert.equal(frames.stripSlotCount.value, frameMath.MAX_OUTPUT_FRAMES);
    assert.equal(frames.pasteClipboardSlots("after", frames.stripSlotCount.value - 1), false);
    assert.equal(frames.stripSlotCount.value, frameMath.MAX_OUTPUT_FRAMES);
    assert.equal(ui.toastTone.value, "error");
  });
});

describe("filmstrip drag-and-drop reorder, undo, and reset", () => {
  test("moves single frame and discontiguous batch to front, middle, and end without pushing no-ops", async () => {
    await enterFrames(5); // [0, 1, 2, 3, 4]

    // Move single slot 3 to before slot 1 -> [0, 3, 1, 2, 4]
    frames.selectSlot(3);
    assert.equal(frames.moveSelectedSlotsTo(1), true);
    assert.deepEqual(visibleSourceFrames(), [0, 3, 1, 2, 4]);
    assert.deepEqual(frames.selectedSlots.value, [1]);

    // No-op move (moving slot 1 to before 1 or 2) does not mutate or push undo
    const undoBeforeNoop = frames.canUndoSequence.value;
    assert.equal(undoBeforeNoop, true);
    assert.equal(frames.moveSelectedSlotsTo(1), false);
    assert.equal(frames.moveSelectedSlotsTo(2), false);

    // Move discontiguous batch [0, 4] (frames 0 and 4) to before slot 3 (after frame 1) -> [3, 1, 0, 4, 2]
    frames.selectSlot(0);
    frames.selectSlot(4, { toggle: true });
    assert.equal(frames.moveSelectedSlotsTo(3), true);
    assert.deepEqual(visibleSourceFrames(), [3, 1, 0, 4, 2]);
    assert.deepEqual(frames.selectedSlots.value, [2, 3]);

    // Undo restores [0, 3, 1, 2, 4] and previous selection [0, 4]
    assert.equal(frames.undoSequenceEdit(), true);
    assert.deepEqual(visibleSourceFrames(), [0, 3, 1, 2, 4]);
    assert.deepEqual(frames.selectedSlots.value, [0, 4]);

    // Undo again restores original [0, 1, 2, 3, 4]
    assert.equal(frames.undoSequenceEdit(), true);
    assert.deepEqual(visibleSourceFrames(), [0, 1, 2, 3, 4]);
    assert.equal(frames.hasCustomSequence.value, false);
    assert.equal(frames.canUndoSequence.value, false);
  });

  test("resetFrameSequence restores original order and is itself undoable", async () => {
    await enterFrames(4); // [0, 1, 2, 3]
    frames.selectSlot(0);
    frames.deleteSelectedSlots(); // [1, 2, 3]
    assert.deepEqual(visibleSourceFrames(), [1, 2, 3]);

    assert.equal(frames.resetFrameSequence(), true);
    assert.equal(frames.hasCustomSequence.value, false);
    assert.deepEqual(visibleSourceFrames(), [0, 1, 2, 3]);

    // Undo reset brings back [1, 2, 3]
    assert.equal(frames.undoSequenceEdit(), true);
    assert.deepEqual(visibleSourceFrames(), [1, 2, 3]);
    assert.equal(frames.hasCustomSequence.value, true);
  });
});

describe("RenderPlan serialization, reverse mode, holds expansion, and playback sequence", () => {
  test("serializes frameSequence in pre-reverse order and expands holds accurately", async () => {
    await enterFrames(5); // [0, 1, 2, 3, 4]

    // Hold frame 2 x3, then delete frame 1 and duplicate frame 4
    frames.selectSlot(2);
    frames.setSelectionHold(3);
    frames.selectSlot(1);
    frames.deleteSelectedSlots(); // display [0, 2, 3, 4]
    frames.selectSlot(3);
    frames.duplicateSelectedSlots(); // display [0, 2, 3, 4, 4]

    const plan = workspace.buildRenderPlan();
    assert.ok(plan.frameEdits);
    // Frame 2 has hold x3, so frameSequence expands it to [0, 2, 2, 2, 3, 4, 4]
    assert.deepEqual(plan.frameEdits.frameSequence, [0, 2, 2, 2, 3, 4, 4]);
    assert.deepEqual(plan.frameEdits.skippedFrames, []);
    assert.deepEqual(plan.frameEdits.holds, []);

    // Round-trip through frameEditsFromPlan + sanitizeFrameEdits
    const restored = frameMath.sanitizeFrameEdits(
      frameMath.frameEditsFromPlan(plan.frameEdits, 0, 10),
    );
    assert.equal(restored.sequence?.length, 7);
    assert.deepEqual(
      frameMath.resolveFrameSequence(restored, { startSecs: 0, sampleFps: 10, frameCount: 5 }),
      [0, 2, 2, 2, 3, 4, 4],
    );

    // Playback sequence follows visibleSlots order with exact slotIndex mapping
    const steps = frames.playbackSequence.value;
    assert.deepEqual(
      steps.map((s) => [s.frame, s.slotIndex]),
      [
        [0, 0],
        [2, 1],
        [2, 1],
        [2, 1],
        [3, 2],
        [4, 3],
        [4, 4],
      ],
    );
  });

  test("reverse preset displays slots in reversed output order while storing pre-reverse frameSequence", async () => {
    await enterFrames(4); // source [0, 1, 2, 3]
    effects.currentVideoFilter.value = "reverse";
    // Display order in reverse mode is [3, 2, 1, 0]
    assert.deepEqual(visibleSourceFrames(), [3, 2, 1, 0]);

    // Delete display slot 0 (which is source frame 3) -> display [2, 1, 0]
    frames.selectSlot(0);
    assert.equal(frames.deleteSelectedSlots(), true);
    assert.deepEqual(visibleSourceFrames(), [2, 1, 0]);

    // Plan stores pre-reverse order [0, 1, 2] so Rust applies reverse afterwards -> output [2, 1, 0]
    const plan = workspace.buildRenderPlan();
    assert.deepEqual(plan.frameEdits?.frameSequence, [0, 1, 2]);
  });

  test("without custom sequence, buildRenderPlan omits frameSequence for backwards compatibility", async () => {
    await enterFrames(4);
    frames.selectSlot(1);
    frames.setSelectionSkipped(true);

    const plan = workspace.buildRenderPlan();
    assert.deepEqual(plan.frameEdits?.skippedFrames, [1]);
    assert.equal("frameSequence" in (plan.frameEdits ?? {}), false);
  });
});
