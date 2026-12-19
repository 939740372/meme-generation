//! Per-frame edits for the frame editor (docs/features/frame-editor/design.md §4.4–§4.6).
//!
//! Frame index `n` everywhere is the 0-based index of a frame produced by the
//! shared base chain (crop → scale → [2x] → fps → colour preset → [0.5x]) in
//! *source* order. It equals the file index written by frame extraction and the
//! `n` seen by every timeline (`enable`) filter placed after the base chain.
//!
//! All FFmpeg expressions produced here are built exclusively from Rust
//! integers; no user-provided string ever reaches an expression.

use std::{
    collections::{HashMap, HashSet},
    fs,
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};

use crate::{
    app_error, validate_image_adjustments, AppError, ImageAdjustments, RenderPlan, TextOverlay,
};

/// Maximum number of frames in a frame set that carries per-frame edits.
pub(crate) const MAX_FRAME_COUNT: u32 = 600;
/// Maximum number of frames an export with per-frame edits may produce.
pub(crate) const MAX_OUTPUT_FRAMES: u32 = 3600;
/// Allowed `FrameHold::repeat` values (total number of times the frame is shown).
pub(crate) const MIN_HOLD_REPEAT: u32 = 2;
pub(crate) const MAX_HOLD_REPEAT: u32 = 60;
/// Upper bound on FFmpeg split/concat segments for arbitrary `frame_sequence` edits.
pub(crate) const MAX_SEQUENCE_SEGMENTS: usize = 192;

/// Per-frame colour effects (design §4.6) in canonical graph order.
const FRAME_EFFECTS: [(&str, &str); 4] = [
    ("grayscale", "hue=s=0"),
    ("invert", "negate"),
    (
        "vintage",
        "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
    ),
    ("contrast", "eq=contrast=1.6:saturation=1.4"),
];

/// Inclusive source-order frame range.
#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameRange {
    pub(crate) start: u32,
    pub(crate) end: u32,
}

/// Adjustment override ("覆盖" semantics) and/or colour effect ("叠加" semantics)
/// for one frame.
#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameOverride {
    pub(crate) frame: u32,
    #[serde(default)]
    pub(crate) adjustments: Option<ImageAdjustments>,
    #[serde(default)]
    pub(crate) effect: Option<String>,
}

/// Shows `frame` `repeat` times in total (2..=60).
#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameHold {
    pub(crate) frame: u32,
    pub(crate) repeat: u32,
}

/// Per-frame edits sent with a `RenderPlan` (frame indices in source order).
#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameEdits {
    /// Real number of frames N returned by frame extraction.
    pub(crate) frame_count: u32,
    /// Frame-set signature returned by frame extraction (see `frame_signature`).
    pub(crate) signature: String,
    #[serde(default)]
    pub(crate) overrides: Vec<FrameOverride>,
    #[serde(default)]
    pub(crate) skipped_frames: Vec<u32>,
    #[serde(default)]
    pub(crate) holds: Vec<FrameHold>,
    /// Optional explicit output sequence of source-frame indices (in pre-reverse order).
    /// When present, overrides `skipped_frames` and `holds` and supports arbitrary
    /// deletion, duplication/paste at any position, and reordering.
    #[serde(default)]
    pub(crate) frame_sequence: Option<Vec<u32>>,
}

/// Frames sharing one identical adjustment override.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct AdjustmentGroup {
    pub(crate) adjustments: ImageAdjustments,
    pub(crate) runs: Vec<(u32, u32)>,
}

/// Frames sharing one colour effect.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EffectGroup {
    pub(crate) key: &'static str,
    pub(crate) filter: &'static str,
    pub(crate) runs: Vec<(u32, u32)>,
}

/// A hold resolved against the skipped frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct NormalizedHold {
    /// Source-order frame index K.
    pub(crate) frame: u32,
    /// Index once skipped frames are removed: K' = K − |{skipped < K}|.
    pub(crate) kept_index: u32,
    /// Total number of times the frame is shown.
    pub(crate) repeat: u32,
}

/// Sorted, de-duplicated and grouped view of `FrameEdits` used to build graphs.
/// Out-of-range indices, unknown effects, holds on skipped frames and duplicate
/// entries (first one wins) are dropped; `validate_frame_edits` rejects them
/// before an export ever gets here.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct NormalizedFrameEdits {
    pub(crate) frame_count: u32,
    /// Frames with an adjustment override: global adjustments are disabled there.
    pub(crate) override_runs: Vec<(u32, u32)>,
    /// One group per distinct (canonical) override, ordered by first frame.
    pub(crate) adjustment_groups: Vec<AdjustmentGroup>,
    /// One group per used effect, in canonical effect order.
    pub(crate) effect_groups: Vec<EffectGroup>,
    /// Sorted unique skipped frames.
    pub(crate) skipped: Vec<u32>,
    /// Holds on kept frames, sorted by frame.
    pub(crate) holds: Vec<NormalizedHold>,
    /// Frames left after skipping.
    pub(crate) kept_frames: u32,
    /// Frames in the output: kept + Σ(repeat − 1), or `frame_sequence.len()`.
    pub(crate) output_frames: u32,
    /// Explicit source-frame sequence when the user deleted/copied/reordered slots on the filmstrip.
    pub(crate) frame_sequence: Option<Vec<u32>>,
}

impl NormalizedFrameEdits {
    /// Timing chain for this edit set: explicit `frame_sequence` when present,
    /// otherwise legacy skip/hold timing chain.
    pub(crate) fn timing_chain(&self, fps: u32, m: u32) -> Option<String> {
        if let Some(seq) = &self.frame_sequence {
            return sequence_timing_chain(fps, m, self.frame_count, seq);
        }
        let holds: Vec<(u32, u32)> = self.holds.iter().map(|hold| (hold.frame, hold.repeat)).collect();
        timing_chain(fps, m, self.frame_count, &self.skipped, &holds)
    }
}

fn invalid(message: impl Into<String>) -> AppError {
    app_error("INVALID_FRAME_EDITS", message)
}

/// Merges frame indices (any order, duplicates allowed) into sorted inclusive runs.
pub(crate) fn merge_runs(frames: &[u32]) -> Vec<(u32, u32)> {
    let mut sorted = frames.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for frame in sorted {
        match runs.last_mut() {
            Some((_, end)) if end.checked_add(1) == Some(frame) => *end = frame,
            _ => runs.push((frame, frame)),
        }
    }
    runs
}

/// Longest flat `+` chain written into one FFmpeg expression. FFmpeg 9.0.2
/// rejects chains of about 100 terms with a misleading "Cannot allocate
/// memory" or "Invalid argument" (`enable` fails at 101 terms, `not(…)` and
/// `select` at 100, `setpts` at 98), so longer sums are nested in groups.
pub(crate) const MAX_SUM_TERMS: usize = 32;

/// `t1+t2+…`, written as parenthesised groups of at most `MAX_SUM_TERMS`
/// terms (`(t1+…+t32)+(t33+…)`), nested again when there are more groups.
pub(crate) fn sum_expr(terms: &[String]) -> String {
    if terms.len() <= MAX_SUM_TERMS {
        return terms.join("+");
    }
    let groups: Vec<String> = terms
        .chunks(MAX_SUM_TERMS)
        .map(|chunk| format!("({})", chunk.join("+")))
        .collect();
    sum_expr(&groups)
}

/// `between(<index>,a,b)` for every run.
fn between_terms(index: &str, runs: &[(u32, u32)]) -> Vec<String> {
    runs.iter()
        .map(|(start, end)| format!("between({index},{start},{end})"))
        .collect()
}

/// Unquoted sum that is 1 on frames in `runs` (disjoint, as from
/// `merge_runs`) and 0 elsewhere; `index` is the frame index expression.
pub(crate) fn runs_indicator(index: &str, runs: &[(u32, u32)]) -> String {
    if runs.is_empty() {
        return "0".to_string();
    }
    sum_expr(&between_terms(index, runs))
}

/// Quoted timeline expression that is true on `runs`, e.g.
/// `'between(n,3,5)+between(n,9,9)'`. An empty list yields `'0'` (never).
pub(crate) fn enable_expr(runs: &[(u32, u32)]) -> String {
    format!("'{}'", runs_indicator("n", runs))
}

/// Quoted timeline expression that is false on `runs`, e.g.
/// `'not(between(n,2,3))'`. An empty list yields `'1'` (always).
pub(crate) fn not_enable_expr(runs: &[(u32, u32)]) -> String {
    if runs.is_empty() {
        return "'1'".to_string();
    }
    format!("'not({})'", runs_indicator("n", runs))
}

/// Frames of `runs` that are not in `remove` (both from `merge_runs`).
pub(crate) fn subtract_runs(runs: &[(u32, u32)], remove: &[(u32, u32)]) -> Vec<(u32, u32)> {
    let kept: Vec<u32> = runs
        .iter()
        .flat_map(|&(start, end)| start..=end)
        .filter(|frame| !remove.iter().any(|&(a, b)| (a..=b).contains(frame)))
        .collect();
    merge_runs(&kept)
}

/// Frames in any of the run lists, as merged runs.
pub(crate) fn union_runs<'a>(lists: impl IntoIterator<Item = &'a [(u32, u32)]>) -> Vec<(u32, u32)> {
    let frames: Vec<u32> = lists
        .into_iter()
        .flatten()
        .flat_map(|&(start, end)| start..=end)
        .collect();
    merge_runs(&frames)
}

/// Appends a timeline `enable` option to one filter:
/// `negate` → `negate=enable=…`, `eq=brightness=0.1` → `eq=brightness=0.1:enable=…`.
pub(crate) fn with_enable(filter: &str, expr: &str) -> String {
    if filter.contains('=') {
        format!("{filter}:enable={expr}")
    } else {
        format!("{filter}=enable={expr}")
    }
}

/// `enable` expression for a text layer's frame range, or `None` when the
/// layer is visible on every frame of the set (so graphs without per-frame
/// text stay byte-identical). The range is clamped to `[0, frame_count − 1]`.
pub(crate) fn range_enable(range: Option<&FrameRange>, frame_count: u32) -> Option<String> {
    let range = range?;
    if frame_count == 0 {
        return None;
    }
    let end = range.end.min(frame_count - 1);
    let start = range.start.min(end);
    if start == 0 && end == frame_count - 1 {
        return None;
    }
    Some(enable_expr(&[(start, end)]))
}

/// `Ok(None)` = no effect (absent, empty or "none"), `Ok(Some(i))` = index into
/// `FRAME_EFFECTS`, `Err(())` = unknown key.
fn parse_effect(value: Option<&str>) -> Result<Option<usize>, ()> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let key = raw.trim().to_ascii_lowercase();
    if key.is_empty() || key == "none" {
        return Ok(None);
    }
    FRAME_EFFECTS
        .iter()
        .position(|(name, _)| *name == key)
        .map(Some)
        .ok_or(())
}

/// Filter for a per-frame colour effect (design §4.6). Speed and reverse
/// presets are not frame effects and yield `None`.
pub(crate) fn effect_filter(key: &str) -> Option<&'static str> {
    match parse_effect(Some(key)) {
        Ok(Some(index)) => Some(FRAME_EFFECTS[index].1),
        _ => None,
    }
}

/// Speed class of a video preset: `"fast2x"`, `"slow05x"` or `"normal"`.
pub(crate) fn speed_class(video_filter: Option<&str>) -> &'static str {
    match video_filter
        .map(|value| value.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("fast2x") => "fast2x",
        Some("slow05x") => "slow05x",
        _ => "normal",
    }
}

/// Rate at which frames are sampled from the source video (design §4.2):
/// `fps / 2` for fast2x, otherwise `fps`.
pub(crate) fn sample_fps(fps: u32, video_filter: Option<&str>) -> f64 {
    if speed_class(video_filter) == "fast2x" {
        f64::from(fps) / 2.0
    } else {
        f64::from(fps)
    }
}

/// Expected number of frames in a frame set (design §4.2):
/// `max(1, round((end − start) × sampleFps))`. Only used for the up-front
/// `TOO_MANY_FRAMES` check and as a progress basis; the extracted file count
/// is authoritative.
pub(crate) fn estimate_frame_count(start_secs: f64, end_secs: f64, sample_fps: f64) -> u32 {
    let estimate = ((end_secs - start_secs) * sample_fps).round();
    if estimate.is_finite() && estimate >= 1.0 {
        estimate.min(f64::from(u32::MAX)) as u32
    } else {
        1
    }
}

/// Source time of frame `k` in milliseconds: `round((start + k / sampleFps) × 1000)`.
pub(crate) fn frame_source_ms(start_secs: f64, k: u32, sample_fps: f64) -> i64 {
    secs_to_ms(start_secs + f64::from(k) / sample_fps)
}

/// PTS multiplier M of the timing chain: 2 for slow05x (frames already sit on
/// a 2/F grid), otherwise 1.
pub(crate) fn timing_multiplier(video_filter: Option<&str>) -> u32 {
    if speed_class(video_filter) == "slow05x" {
        2
    } else {
        1
    }
}

fn secs_to_ms(secs: f64) -> i64 {
    if secs.is_finite() {
        (secs * 1000.0).round() as i64
    } else {
        0
    }
}

/// Upper bound of the frames the base chain can produce, for a preview
/// without a frame set (design §4.2). The input trim keeps up to
/// ⌈duration × sourceFps⌉ source frames counted from the first one at or after
/// `start` (up to one source frame later), and `fps` rounds both ends, so
/// `estimate_frame_count` is often one short: the bound is
/// ⌈(duration + 1/sourceFps) × sampleFps⌉ + 1 (estimate + 2 when the source
/// rate is unknown). An index past the real end selects nothing.
pub(crate) fn max_frame_count(start_secs: f64, end_secs: f64, sample_fps: f64, source_fps: f64) -> u32 {
    let estimate = estimate_frame_count(start_secs, end_secs, sample_fps);
    if !(source_fps.is_finite() && source_fps > 0.0) {
        return estimate.saturating_add(2);
    }
    let upper = ((end_secs - start_secs + 1.0 / source_fps) * sample_fps).ceil() + 1.0;
    if upper.is_finite() && upper >= 1.0 {
        estimate.max(upper.min(f64::from(u32::MAX)) as u32)
    } else {
        estimate
    }
}

/// Source part of a frame-set signature:
/// `v2:{len}:{mtime_ms}:{start_ms}:{end_ms}:{fps}:{speed}`. Everything that
/// changes which source frames become frame `n` is included.
pub(crate) fn frame_source_key(
    input_path: &str,
    start_secs: f64,
    end_secs: f64,
    fps: u32,
    video_filter: Option<&str>,
) -> Result<String, AppError> {
    let metadata =
        fs::metadata(input_path).map_err(|_| app_error("INPUT_NOT_FOUND", "找不到输入文件。"))?;
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    Ok(format!(
        "v2:{}:{}:{}:{}:{}:{}",
        metadata.len(),
        mtime_ms,
        secs_to_ms(start_secs),
        secs_to_ms(end_secs),
        fps,
        speed_class(video_filter)
    ))
}

/// Frame-set signature: `{frame_source_key}:{frame_count}`. It binds the
/// extracted frame count too, so an export can reject edits made on another
/// frame set or sent with another frame count (`FRAME_EDITS_STALE`).
pub(crate) fn signature_with_count(source_key: &str, frame_count: u32) -> String {
    format!("{source_key}:{frame_count}")
}

/// Signature of the frame set a plan describes, with `frame_count` frames.
pub(crate) fn plan_frame_signature(plan: &RenderPlan, frame_count: u32) -> Result<String, AppError> {
    let key = frame_source_key(
        &plan.input_path,
        plan.start_secs,
        plan.end_secs,
        plan.fps,
        plan.video_filter.as_deref(),
    )?;
    Ok(signature_with_count(&key, frame_count))
}

fn sorted_unique_below(frames: &[u32], frame_count: u32) -> Vec<u32> {
    let mut sorted: Vec<u32> = frames
        .iter()
        .copied()
        .filter(|&frame| frame < frame_count)
        .collect();
    sorted.sort_unstable();
    sorted.dedup();
    sorted
}

/// Resolves holds (source frame, repeat) against sorted unique `skipped` frames.
fn resolve_holds(
    holds: impl IntoIterator<Item = (u32, u32)>,
    skipped: &[u32],
    frame_count: u32,
) -> Vec<NormalizedHold> {
    let mut resolved: Vec<NormalizedHold> = holds
        .into_iter()
        .filter(|&(frame, repeat)| {
            frame < frame_count
                && repeat >= MIN_HOLD_REPEAT
                && skipped.binary_search(&frame).is_err()
        })
        .map(|(frame, repeat)| NormalizedHold {
            frame,
            kept_index: frame - skipped.partition_point(|&skip| skip < frame) as u32,
            repeat,
        })
        .collect();
    resolved.sort_by_key(|hold| hold.frame);
    resolved.dedup_by_key(|hold| hold.frame);
    resolved
}

fn build_timing_chain(
    fps: u32,
    m: u32,
    kept_frames: u32,
    skipped_runs: &[(u32, u32)],
    holds: &[NormalizedHold],
) -> Option<String> {
    if kept_frames == 0 || (skipped_runs.is_empty() && holds.is_empty()) {
        return None;
    }
    let m = m.max(1);
    let last_kept = kept_frames - 1;
    let mut filters: Vec<String> = Vec::with_capacity(5);
    if !skipped_runs.is_empty() {
        filters.push(format!("select={}", not_enable_expr(skipped_runs)));
    }
    filters.push(format!("settb=1/{fps}"));
    // Holds on consecutive kept frames with the same repeat form one run
    // (first kept index, last kept index, repeat).
    let mut runs: Vec<(u32, u32, u32)> = Vec::new();
    let mut tail_repeat = None;
    for hold in holds {
        if hold.kept_index >= last_kept {
            // The last kept frame has no successor to shift: clone it instead.
            tail_repeat = Some(hold.repeat);
            continue;
        }
        match runs.last_mut() {
            Some((_, end, repeat)) if *repeat == hold.repeat && *end + 1 == hold.kept_index => {
                *end = hold.kept_index;
            }
            _ => runs.push((hold.kept_index, hold.kept_index, hold.repeat)),
        }
    }
    let mut shift_terms = vec!["N".to_string()];
    shift_terms.extend(runs.iter().map(|&(start, end, repeat)| {
        if start == end {
            format!("gte(N,{})*{}", start + 1, repeat - 1)
        } else {
            // Σ gte(N,k+1)·(R−1) over k = start..=end, in closed form.
            format!("clip(N-{start},0,{})*{}", end - start + 1, repeat - 1)
        }
    }));
    filters.push(format!("setpts='({})*{m}'", sum_expr(&shift_terms)));
    filters.push(if m == 1 {
        format!("fps={fps}")
    } else {
        format!("fps={fps}/{m}")
    });
    if let Some(repeat) = tail_repeat {
        filters.push(format!("tpad=stop_mode=clone:stop={}", repeat - 1));
    }
    Some(filters.join(","))
}

/// Skip/hold timing chain (design §4.5), placed after every overlay and before
/// `reverse` and the format tail:
/// `select='not(<skipped>)',settb=1/F,setpts='(N+gte(N,K'+1)*(R-1)+…)*M',fps=F/M[,tpad=stop_mode=clone:stop=R_last-1]`.
///
/// `skipped` and `holds` (source frame, total repeat) use source-order indices;
/// K' is the hold's index after skipping. `setpts` shifts later frames to open
/// R−1 slots that `fps` fills with copies of the held frame; a hold on the last
/// kept frame has no successor and is cloned by `tpad`. Holds on consecutive
/// kept frames with the same repeat a..=b share one `clip(N-a,0,b-a+1)*(R-1)`
/// term, and long sums are grouped (`sum_expr`). Holds on skipped frames are
/// ignored. Returns `None` without skips/holds or when every frame is skipped.
pub(crate) fn timing_chain(
    fps: u32,
    m: u32,
    frame_count: u32,
    skipped: &[u32],
    holds: &[(u32, u32)],
) -> Option<String> {
    let skipped = sorted_unique_below(skipped, frame_count);
    let holds = resolve_holds(holds.iter().copied(), &skipped, frame_count);
    let kept_frames = frame_count - skipped.len() as u32;
    build_timing_chain(fps, m, kept_frames, &merge_runs(&skipped), &holds)
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SeqSegment {
    /// Strictly increasing source-frame indices merged into inclusive runs.
    Increasing(Vec<(u32, u32)>),
    /// Consecutive identical copies of one source frame (`count >= 2`).
    Repeat { frame: u32, count: u32 },
}

/// Decomposes an arbitrary output sequence of source frame indices into minimal
/// strictly-increasing and consecutive-repeat segments so FFmpeg uses the fewest
/// `split`/`concat` branches possible.
fn segment_sequence(seq: &[u32]) -> Vec<SeqSegment> {
    let mut segments: Vec<SeqSegment> = Vec::new();
    let mut i = 0;
    while i < seq.len() {
        let mut j = i + 1;
        while j < seq.len() && seq[j] == seq[i] {
            j += 1;
        }
        if j - i >= 2 {
            segments.push(SeqSegment::Repeat {
                frame: seq[i],
                count: (j - i) as u32,
            });
            i = j;
            continue;
        }
        let mut inc = vec![seq[i]];
        let mut k = i + 1;
        while k < seq.len() && seq[k] > *inc.last().expect("non-empty") {
            if k + 1 < seq.len() && seq[k + 1] == seq[k] {
                break;
            }
            inc.push(seq[k]);
            k += 1;
        }
        segments.push(SeqSegment::Increasing(merge_runs(&inc)));
        i = k;
    }
    segments
}

/// Builds an FFmpeg filter chain that reassembles frames in the exact order of
/// `seq` (each element is a 0-based source-order frame index in `0..frame_count`).
/// Returns `None` when `seq` is the unmodified identity `0..frame_count`.
pub(crate) fn sequence_timing_chain(
    fps: u32,
    m: u32,
    frame_count: u32,
    seq: &[u32],
) -> Option<String> {
    if seq.is_empty() {
        return None;
    }
    if seq.len() == frame_count as usize && seq.iter().enumerate().all(|(idx, &f)| f == idx as u32) {
        return None;
    }
    let m = m.max(1);
    let out_pts = if m == 1 {
        "setpts=N".to_string()
    } else {
        format!("setpts=N*{m}")
    };
    let out_fps = if m == 1 {
        format!("fps={fps}")
    } else {
        format!("fps={fps}/{m}")
    };

    let segments = segment_sequence(seq);
    if segments.len() == 1 {
        return Some(match &segments[0] {
            SeqSegment::Increasing(runs) => {
                format!("select={},settb=1/{fps},{out_pts},{out_fps}", enable_expr(runs))
            }
            SeqSegment::Repeat { frame, count } => format!(
                "select='eq(n,{frame})',loop=loop={}:size=1:start=0,settb=1/{fps},{out_pts},{out_fps}",
                count - 1
            ),
        });
    }

    let k = segments.len();
    let split_outs: String = (0..k).map(|i| format!("[seq_in_{i}]")).collect();
    let mut parts = Vec::with_capacity(k + 2);
    parts.push(format!("split={k}{split_outs}"));
    for (i, seg) in segments.iter().enumerate() {
        let body = match seg {
            SeqSegment::Increasing(runs) => {
                format!("select={},settb=1/{fps},setpts=N,fps={fps}", enable_expr(runs))
            }
            SeqSegment::Repeat { frame, count } => format!(
                "select='eq(n,{frame})',loop=loop={}:size=1:start=0,settb=1/{fps},setpts=N,fps={fps}",
                count - 1
            ),
        };
        parts.push(format!("[seq_in_{i}]{body}[seq_{i}]"));
    }
    let concat_ins: String = (0..k).map(|i| format!("[seq_{i}]")).collect();
    parts.push(format!(
        "{concat_ins}concat=n={k}:v=1:a=0,settb=1/{fps},{out_pts},{out_fps}"
    ));
    Some(parts.join(";"))
}

/// Adjustments with neutral values removed, so equivalent overrides share a group.
fn canonical_adjustments(adj: &ImageAdjustments) -> ImageAdjustments {
    ImageAdjustments {
        brightness: adj.brightness.filter(|value| *value != 0),
        contrast: adj.contrast.filter(|value| *value != 0),
        saturation: adj.saturation.filter(|value| *value != 0),
        sharpen: adj.sharpen.filter(|value| *value != 0),
        blur: adj.blur.filter(|value| *value != 0),
        hue: adj.hue.filter(|value| *value != 0),
        vignette: adj.vignette.filter(|value| *value),
    }
}

/// Lenient normalisation (see `NormalizedFrameEdits`).
pub(crate) fn normalize_frame_edits(edits: &FrameEdits) -> NormalizedFrameEdits {
    let frame_count = edits.frame_count;

    let mut overrides: Vec<&FrameOverride> = edits
        .overrides
        .iter()
        .filter(|entry| entry.frame < frame_count)
        .collect();
    overrides.sort_by_key(|entry| entry.frame);
    overrides.dedup_by_key(|entry| entry.frame);

    let mut override_frames: Vec<u32> = Vec::new();
    let mut groups: Vec<(ImageAdjustments, Vec<u32>)> = Vec::new();
    let mut group_index: HashMap<ImageAdjustments, usize> = HashMap::new();
    let mut effect_frames: Vec<Vec<u32>> = vec![Vec::new(); FRAME_EFFECTS.len()];
    for entry in overrides {
        if let Some(adjustments) = &entry.adjustments {
            override_frames.push(entry.frame);
            let key = canonical_adjustments(adjustments);
            let index = match group_index.get(&key) {
                Some(&index) => index,
                None => {
                    groups.push((key.clone(), Vec::new()));
                    group_index.insert(key, groups.len() - 1);
                    groups.len() - 1
                }
            };
            groups[index].1.push(entry.frame);
        }
        if let Ok(Some(effect)) = parse_effect(entry.effect.as_deref()) {
            effect_frames[effect].push(entry.frame);
        }
    }

    let skipped = sorted_unique_below(&edits.skipped_frames, frame_count);
    let holds = resolve_holds(
        edits.holds.iter().map(|hold| (hold.frame, hold.repeat)),
        &skipped,
        frame_count,
    );
    let frame_sequence: Option<Vec<u32>> = edits.frame_sequence.as_ref().map(|seq| {
        seq.iter()
            .copied()
            .filter(|&frame| frame < frame_count)
            .collect()
    });
    let (kept_frames, output_frames) = if let Some(seq) = &frame_sequence {
        let len = seq.len().min(u32::MAX as usize) as u32;
        (len, len)
    } else {
        let kept = frame_count - skipped.len() as u32;
        let out = holds.iter().fold(kept, |total, hold| {
            total.saturating_add(hold.repeat - 1)
        });
        (kept, out)
    };

    NormalizedFrameEdits {
        frame_count,
        override_runs: merge_runs(&override_frames),
        adjustment_groups: groups
            .into_iter()
            .map(|(adjustments, frames)| AdjustmentGroup {
                adjustments,
                runs: merge_runs(&frames),
            })
            .collect(),
        effect_groups: FRAME_EFFECTS
            .iter()
            .zip(effect_frames)
            .filter(|(_, frames)| !frames.is_empty())
            .map(|(&(key, filter), frames)| EffectGroup {
                key,
                filter,
                runs: merge_runs(&frames),
            })
            .collect(),
        skipped,
        holds,
        kept_frames,
        output_frames,
        frame_sequence,
    }
}

/// Validates `edits` against the plan they are exported with.
///
/// Errors: `FRAME_EDITS_STALE` (signature differs from the plan's frame set
/// with `frame_count` frames, checked first so the UI can re-extract and
/// recalibrate), `ALL_FRAMES_SKIPPED`
/// and `INVALID_FRAME_EDITS` (frame count outside 1..=600, index ≥ frame count,
/// duplicate override/skip/hold frames, hold on a skipped frame, repeat outside
/// 2..=60, unknown effect, override adjustments outside the global ranges, text
/// frame range outside the set, more than 3600 output frames).
pub(crate) fn validate_frame_edits(
    edits: &FrameEdits,
    plan: &RenderPlan,
    text_layers: &[&TextOverlay],
) -> Result<NormalizedFrameEdits, AppError> {
    if edits.signature != plan_frame_signature(plan, edits.frame_count)? {
        return Err(app_error(
            "FRAME_EDITS_STALE",
            "逐帧修改所基于的帧集已过期（源文件、截取范围、帧率、速度或帧数已变化），请重新抽帧。",
        ));
    }

    let frame_count = edits.frame_count;
    if frame_count == 0 || frame_count > MAX_FRAME_COUNT {
        return Err(invalid(format!(
            "逐帧编辑的帧数必须在 1 到 {MAX_FRAME_COUNT} 之间。"
        )));
    }
    let check_frame = |frame: u32| -> Result<(), AppError> {
        if frame >= frame_count {
            Err(invalid(format!(
                "逐帧修改引用了不存在的帧（帧号 {frame}，共 {frame_count} 帧）。"
            )))
        } else {
            Ok(())
        }
    };

    let mut overridden = HashSet::new();
    for entry in &edits.overrides {
        check_frame(entry.frame)?;
        if !overridden.insert(entry.frame) {
            return Err(invalid(format!(
                "同一帧存在多条画质/特效修改（帧号 {}）。",
                entry.frame
            )));
        }
        if parse_effect(entry.effect.as_deref()).is_err() {
            let key: String = entry
                .effect
                .as_deref()
                .unwrap_or_default()
                .chars()
                .take(32)
                .collect();
            return Err(invalid(format!(
                "未知的单帧特效“{key}”（帧号 {}）。",
                entry.frame
            )));
        }
        if let Some(adjustments) = &entry.adjustments {
            validate_image_adjustments(adjustments).map_err(|error| {
                invalid(format!(
                    "帧号 {} 的画质覆盖无效：{}",
                    entry.frame, error.message
                ))
            })?;
        }
    }

    let mut skipped = HashSet::new();
    for &frame in &edits.skipped_frames {
        check_frame(frame)?;
        if !skipped.insert(frame) {
            return Err(invalid(format!("跳过帧列表中存在重复帧（帧号 {frame}）。")));
        }
    }

    let mut held = HashSet::new();
    for hold in &edits.holds {
        check_frame(hold.frame)?;
        if !held.insert(hold.frame) {
            return Err(invalid(format!(
                "同一帧存在多条定格设置（帧号 {}）。",
                hold.frame
            )));
        }
        if skipped.contains(&hold.frame) {
            return Err(invalid(format!(
                "被跳过的帧不能定格（帧号 {}）。",
                hold.frame
            )));
        }
        if !(MIN_HOLD_REPEAT..=MAX_HOLD_REPEAT).contains(&hold.repeat) {
            return Err(invalid(format!(
                "定格倍数必须在 {MIN_HOLD_REPEAT} 到 {MAX_HOLD_REPEAT} 之间（帧号 {}）。",
                hold.frame
            )));
        }
    }

    if let Some(seq) = &edits.frame_sequence {
        if seq.is_empty() {
            return Err(app_error(
                "ALL_FRAMES_SKIPPED",
                "至少需要保留 1 帧，不能删除全部帧。",
            ));
        }
        if seq.len() > MAX_OUTPUT_FRAMES as usize {
            return Err(invalid(format!(
                "导出总帧数 {} 超过上限 {MAX_OUTPUT_FRAMES}，请减少复制帧数量。",
                seq.len()
            )));
        }
        for &frame in seq {
            check_frame(frame)?;
        }
        let segments = segment_sequence(seq);
        if segments.len() > MAX_SEQUENCE_SEGMENTS {
            return Err(invalid(format!(
                "帧序列重排段数（{}）超过上限 {MAX_SEQUENCE_SEGMENTS}，请减少零散重排。",
                segments.len()
            )));
        }
    } else if skipped.len() >= frame_count as usize {
        return Err(app_error(
            "ALL_FRAMES_SKIPPED",
            "至少需要保留 1 帧，不能跳过全部帧。",
        ));
    }

    for layer in text_layers {
        if let Some(range) = &layer.frame_range {
            if range.start > range.end || range.end >= frame_count {
                return Err(invalid(format!(
                    "文字图层的显示帧范围无效（{}–{}，共 {frame_count} 帧）。",
                    range.start, range.end
                )));
            }
        }
    }

    let normalized = normalize_frame_edits(edits);
    if normalized.output_frames > MAX_OUTPUT_FRAMES {
        return Err(invalid(format!(
            "导出总帧数 {} 超过上限 {MAX_OUTPUT_FRAMES}，请减少定格倍数。",
            normalized.output_frames
        )));
    }
    Ok(normalized)
}

/// Plan-level frame-edit validation: validates `plan.frame_edits` when present;
/// otherwise rejects text frame ranges, which need a frame set to mean anything.
pub(crate) fn validate_plan_frame_edits(
    plan: &RenderPlan,
    text_layers: &[&TextOverlay],
) -> Result<Option<NormalizedFrameEdits>, AppError> {
    match &plan.frame_edits {
        Some(edits) => validate_frame_edits(edits, plan, text_layers).map(Some),
        None if text_layers.iter().any(|layer| layer.frame_range.is_some()) => Err(invalid(
            "文字图层设置了显示帧范围，但导出计划缺少逐帧帧集信息，请重新进入逐帧模式。",
        )),
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
    };

    /// A real file for signature checks; removed on drop.
    struct TempInput(PathBuf);

    impl TempInput {
        fn new(bytes: usize) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "meme-frame-edits-{}-{}.bin",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::SeqCst)
            ));
            fs::write(&path, vec![7u8; bytes]).expect("write temp input");
            Self(path)
        }

        fn path(&self) -> String {
            self.0.to_string_lossy().to_string()
        }
    }

    impl Drop for TempInput {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    fn plan_for(input: &TempInput) -> RenderPlan {
        RenderPlan {
            input_path: input.path(),
            output_path: "out.gif".to_string(),
            start_secs: 1.0,
            end_secs: 3.0,
            output_width: 320,
            fps: 10,
            ..Default::default()
        }
    }

    fn edits_for(plan: &RenderPlan, frame_count: u32) -> FrameEdits {
        FrameEdits {
            frame_count,
            signature: plan_frame_signature(plan, frame_count).expect("signature"),
            ..Default::default()
        }
    }

    fn error_code(result: Result<NormalizedFrameEdits, AppError>) -> String {
        result.expect_err("expected a validation error").code
    }

    #[test]
    fn merges_frame_indices_into_runs() {
        assert_eq!(merge_runs(&[3, 4, 5, 9]), vec![(3, 5), (9, 9)]);
        assert_eq!(merge_runs(&[9, 3, 5, 4, 4]), vec![(3, 5), (9, 9)]);
        assert_eq!(merge_runs(&[0]), vec![(0, 0)]);
        assert_eq!(
            merge_runs(&[u32::MAX, 0]),
            vec![(0, 0), (u32::MAX, u32::MAX)]
        );
        assert!(merge_runs(&[]).is_empty());
    }

    #[test]
    fn builds_enable_expressions() {
        let runs = merge_runs(&[3, 4, 5, 9]);
        assert_eq!(enable_expr(&runs), "'between(n,3,5)+between(n,9,9)'");
        assert_eq!(
            not_enable_expr(&runs),
            "'not(between(n,3,5)+between(n,9,9))'"
        );
        assert_eq!(enable_expr(&[]), "'0'");
        assert_eq!(not_enable_expr(&[]), "'1'");
        assert_eq!(
            with_enable("negate", "'between(n,2,3)'"),
            "negate=enable='between(n,2,3)'"
        );
        assert_eq!(
            with_enable("eq=brightness=0.200", "'not(between(n,2,3))'"),
            "eq=brightness=0.200:enable='not(between(n,2,3))'"
        );
        assert_eq!(
            with_enable("unsharp=5:5:1.25:5:5:0.0", "'between(n,1,1)'"),
            "unsharp=5:5:1.25:5:5:0.0:enable='between(n,1,1)'"
        );
    }

    /// Longest flat `+` chain at any parenthesis depth of `expr`.
    fn longest_sum_chain(expr: &str) -> usize {
        let mut chains = vec![1usize];
        let mut longest = 1;
        for ch in expr.chars() {
            match ch {
                '(' => chains.push(1),
                ')' => longest = longest.max(chains.pop().expect("balanced")),
                '+' => *chains.last_mut().expect("balanced") += 1,
                _ => {}
            }
        }
        assert_eq!(chains.len(), 1, "unbalanced {expr}");
        longest.max(chains[0])
    }

    #[test]
    fn long_sums_are_grouped_below_ffmpegs_nesting_limit() {
        let terms = |count: usize| (0..count).map(|i| format!("t{i}")).collect::<Vec<_>>();
        assert_eq!(sum_expr(&terms(3)), "t0+t1+t2");
        assert_eq!(sum_expr(&terms(MAX_SUM_TERMS)).matches('+').count(), MAX_SUM_TERMS - 1);
        let grouped = sum_expr(&terms(MAX_SUM_TERMS + 1));
        assert!(grouped.starts_with("(t0+t1+") && grouped.ends_with(")+(t32)"), "{grouped}");
        for count in [33, 100, 300, 600, 1199, 40_000] {
            let expr = sum_expr(&terms(count));
            assert!(longest_sum_chain(&expr) <= MAX_SUM_TERMS, "{count} terms");
            assert_eq!(expr.matches('t').count(), count, "every term once");
        }

        // 300 skip runs (every other frame of 600) and the matching enables.
        let every_other: Vec<u32> = (0..600).step_by(2).collect();
        let runs = merge_runs(&every_other);
        assert_eq!(runs.len(), 300);
        for expr in [enable_expr(&runs), not_enable_expr(&runs), runs_indicator("floor(n/2)", &runs)] {
            assert!(longest_sum_chain(&expr) <= MAX_SUM_TERMS);
            assert_eq!(expr.matches("between(").count(), 300);
        }
        let chain = timing_chain(10, 1, 600, &every_other, &[]).unwrap();
        assert!(longest_sum_chain(&chain) <= MAX_SUM_TERMS, "{chain}");

        // 599 holds with alternating repeats cannot be merged: grouped terms.
        let holds: Vec<(u32, u32)> = (0..600).map(|frame| (frame, 2 + frame % 2)).collect();
        let chain = timing_chain(10, 1, 600, &[], &holds).unwrap();
        assert_eq!(chain.matches("gte(N,").count(), 599);
        assert!(longest_sum_chain(&chain) <= MAX_SUM_TERMS, "{chain}");
        assert!(chain.ends_with(",fps=10,tpad=stop_mode=clone:stop=2"), "{chain}");
    }

    #[test]
    fn holds_on_consecutive_kept_frames_share_one_term() {
        // Every frame held ×2: one closed-form term plus the tail clone.
        let all: Vec<(u32, u32)> = (0..120).map(|frame| (frame, 2)).collect();
        assert_eq!(
            timing_chain(10, 1, 120, &[], &all).as_deref(),
            Some("settb=1/10,setpts='(N+clip(N-0,0,119)*1)*1',fps=10,tpad=stop_mode=clone:stop=1")
        );
        // Frames 2–4 ×3 (kept 2–4) and frame 6 ×3 after skipping 5 (kept 5): one
        // run; frame 7 ×2 (kept 6) has another repeat; frame 9 ×2 (kept 8) is
        // not next to it (frame 8 = kept 7 is not held).
        assert_eq!(
            timing_chain(10, 1, 20, &[5], &[(2, 3), (3, 3), (4, 3), (6, 3), (7, 2), (9, 2)]).as_deref(),
            Some(
                "select='not(between(n,5,5))',settb=1/10,\
                 setpts='(N+clip(N-2,0,4)*2+gte(N,7)*1+gte(N,9)*1)*1',fps=10"
            )
        );
        // The closed form equals the per-hold sum for every output index.
        let shift = |n: i64, start: i64, end: i64, repeat: i64| (n - start).clamp(0, end - start + 1) * (repeat - 1);
        for n in 0..30 {
            let per_hold: i64 = (2..=5).map(|k| if n >= k + 1 { 2 } else { 0 }).sum();
            assert_eq!(shift(n, 2, 5, 3), per_hold, "N={n}");
        }
    }

    #[test]
    fn text_range_enable_is_omitted_for_full_ranges() {
        assert_eq!(range_enable(None, 20), None);
        assert_eq!(
            range_enable(Some(&FrameRange { start: 0, end: 19 }), 20),
            None
        );
        assert_eq!(
            range_enable(Some(&FrameRange { start: 0, end: 99 }), 20),
            None
        );
        assert_eq!(
            range_enable(Some(&FrameRange { start: 2, end: 4 }), 20),
            Some("'between(n,2,4)'".to_string())
        );
        assert_eq!(
            range_enable(Some(&FrameRange { start: 0, end: 18 }), 20),
            Some("'between(n,0,18)'".to_string())
        );
        assert_eq!(
            range_enable(Some(&FrameRange { start: 5, end: 30 }), 20),
            Some("'between(n,5,19)'".to_string())
        );
        assert_eq!(
            range_enable(Some(&FrameRange { start: 0, end: 0 }), 0),
            None
        );
    }

    #[test]
    fn timing_chain_is_absent_without_skips_or_holds() {
        assert_eq!(timing_chain(10, 1, 20, &[], &[]), None);
        // Out-of-range or invalid entries do not create a chain either.
        assert_eq!(timing_chain(10, 1, 20, &[25], &[(30, 2), (4, 1)]), None);
        // Every frame skipped: nothing sensible to build (validation rejects it).
        assert_eq!(timing_chain(10, 1, 2, &[0, 1], &[]), None);
    }

    #[test]
    fn timing_chain_for_skips_only() {
        assert_eq!(
            timing_chain(10, 1, 20, &[7, 3], &[]).as_deref(),
            Some("select='not(between(n,3,3)+between(n,7,7))',settb=1/10,setpts='(N)*1',fps=10")
        );
        assert_eq!(
            timing_chain(12, 1, 20, &[0, 1, 2, 10], &[]).as_deref(),
            Some("select='not(between(n,0,2)+between(n,10,10))',settb=1/12,setpts='(N)*1',fps=12")
        );
    }

    #[test]
    fn timing_chain_for_holds() {
        // Hold in the middle: frames after it shift by R−1 slots.
        assert_eq!(
            timing_chain(10, 1, 20, &[], &[(5, 2)]).as_deref(),
            Some("settb=1/10,setpts='(N+gte(N,6)*1)*1',fps=10")
        );
        // Hold on the last frame: cloned by tpad.
        assert_eq!(
            timing_chain(10, 1, 20, &[], &[(19, 3)]).as_deref(),
            Some("settb=1/10,setpts='(N)*1',fps=10,tpad=stop_mode=clone:stop=2")
        );
        // research.md experiment 4: drop {3,7}, hold source 5 (K'=4) ×2 and source 17 (K'=15) ×3.
        assert_eq!(
            timing_chain(10, 1, 20, &[3, 7], &[(17, 3), (5, 2)]).as_deref(),
            Some(
                "select='not(between(n,3,3)+between(n,7,7))',settb=1/10,setpts='(N+gte(N,5)*1+gte(N,16)*2)*1',fps=10"
            )
        );
        // The last *kept* frame (source 17 when 18–19 are skipped) is cloned by tpad.
        assert_eq!(
            timing_chain(10, 1, 20, &[18, 19], &[(2, 5), (17, 3)]).as_deref(),
            Some(
                "select='not(between(n,18,19))',settb=1/10,setpts='(N+gte(N,3)*4)*1',fps=10,tpad=stop_mode=clone:stop=2"
            )
        );
        // slow05x: PTS sit on a 2/F grid, so M=2 and fps=F/2.
        assert_eq!(
            timing_chain(10, 2, 20, &[3], &[(5, 2), (19, 4)]).as_deref(),
            Some(
                "select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*2',fps=10/2,tpad=stop_mode=clone:stop=3"
            )
        );
        // Holds on skipped frames are ignored.
        assert_eq!(
            timing_chain(10, 1, 20, &[5], &[(5, 3)]).as_deref(),
            Some("select='not(between(n,5,5))',settb=1/10,setpts='(N)*1',fps=10")
        );
    }

    #[test]
    fn maps_frame_effects_and_speed_classes() {
        assert_eq!(effect_filter("grayscale"), Some("hue=s=0"));
        assert_eq!(effect_filter("invert"), Some("negate"));
        assert_eq!(
            effect_filter("vintage"),
            Some("colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131")
        );
        assert_eq!(
            effect_filter(" Contrast "),
            Some("eq=contrast=1.6:saturation=1.4")
        );
        for key in ["fast2x", "slow05x", "reverse", "sepia", "", "none"] {
            assert_eq!(effect_filter(key), None, "{key}");
        }

        assert_eq!(speed_class(None), "normal");
        assert_eq!(speed_class(Some("reverse")), "normal");
        assert_eq!(speed_class(Some("grayscale")), "normal");
        assert_eq!(speed_class(Some(" FAST2X ")), "fast2x");
        assert_eq!(speed_class(Some("slow05x")), "slow05x");
        assert_eq!(sample_fps(12, Some("fast2x")), 6.0);
        assert_eq!(sample_fps(15, Some("slow05x")), 15.0);
        assert_eq!(sample_fps(10, None), 10.0);
        assert_eq!(timing_multiplier(Some("slow05x")), 2);
        assert_eq!(timing_multiplier(Some("fast2x")), 1);
        assert_eq!(timing_multiplier(None), 1);
    }

    #[test]
    fn estimates_frame_counts_and_source_times() {
        assert_eq!(estimate_frame_count(0.0, 2.0, 10.0), 20);
        assert_eq!(estimate_frame_count(1.5, 3.5, 5.0), 10);
        assert_eq!(estimate_frame_count(0.0, 60.0, 10.0), 600);
        assert_eq!(estimate_frame_count(0.0, 60.06, 10.0), 601);
        assert_eq!(estimate_frame_count(0.0, 0.01, 10.0), 1);
        assert_eq!(estimate_frame_count(2.0, 1.0, 10.0), 1);
        assert_eq!(estimate_frame_count(0.0, f64::NAN, 10.0), 1);
        assert_eq!(frame_source_ms(1.5, 0, 5.0), 1500);
        assert_eq!(frame_source_ms(1.5, 3, 5.0), 2100);
        assert_eq!(frame_source_ms(0.0, 1, 3.0), 333);
        assert_eq!(frame_source_ms(0.0, 2, 3.0), 667);
    }

    #[test]
    fn normalizes_and_groups_frame_edits() {
        let bright = ImageAdjustments {
            brightness: Some(40),
            ..Default::default()
        };
        let edits = FrameEdits {
            frame_count: 20,
            signature: String::new(),
            overrides: vec![
                FrameOverride {
                    frame: 9,
                    adjustments: Some(bright.clone()),
                    effect: None,
                },
                FrameOverride {
                    frame: 2,
                    adjustments: Some(bright.clone()),
                    effect: Some("invert".to_string()),
                },
                FrameOverride {
                    frame: 3,
                    // Neutral values canonicalise to the same group as `bright`.
                    adjustments: Some(ImageAdjustments {
                        brightness: Some(40),
                        contrast: Some(0),
                        vignette: Some(false),
                        ..Default::default()
                    }),
                    effect: Some("grayscale".to_string()),
                },
                FrameOverride {
                    frame: 5,
                    adjustments: Some(ImageAdjustments::default()),
                    effect: None,
                },
                FrameOverride {
                    frame: 6,
                    adjustments: None,
                    effect: Some("INVERT".to_string()),
                },
                FrameOverride {
                    frame: 25,
                    adjustments: Some(bright.clone()),
                    effect: None,
                },
            ],
            skipped_frames: vec![7, 3, 7],
            holds: vec![
                FrameHold {
                    frame: 19,
                    repeat: 3,
                },
                FrameHold {
                    frame: 5,
                    repeat: 2,
                },
                FrameHold {
                    frame: 3,
                    repeat: 4,
                },
            ],
            frame_sequence: None,
        };
        let normalized = normalize_frame_edits(&edits);
        assert_eq!(normalized.frame_count, 20);
        assert_eq!(normalized.override_runs, vec![(2, 3), (5, 5), (9, 9)]);
        assert_eq!(
            normalized.adjustment_groups,
            vec![
                AdjustmentGroup {
                    adjustments: bright.clone(),
                    runs: vec![(2, 3), (9, 9)],
                },
                AdjustmentGroup {
                    adjustments: ImageAdjustments::default(),
                    runs: vec![(5, 5)],
                },
            ]
        );
        assert_eq!(
            normalized.effect_groups,
            vec![
                EffectGroup {
                    key: "grayscale",
                    filter: "hue=s=0",
                    runs: vec![(3, 3)],
                },
                EffectGroup {
                    key: "invert",
                    filter: "negate",
                    runs: vec![(2, 2), (6, 6)],
                },
            ]
        );
        assert_eq!(normalized.skipped, vec![3, 7]);
        assert_eq!(
            normalized.holds,
            vec![
                NormalizedHold {
                    frame: 5,
                    kept_index: 4,
                    repeat: 2,
                },
                NormalizedHold {
                    frame: 19,
                    kept_index: 17,
                    repeat: 3,
                },
            ]
        );
        assert_eq!(normalized.kept_frames, 18);
        assert_eq!(normalized.output_frames, 18 + 1 + 2);
        assert_eq!(
            normalized.timing_chain(10, 1).as_deref(),
            Some(
                "select='not(between(n,3,3)+between(n,7,7))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10,tpad=stop_mode=clone:stop=2"
            )
        );
    }

    #[test]
    fn computes_frame_signature_from_file_and_timing() {
        let input = TempInput::new(1234);
        let key =
            frame_source_key(&input.path(), 1.0004, 3.5, 12, Some("fast2x")).expect("signature");
        let signature = signature_with_count(&key, 15);
        let parts: Vec<&str> = signature.split(':').collect();
        assert_eq!(parts.len(), 8, "{signature}");
        assert_eq!(parts[0], "v2");
        assert_eq!(parts[1], "1234");
        assert!(parts[2].parse::<u128>().expect("mtime") > 0);
        assert_eq!(&parts[3..], ["1000", "3500", "12", "fast2x", "15"]);

        // Reverse and colour presets do not change the frame set.
        let normal =
            frame_source_key(&input.path(), 1.0, 3.5, 12, Some("reverse")).expect("signature");
        assert!(normal.ends_with(":1000:3500:12:normal"), "{normal}");
        assert_eq!(
            normal,
            frame_source_key(&input.path(), 1.0, 3.5, 12, None).expect("signature")
        );
        let plan = RenderPlan {
            input_path: input.path(),
            start_secs: 1.0,
            end_secs: 3.5,
            fps: 12,
            ..Default::default()
        };
        assert_eq!(plan_frame_signature(&plan, 30).unwrap(), format!("{normal}:30"));

        let missing = frame_source_key("/path/not/exist.mp4", 0.0, 1.0, 10, None);
        assert_eq!(missing.expect_err("missing input").code, "INPUT_NOT_FOUND");
    }

    #[test]
    fn bounds_the_frame_count_with_the_last_source_frame() {
        // 0.5–1.54 s at 10 fps from 20 fps: estimated 10, FFmpeg gives 11
        // (source frame 30 lasts until 1.55 s).
        assert_eq!(estimate_frame_count(0.5, 1.54, 10.0), 10);
        assert_eq!(max_frame_count(0.5, 1.54, 10.0, 20.0), 12);
        // 0–60.04 s: estimated 600, FFmpeg gives 601.
        assert_eq!(max_frame_count(0.0, 60.04, 10.0, 20.0), 602);
        // 0–2.5 s at 12 fps from 25 fps, starting between source frames
        // (2.487 s): estimated 30, FFmpeg gives 31.
        assert_eq!(max_frame_count(2.487, 4.987, 12.0, 25.0), 32);
        // A 5 fps source sampled at 10 fps: its last frame covers two slots.
        assert_eq!(max_frame_count(0.0, 1.0, 10.0, 5.0), 13);
        // Unknown source rate.
        assert_eq!(max_frame_count(0.5, 1.54, 10.0, 0.0), 12);
        assert_eq!(max_frame_count(0.5, 1.54, 10.0, f64::NAN), 12);
    }

    #[test]
    fn validates_frame_edits_and_returns_normalized_view() {
        let input = TempInput::new(64);
        let plan = plan_for(&input);
        let mut edits = edits_for(&plan, 20);
        edits.overrides.push(FrameOverride {
            frame: 4,
            adjustments: Some(ImageAdjustments {
                contrast: Some(-30),
                ..Default::default()
            }),
            effect: Some("vintage".to_string()),
        });
        edits.skipped_frames = vec![0, 1];
        edits.holds.push(FrameHold {
            frame: 19,
            repeat: 5,
        });
        let text = TextOverlay {
            text: "hi".to_string(),
            frame_range: Some(FrameRange { start: 0, end: 19 }),
            ..Default::default()
        };
        let normalized = validate_frame_edits(&edits, &plan, &[&text]).expect("valid edits");
        assert_eq!(normalized.kept_frames, 18);
        assert_eq!(normalized.output_frames, 22);
        assert_eq!(normalized.effect_groups[0].key, "vintage");
    }

    #[test]
    fn rejects_stale_or_malformed_frame_edits() {
        let input = TempInput::new(64);
        let plan = plan_for(&input);
        let base = edits_for(&plan, 20);

        let stale = FrameEdits {
            signature: "v1:0:0:1000:3000:10:normal".to_string(),
            ..base.clone()
        };
        assert_eq!(
            error_code(validate_frame_edits(&stale, &plan, &[])),
            "FRAME_EDITS_STALE"
        );
        // The signature binds the extracted frame count: sending another count
        // (e.g. the estimate instead of the real count) is stale too.
        let other_count = FrameEdits {
            frame_count: 21,
            ..base.clone()
        };
        assert_eq!(
            error_code(validate_frame_edits(&other_count, &plan, &[])),
            "FRAME_EDITS_STALE"
        );
        // A different fps or speed preset is a different frame set.
        let other_fps = RenderPlan {
            fps: 12,
            ..plan.clone()
        };
        assert_eq!(
            error_code(validate_frame_edits(&base, &other_fps, &[])),
            "FRAME_EDITS_STALE"
        );
        let fast = RenderPlan {
            video_filter: Some("fast2x".to_string()),
            ..plan.clone()
        };
        assert_eq!(
            error_code(validate_frame_edits(&base, &fast, &[])),
            "FRAME_EDITS_STALE"
        );
        // Reverse keeps the frame set.
        let reversed = RenderPlan {
            video_filter: Some("reverse".to_string()),
            ..plan.clone()
        };
        assert!(validate_frame_edits(&base, &reversed, &[]).is_ok());

        let cases: Vec<(&str, FrameEdits)> = vec![
            (
                "frame count 0",
                FrameEdits {
                    frame_count: 0,
                    ..base.clone()
                },
            ),
            (
                "frame count 601",
                FrameEdits {
                    frame_count: 601,
                    ..base.clone()
                },
            ),
            (
                "override out of range",
                FrameEdits {
                    overrides: vec![FrameOverride {
                        frame: 20,
                        effect: Some("invert".into()),
                        ..Default::default()
                    }],
                    ..base.clone()
                },
            ),
            (
                "skip out of range",
                FrameEdits {
                    skipped_frames: vec![20],
                    ..base.clone()
                },
            ),
            (
                "hold out of range",
                FrameEdits {
                    holds: vec![FrameHold {
                        frame: 20,
                        repeat: 2,
                    }],
                    ..base.clone()
                },
            ),
            (
                "duplicate override",
                FrameEdits {
                    overrides: vec![
                        FrameOverride {
                            frame: 3,
                            effect: Some("invert".into()),
                            ..Default::default()
                        },
                        FrameOverride {
                            frame: 3,
                            effect: Some("grayscale".into()),
                            ..Default::default()
                        },
                    ],
                    ..base.clone()
                },
            ),
            (
                "duplicate skip",
                FrameEdits {
                    skipped_frames: vec![2, 2],
                    ..base.clone()
                },
            ),
            (
                "duplicate hold",
                FrameEdits {
                    holds: vec![
                        FrameHold {
                            frame: 2,
                            repeat: 2,
                        },
                        FrameHold {
                            frame: 2,
                            repeat: 3,
                        },
                    ],
                    ..base.clone()
                },
            ),
            (
                "hold on skipped frame",
                FrameEdits {
                    skipped_frames: vec![2],
                    holds: vec![FrameHold {
                        frame: 2,
                        repeat: 2,
                    }],
                    ..base.clone()
                },
            ),
            (
                "repeat 1",
                FrameEdits {
                    holds: vec![FrameHold {
                        frame: 2,
                        repeat: 1,
                    }],
                    ..base.clone()
                },
            ),
            (
                "repeat 61",
                FrameEdits {
                    holds: vec![FrameHold {
                        frame: 2,
                        repeat: 61,
                    }],
                    ..base.clone()
                },
            ),
            (
                "unknown effect",
                FrameEdits {
                    overrides: vec![FrameOverride {
                        frame: 1,
                        effect: Some("fast2x".into()),
                        ..Default::default()
                    }],
                    ..base.clone()
                },
            ),
            (
                "adjustment out of range",
                FrameEdits {
                    overrides: vec![FrameOverride {
                        frame: 1,
                        adjustments: Some(ImageAdjustments {
                            brightness: Some(101),
                            ..Default::default()
                        }),
                        effect: None,
                    }],
                    ..base.clone()
                },
            ),
            (
                "too many output frames",
                FrameEdits {
                    frame_count: 600,
                    holds: (0..60)
                        .map(|frame| FrameHold { frame, repeat: 60 })
                        .collect(),
                    ..base.clone()
                },
            ),
        ];
        for (name, edits) in cases {
            // Signed for its own frame count, so only the case's defect is wrong.
            let edits = FrameEdits {
                signature: plan_frame_signature(&plan, edits.frame_count).expect("signature"),
                ..edits
            };
            assert_eq!(
                error_code(validate_frame_edits(&edits, &plan, &[])),
                "INVALID_FRAME_EDITS",
                "{name}"
            );
        }

        let all_skipped = FrameEdits {
            skipped_frames: (0..20).collect(),
            ..base.clone()
        };
        assert_eq!(
            error_code(validate_frame_edits(&all_skipped, &plan, &[])),
            "ALL_FRAMES_SKIPPED"
        );

        // Exactly 3600 output frames is still allowed.
        let at_limit = FrameEdits {
            frame_count: 600,
            holds: (0..50)
                .map(|frame| FrameHold {
                    frame,
                    repeat: 61 - 1,
                })
                .chain([FrameHold {
                    frame: 50,
                    repeat: 51,
                }])
                .collect(),
            ..edits_for(&plan, 600)
        };
        assert_eq!(
            validate_frame_edits(&at_limit, &plan, &[])
                .expect("at limit")
                .output_frames,
            3600
        );

        for range in [
            FrameRange { start: 5, end: 4 },
            FrameRange { start: 0, end: 20 },
        ] {
            let text = TextOverlay {
                text: "hi".to_string(),
                frame_range: Some(range),
                ..Default::default()
            };
            assert_eq!(
                error_code(validate_frame_edits(&base, &plan, &[&text])),
                "INVALID_FRAME_EDITS"
            );
        }
    }

    #[test]
    fn text_frame_ranges_require_a_frame_set() {
        let input = TempInput::new(16);
        let plan = plan_for(&input);
        let ranged = TextOverlay {
            text: "hi".to_string(),
            frame_range: Some(FrameRange { start: 1, end: 2 }),
            ..Default::default()
        };
        let plain = TextOverlay {
            text: "hi".to_string(),
            ..Default::default()
        };
        assert_eq!(
            validate_plan_frame_edits(&plan, &[&plain]).expect("no edits"),
            None
        );
        assert_eq!(
            validate_plan_frame_edits(&plan, &[&ranged])
                .expect_err("range without frame set")
                .code,
            "INVALID_FRAME_EDITS"
        );
        let with_set = RenderPlan {
            frame_edits: Some(edits_for(&plan, 10)),
            ..plan.clone()
        };
        assert!(validate_plan_frame_edits(&with_set, &[&ranged])
            .expect("valid")
            .is_some());
    }

    #[test]
    fn deserializes_old_and_new_plan_json() {
        let old: RenderPlan = serde_json::from_str(
            r##"{"inputPath":"in.mp4","outputPath":"out.gif","startSecs":0,"endSecs":1,
                "outputWidth":320,"fps":10,"textLayers":[{"text":"a","x":1,"y":2,"size":20,"color":"#ffffff"}]}"##,
        )
        .expect("old plan");
        assert!(old.frame_edits.is_none());
        assert_eq!(
            old.text_layers.as_ref().expect("layers")[0].frame_range,
            None
        );

        let new: RenderPlan = serde_json::from_str(
            r##"{"inputPath":"in.mp4","outputPath":"out.gif","startSecs":0,"endSecs":1,
                "outputWidth":320,"fps":10,
                "textLayers":[{"text":"a","x":1,"y":2,"size":20,"color":"#ffffff",
                               "frameRange":{"start":2,"end":4},"frameSpan":{"startMs":1,"endMs":2}}],
                "frameEdits":{"frameCount":20,"signature":"v1:1:2:0:1000:10:normal",
                              "overrides":[{"frame":3,"adjustments":{"brightness":20},"effect":"invert"},
                                           {"frame":4,"effect":null}],
                              "skippedFrames":[0],"holds":[{"frame":19,"repeat":3}]}}"##,
        )
        .expect("new plan");
        assert_eq!(
            new.text_layers.as_ref().expect("layers")[0].frame_range,
            Some(FrameRange { start: 2, end: 4 })
        );
        let edits = new.frame_edits.expect("frame edits");
        assert_eq!(edits.frame_count, 20);
        assert_eq!(
            edits.overrides[0]
                .adjustments
                .as_ref()
                .and_then(|a| a.brightness),
            Some(20)
        );
        assert_eq!(edits.overrides[0].effect.as_deref(), Some("invert"));
        assert_eq!(
            edits.overrides[1],
            FrameOverride {
                frame: 4,
                adjustments: None,
                effect: None
            }
        );
        assert_eq!(edits.skipped_frames, vec![0]);
        assert_eq!(
            edits.holds,
            vec![FrameHold {
                frame: 19,
                repeat: 3
            }]
        );

        let minimal: FrameEdits =
            serde_json::from_str(r#"{"frameCount":5,"signature":"s"}"#).expect("minimal edits");
        assert!(
            minimal.overrides.is_empty()
                && minimal.skipped_frames.is_empty()
                && minimal.holds.is_empty()
                && minimal.frame_sequence.is_none()
        );
    }

    #[test]
    fn segments_and_builds_sequence_timing_chain() {
        // Identity returns None (no overhead).
        assert_eq!(sequence_timing_chain(10, 1, 4, &[0, 1, 2, 3]), None);

        // Deleting scattered frames needs only 1 Increasing segment (no split/concat).
        let deleted = sequence_timing_chain(10, 1, 6, &[0, 2, 4, 5]).expect("chain");
        assert!(!deleted.contains("split="));
        assert!(!deleted.contains("concat="));
        assert!(deleted.contains("select='between(n,0,0)+between(n,2,2)+between(n,4,5)'"));

        // Repeating one frame 3 times needs 1 Repeat segment with loop=2.
        let repeated = sequence_timing_chain(12, 1, 5, &[2, 2, 2]).expect("chain");
        assert!(!repeated.contains("split="));
        assert!(repeated.contains("select='eq(n,2)',loop=loop=2:size=1:start=0"));

        // Copying [1, 2] after frame 3 produces 2 Increasing segments ([0..3] and [1,2,4,5]).
        let pasted = sequence_timing_chain(10, 1, 6, &[0, 1, 2, 3, 1, 2, 4, 5]).expect("chain");
        assert!(pasted.starts_with("split=2[seq_in_0][seq_in_1];"));
        assert!(pasted.contains("concat=n=2:v=1:a=0,settb=1/10,setpts=N,fps=10"));

        // Slow05x multiplier m = 2 applies to the final output timestamps/fps.
        let slow = sequence_timing_chain(10, 2, 4, &[3, 0, 1]).expect("chain");
        assert!(slow.ends_with("concat=n=2:v=1:a=0,settb=1/10,setpts=N*2,fps=10/2"));
    }

    #[test]
    fn validates_frame_sequence_bounds_and_rejects_empty_or_oob() {
        let input = TempInput::new(64);
        let plan = RenderPlan {
            input_path: input.path(),
            start_secs: 0.0,
            end_secs: 1.0,
            fps: 10,
            ..Default::default()
        };
        let sig = plan_frame_signature(&plan, 10).expect("sig");

        let ok = FrameEdits {
            frame_count: 10,
            signature: sig.clone(),
            frame_sequence: Some(vec![0, 1, 5, 5, 2, 3]),
            ..Default::default()
        };
        let norm = validate_frame_edits(&ok, &plan, &[]).expect("valid sequence");
        assert_eq!(norm.output_frames, 6);
        assert_eq!(norm.kept_frames, 6);

        let empty = FrameEdits {
            frame_count: 10,
            signature: sig.clone(),
            frame_sequence: Some(vec![]),
            ..Default::default()
        };
        assert_eq!(validate_frame_edits(&empty, &plan, &[]).unwrap_err().code, "ALL_FRAMES_SKIPPED");

        let oob = FrameEdits {
            frame_count: 10,
            signature: sig,
            frame_sequence: Some(vec![0, 10]),
            ..Default::default()
        };
        assert_eq!(validate_frame_edits(&oob, &plan, &[]).unwrap_err().code, "INVALID_FRAME_EDITS");
    }
}
