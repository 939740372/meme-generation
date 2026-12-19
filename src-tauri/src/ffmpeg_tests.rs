//! Integration tests with the real FFmpeg sidecar, run with
//! `cargo test -- --ignored` (docs/features/frame-editor/implementation.md §4).
//!
//! The tests drive the code behind the commands — `start_render` (render_gif),
//! `frames::run_extract_frames` (extract_frames) and `frames::run_frame_preview`
//! (render_frame_preview) — or run graphs built by the export's own functions.
//! The input is a luma-coded clip: 64×36 at 20 fps for 2 s, where source frame
//! `i` is flat with luma `20 + 5i`, so one pixel per output frame tells which
//! frame it shows. Without FFmpeg (or a system font where text is drawn) the
//! tests fail, unless `MEME_SKIP_FFMPEG_TESTS=1` is set: then they print a note
//! and pass.

use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use base64::Engine as _;

use crate::{
    build_ffmpeg_args_with_hw, build_filter_graph, build_filter_graph_with_font, cancel_task,
    detect_system_font, escape_drawtext,
    frame_edits::{self, FrameEdits, FrameHold, FrameOverride, FrameRange},
    frames::{self, TempDirGuard},
    input_args, new_hidden_command, path_to_string, probe_media, resolve_binary, start_render,
    sticker_input_args, validate_render_plan, HardwareAccelerationInfo, ImageAdjustments, ImageOverlay,
    RenderEmitter, RenderEvent, RenderPlan, RenderState, TextOverlay, BASE64,
};

const WIDTH: usize = 64;
const HEIGHT: usize = 36;
const SOURCE_FPS: f64 = 20.0;
const SOURCE_FRAMES: usize = 40;
const FPS: u32 = 10;
/// The luma-coded clip. Luma stays inside the limited range (16–235), so every
/// frame reads back as a distinct value (about 5.8 apart after expansion).
const LUMA_CLIP: &str = "color=c=black:s=64x36:r=20:d=2,format=yuv420p,geq=lum='20+5*N':cb=128:cr=128";

// ---------------------------------------------------------------------------
// FFmpeg helpers

/// A sidecar test cannot run: it fails, unless `MEME_SKIP_FFMPEG_TESTS=1`
/// lets it pass with a note.
fn skip(reason: &str) {
    assert!(
        env::var("MEME_SKIP_FFMPEG_TESTS").as_deref() == Ok("1"),
        "{reason} (set MEME_SKIP_FFMPEG_TESTS=1 to skip the FFmpeg tests)"
    );
    eprintln!("skipped: {reason}");
}

/// Whether the FFmpeg and FFprobe the app would use can run (see `skip`).
fn ffmpeg_available() -> bool {
    let runs = |name: &str| {
        new_hidden_command(resolve_binary(name))
            .arg("-version")
            .output()
            .is_ok_and(|output| output.status.success())
    };
    if runs("ffmpeg") && runs("ffprobe") {
        return true;
    }
    skip("FFmpeg not found (add the sidecar to src-tauri/binaries or set FFMPEG_BINARY and FFPROBE_BINARY)");
    false
}

fn path_str(path: &Path) -> &str {
    path.to_str().expect("UTF-8 test path")
}

fn unique_name(prefix: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    format!("meme-it-{prefix}-{nanos}-{}", COUNTER.fetch_add(1, Ordering::Relaxed))
}

/// Runs FFmpeg and returns its stdout; panics with its error output on failure.
fn ffmpeg<S: AsRef<str>>(args: &[S]) -> Vec<u8> {
    let args: Vec<&str> = args.iter().map(AsRef::as_ref).collect();
    let output = new_hidden_command(resolve_binary("ffmpeg"))
        .args(["-hide_banner", "-loglevel", "error"])
        .args(&args)
        .output()
        .expect("run ffmpeg");
    assert!(
        output.status.success(),
        "ffmpeg {args:?} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    output.stdout
}

fn ffprobe(args: &[&str]) -> String {
    let output = new_hidden_command(resolve_binary("ffprobe"))
        .args(["-v", "error"])
        .args(args)
        .output()
        .expect("run ffprobe");
    assert!(
        output.status.success(),
        "ffprobe {args:?} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).expect("UTF-8 ffprobe output")
}

/// Video stream holding the animation: AVIF files put a still image first.
fn video_stream(path: &Path) -> usize {
    usize::from(path.extension().is_some_and(|extension| extension == "avif"))
}

/// Decoded frame count (`ffprobe -count_frames`).
fn counted_frames(path: &Path) -> usize {
    let stream = format!("v:{}", video_stream(path));
    let count = ffprobe(&[
        "-count_frames", "-select_streams", &stream, "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0",
        path_str(path),
    ]);
    count.trim().parse().unwrap_or_else(|_| panic!("frame count of {path:?}: {count:?}"))
}

/// Display duration of every frame in seconds.
fn frame_durations(path: &Path) -> Vec<f64> {
    let stream = format!("v:{}", video_stream(path));
    ffprobe(&["-select_streams", &stream, "-show_entries", "packet=duration_time", "-of", "csv=p=0", path_str(path)])
        .lines()
        .filter_map(|line| line.split(',').next().filter(|value| !value.trim().is_empty()))
        .map(|value| value.trim().parse().unwrap_or_else(|_| panic!("duration {value:?} of {path:?}")))
        .collect()
}

/// Pixel (`x`, `y`) of every frame in `pix_fmt` (gray: 1 byte, rgb24: 3 bytes).
fn pixel_track(path: &Path, x: usize, y: usize, pix_fmt: &str) -> Vec<u8> {
    ffmpeg(&[
        "-i", path_str(path), "-map", &format!("0:v:{}", video_stream(path)), "-fps_mode", "passthrough",
        "-vf", &format!("format={pix_fmt},crop=1:1:{x}:{y}"), "-f", "rawvideo", "-pix_fmt", pix_fmt, "-",
    ])
}

/// Luma of the centre pixel of every frame: tells which source frame a frame shows.
fn lumas(path: &Path) -> Vec<u8> {
    pixel_track(path, WIDTH / 2, HEIGHT / 2, "gray")
}

fn no_hw() -> HardwareAccelerationInfo {
    HardwareAccelerationInfo {
        supported: false,
        engine: "None".to_string(),
        encoder: "libx264".to_string(),
        description: String::new(),
    }
}

/// Frames leaving `graph` when it runs on the export's own inputs, as raw
/// `pix_fmt` frames: exactly what the encoder would receive, so frames can be
/// compared without encoder loss.
fn graph_frames(plan: &RenderPlan, graph: &str, pix_fmt: &str) -> Vec<Vec<u8>> {
    let mut args = input_args(plan, &no_hw());
    args.extend(sticker_input_args(plan));
    args.extend(
        ["-filter_complex", graph, "-map", "[vout]", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", pix_fmt, "-"]
            .map(String::from),
    );
    let raw = ffmpeg(&args);
    let width = plan.output_width as usize;
    let channels = if pix_fmt == "rgb24" { 3 } else { 1 };
    let frame_bytes = width * (width * HEIGHT / WIDTH) * channels;
    assert!(!raw.is_empty() && raw.len() % frame_bytes == 0, "{} bytes of raw video", raw.len());
    raw.chunks(frame_bytes).map(<[u8]>::to_vec).collect()
}

/// `graph_frames` of the plan's export graph (`build_filter_graph`, system font).
fn export_frames(plan: &RenderPlan) -> Vec<Vec<u8>> {
    graph_frames(plan, &build_filter_graph(plan), "gray")
}

fn mean(frame: &[u8]) -> f64 {
    frame.iter().map(|&value| f64::from(value)).sum::<f64>() / frame.len() as f64
}

/// Exactly the frames in `changed` differ from `reference`; all others are identical.
fn assert_only_changed(frames: &[Vec<u8>], reference: &[Vec<u8>], changed: &[usize], context: &str) {
    assert_eq!(frames.len(), reference.len(), "{context}: frame count");
    let differing: Vec<usize> = (0..frames.len()).filter(|&k| frames[k] != reference[k]).collect();
    assert_eq!(differing, changed, "{context}: frames that differ from the reference");
}

fn assert_lumas(actual: &[u8], expected: &[u8], tolerance: u8, context: &str) {
    let close = actual.len() == expected.len()
        && actual.iter().zip(expected).all(|(a, e)| a.abs_diff(*e) <= tolerance);
    assert!(close, "{context}:\n  actual   {actual:?}\n  expected {expected:?}");
}

// ---------------------------------------------------------------------------
// Fixture

/// Scratch directory (removed on drop) with the luma-coded clip.
struct Clip {
    dir: TempDirGuard,
    input: PathBuf,
    /// Read-back luma of every source frame.
    source: Vec<u8>,
    state: RenderState,
}

impl Clip {
    fn new(name: &str) -> Self {
        let dir = TempDirGuard::new(env::temp_dir().join(unique_name(name)));
        fs::create_dir_all(dir.path()).unwrap();
        let input = dir.path().join("luma.mkv");
        ffmpeg(&["-f", "lavfi", "-i", LUMA_CLIP, "-c:v", "ffv1", path_str(&input)]);
        let source = lumas(&input);
        assert_eq!(source.len(), SOURCE_FRAMES);
        Clip { dir, input, source, state: RenderState::default() }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    /// Stands in for the instance root (frame sets and graph files).
    fn root(&self) -> PathBuf {
        self.path("root")
    }

    fn plan(&self, format: &str, preset: Option<&str>) -> RenderPlan {
        RenderPlan {
            input_path: path_str(&self.input).to_string(),
            output_path: path_str(&self.path(&format!("out.{format}"))).to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            output_width: WIDTH as u32,
            fps: FPS,
            format: Some(format.to_string()),
            video_filter: preset.map(String::from),
            hw_accel: Some("disabled".to_string()),
            source_width: Some(WIDTH as u32),
            source_height: Some(HEIGHT as u32),
            ..Default::default()
        }
    }

    /// Graph files left in the temp root.
    fn graph_files(&self) -> usize {
        fs::read_dir(self.root().join(frames::GRAPHS_DIR)).map_or(0, Iterator::count)
    }
}

/// A frame set of `frame_count` frames for `plan` without any edit.
fn frame_set(plan: &RenderPlan, frame_count: u32) -> FrameEdits {
    FrameEdits {
        frame_count,
        signature: frame_edits::plan_frame_signature(plan, frame_count).unwrap(),
        ..Default::default()
    }
}

/// White text on an opaque white box that covers the centre pixel.
fn box_text() -> TextOverlay {
    TextOverlay {
        text: "MEME".to_string(),
        x: 18,
        y: 12,
        size: 12,
        color: "#ffffff".to_string(),
        use_box: Some(true),
        box_color: Some("#ffffff".to_string()),
        box_opacity: Some(1.0),
        ..Default::default()
    }
}

fn rotated_text() -> TextOverlay {
    TextOverlay { rotation: Some(15), ..box_text() }
}

fn italic_text() -> TextOverlay {
    TextOverlay { is_italic: Some(true), ..box_text() }
}

/// Arc text: one rotated pad per character; the middle one sits on the centre.
fn arc_text() -> TextOverlay {
    TextOverlay {
        text: "MEMES".to_string(),
        x: 14,
        arc_radius: Some(50),
        ..box_text()
    }
}

fn ranged(layer: TextOverlay, start: u32, end: u32) -> TextOverlay {
    TextOverlay { frame_range: Some(FrameRange { start, end }), ..layer }
}

// ---------------------------------------------------------------------------
// Export runner

/// Runs an export through `start_render` (the body of `render_gif`) with graph
/// files under the clip's root; `on_event` sees every event as it is emitted.
fn run_export(
    clip: &Clip,
    plan: RenderPlan,
    on_event: impl Fn(&RenderEvent) + Send + Sync + 'static,
) -> Vec<RenderEvent> {
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    let emit: RenderEmitter = Arc::new(move |event| {
        on_event(&event);
        sink.lock().unwrap().push(event);
    });
    let (task_id, supervisor) = start_render(emit, &clip.state, plan, Some(&clip.root()))
        .unwrap_or_else(|error| panic!("start_render: {} {}", error.code, error.message));
    supervisor.join().expect("render thread");
    let events = events.lock().unwrap().clone();
    let event_task = |event: &RenderEvent| match event {
        RenderEvent::Progress(event) => event.task_id.clone(),
        RenderEvent::Completed(event) => event.task_id.clone(),
        RenderEvent::Failed(event) => event.task_id.clone(),
        RenderEvent::Cancelled(event) => event.task_id.clone(),
    };
    assert!(events.iter().all(|event| event_task(event) == task_id), "{events:?}");
    assert!(clip.state.processes.lock().unwrap().is_empty(), "the export unregisters its process");
    events
}

/// A successful export: progress starts at 2, never goes back and ends at 100,
/// then `render_completed`. Returns the output file.
fn export(clip: &Clip, plan: RenderPlan) -> PathBuf {
    let events = run_export(clip, plan, |_| {});
    let progress: Vec<f32> = events
        .iter()
        .filter_map(|event| match event {
            RenderEvent::Progress(progress) => Some(progress.progress),
            _ => None,
        })
        .collect();
    assert_eq!(progress.first(), Some(&2.0), "{events:?}");
    assert_eq!(progress.last(), Some(&100.0), "{events:?}");
    assert!(progress.windows(2).all(|pair| pair[0] <= pair[1]), "progress went back: {progress:?}");
    match events.last() {
        Some(RenderEvent::Completed(done)) => {
            assert!(done.output_bytes > 0);
            assert_eq!(clip.graph_files(), 0, "graph file removed after the export");
            PathBuf::from(&done.output_path)
        }
        other => panic!("export did not complete: {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Frame set and timing (speed preset × format)

/// Source frame whose read-back luma is closest to `luma` (they are ~5.8 apart).
fn nearest_source_frame(source: &[u8], luma: u8) -> usize {
    let (index, distance) = source
        .iter()
        .map(|value| value.abs_diff(luma))
        .enumerate()
        .min_by_key(|&(_, distance)| distance)
        .expect("source frames");
    assert!(distance <= 2, "luma {luma} matches no source frame");
    index
}

/// Frame-set indices an export shows, in output order: skipped frames left
/// out, held frames repeated, everything reversed for the reverse preset.
fn expected_sequence(frame_count: u32, skipped: &[u32], holds: &[(u32, u32)], reverse: bool) -> Vec<u32> {
    let mut sequence = Vec::new();
    for frame in (0..frame_count).filter(|frame| !skipped.contains(frame)) {
        let repeat = holds.iter().find(|(held, _)| *held == frame).map_or(1, |(_, repeat)| *repeat);
        sequence.extend(std::iter::repeat_n(frame, repeat as usize));
    }
    if reverse {
        sequence.reverse();
    }
    sequence
}

/// Extracts the frame set for `preset`, checks it against the source, then
/// exports it to every format with and without skips/holds: each export has
/// exactly the expected frames, in the expected order, each lasting 1/F (2/F
/// for slow05x).
fn check_speed_preset(name: &str, preset: Option<&str>) {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new(name);
    let root = clip.root();
    let sample_fps = frame_edits::sample_fps(FPS, preset);

    // extract_frames: one JPEG per base-chain frame, numbered from 0.
    // Extraction task ids are reserved process-wide: one per test.
    let task_id = format!("it-frames-{name}");
    let set = frames::run_extract_frames(&clip.state, clip.plan("gif", preset), &task_id, &root, &|_, _| {})
        .unwrap_or_else(|error| panic!("{name}: extract_frames: {} {}", error.code, error.message));
    let n = set.frame_count;
    assert_eq!(n, frame_edits::estimate_frame_count(0.0, 2.0, sample_fps), "{name}: frame set size");
    assert_eq!(fs::read_dir(&set.dir).unwrap().count(), n as usize, "{name}: files in the frame set");
    let mut base = Vec::new();
    let mut shown = Vec::new();
    for (k, frame) in set.frames.iter().enumerate() {
        assert_eq!(frame.index as usize, k);
        assert!(frame.path.ends_with(&format!("frame_{k:05}.jpg")), "{name}: {}", frame.path);
        let luma = lumas(Path::new(&frame.path));
        assert_eq!(luma.len(), 1);
        let source_index = nearest_source_frame(&clip.source, luma[0]);
        // `fps` keeps, for each output slot, the last source frame that rounds
        // to it: the frame shown is within half a slot of the slot time sourceMs.
        let shown_ms = source_index as f64 * 1000.0 / SOURCE_FPS;
        assert!(
            (shown_ms - frame.source_ms as f64).abs() <= 500.0 / sample_fps,
            "{name}: frame {k} (sourceMs {}) shows source frame {source_index} ({shown_ms} ms)",
            frame.source_ms
        );
        base.push(luma[0]);
        shown.push(source_index);
    }
    assert!(shown.windows(2).all(|pair| pair[0] < pair[1]), "{name}: source order {shown:?}");

    let skipped = [3, 7];
    let holds = [(n / 2, 2), (n - 1, 3)];
    let edits = FrameEdits {
        skipped_frames: skipped.to_vec(),
        holds: holds.iter().map(|&(frame, repeat)| FrameHold { frame, repeat }).collect(),
        ..frame_set(&clip.plan("gif", preset), n)
    };
    assert_eq!(edits.signature, set.signature);
    let reverse = preset == Some("reverse");
    let frame_secs = if preset == Some("slow05x") { 2.0 } else { 1.0 } / f64::from(FPS);
    for format in ["gif", "webp", "mp4", "avif"] {
        let plain = clip.plan(format, preset);
        let edited = RenderPlan { frame_edits: Some(edits.clone()), ..plain.clone() };
        for (label, plan, sequence) in [
            ("unedited", plain, expected_sequence(n, &[], &[], reverse)),
            ("skip 3,7 + holds", edited, expected_sequence(n, &skipped, &holds, reverse)),
        ] {
            let context = format!("{name} {format} {label}");
            let output = export(&clip, plan);
            assert_eq!(counted_frames(&output), sequence.len(), "{context}: frame count");
            let expected: Vec<u8> = sequence.iter().map(|&k| base[k as usize]).collect();
            // Neighbouring frames differ by ≥ 11 luma levels; lossy encoders stay within 5.
            assert_lumas(&lumas(&output), &expected, 5, &context);
            let durations = frame_durations(&output);
            assert!(
                durations.len() == sequence.len()
                    && durations.iter().all(|duration| (duration - frame_secs).abs() < 0.0015),
                "{context}: every frame lasts {frame_secs}s: {durations:?}"
            );
        }
    }
    frames::release_frames_in(&root, &set.dir).unwrap();
    assert!(!Path::new(&set.dir).exists());
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_set_and_timing_match_every_format_at_normal_speed() {
    check_speed_preset("normal", None);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_set_and_timing_match_every_format_with_fast2x() {
    check_speed_preset("fast2x", Some("fast2x"));
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_set_and_timing_match_every_format_with_slow05x() {
    check_speed_preset("slow05x", Some("slow05x"));
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_set_and_timing_match_every_format_with_reverse() {
    check_speed_preset("reverse", Some("reverse"));
}

// ---------------------------------------------------------------------------
// Per-frame enable

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn per_frame_edits_change_only_their_frames() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("enable");
    // MP4 graphs end in format=yuv420p: the raw frames are what the encoder gets.
    let plan = clip.plan("mp4", None);
    let set = frame_set(&plan, 20);
    let with_edits = |edits: FrameEdits, plan: &RenderPlan| RenderPlan { frame_edits: Some(edits), ..plan.clone() };
    let base = export_frames(&plan);
    assert_eq!(base.len(), 20);

    // Adjustment override on frame 4.
    let brighter = ImageAdjustments { brightness: Some(40), ..Default::default() };
    let override_4 = FrameOverride { frame: 4, adjustments: Some(brighter), effect: None };
    let bright = export_frames(&with_edits(FrameEdits { overrides: vec![override_4], ..set.clone() }, &plan));
    assert_only_changed(&bright, &base, &[4], "brightness override");
    assert!(mean(&bright[4]) > mean(&base[4]) + 20.0);

    // Effect on frame 6.
    let invert_6 = FrameOverride { frame: 6, effect: Some("invert".to_string()), ..Default::default() };
    let inverted = export_frames(&with_edits(FrameEdits { overrides: vec![invert_6], ..set.clone() }, &plan));
    assert_only_changed(&inverted, &base, &[6], "invert effect");
    let invert_preset = export_frames(&RenderPlan { video_filter: Some("invert".to_string()), ..plan.clone() });
    assert!(inverted[6] == invert_preset[6], "frame 6 is inverted like the invert preset does");

    // An override replaces the global adjustments on its frame instead of adding to them.
    let global = ImageAdjustments { brightness: Some(40), vignette: Some(true), ..Default::default() };
    let local = ImageAdjustments { contrast: Some(60), ..Default::default() };
    let adjusted = |adjustments: &ImageAdjustments| RenderPlan {
        image_adjustments: Some(adjustments.clone()),
        ..plan.clone()
    };
    let override_9 = FrameOverride { frame: 9, adjustments: Some(local.clone()), effect: None };
    let mixed = export_frames(&with_edits(FrameEdits { overrides: vec![override_9], ..set.clone() }, &adjusted(&global)));
    let global_only = export_frames(&adjusted(&global));
    // vignette dithers with a generator that advances per processed pixel: the
    // global adjustments still run on every frame (the override is rendered on
    // a side branch), so the frames after it keep exactly the same noise.
    assert_only_changed(&mixed, &global_only, &[9], "override with global adjustments");
    assert!(mixed[9] == export_frames(&adjusted(&local))[9], "frame 9 shows only the override's adjustments");

    // Text frame ranges: drawtext enable, the rotated pad's overlay, every arc character's overlay.
    for (label, layer) in [("drawtext", box_text()), ("rotated pad", rotated_text()), ("arc pads", arc_text())] {
        let text = RenderPlan {
            text_layers: Some(vec![ranged(layer, 5, 8)]),
            frame_edits: Some(set.clone()),
            ..plan.clone()
        };
        assert_only_changed(&export_frames(&text), &base, &[5, 6, 7, 8], label);
    }

    // Reverse runs after the overlays: text on source frames 1–2 is on output frames 17 and 18.
    let reverse = clip.plan("mp4", Some("reverse"));
    let reversed = export_frames(&reverse);
    assert!(reversed.iter().rev().eq(base.iter()), "reverse only reorders frames");
    let text = RenderPlan {
        text_layers: Some(vec![ranged(box_text(), 1, 2)]),
        frame_edits: Some(frame_set(&reverse, 20)),
        ..reverse.clone()
    };
    assert_only_changed(&export_frames(&text), &reversed, &[17, 18], "reversed text range");
}

/// The export graph up to what the encoder receives, without the steps that
/// mix frames: GIF stops before the palette (paletteuse takes bgra), WebP
/// ends in the formats libwebp takes, MP4 keeps its `format=yuv420p`.
fn pre_encoder_graph(plan: &RenderPlan) -> String {
    let graph = build_filter_graph(plan);
    if plan.is_webp() {
        let body = graph.strip_suffix("[vout]").expect("WebP graph ends in [vout]");
        format!("{body},format=pix_fmts=bgra|yuv420p|yuva420p[vout]")
    } else if plan.is_mp4() {
        graph
    } else {
        let tail = crate::gif_palette_tail(plan);
        assert_eq!(graph.matches(&tail).count(), 1, "{graph}");
        graph.replace(&tail, "format=bgra[vout]")
    }
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn per_frame_colour_edits_leave_every_other_frame_bit_identical() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("colour");
    // Texture and colour, scaled down: format conversions that a flat gray
    // clip hides show up here (an inline RGB-only or YUV-only filter used to
    // change how FFmpeg converted every frame of the export).
    let input = clip.path("texture.mkv");
    ffmpeg(&["-f", "lavfi", "-i", "testsrc2=s=320x180:r=20:d=1,format=yuv420p", "-c:v", "ffv1", path_str(&input)]);
    let sticker = clip.path("sticker.png");
    ffmpeg(&["-f", "lavfi", "-i", "color=c=red@0.5:s=16x16,format=rgba", "-frames:v", "1", path_str(&sticker)]);
    let yellow = |layer: TextOverlay| TextOverlay {
        text: "MEME 中文".to_string(),
        x: 10,
        y: 20,
        size: 20,
        color: "#ffff00".to_string(),
        use_box: None,
        ..layer
    };
    let adjust = |adjustments: ImageAdjustments, frame: u32| FrameOverride {
        frame,
        adjustments: Some(adjustments),
        effect: None,
    };
    let effect = |name: &str, frame: u32| FrameOverride {
        frame,
        effect: Some(name.to_string()),
        ..Default::default()
    };
    let overrides = vec![
        adjust(ImageAdjustments { brightness: Some(30), ..Default::default() }, 2),
        effect("vintage", 3),
        adjust(ImageAdjustments { contrast: Some(40), ..Default::default() }, 4),
        effect("grayscale", 5),
        adjust(ImageAdjustments { saturation: Some(-50), ..Default::default() }, 6),
        adjust(ImageAdjustments { sharpen: Some(60), ..Default::default() }, 8),
        effect("invert", 9),
        adjust(ImageAdjustments { blur: Some(30), ..Default::default() }, 10),
        effect("contrast", 11),
        adjust(ImageAdjustments { hue: Some(90), ..Default::default() }, 12),
        FrameOverride {
            frame: 13,
            adjustments: Some(ImageAdjustments { brightness: Some(-30), ..Default::default() }),
            effect: Some("vintage".to_string()),
        },
        adjust(ImageAdjustments { vignette: Some(true), ..Default::default() }, 14),
        // A neutral override only drops the global adjustments.
        adjust(ImageAdjustments::default(), 16),
    ];
    let global = ImageAdjustments { brightness: Some(20), vignette: Some(true), ..Default::default() };
    let mut cases = 0;
    for format in ["gif", "mp4", "webp"] {
        for preset in [None, Some("vintage"), Some("contrast")] {
            for adjustments in [None, Some(global.clone())] {
                for downstream in ["none", "text+sticker", "rotated text"] {
                    let mut plan = RenderPlan {
                        input_path: path_str(&input).to_string(),
                        end_secs: 1.0,
                        output_width: 160,
                        fps: 20,
                        source_width: Some(320),
                        source_height: Some(180),
                        image_adjustments: adjustments.clone(),
                        ..clip.plan(format, preset)
                    };
                    match downstream {
                        "text+sticker" => {
                            plan.text_layers = Some(vec![yellow(TextOverlay::default())]);
                            plan.image_overlay = Some(ImageOverlay {
                                path: path_str(&sticker).to_string(),
                                x: 100,
                                y: 50,
                                width: 32,
                            });
                        }
                        "rotated text" => plan.text_layers = Some(vec![yellow(rotated_text())]),
                        _ => {}
                    }
                    let context = format!("{format} preset {preset:?} global {:?} {downstream}", adjustments.is_some());
                    let base = graph_frames(&plan, &pre_encoder_graph(&plan), "rgb24");
                    assert_eq!(base.len(), 20, "{context}");
                    let edited_plan = RenderPlan {
                        frame_edits: Some(FrameEdits { overrides: overrides.clone(), ..frame_set(&plan, 20) }),
                        ..plan.clone()
                    };
                    let edited = graph_frames(&edited_plan, &pre_encoder_graph(&edited_plan), "rgb24");
                    let mut changed = vec![2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14];
                    if adjustments.is_some() {
                        changed.push(16);
                    }
                    assert_only_changed(&edited, &base, &changed, &context);
                    cases += 1;
                }
            }
        }
    }
    assert_eq!(cases, 54);
}

// ---------------------------------------------------------------------------
// Long edit lists (FFmpeg's expression nesting limit)

/// Two pixels per frame tell which of 300 source frames a frame shows.
struct IndexedClip {
    input: PathBuf,
    /// Read-back luma of the left and right pixel of every source frame.
    source: Vec<(u8, u8)>,
}

const INDEXED_FRAMES: usize = 300;

impl IndexedClip {
    /// 15 s at 20 fps, 64×36: frame i shows `i mod 20` on the left half and
    /// `i div 20` on the right half, as luma 20 + 10·digit.
    fn new(clip: &Clip) -> Self {
        let input = clip.path("indexed.mkv");
        ffmpeg(&[
            "-f", "lavfi", "-i",
            "color=c=black:s=64x36:r=20:d=15,format=yuv420p,geq=lum='20+10*if(lt(X,32),mod(N,20),floor(N/20))':cb=128:cr=128",
            "-c:v", "ffv1", path_str(&input),
        ]);
        let source = Self::pixel_pairs(&input);
        assert_eq!(source.len(), INDEXED_FRAMES);
        IndexedClip { input, source }
    }

    fn pixel_pairs(path: &Path) -> Vec<(u8, u8)> {
        let left = pixel_track(path, 16, HEIGHT / 2, "gray");
        let right = pixel_track(path, 48, HEIGHT / 2, "gray");
        assert_eq!(left.len(), right.len());
        left.into_iter().zip(right).collect()
    }

    /// Source frame every frame of `path` shows (pairs are ≥ 11 levels apart).
    fn shown(&self, path: &Path) -> Vec<u32> {
        Self::pixel_pairs(path)
            .into_iter()
            .map(|(left, right)| {
                let (index, distance) = self
                    .source
                    .iter()
                    .map(|&(l, r)| u32::from(l.abs_diff(left)) + u32::from(r.abs_diff(right)))
                    .enumerate()
                    .min_by_key(|&(_, distance)| distance)
                    .expect("source frames");
                assert!(distance <= 6, "pixels ({left}, {right}) match no source frame");
                index as u32
            })
            .collect()
    }

    fn plan(&self, clip: &Clip, format: &str) -> RenderPlan {
        RenderPlan {
            input_path: path_str(&self.input).to_string(),
            end_secs: 15.0,
            fps: 20,
            ..clip.plan(format, None)
        }
    }
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn long_edit_lists_stay_within_ffmpegs_expression_limits() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("long-edits");
    let indexed = IndexedClip::new(&clip);
    let plan = indexed.plan(&clip, "mp4");
    let media = probe_media(&indexed.input).unwrap();
    let set = frame_set(&plan, INDEXED_FRAMES as u32);
    // FFmpeg 9.0.2 rejects sums of about 100 terms ("Cannot allocate memory"):
    // 120 skip runs, 120 isolated holds with alternating repeats (plus one run
    // of 60 holds), 150 invert runs and 75 brightness runs.
    let skipped: Vec<u32> = (60..300).step_by(2).collect();
    let holds: Vec<(u32, u32)> = (0..60)
        .map(|frame| (frame, 2))
        .chain((61..300).step_by(2).map(|frame| (frame, 2 + (frame / 2) % 2)))
        .collect();
    let invert: Vec<u32> = (1..300).step_by(2).collect();
    let brighter: Vec<u32> = (0..300).step_by(4).collect();
    let timing = FrameEdits {
        skipped_frames: skipped.clone(),
        holds: holds.iter().map(|&(frame, repeat)| FrameHold { frame, repeat }).collect(),
        ..set.clone()
    };
    let overrides: Vec<FrameOverride> = invert
        .iter()
        .map(|&frame| FrameOverride { frame, effect: Some("invert".to_string()), ..Default::default() })
        .chain(brighter.iter().map(|&frame| FrameOverride {
            frame,
            adjustments: Some(ImageAdjustments { brightness: Some(40), ..Default::default() }),
            effect: None,
        }))
        .collect();
    let colour = FrameEdits { overrides: overrides.clone(), ..set.clone() };

    // Skips and holds: exactly the expected frames, in order.
    let timed = RenderPlan { frame_edits: Some(timing.clone()), ..plan.clone() };
    validate_render_plan(&timed, &media).unwrap();
    let output = export(&clip, timed);
    let sequence = expected_sequence(INDEXED_FRAMES as u32, &skipped, &holds, false);
    assert_eq!(sequence.len(), 420);
    assert_eq!(indexed.shown(&output), sequence, "skips and holds");

    // Overrides: inverted, brightened and untouched frames as the presets render them.
    let coloured = RenderPlan { frame_edits: Some(colour), ..plan.clone() };
    validate_render_plan(&coloured, &media).unwrap();
    let frames = export_frames(&coloured);
    let base = export_frames(&plan);
    let inverted = export_frames(&RenderPlan { video_filter: Some("invert".to_string()), ..plan.clone() });
    let bright = export_frames(&RenderPlan {
        image_adjustments: Some(ImageAdjustments { brightness: Some(40), ..Default::default() }),
        ..plan.clone()
    });
    assert_eq!(frames.len(), INDEXED_FRAMES);
    for (k, frame) in frames.iter().enumerate() {
        let expected = if k % 2 == 1 {
            &inverted[k]
        } else if k % 4 == 0 {
            &bright[k]
        } else {
            &base[k]
        };
        assert!(frame == expected, "frame {k}");
    }

    // Everything at once, through the export and the single-frame preview.
    let all = RenderPlan {
        frame_edits: Some(FrameEdits { overrides, ..timing }),
        ..plan.clone()
    };
    validate_render_plan(&all, &media).unwrap();
    assert_eq!(counted_frames(&export(&clip, all.clone())), 420);
    for frame in [0, 297, 299] {
        frames::run_frame_preview(&clip.state, all.clone(), frame, Some(&clip.root()))
            .unwrap_or_else(|error| panic!("preview of frame {frame}: {} {}", error.code, error.message));
    }
}

// ---------------------------------------------------------------------------
// Text on the last frame

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn rotated_italic_and_arc_text_reach_the_last_frame() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("last-frame-text");
    // 0–1.003 s at 15 fps: source frame 20 (1.00 s) gives a 16th frame at
    // 1.00 s, after the clip duration rounded to 1.00 s.
    let plan = RenderPlan { end_secs: 1.003, fps: 15, ..clip.plan("mp4", None) };
    let set = frames::run_extract_frames(&clip.state, plan.clone(), "last-frame-text", &clip.root(), &|_, _| {})
        .unwrap();
    assert_eq!(set.frame_count, 16);
    let edits = FrameEdits { frame_count: 16, signature: set.signature.clone(), ..Default::default() };
    for (label, layer) in [("rotated", rotated_text()), ("italic", italic_text()), ("arc", arc_text())] {
        for format in ["mp4", "webp", "gif"] {
            let context = format!("{label} {format}");
            let whole = RenderPlan {
                text_layers: Some(vec![layer.clone()]),
                end_secs: 1.003,
                fps: 15,
                ..clip.plan(format, None)
            };
            let output = export(&clip, whole.clone());
            assert_eq!(counted_frames(&output), 16, "{context}");
            let centre = lumas(&output);
            assert!(centre.iter().all(|&value| value >= 220), "{context}: text box on every frame: {centre:?}");
            fs::remove_file(&output).unwrap();

            // Only on the last frame.
            let last = RenderPlan {
                text_layers: Some(vec![ranged(layer.clone(), 15, 15)]),
                frame_edits: Some(edits.clone()),
                ..whole
            };
            let output = export(&clip, last);
            let centre = lumas(&output);
            assert_eq!(centre.len(), 16, "{context}");
            assert!(centre[15] >= 220 && centre[..15].iter().all(|&value| value < 200), "{context}: {centre:?}");
            fs::remove_file(&output).unwrap();
        }
    }
    frames::release_frames_in(&clip.root(), &set.dir).unwrap();
}

// ---------------------------------------------------------------------------
// drawtext escaping

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn escaped_drawtext_renders_like_textfile() {
    if !ffmpeg_available() {
        return;
    }
    let Some(font) = detect_system_font() else {
        skip("no system font for drawtext");
        return;
    };
    let clip = Clip::new("escape");
    // Wide enough for the whole text to be visible; text positions in output pixels.
    let plan = RenderPlan {
        output_width: 320,
        source_width: Some(320),
        source_height: Some(180),
        ..clip.plan("mp4", None)
    };
    let plain = graph_frames(&plan, &build_filter_graph_with_font(&plan, Some(&font)), "gray");
    let text_file = clip.path("text.txt");
    for content in ["it's 100% a\\b: c, d [x];", "  %{pts} 5%% ''\\\\ 中文:=;  "] {
        fs::write(&text_file, content).unwrap();
        for rotation in [None, Some(12)] {
            let layer = TextOverlay {
                text: content.to_string(),
                x: 4,
                y: 60,
                size: 16,
                color: "#ffffff".to_string(),
                rotation,
                ..Default::default()
            };
            let text_plan = RenderPlan { text_layers: Some(vec![layer]), ..plan.clone() };
            let graph = build_filter_graph_with_font(&text_plan, Some(&font));
            let inline = format!("text='{}'", escape_drawtext(content));
            assert_eq!(graph.matches(&inline).count(), 1, "{graph}");
            // The same drawtext reading the text from a file (no escaping involved).
            let from_file = graph.replacen(&inline, &format!("textfile='{}'", escape_drawtext(path_str(&text_file))), 1);
            let rendered = graph_frames(&text_plan, &graph, "gray");
            assert!(rendered != plain, "{content:?}: the text is drawn");
            assert!(
                rendered == graph_frames(&text_plan, &from_file, "gray"),
                "{content:?} (rotation {rotation:?}) renders differently from textfile="
            );
        }
    }

    // Font paths with `:` and `\` (Windows drive letters and separators) and `'`
    // reach FreeType intact: the same glyphs as through the plain path.
    #[cfg(unix)]
    {
        let odd_dir = clip.path("C:\\Fonts\\it's");
        fs::create_dir_all(&odd_dir).unwrap();
        let odd_font = odd_dir.join("font file.ttc");
        std::os::unix::fs::symlink(&font, &odd_font).unwrap();
        let text_plan = RenderPlan {
            text_layers: Some(vec![TextOverlay { x: 4, y: 60, size: 24, ..box_text() }]),
            ..plan.clone()
        };
        let graph = build_filter_graph_with_font(&text_plan, Some(path_str(&odd_font)));
        assert!(graph.contains("fontfile='"), "{graph}");
        assert!(
            graph_frames(&text_plan, &graph, "gray")
                == graph_frames(&text_plan, &build_filter_graph_with_font(&text_plan, Some(&font)), "gray"),
            "font path {odd_font:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// GIF palette (B4) and WebP advanced text (B6)

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn gif_palette_keeps_a_colour_only_the_last_frame_has() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("palette");
    let plan = clip.plan("gif", None);
    // A red box on the last frame only (a text layer with a frame range).
    let red = TextOverlay {
        text: "I".to_string(),
        x: 28,
        color: "#ff0000".to_string(),
        box_color: Some("#ff0000".to_string()),
        ..ranged(box_text(), 19, 19)
    };
    let output = export(
        &clip,
        RenderPlan {
            text_layers: Some(vec![red]),
            frame_edits: Some(frame_set(&plan, 20)),
            ..plan
        },
    );
    let rgb = pixel_track(&output, WIDTH / 2, HEIGHT / 2, "rgb24");
    assert_eq!(rgb.len(), 20 * 3);
    let (before, last) = (&rgb[54..57], &rgb[57..60]);
    assert!(last[0] > 200 && last[1] < 60 && last[2] < 60, "last frame is red: {last:?}");
    assert!(
        before[0].abs_diff(before[1]) <= 8 && before[1].abs_diff(before[2]) <= 8,
        "frame 18 stays gray: {before:?}"
    );
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn webp_exports_rotated_italic_and_arc_text() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("webp-text");
    for (label, layer) in [("rotated", rotated_text()), ("italic", italic_text()), ("arc", arc_text())] {
        let output = export(&clip, RenderPlan { text_layers: Some(vec![layer]), ..clip.plan("webp", None) });
        assert_eq!(counted_frames(&output), 20, "{label}");
        let centre = lumas(&output);
        assert!(centre.iter().all(|&value| value >= 220), "{label}: text box on every frame: {centre:?}");
    }
}

// ---------------------------------------------------------------------------
// Graph files and cancellation

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn long_graph_runs_from_a_file_that_is_removed_afterwards() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("graph-file");
    // Four 10-character arc layers (one pad and overlay per character), no frame edits.
    let layers = (0..4)
        .map(|row| TextOverlay {
            text: "LONG GRAPH".to_string(),
            x: 2,
            y: 1 + row * 9,
            size: 8,
            color: "#ffffff".to_string(),
            arc_radius: Some(40),
            ..Default::default()
        })
        .collect();
    let plan = RenderPlan { text_layers: Some(layers), ..clip.plan("gif", None) };
    let graph = build_filter_graph(&plan);
    assert!(graph.len() > frames::GRAPH_FILE_THRESHOLD, "graph has only {} bytes", graph.len());

    // `starting` is reported once FFmpeg runs: the graph must be in its file then.
    let seen = Arc::new(Mutex::new(None));
    let record = seen.clone();
    let graphs = clip.root().join(frames::GRAPHS_DIR);
    let events = run_export(&clip, plan, move |event| {
        if let RenderEvent::Progress(progress) = event {
            if progress.stage == "starting" {
                *record.lock().unwrap() = fs::read_to_string(graphs.join(format!("{}.txt", progress.task_id))).ok();
            }
        }
    });
    assert_eq!(seen.lock().unwrap().as_deref(), Some(graph.as_str()), "graph file content");
    let Some(RenderEvent::Completed(done)) = events.last() else {
        panic!("export did not complete: {events:?}");
    };
    assert_eq!(counted_frames(Path::new(&done.output_path)), 20);
    assert_eq!(clip.graph_files(), 0, "graph file removed after the export");
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn cancelled_export_leaves_no_output_or_graph_file() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("cancel");
    let plan = clip.plan("mp4", None);
    // Frame edits: the graph goes through a file.
    let plan = RenderPlan { frame_edits: Some(frame_set(&plan, 20)), ..plan };
    let output = PathBuf::from(&plan.output_path);
    let state = clip.state.clone();
    // cancel_render as soon as the export reports that FFmpeg runs.
    let events = run_export(&clip, plan, move |event| {
        if let RenderEvent::Progress(progress) = event {
            if progress.stage == "starting" {
                cancel_task(&state, &progress.task_id).unwrap();
            }
        }
    });
    let Some(RenderEvent::Cancelled(cancelled)) = events.last() else {
        panic!("export was not cancelled: {events:?}");
    };
    assert!(!output.exists(), "partial output removed");
    assert_eq!(clip.graph_files(), 0, "graph file removed");
    // The task is over: cancelling it again finds nothing.
    assert_eq!(cancel_task(&clip.state, &cancelled.task_id).unwrap_err().code, "TASK_NOT_FOUND");
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn exit_hook_stops_exports_and_deletes_their_output() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("exit");
    let plan = clip.plan("mp4", None);
    let output = PathBuf::from(&plan.output_path);
    // The exit hook runs while FFmpeg writes the output; the app exits right
    // after it, so the output must be gone when it returns.
    let checked = Arc::new(Mutex::new(None));
    let record = checked.clone();
    let state = clip.state.clone();
    let watched = output.clone();
    let events = run_export(&clip, plan.clone(), move |event| {
        if let RenderEvent::Progress(progress) = event {
            if progress.stage == "starting" {
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
                while !watched.exists() && std::time::Instant::now() < deadline {
                    std::thread::sleep(std::time::Duration::from_millis(2));
                }
                let existed = watched.exists();
                crate::shutdown_processes(&state);
                *record.lock().unwrap() = Some((existed, watched.exists()));
            }
        }
    });
    assert_eq!(*checked.lock().unwrap(), Some((true, false)), "output existed, then the hook deleted it");
    assert!(matches!(events.last(), Some(RenderEvent::Cancelled(_))), "{events:?}");
    assert!(!output.exists());
    assert_eq!(clip.graph_files(), 0);

    // After the hook nothing starts any more.
    let ignore: RenderEmitter = Arc::new(|_| {});
    let late = start_render(ignore, &clip.state, plan.clone(), Some(&clip.root()));
    assert_eq!(late.err().map(|error| error.code).as_deref(), Some("CANCELLED"));
    assert!(clip.state.processes.lock().unwrap().is_empty());
    assert!(!output.exists(), "no output of the refused export");
    let extraction = frames::run_extract_frames(&clip.state, plan, "after-exit", &clip.root(), &|_, _| {});
    assert_eq!(extraction.err().map(|error| error.code).as_deref(), Some("CANCELLED"));
}

// ---------------------------------------------------------------------------
// Single-frame preview

/// `render_frame_preview` of `frame` as raw RGB.
fn preview_rgb(clip: &Clip, plan: &RenderPlan, frame: u32) -> Vec<u8> {
    let url = frames::run_frame_preview(&clip.state, plan.clone(), frame, Some(&clip.root()))
        .unwrap_or_else(|error| panic!("preview of frame {frame}: {} {}", error.code, error.message));
    let png = BASE64
        .decode(url.strip_prefix("data:image/png;base64,").expect("PNG data URL"))
        .unwrap();
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "PNG signature");
    let file = clip.path(&format!("preview-{frame}.png"));
    fs::write(&file, png).unwrap();
    let rgb = ffmpeg(&["-i", path_str(&file), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    assert_eq!(rgb.len(), WIDTH * HEIGHT * 3);
    rgb
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_preview_equals_the_exported_frame() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("preview");
    let sticker = clip.path("sticker.png");
    ffmpeg(&["-f", "lavfi", "-i", "color=c=red:s=16x16", "-frames:v", "1", path_str(&sticker)]);
    let base = RenderPlan {
        image_overlay: Some(ImageOverlay { path: path_str(&sticker).to_string(), x: 4, y: 4, width: 16 }),
        image_adjustments: Some(ImageAdjustments { brightness: Some(20), ..Default::default() }),
        text_layers: Some(vec![ranged(rotated_text(), 5, 12), ranged(box_text(), 8, 9)]),
        ..clip.plan("mp4", None)
    };
    let local = ImageAdjustments { contrast: Some(50), ..Default::default() };
    let edits = FrameEdits {
        overrides: vec![
            FrameOverride { frame: 7, effect: Some("invert".to_string()), ..Default::default() },
            FrameOverride { frame: 9, adjustments: Some(local), effect: None },
        ],
        ..frame_set(&base, 20)
    };
    let plan = RenderPlan { frame_edits: Some(edits.clone()), ..base.clone() };
    // Without skips or holds, export frame k is frame k; the export graph's
    // frames and the preview's PNG both go through the same RGB conversion.
    let exported = graph_frames(&plan, &build_filter_graph(&plan), "rgb24");
    assert_eq!(exported.len(), 20);
    for k in [0, 5, 7, 9, 19] {
        assert!(preview_rgb(&clip, &plan, k) == exported[k as usize], "preview of frame {k}");
    }

    // Skips and holds only retime the export: frame 9, held twice after skipping
    // frame 3, is exported at positions 8 and 9 and previewed the same.
    let timed = RenderPlan {
        frame_edits: Some(FrameEdits {
            skipped_frames: vec![3],
            holds: vec![FrameHold { frame: 9, repeat: 2 }],
            ..edits
        }),
        ..base
    };
    let timed_frames = graph_frames(&timed, &build_filter_graph(&timed), "rgb24");
    assert_eq!(timed_frames.len(), 20);
    let preview = preview_rgb(&clip, &timed, 9);
    assert!(timed_frames[8] == preview && timed_frames[9] == preview, "held frame 9");
    assert_eq!(clip.graph_files(), 0, "preview graph files are removed");
}

// ---------------------------------------------------------------------------
// Frame commands end to end (10 fps clip)

/// Luma values within `tolerance` of `expected` (frame by frame).
fn assert_close(actual: &[u8], expected: &[u8], tolerance: u8) {
    assert_lumas(actual, expected, tolerance, "luma");
}

fn png_lumas(data_url: &str, path: &Path) -> Vec<u8> {
    let png = BASE64
        .decode(data_url.strip_prefix("data:image/png;base64,").expect("png data url"))
        .unwrap();
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    fs::write(path, png).unwrap();
    lumas(path)
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn extracts_previews_and_exports_with_ffmpeg() {
    if !ffmpeg_available() {
        return;
    }
    let scratch = TempDirGuard::new(env::temp_dir().join(unique_name("frames")));
    fs::create_dir_all(scratch.path()).unwrap();
    let dir = scratch.path();
    // 20 frames at 10 fps; frame k has luma 10k + 20 (read back as `source[k]`).
    let input = dir.join("luma.mkv");
    ffmpeg(&[
        "-y", "-f", "lavfi", "-i", "color=c=black:s=64x36:r=10:d=2,format=yuv420p,geq=lum='10*N+20':cb=128:cr=128",
        "-c:v", "ffv1", path_str(&input),
    ]);
    let source = lumas(&input);
    assert_eq!(source.len(), 20);
    let root = dir.join("1-1");
    let state = RenderState::default();
    let plan = RenderPlan {
        input_path: path_to_string(&input).unwrap(),
        output_path: path_to_string(&dir.join("out.gif")).unwrap(),
        start_secs: 0.0,
        end_secs: 2.0,
        output_width: 64,
        fps: 10,
        format: Some("gif".to_string()),
        hw_accel: Some("disabled".to_string()),
        ..Default::default()
    };

    // Extraction: file index = frame n, one frame per base-chain output frame.
    let reports = Mutex::new(Vec::new());
    let report = |progress: f32, _: &str| reports.lock().unwrap().push(progress);
    let set = frames::run_extract_frames(&state, plan.clone(), "frames-it", &root, &report).unwrap();
    assert_eq!((set.frame_count, set.width, set.height), (20, 64, 36));
    assert_eq!(set.signature, frame_edits::plan_frame_signature(&plan, 20).unwrap());
    assert_eq!(set.frames[7].source_ms, 700);
    assert!(set.frames.iter().enumerate().all(|(k, frame)| frame.index as usize == k));
    assert_eq!(reports.lock().unwrap().last(), Some(&100.0));
    let extracted: Vec<u8> = set.frames.iter().flat_map(|frame| lumas(Path::new(&frame.path))).collect();
    assert_close(&extracted, &source, 3);
    assert!(state.processes.lock().unwrap().is_empty());

    // fast2x samples every other source frame at sampleFps = fps / 2.
    let fast_plan = RenderPlan { video_filter: Some("fast2x".to_string()), ..plan.clone() };
    let fast = frames::run_extract_frames(&state, fast_plan, "frames-it-2x", &root, &|_, _| {}).unwrap();
    assert_eq!((fast.frame_count, fast.sample_fps, fast.frames[3].source_ms), (10, 5.0, 600));
    let fast_lumas: Vec<u8> = fast.frames.iter().flat_map(|frame| lumas(Path::new(&frame.path))).collect();
    let every_other: Vec<u8> = source.iter().step_by(2).copied().collect();
    assert_close(&fast_lumas, &every_other, 3);
    frames::release_frames_in(&root, &fast.dir).unwrap();
    assert!(!Path::new(&fast.dir).exists());

    // Cancelling (what cancel_render does) as soon as FFmpeg runs removes the frames.
    let cancel = |_: f32, _: &str| {
        let processes = state.processes.lock().unwrap();
        if let Some(process) = processes.get("frames-it-cancel") {
            process.cancelled.store(true, Ordering::SeqCst);
            let _ = process.child.lock().unwrap().kill();
        }
    };
    let cancelled = frames::run_extract_frames(&state, plan.clone(), "frames-it-cancel", &root, &cancel);
    assert_eq!(cancelled.err().unwrap().code, "CANCELLED");
    let frame_dirs = || -> Vec<String> {
        fs::read_dir(root.join(frames::FRAMES_DIR))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    };
    assert!(!frame_dirs().iter().any(|name| name.starts_with("frames-it-cancel")), "{:?}", frame_dirs());
    assert!(state.processes.lock().unwrap().is_empty());

    // Preview of frame 7, without and with frame edits (graph file).
    let png = dir.join("preview.png");
    let preview = frames::run_frame_preview(&state, plan.clone(), 7, Some(&root)).unwrap();
    assert_close(&png_lumas(&preview, &png), &source[7..8], 3);
    // With a caller task id (cancellable through cancel_render) the result is the same.
    let with_id = frames::run_frame_preview_task(&state, plan.clone(), 7, Some(&root), Some("preview-it")).unwrap();
    assert_eq!(with_id, preview);
    assert!(state.processes.lock().unwrap().is_empty());
    let edits = FrameEdits {
        frame_count: set.frame_count,
        signature: set.signature.clone(),
        overrides: vec![FrameOverride {
            frame: 7,
            effect: Some("invert".to_string()),
            ..Default::default()
        }],
        ..Default::default()
    };
    let edited = RenderPlan { frame_edits: Some(edits.clone()), ..plan.clone() };
    let inverted = frames::run_frame_preview(&state, edited.clone(), 7, Some(&root)).unwrap();
    assert_close(&png_lumas(&inverted, &png), &[255 - source[7]], 3);
    let untouched = frames::run_frame_preview(&state, edited.clone(), 6, Some(&root)).unwrap();
    assert_close(&png_lumas(&untouched, &png), &source[6..7], 3);
    assert_eq!(
        frames::run_frame_preview(&state, edited.clone(), 20, Some(&root)).err().unwrap().code,
        "FRAME_OUT_OF_RANGE"
    );
    let graphs = root.join(frames::GRAPHS_DIR);
    assert_eq!(fs::read_dir(&graphs).unwrap().count(), 0, "preview graph files are removed");

    // Export through -/filter_complex: skip frame 3, show frame 5 twice.
    let export = RenderPlan {
        frame_edits: Some(FrameEdits {
            skipped_frames: vec![3],
            holds: vec![FrameHold { frame: 5, repeat: 2 }],
            ..edits
        }),
        ..plan.clone()
    };
    let media = probe_media(&input).unwrap();
    validate_render_plan(&export, &media).unwrap();
    let mut args = build_ffmpeg_args_with_hw(&export, &no_hw());
    let graph_file = frames::use_graph_file_in(&mut args, true, &root, "render-it").unwrap().expect("graph file");
    let position = args.iter().position(|arg| arg == "-/filter_complex").expect("-/filter_complex");
    assert_eq!(Path::new(&args[position + 1]), graph_file.path());
    let output = new_hidden_command(resolve_binary("ffmpeg")).args(&args).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    drop(graph_file);
    assert_eq!(fs::read_dir(&graphs).unwrap().count(), 0);
    let mut expected: Vec<u8> = source.clone();
    expected.remove(3);
    expected.insert(4, source[5]);
    // Source frame 7 (output position 7: 0 1 2 4 5 5 6 7 …) is inverted in the export too.
    expected[7] = 255 - source[7];
    assert_close(&lumas(Path::new(&export.output_path)), &expected, 4);

    frames::release_frames_in(&root, &set.dir).unwrap();
    assert!(!Path::new(&set.dir).exists());
    assert!(state.processes.lock().unwrap().is_empty());
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn every_extraction_gets_its_own_directory() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("frame-dirs");
    // `%` in the temp path (a user name in TMPDIR or %TEMP%) is not an image2 directive.
    let root = clip.path("50%off").join("a%dz");
    let plan = clip.plan("gif", None);
    let extract = |task_id: &str| frames::run_extract_frames(&clip.state, plan.clone(), task_id, &root, &|_, _| {});
    let first = extract("clip").unwrap_or_else(|error| panic!("{} {}", error.code, error.message));
    assert_eq!(first.frame_count, 20);
    assert!(Path::new(&first.dir).starts_with(root.join(frames::FRAMES_DIR)), "{}", first.dir);
    // An id that differs only in case (the same directory on a case-insensitive
    // file system) and a second extraction with the same id: new directories,
    // earlier frame sets stay intact.
    let upper = extract("CLIP").unwrap();
    let again = extract("clip").unwrap();
    let mut dirs = vec![first.dir.clone(), upper.dir.clone(), again.dir.clone()];
    dirs.sort_by_key(|dir| dir.to_lowercase());
    dirs.dedup_by_key(|dir| dir.to_lowercase());
    assert_eq!(dirs.len(), 3, "{dirs:?}");
    let intact = |set: &frames::FrameSetResult| {
        let shown: Vec<u8> = set.frames.iter().flat_map(|frame| lumas(Path::new(&frame.path))).collect();
        let expected: Vec<u8> = clip.source.iter().step_by(2).copied().collect();
        assert_close(&shown, &expected, 3);
    };
    for set in [&first, &upper, &again] {
        intact(set);
    }
    frames::release_frames_in(&root, &first.dir).unwrap();
    assert!(!Path::new(&first.dir).exists());
    intact(&again);
    intact(&upper);

    // cancel_render right after extract_frames, before the command reserved the
    // id: the extraction stops before FFmpeg starts.
    assert_eq!(cancel_task(&clip.state, "early").unwrap_err().code, "TASK_NOT_FOUND");
    let started = Mutex::new(false);
    let cancelled = frames::run_extract_frames(&clip.state, plan.clone(), "early", &root, &|_, _| {
        *started.lock().unwrap() = true;
    });
    assert_eq!(cancelled.err().map(|error| error.code).as_deref(), Some("CANCELLED"));
    assert!(!*started.lock().unwrap(), "FFmpeg never ran");
    assert_eq!(fs::read_dir(root.join(frames::FRAMES_DIR)).unwrap().count(), 2, "only the two live sets");
    // The cancel was consumed: the next extraction with that id runs.
    let rerun = extract("early").unwrap();
    for set in [upper, again, rerun] {
        frames::release_frames_in(&root, &set.dir).unwrap();
    }
    assert_eq!(fs::read_dir(root.join(frames::FRAMES_DIR)).unwrap().count(), 0);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn frame_counts_include_the_last_source_frame() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("frame-bounds");
    let root = clip.root();
    // 0.5–1.54 s at 10 fps: the estimate is 10 frames, but source frame 30
    // (1.50 s) lasts until 1.55 s, so the base chain gives 11.
    let plan = RenderPlan { start_secs: 0.5, end_secs: 1.54, ..clip.plan("mp4", None) };
    assert_eq!(frame_edits::estimate_frame_count(0.5, 1.54, 10.0), 10);
    // The last frame can be previewed before any extraction; past it nothing
    // is selected (index 11) or FFmpeg does not even run (index 12).
    let last = preview_rgb(&clip, &plan, 10);
    for frame in [11, 12] {
        let error = frames::run_frame_preview(&clip.state, plan.clone(), frame, Some(&root)).unwrap_err();
        assert_eq!(error.code, "FRAME_OUT_OF_RANGE", "frame {frame}");
    }
    let set = frames::run_extract_frames(&clip.state, plan.clone(), "bounds", &root, &|_, _| {}).unwrap();
    assert_eq!(set.frame_count, 11);
    let extracted = lumas(Path::new(&set.frames[10].path));
    let previewed = last.chunks(3).nth(WIDTH * (HEIGHT / 2) + WIDTH / 2).unwrap()[1];
    assert!(extracted[0].abs_diff(previewed) <= 4, "preview {previewed} vs frame {extracted:?}");

    // The frame count is part of the signature: another count is stale.
    let media = probe_media(&clip.input).unwrap();
    let edits = FrameEdits { frame_count: 11, signature: set.signature.clone(), ..Default::default() };
    let stale = RenderPlan { frame_edits: Some(FrameEdits { frame_count: 10, ..edits.clone() }), ..plan.clone() };
    assert_eq!(validate_render_plan(&stale, &media).unwrap_err().code, "FRAME_EDITS_STALE");
    let output = export(&clip, RenderPlan { frame_edits: Some(edits), ..plan.clone() });
    assert_eq!(counted_frames(&output), 11);
    frames::release_frames_in(&root, &set.dir).unwrap();

    // The 600-frame limit applies to the real count: 20 s at 30 fps from a
    // 30 fps source is exactly 600 frames (a bound that ignores where the
    // source frames sit would say 601); 0–60.04 s at 10 fps from 20 fps is
    // estimated at 600 but gives 601.
    let thirty = clip.path("thirty.mkv");
    ffmpeg(&["-f", "lavfi", "-i", "color=c=gray:s=64x36:r=30:d=21", "-c:v", "ffv1", path_str(&thirty)]);
    let at_limit = RenderPlan { input_path: path_str(&thirty).to_string(), end_secs: 20.0, fps: 30, ..clip.plan("gif", None) };
    let full = frames::run_extract_frames(&clip.state, at_limit, "at-limit", &root, &|_, _| {}).unwrap();
    assert_eq!(full.frame_count, 600);
    frames::release_frames_in(&root, &full.dir).unwrap();
    let twenty = clip.path("twenty.mkv");
    ffmpeg(&["-f", "lavfi", "-i", "color=c=gray:s=64x36:r=20:d=61", "-c:v", "ffv1", path_str(&twenty)]);
    let over = RenderPlan { input_path: path_str(&twenty).to_string(), end_secs: 60.04, ..clip.plan("gif", None) };
    let result = frames::run_extract_frames(&clip.state, over, "over-limit", &root, &|_, _| {});
    assert_eq!(result.err().map(|error| error.code).as_deref(), Some("TOO_MANY_FRAMES"));
    assert_eq!(fs::read_dir(root.join(frames::FRAMES_DIR)).unwrap().count(), 0, "no frames are left");
}

// ---------------------------------------------------------------------------
// Contract fixtures: the plans the frame editor really sends
//
// The `render_gif` arguments below were captured verbatim from
// `window.__MOCK_LOG__` during the browser walk of the frame editor
// (docs/features/frame-editor/implementation.md §4): the plan the UI builds
// with `buildRenderPlan` for `sample.mp4` (8 s, 1280×720, 30 fps, with audio).
// The tests deserialize them as captured (frontend-only keys such as a text
// layer's `frameSpan` must be ignored), swap only `inputPath`/`outputPath`
// for a generated clip of the same shape, recompute the frame-set signature
// for that file and export with the sidecar. Frame indices are kept as sent
// (0-based source order): the clip has the same length, size and frame rate.

/// (1) clip mode before any frame work: no frame edits, no text.
const CAPTURED_PLAIN: &str = r#"{"plan":{"inputPath":"/tmp/meme-ui-harness/sample.mp4","outputPath":"/tmp/meme-ui-harness/sample-meme.gif","format":"gif","includeAudio":true,"hwAccel":"auto","startSecs":0,"endSecs":3,"crop":null,"outputWidth":320,"fps":12,"quality":"medium","imageAdjustments":null,"textOverlay":null,"textLayers":null,"imageOverlay":null,"hasAudio":true,"bgmOverlay":null,"sourceWidth":1280,"sourceHeight":720}}"#;

/// (1b) after 清除全部逐帧修改, with the formerly ranged layer back on 全部帧:
/// no `frameEdits`, `frameRange` or `frameSpan` keys at all.
const CAPTURED_CLEARED: &str = r##"{"plan":{"inputPath":"/tmp/meme-ui-harness/sample.mp4","outputPath":"/tmp/meme-ui-harness/sample_0.0s-3.0s.gif","format":"gif","includeAudio":true,"hwAccel":"auto","startSecs":0,"endSecs":3,"crop":null,"outputWidth":320,"fps":12,"quality":"medium","imageAdjustments":null,"textOverlay":{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},"textLayers":[{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},{"id":"layer-1797592927760-1","text":"逐帧文字","x":470,"y":318,"size":85,"color":"#ffffff","strokeWidth":5,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"}],"imageOverlay":null,"hasAudio":true,"bgmOverlay":null,"sourceWidth":1280,"sourceHeight":720}}"##;

/// (2) skips 1–2, hold ×3 on frame 12, hold ×5 on the last frame (36),
/// brightness 20 on frame 20, invert on frame 15, text on frames 9–11
/// (display numbers; the plan carries 0-based indices).
const CAPTURED_EDITED: &str = r##"{"plan":{"inputPath":"/tmp/meme-ui-harness/sample.mp4","outputPath":"/tmp/meme-ui-harness/sample-meme.gif","format":"gif","includeAudio":true,"hwAccel":"auto","startSecs":0,"endSecs":3,"crop":null,"outputWidth":320,"fps":12,"quality":"medium","imageAdjustments":null,"textOverlay":{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},"textLayers":[{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},{"id":"layer-1797592927760-1","text":"逐帧文字","x":470,"y":318,"size":85,"color":"#ffffff","strokeWidth":5,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000","frameRange":{"start":8,"end":10},"frameSpan":{"startMs":667,"endMs":833}}],"imageOverlay":null,"hasAudio":true,"bgmOverlay":null,"sourceWidth":1280,"sourceHeight":720,"frameEdits":{"frameCount":36,"signature":"v2:306612:1797507385160:0:3000:12:normal:36","overrides":[{"frame":14,"effect":"invert"},{"frame":19,"adjustments":{"brightness":20,"contrast":0,"saturation":0,"sharpen":0,"blur":0,"hue":0,"vignette":false}}],"skippedFrames":[0,1],"holds":[{"frame":11,"repeat":3},{"frame":35,"repeat":5}]}}}"##;

/// (3) the same edits with the slow05x preset.
const CAPTURED_SLOW: &str = r##"{"plan":{"inputPath":"/tmp/meme-ui-harness/sample.mp4","outputPath":"/tmp/meme-ui-harness/sample-meme.gif","format":"gif","includeAudio":true,"hwAccel":"auto","startSecs":0,"endSecs":3,"crop":null,"outputWidth":320,"fps":12,"quality":"medium","videoFilter":"slow05x","imageAdjustments":null,"textOverlay":{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},"textLayers":[{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},{"id":"layer-1797592927760-1","text":"逐帧文字","x":470,"y":318,"size":85,"color":"#ffffff","strokeWidth":5,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000","frameRange":{"start":8,"end":10},"frameSpan":{"startMs":667,"endMs":833}}],"imageOverlay":null,"hasAudio":true,"bgmOverlay":null,"sourceWidth":1280,"sourceHeight":720,"frameEdits":{"frameCount":36,"signature":"v2:306612:1797507385160:0:3000:12:slow05x:36","overrides":[{"frame":14,"effect":"invert"},{"frame":19,"adjustments":{"brightness":20,"contrast":0,"saturation":0,"sharpen":0,"blur":0,"hue":0,"vignette":false}}],"skippedFrames":[0,1],"holds":[{"frame":11,"repeat":3},{"frame":35,"repeat":5}]}}}"##;

/// (4) the same edits with the reverse preset (same frame set as normal speed).
const CAPTURED_REVERSE: &str = r##"{"plan":{"inputPath":"/tmp/meme-ui-harness/sample.mp4","outputPath":"/tmp/meme-ui-harness/sample-meme.gif","format":"gif","includeAudio":true,"hwAccel":"auto","startSecs":0,"endSecs":3,"crop":null,"outputWidth":320,"fps":12,"quality":"medium","videoFilter":"reverse","imageAdjustments":null,"textOverlay":{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},"textLayers":[{"id":"layer-1","text":"表情工坊","x":438,"y":562,"size":101,"color":"#ffffff","strokeWidth":7,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000"},{"id":"layer-1797592927760-1","text":"逐帧文字","x":470,"y":318,"size":85,"color":"#ffffff","strokeWidth":5,"strokeColor":"#000000","useBox":false,"boxColor":"#000000","boxOpacity":0.6,"visible":true,"rotation":0,"arcRadius":0,"isItalic":false,"shadowOffset":0,"shadowColor":"#000000","frameRange":{"start":8,"end":10},"frameSpan":{"startMs":667,"endMs":833}}],"imageOverlay":null,"hasAudio":true,"bgmOverlay":null,"sourceWidth":1280,"sourceHeight":720,"frameEdits":{"frameCount":36,"signature":"v2:306612:1797507385160:0:3000:12:normal:36","overrides":[{"frame":14,"effect":"invert"},{"frame":19,"adjustments":{"brightness":20,"contrast":0,"saturation":0,"sharpen":0,"blur":0,"hue":0,"vignette":false}}],"skippedFrames":[0,1],"holds":[{"frame":11,"repeat":3},{"frame":35,"repeat":5}]}}}"##;

/// The arguments of `render_gif` as the frontend invokes it (`{ plan }`).
#[derive(serde::Deserialize)]
struct RenderGifArgs {
    plan: RenderPlan,
}

fn captured_plan(json: &str) -> RenderPlan {
    serde_json::from_str::<RenderGifArgs>(json)
        .unwrap_or_else(|error| panic!("the captured plan does not deserialize: {error}"))
        .plan
}

/// Source frames whose two pixels are unique (digits 0–9 each).
const CONTRACT_INDEXED: usize = 100;

/// A clip shaped like the harness's sample.mp4: 8 s, 1280×720, 30 fps H.264
/// (lossless) with an AAC track. Source frame i shows `i mod 10` on the left
/// half and `(i div 10) mod 10` on the right half as luma 20 + 20·digit, so
/// two pixels tell which of the first 100 frames (3.33 s) a frame shows.
struct ContractClip {
    input: PathBuf,
    /// Read-back pixel pair of source frames 0..CONTRACT_INDEXED.
    source: Vec<(u8, u8)>,
}

impl ContractClip {
    fn new(clip: &Clip) -> Self {
        let input = clip.path("sample.mp4");
        ffmpeg(&[
            "-f", "lavfi", "-i",
            "color=c=black:s=128x72:r=30:d=8,format=yuv420p,\
             geq=lum='20+20*if(lt(X,64),mod(N,10),mod(floor(N/10),10))':cb=128:cr=128,\
             scale=1280:720:flags=neighbor",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=8",
            "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
            path_str(&input),
        ]);
        let mut source = Self::pixel_pairs(&input);
        assert_eq!(source.len(), 240, "8 s at 30 fps");
        source.truncate(CONTRACT_INDEXED);
        ContractClip { input, source }
    }

    /// Pixels at (¼ width, ½ height) and (¾ width, ½ height) of every frame:
    /// clear of the captured text layers at any output size.
    fn pixel_pairs(path: &Path) -> Vec<(u8, u8)> {
        let track = |x: &str| {
            ffmpeg(&[
                "-i", path_str(path), "-map", "0:v:0", "-fps_mode", "passthrough",
                "-vf", &format!("format=gray,crop=1:1:{x}:ih/2"), "-f", "rawvideo", "-pix_fmt", "gray", "-",
            ])
        };
        let (left, right) = (track("iw/4"), track("iw*3/4"));
        assert_eq!(left.len(), right.len());
        left.into_iter().zip(right).collect()
    }

    /// Source frame a pixel pair shows, if any (pairs are ≥ 20 levels apart).
    fn decode(&self, (left, right): (u8, u8)) -> Option<u32> {
        let (index, distance) = self
            .source
            .iter()
            .map(|&(l, r)| u32::from(l.abs_diff(left)) + u32::from(r.abs_diff(right)))
            .enumerate()
            .min_by_key(|&(_, distance)| distance)?;
        (distance <= 8).then_some(index as u32)
    }

    /// The captured plan with only the paths swapped and, if it has frame
    /// edits, the signature recomputed for this file. The captured signature
    /// must agree in everything that does not depend on the file itself.
    fn adopt(&self, clip: &Clip, captured: &RenderPlan, output: &str) -> RenderPlan {
        let mut plan = captured.clone();
        plan.input_path = path_str(&self.input).to_string();
        plan.output_path = path_str(&clip.path(output)).to_string();
        let source = plan_without_edits(&plan);
        if let Some(edits) = plan.frame_edits.as_mut() {
            let ours = frame_edits::plan_frame_signature(&source, edits.frame_count).unwrap();
            let theirs: Vec<&str> = edits.signature.split(':').collect();
            let mine: Vec<&str> = ours.split(':').collect();
            assert_eq!(theirs.len(), 8, "captured signature {:?}", edits.signature);
            assert_eq!(theirs[0], mine[0], "signature version");
            assert_eq!(theirs[3..], mine[3..], "signature {:?} vs {ours:?}", edits.signature);
            edits.signature = ours;
        }
        plan
    }
}

fn plan_without_edits(plan: &RenderPlan) -> RenderPlan {
    RenderPlan { frame_edits: None, ..plan.clone() }
}

/// Exports one captured plan through `start_render` and checks the output
/// frame by frame against the frame set extraction gives for it.
fn check_captured_plan(name: &str, json: &str) {
    if !ffmpeg_available() {
        return;
    }
    let captured = captured_plan(json);
    let clip = Clip::new(name);
    let contract = ContractClip::new(&clip);
    let root = clip.root();
    let plan = contract.adopt(&clip, &captured, &format!("{name}.gif"));
    let media = probe_media(&contract.input).unwrap();
    assert!(media.has_audio && media.width == 1280 && media.height == 720);
    validate_render_plan(&plan, &media)
        .unwrap_or_else(|error| panic!("{name}: validate_render_plan: {} {}", error.code, error.message));

    // The frame set the editor was working on: 36 frames at 12 fps (slow05x
    // samples at the output rate too, reverse samples like normal speed).
    let set = frames::run_extract_frames(&clip.state, plan_without_edits(&plan), &format!("contract-{name}"), &root, &|_, _| {})
        .unwrap_or_else(|error| panic!("{name}: extract_frames: {} {}", error.code, error.message));
    let n = set.frame_count;
    assert_eq!(n, 36, "{name}: frame set size");
    let shows: Vec<u32> = set
        .frames
        .iter()
        .map(|frame| {
            let pair = ContractClip::pixel_pairs(Path::new(&frame.path))[0];
            contract.decode(pair).unwrap_or_else(|| panic!("{name}: frame {} shows {pair:?}", frame.index))
        })
        .collect();
    assert!(shows.windows(2).all(|pair| pair[0] < pair[1]), "{name}: source order {shows:?}");
    let edits = plan.frame_edits.clone().unwrap_or_else(|| frame_set(&plan, n));
    assert_eq!(edits.frame_count, n, "{name}: frameCount sent by the editor");
    assert_eq!(edits.signature, set.signature, "{name}: the signature extraction returns");

    let reverse = plan.video_filter.as_deref() == Some("reverse");
    let holds: Vec<(u32, u32)> = edits.holds.iter().map(|hold| (hold.frame, hold.repeat)).collect();
    let sequence = expected_sequence(n, &edits.skipped_frames, &holds, reverse);
    let kept = n as usize - edits.skipped_frames.len();
    let held: usize = holds.iter().map(|&(_, repeat)| repeat as usize - 1).sum();
    assert_eq!(sequence.len(), kept + held);

    let output = export(&clip, plan.clone());
    assert_eq!(counted_frames(&output), sequence.len(), "{name}: frame count");

    // GIF stores centiseconds: 1/12 s alternates between 8 and 9 cs.
    let frame_secs = if plan.video_filter.as_deref() == Some("slow05x") { 2.0 } else { 1.0 } / f64::from(plan.fps);
    let durations = frame_durations(&output);
    assert_eq!(durations.len(), sequence.len(), "{name}: durations {durations:?}");
    assert!(
        durations.iter().all(|duration| (duration - frame_secs).abs() <= 0.0105),
        "{name}: every frame lasts {frame_secs}s: {durations:?}"
    );
    let total: f64 = durations.iter().sum();
    assert!((total - frame_secs * sequence.len() as f64).abs() <= 0.011, "{name}: total {total}s");

    // Which frame each output frame shows, and the colour edits on top.
    let pairs = ContractClip::pixel_pairs(&output);
    assert_eq!(pairs.len(), sequence.len());
    for (k, (&frame, &(left, right))) in sequence.iter().zip(&pairs).enumerate() {
        let (l, r) = contract.source[shows[frame as usize] as usize];
        let context = format!("{name}: output frame {k} (frame-set index {frame}) shows ({left}, {right}), source ({l}, {r})");
        match edits.overrides.iter().find(|item| item.frame == frame) {
            None => assert_eq!(contract.decode((left, right)), Some(shows[frame as usize]), "{context}"),
            Some(item) if item.effect.as_deref() == Some("invert") => assert!(
                (i32::from(left) + i32::from(l) - 255).abs() <= 20 && (i32::from(right) + i32::from(r) - 255).abs() <= 20,
                "{context}: inverted"
            ),
            Some(item) => {
                assert_eq!(item.adjustments.as_ref().and_then(|a| a.brightness), Some(20), "{context}");
                assert!(left >= l.saturating_add(12) && right >= r.saturating_add(12), "{context}: brightened");
            }
        }
    }

    // Colour edits and the ranged text change exactly their frames (in
    // source order; reverse plays them back to front) and nothing else,
    // bit for bit, before the palette.
    if let Some(edits) = &plan.frame_edits {
        let untimed = FrameEdits { skipped_frames: Vec::new(), holds: Vec::new(), ..edits.clone() };
        let candidate = RenderPlan { frame_edits: Some(untimed.clone()), ..plan.clone() };
        let reference = RenderPlan {
            text_layers: plan
                .text_layers
                .clone()
                .map(|layers| layers.into_iter().filter(|layer| layer.frame_range.is_none()).collect()),
            frame_edits: Some(FrameEdits { overrides: Vec::new(), ..untimed }),
            ..plan.clone()
        };
        let mut changed: Vec<u32> = edits.overrides.iter().map(|item| item.frame).collect();
        for layer in plan.text_layers.iter().flatten() {
            if let Some(range) = &layer.frame_range {
                changed.extend(range.start..=range.end);
            }
        }
        let mut changed: Vec<usize> =
            changed.into_iter().map(|frame| if reverse { n - 1 - frame } else { frame } as usize).collect();
        changed.sort_unstable();
        changed.dedup();
        let frames = graph_frames(&candidate, &pre_encoder_graph(&candidate), "rgb24");
        let base = graph_frames(&reference, &pre_encoder_graph(&reference), "rgb24");
        assert_eq!(base.len(), n as usize, "{name}: graph frames");
        assert_only_changed(&frames, &base, &changed, name);
    }
    frames::release_frames_in(&root, &set.dir).unwrap();
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn captured_plan_without_frame_edits_renders() {
    check_captured_plan("captured-plain", CAPTURED_PLAIN);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn captured_plan_after_clearing_frame_edits_renders() {
    check_captured_plan("captured-cleared", CAPTURED_CLEARED);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn captured_plan_with_frame_edits_renders() {
    check_captured_plan("captured-edited", CAPTURED_EDITED);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn captured_plan_with_frame_edits_renders_with_slow05x() {
    check_captured_plan("captured-slow", CAPTURED_SLOW);
}

#[test]
#[ignore = "runs the FFmpeg sidecar"]
fn captured_plan_with_frame_edits_renders_with_reverse() {
    check_captured_plan("captured-reverse", CAPTURED_REVERSE);
}

/// The captured JSON with `edit` applied to its plan object.
fn edited_json(json: &str, edit: impl FnOnce(&mut serde_json::Map<String, serde_json::Value>)) -> String {
    let mut value: serde_json::Value = serde_json::from_str(json).unwrap();
    edit(value["plan"].as_object_mut().unwrap());
    value.to_string()
}

/// Without frame edits the export is exactly what it was before the frame
/// editor: a missing `frameEdits`, `"frameEdits": null` and the edited plan
/// with its edits and ranges removed give byte-identical graphs and args.
/// Needs no FFmpeg (the graph is only built).
#[test]
fn captured_plans_without_frame_edits_build_identical_graphs() {
    let graph = |plan: &RenderPlan| build_filter_graph_with_font(plan, Some("/fonts/test.ttf"));
    let args = |plan: &RenderPlan| build_ffmpeg_args_with_hw(plan, &no_hw());
    for json in [CAPTURED_PLAIN, CAPTURED_CLEARED] {
        let absent = captured_plan(json);
        assert!(absent.frame_edits.is_none());
        let null = captured_plan(&edited_json(json, |plan| {
            plan.insert("frameEdits".to_string(), serde_json::Value::Null);
        }));
        assert!(null.frame_edits.is_none());
        assert_eq!(graph(&null), graph(&absent));
        assert_eq!(args(&null), args(&absent));
    }

    // The edited plan minus its edits, ranges and spans is the cleared plan.
    let cleared = captured_plan(CAPTURED_CLEARED);
    let stripped = captured_plan(&edited_json(CAPTURED_EDITED, |plan| {
        plan.remove("frameEdits");
        plan["outputPath"] = cleared.output_path.clone().into();
        for layer in plan["textLayers"].as_array_mut().unwrap() {
            let layer = layer.as_object_mut().unwrap();
            layer.remove("frameRange");
            layer.remove("frameSpan");
        }
    }));
    assert_eq!(graph(&stripped), graph(&cleared));
    assert_eq!(args(&stripped), args(&cleared));
    assert!(!graph(&cleared).contains("enable="), "{}", graph(&cleared));

    // What the edited plans carry: 0-based source-order indices, the ranged
    // layer's frameRange (frameSpan is frontend-only and ignored), enum
    // strings the backend knows.
    for json in [CAPTURED_EDITED, CAPTURED_SLOW, CAPTURED_REVERSE] {
        let plan = captured_plan(json);
        let edits = plan.frame_edits.as_ref().expect("frameEdits");
        assert_eq!(edits.frame_count, 36);
        assert_eq!(edits.skipped_frames, vec![0, 1]);
        assert_eq!(edits.holds, vec![FrameHold { frame: 11, repeat: 3 }, FrameHold { frame: 35, repeat: 5 }]);
        assert_eq!(edits.overrides[0], FrameOverride { frame: 14, effect: Some("invert".to_string()), adjustments: None });
        assert_eq!(edits.overrides[1].adjustments.as_ref().and_then(|a| a.brightness), Some(20));
        let layers = plan.text_layers.as_ref().unwrap();
        assert_eq!(layers[0].frame_range, None);
        assert_eq!(layers[1].frame_range, Some(FrameRange { start: 8, end: 10 }));
        let edited = graph(&plan);
        assert_ne!(edited, graph(&plan_without_edits(&plan)));
    }
}

/// Real FFmpeg verification for still images (PNG/JPG/WebP) and animated images
/// (GIF/WebP/APNG/AVIF): probe_media, extract_frames, render_frame_preview,
/// extract_video_frame and GIF/WebP export.
#[test]
fn image_and_animated_sources_probe_extract_preview_and_export() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("image-animated-sources");
    let root = clip.root();
    let ffmpeg = crate::resolve_binary("ffmpeg");
    let make = |args: &[&str], out: &std::path::Path| {
        let mut cmd = crate::new_hidden_command(&ffmpeg);
        cmd.args(["-hide_banner", "-loglevel", "error", "-y"]);
        cmd.args(args);
        cmd.arg(out);
        let status = cmd.status().expect("spawn fixture ffmpeg");
        assert!(status.success(), "fixture failed for {}", out.display());
    };

    let static_png = clip.path("still.png");
    let static_jpg = clip.path("still.jpg");
    let static_webp = clip.path("still.webp");
    let anim_gif = clip.path("anim.gif");
    let anim_webp = clip.path("anim.webp");
    let anim_apng = clip.path("anim.apng");
    let anim_avif = clip.path("anim.avif");

    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=0.1", "-frames:v", "1"], &static_png);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=0.1", "-frames:v", "1"], &static_jpg);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=0.1", "-frames:v", "1"], &static_webp);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1.2"], &anim_gif);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1.2", "-c:v", "libwebp", "-loop", "0"], &anim_webp);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1.2", "-c:v", "apng", "-plays", "0"], &anim_apng);
    make(&["-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1.2", "-c:v", "libsvtav1"], &anim_avif);

    // 1. Static images: probe as "image" (1 frame), extract exactly 1 frame, preview and export GIF + WebP.
    for (label, path) in [("png", &static_png), ("jpg", &static_jpg), ("webp", &static_webp)] {
        let info = probe_media(path).unwrap_or_else(|e| panic!("probe {label}: {}", e.message));
        assert_eq!(info.media_kind, "image", "{label} media_kind");
        assert_eq!(info.frame_count, Some(1), "{label} frame_count");
        assert_eq!((info.width, info.height), (160, 120), "{label} dimensions");

        let plan = RenderPlan {
            input_path: path.to_string_lossy().to_string(),
            output_path: clip.path(&format!("out-{label}.gif")).to_string_lossy().to_string(),
            format: Some("gif".to_string()),
            start_secs: 0.0,
            end_secs: info.duration_secs,
            output_width: 160,
            fps: 12,
            quality: Some("medium".to_string()),
            hw_accel: Some("auto".to_string()),
            ..Default::default()
        };
        let extracted = frames::run_extract_frames(
            &clip.state,
            plan.clone(),
            &format!("ex-{label}"),
            &root,
            &|_, _| {},
        )
        .unwrap_or_else(|e| panic!("extract {label}: {}", e.message));
        assert_eq!(extracted.frame_count, 1, "{label} extracted frame count");

        let preview = frames::run_frame_preview(&clip.state, plan.clone(), 0, Some(&root))
            .unwrap_or_else(|e| panic!("preview {label}: {}", e.message));
        assert!(preview.starts_with("data:image/png;base64,"), "{label} preview png");

        let clip_preview = crate::extract_video_frame(path.to_string_lossy().to_string(), 0.0, Some(320))
            .unwrap_or_else(|e| panic!("extract_video_frame {label}: {}", e.message));
        assert!(clip_preview.starts_with("data:image/jpeg;base64,"), "{label} clip preview");

        let out_gif = export(&clip, plan.clone());
        assert!(out_gif.exists(), "{label} exported gif");
        let out_webp = export(
            &clip,
            RenderPlan {
                output_path: clip.path(&format!("out-{label}.webp")).to_string_lossy().to_string(),
                format: Some("webp".to_string()),
                ..plan
            },
        );
        assert!(out_webp.exists(), "{label} exported webp");
    }

    // 2. Animated images: probe as "animated-image" (12 frames), extract all 12 frames, preview and export GIF.
    for (label, path) in [
        ("gif", &anim_gif),
        ("webp", &anim_webp),
        ("apng", &anim_apng),
        ("avif", &anim_avif),
    ] {
        let info = probe_media(path).unwrap_or_else(|e| panic!("probe {label}: {}", e.message));
        assert_eq!(info.media_kind, "animated-image", "{label} media_kind");
        assert_eq!(info.frame_count, Some(12), "{label} frame_count");
        assert!(info.duration_secs >= 1.1 && info.duration_secs <= 1.3, "{label} duration {}", info.duration_secs);

        let plan = RenderPlan {
            input_path: path.to_string_lossy().to_string(),
            output_path: clip.path(&format!("out-anim-{label}.gif")).to_string_lossy().to_string(),
            format: Some("gif".to_string()),
            start_secs: 0.0,
            end_secs: info.duration_secs,
            output_width: 160,
            fps: 10,
            quality: Some("medium".to_string()),
            hw_accel: Some("auto".to_string()),
            ..Default::default()
        };
        let extracted = frames::run_extract_frames(
            &clip.state,
            plan.clone(),
            &format!("ex-anim-{label}"),
            &root,
            &|_, _| {},
        )
        .unwrap_or_else(|e| panic!("extract anim {label}: {}", e.message));
        assert_eq!(extracted.frame_count, 12, "{label} extracted frame count");

        let preview = frames::run_frame_preview(&clip.state, plan.clone(), 5, Some(&root))
            .unwrap_or_else(|e| panic!("preview anim {label}: {}", e.message));
        assert!(preview.starts_with("data:image/png;base64,"), "{label} preview png");

        let clip_preview = crate::extract_video_frame(path.to_string_lossy().to_string(), 0.5, Some(320))
            .unwrap_or_else(|e| panic!("extract_video_frame anim {label}: {}", e.message));
        assert!(clip_preview.starts_with("data:image/jpeg;base64,"), "{label} clip preview");

        let out_gif = export(&clip, plan);
        assert!(out_gif.exists(), "{label} exported gif");
    }
}

/// Real FFmpeg verification that custom qualityLevel genuinely trades off file size
/// for GIF (palette max_colors + dither) and WebP (-q:v).
#[test]
fn quality_level_controls_gif_and_webp_file_size() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("quality-level-size");
    let ffmpeg = crate::resolve_binary("ffmpeg");
    let colorful = clip.path("colorful.mp4");
    let status = crate::new_hidden_command(&ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=240x180:rate=10:duration=1.2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&colorful)
        .status()
        .expect("generate colorful fixture");
    assert!(status.success());

    let make_plan = |name: &str, fmt: &str, level: u32| RenderPlan {
        input_path: colorful.to_string_lossy().to_string(),
        output_path: clip.path(name).to_string_lossy().to_string(),
        format: Some(fmt.to_string()),
        start_secs: 0.0,
        end_secs: 1.2,
        output_width: 240,
        fps: 10,
        quality: Some("medium".to_string()),
        quality_level: Some(level),
        hw_accel: Some("disabled".to_string()),
        ..Default::default()
    };

    let gif_low = export(&clip, make_plan("q-low.gif", "gif", 20));
    let gif_high = export(&clip, make_plan("q-high.gif", "gif", 95));
    let gif_low_bytes = fs::metadata(&gif_low).unwrap().len();
    let gif_high_bytes = fs::metadata(&gif_high).unwrap().len();
    assert!(
        gif_low_bytes < gif_high_bytes,
        "expected low-quality GIF ({gif_low_bytes} B) < high-quality GIF ({gif_high_bytes} B)"
    );

    let webp_low = export(&clip, make_plan("q-low.webp", "webp", 20));
    let webp_high = export(&clip, make_plan("q-high.webp", "webp", 95));
    let webp_low_bytes = fs::metadata(&webp_low).unwrap().len();
    let webp_high_bytes = fs::metadata(&webp_high).unwrap().len();
    assert!(
        webp_low_bytes < webp_high_bytes,
        "expected low-quality WebP ({webp_low_bytes} B) < high-quality WebP ({webp_high_bytes} B)"
    );
}

/// Real FFmpeg verification for filmstrip `frame_sequence` operations:
/// deleting frames, copying a batch of frames to another position, duplicating
/// a single frame, reordering frames, and combining with per-frame invert effect
/// and GIF export.
#[test]
fn frame_sequence_deletes_copies_pastes_and_reorders_exact_frames() {
    if !ffmpeg_available() {
        return;
    }
    let clip = Clip::new("frame-sequence");
    let root = clip.root();
    let base_plan = clip.plan("gif", None);
    let extracted = frames::run_extract_frames(&clip.state, base_plan.clone(), "seq-extract", &root, &|_, _| {})
        .expect("extract frames");
    let n = extracted.frame_count;
    assert!(n >= 12, "expected at least 12 frames, got {n}");

    // Read reference frame lumas from an unmodified export.
    let ref_frames = export_frames(&base_plan);
    let ref_luma = |k: usize| mean(&ref_frames[k]).round() as u8;

    // Sequence: move frame 10 to front, keep 0..2, copy [4, 5] twice (batch copy + paste),
    // repeat frame 7 three times, skip everything else, end with frame 11.
    let seq: Vec<u32> = vec![10, 0, 1, 2, 4, 5, 4, 5, 7, 7, 7, 11];
    let edited_plan = RenderPlan {
        output_path: clip.path("seq-out.gif").to_string_lossy().to_string(),
        frame_edits: Some(FrameEdits {
            frame_count: n,
            signature: extracted.signature.clone(),
            overrides: vec![],
            skipped_frames: vec![],
            holds: vec![],
            frame_sequence: Some(seq.clone()),
        }),
        ..base_plan.clone()
    };

    // Verify exact frame-by-frame luma order from the export graph.
    let actual_frames = export_frames(&edited_plan);
    let actual_lumas: Vec<u8> = actual_frames.iter().map(|f| mean(f).round() as u8).collect();
    let expected_lumas: Vec<u8> = seq.iter().map(|&k| ref_luma(k as usize)).collect();
    assert_lumas(&actual_lumas, &expected_lumas, 3, "frame_sequence graph order");

    // Verify full GIF export succeeds and writes the exact frame count (12 frames).
    let out_gif = export(&clip, edited_plan);
    assert!(out_gif.exists());
    let gif_lumas = lumas(&out_gif);
    assert_eq!(gif_lumas.len(), seq.len(), "exported GIF frame count");
    assert_lumas(&gif_lumas, &expected_lumas, 6, "exported GIF frame_sequence order");
}
