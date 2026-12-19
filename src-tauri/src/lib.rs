use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    env,
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, ChildStderr, Command, ExitStatus, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock, PoisonError,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(test)]
mod ffmpeg_tests;
mod frame_edits;
mod frames;

use frame_edits::{FrameEdits, FrameRange, NormalizedFrameEdits};
use frames::TempDirGuard;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppError {
    code: String,
    message: String,
}

type CommandResult<T> = Result<T, AppError>;

fn app_error(code: &str, message: impl Into<String>) -> AppError {
    AppError {
        code: code.to_string(),
        message: message.into(),
    }
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("欢迎回来，{}。", name)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: String,
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: format!("{} / {}", std::env::consts::OS, std::env::consts::ARCH),
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum SourceKind {
    #[default]
    Video,
    AnimatedImage,
    StillImage,
}

impl SourceKind {
    fn as_media_kind(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::AnimatedImage => "animated-image",
            Self::StillImage => "image",
        }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct MediaInfo {
    path: String,
    file_name: String,
    format: String,
    duration_secs: f64,
    width: u32,
    height: u32,
    fps: f64,
    #[serde(default)]
    has_audio: bool,
    media_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    frame_count: Option<u32>,
    #[serde(skip)]
    source_kind: SourceKind,
    #[serde(skip)]
    video_stream_ordinal: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
struct BgmOverlay {
    path: String,
    #[serde(default)]
    volume: Option<f64>,
    #[serde(default)]
    orig_volume: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BuiltinSfx {
    id: String,
    name: String,
    category: String,
    path: String,
    data_url: String,
    duration: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CropArea {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

#[derive(Debug, Clone, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
struct TextOverlay {
    #[allow(dead_code)]
    #[serde(default)]
    id: Option<String>,
    text: String,
    x: u32,
    y: u32,
    size: u32,
    color: String,
    stroke_width: Option<u32>,
    stroke_color: Option<String>,
    use_box: Option<bool>,
    box_color: Option<String>,
    box_opacity: Option<f64>,
    #[serde(default)]
    visible: Option<bool>,
    pub rotation: Option<i32>,
    pub arc_radius: Option<i32>,
    pub is_italic: Option<bool>,
    pub shadow_offset: Option<u32>,
    pub shadow_color: Option<String>,
    /// Source-order frame range (inclusive) in which the layer is visible.
    /// Only honoured when the plan carries `frame_edits`; `None` = all frames.
    #[serde(default)]
    pub frame_range: Option<FrameRange>,
}

impl TextOverlay {
    pub fn has_advanced_transform(&self) -> bool {
        self.rotation.unwrap_or(0) != 0
            || self.is_italic.unwrap_or(false)
            || self.arc_radius.unwrap_or(0) != 0
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ImageOverlay {
    path: String,
    x: u32,
    y: u32,
    width: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
struct ImageAdjustments {
    #[serde(default)]
    brightness: Option<i32>,
    #[serde(default)]
    contrast: Option<i32>,
    #[serde(default)]
    saturation: Option<i32>,
    #[serde(default)]
    sharpen: Option<u32>,
    #[serde(default)]
    blur: Option<u32>,
    #[serde(default)]
    hue: Option<i32>,
    #[serde(default)]
    vignette: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RenderPlan {
    input_path: String,
    output_path: String,
    start_secs: f64,
    end_secs: f64,
    crop: Option<CropArea>,
    output_width: u32,
    fps: u32,
    quality: Option<String>,
    /// Optional fine-grained compression quality (10..=100); overrides `quality` tier when present.
    #[serde(default)]
    quality_level: Option<u32>,
    text_overlay: Option<TextOverlay>,
    #[serde(default)]
    text_layers: Option<Vec<TextOverlay>>,
    image_overlay: Option<ImageOverlay>,
    #[serde(default)]
    format: Option<String>,
    #[serde(default)]
    video_filter: Option<String>,
    #[serde(default)]
    image_adjustments: Option<ImageAdjustments>,
    #[serde(default)]
    include_audio: Option<bool>,
    #[serde(default)]
    hw_accel: Option<String>,
    #[serde(default)]
    has_audio: Option<bool>,
    #[serde(default)]
    bgm_overlay: Option<BgmOverlay>,
    #[serde(default)]
    source_width: Option<u32>,
    #[serde(default)]
    source_height: Option<u32>,
    /// Per-frame edits made in frame mode (see `frame_edits.rs`).
    #[serde(default)]
    frame_edits: Option<FrameEdits>,
    /// Resolved from `probe_media` before building FFmpeg arguments (not serialized).
    #[serde(skip)]
    source_kind: SourceKind,
    /// Video stream ordinal (`0:v:{n}`) selected by `probe_media` (e.g. `1` for animated AVIF).
    #[serde(skip)]
    video_stream_ordinal: Option<usize>,
}

impl RenderPlan {
    pub(crate) fn video_input_label(&self) -> String {
        match self.video_stream_ordinal {
            Some(ord) if ord > 0 => format!("[0:v:{ord}]"),
            _ => "[0:v]".to_string(),
        }
    }
    fn is_webp(&self) -> bool {
        if let Some(fmt) = &self.format {
            if fmt.eq_ignore_ascii_case("webp") {
                return true;
            }
        }
        self.output_path.to_ascii_lowercase().ends_with(".webp")
    }

    fn is_avif(&self) -> bool {
        if let Some(fmt) = &self.format {
            if fmt.eq_ignore_ascii_case("avif") {
                return true;
            }
        }
        self.output_path.to_ascii_lowercase().ends_with(".avif")
    }

    fn is_mp4(&self) -> bool {
        if let Some(fmt) = &self.format {
            if fmt.eq_ignore_ascii_case("mp4") {
                return true;
            }
        }
        self.output_path.to_ascii_lowercase().ends_with(".mp4")
    }

    fn active_text_layers(&self) -> Vec<&TextOverlay> {
        if let Some(layers) = &self.text_layers {
            if !layers.is_empty() {
                return layers
                    .iter()
                    .filter(|l| l.visible.unwrap_or(true) && !l.text.trim().is_empty())
                    .collect();
            }
        }
        if let Some(single) = &self.text_overlay {
            if single.visible.unwrap_or(true) && !single.text.trim().is_empty() {
                return vec![single];
            }
        }
        Vec::new()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderProgress {
    task_id: String,
    stage: String,
    progress: f32,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderCompleted {
    task_id: String,
    output_path: String,
    output_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderFailed {
    task_id: String,
    code: String,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderCancelled {
    task_id: String,
    message: String,
}

/// One event of an export. The app emits them to the frontend as
/// `render_progress`, `render_completed`, `render_failed` and `render_cancelled`.
#[derive(Debug, Clone)]
enum RenderEvent {
    Progress(RenderProgress),
    Completed(RenderCompleted),
    Failed(RenderFailed),
    Cancelled(RenderCancelled),
}

/// Receiver of an export's events: the app (`app_render_emitter`) or a test.
type RenderEmitter = Arc<dyn Fn(RenderEvent) + Send + Sync>;

fn app_render_emitter(app: AppHandle) -> RenderEmitter {
    Arc::new(move |event| {
        let _ = match event {
            RenderEvent::Progress(payload) => app.emit("render_progress", payload),
            RenderEvent::Completed(payload) => app.emit("render_completed", payload),
            RenderEvent::Failed(payload) => app.emit("render_failed", payload),
            RenderEvent::Cancelled(payload) => app.emit("render_cancelled", payload),
        };
    })
}

#[derive(Clone)]
struct ManagedProcess {
    child: Arc<Mutex<Child>>,
    cancelled: Arc<AtomicBool>,
    /// Output file of an export: the exit hook deletes it when it has to kill
    /// FFmpeg (the supervising thread does not get to run any more).
    output: Option<PathBuf>,
}

#[derive(Clone, Default)]
struct RenderState {
    processes: Arc<Mutex<HashMap<String, ManagedProcess>>>,
    /// Frame extractions that reserved their task id, and early cancels.
    frame_tasks: Arc<Mutex<frames::FrameTasks>>,
    /// Set by the exit hook: no FFmpeg process may be registered any more.
    closing: Arc<AtomicBool>,
}

fn resolve_binary(name: &str) -> PathBuf {
    // 1. 优先使用环境变量指定的可执行文件
    let variable = format!("{}_BINARY", name.to_ascii_uppercase());
    if let Ok(value) = env::var(&variable) {
        if !value.trim().is_empty() {
            return PathBuf::from(value);
        }
    }

    let target_triple = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "aarch64-apple-darwin",
        ("macos", "x86_64") => "x86_64-apple-darwin",
        ("windows", "x86_64") => "x86_64-pc-windows-msvc",
        ("linux", "x86_64") => "x86_64-unknown-linux-gnu",
        _ => "",
    };

    let binary_filename = if cfg!(windows) {
        if target_triple.is_empty() {
            format!("{}.exe", name)
        } else {
            format!("{}-{}.exe", name, target_triple)
        }
    } else if target_triple.is_empty() {
        name.to_string()
    } else {
        format!("{}-{}", name, target_triple)
    };

    // 2. 检查应用可执行文件同级或 Resources 目录（生产打包环境）
    if let Ok(current_exe) = env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            let prod_candidates = [
                exe_dir.join(name),
                exe_dir.join(&binary_filename),
                exe_dir.join(format!("{}.exe", name)),
                exe_dir.join("../Resources").join(name),
                exe_dir.join("../Resources").join(&binary_filename),
                exe_dir.join("../Resources/binaries").join(name),
                exe_dir.join("../Resources/binaries").join(&binary_filename),
            ];
            for candidate in prod_candidates {
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }

    // 3. 检查开发环境下的 src-tauri/binaries 候选路径
    let dev_candidates = [
        PathBuf::from("src-tauri").join("binaries").join(&binary_filename),
        PathBuf::from("binaries").join(&binary_filename),
        PathBuf::from("..").join("src-tauri").join("binaries").join(&binary_filename),
        PathBuf::from("src-tauri").join("binaries").join(name),
        PathBuf::from("binaries").join(name),
        PathBuf::from("..").join("src-tauri").join("binaries").join(name),
    ];

    for candidate in dev_candidates {
        if candidate.is_file() {
            return candidate;
        }
    }

    // 4. 回退到系统的 PATH
    PathBuf::from(name)
}

fn new_hidden_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn detect_system_font() -> Option<String> {
    let candidates: &[&str] = if cfg!(target_os = "macos") {
        &[
            "/System/Library/Fonts/STHeiti Medium.ttc",
            "/System/Library/Fonts/Hiragino Sans GB.ttc",
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/System/Library/Fonts/PingFang.ttc",
            "/System/Library/Fonts/Supplemental/Songti.ttc",
            "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
            "/Library/Fonts/Arial Unicode.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/Library/Fonts/Arial.ttf",
        ]
    } else if cfg!(target_os = "windows") {
        &[
            "C:/Windows/Fonts/msyh.ttc",
            "C:/Windows/Fonts/msyhbd.ttc",
            "C:/Windows/Fonts/simhei.ttf",
            "C:/Windows/Fonts/simsun.ttc",
            "C:/Windows/Fonts/arial.ttf",
        ]
    } else {
        &[
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    };

    for font in candidates {
        if Path::new(font).exists() {
            return Some((*font).replace('\\', "/"));
        }
    }
    None
}

fn path_to_string(path: &Path) -> CommandResult<String> {
    path.to_str()
        .map(|s| s.strip_prefix(r"\\?\").unwrap_or(s).to_string())
        .ok_or_else(|| app_error("INVALID_PATH", "文件路径包含无法处理的字符。"))
}

fn validate_input_file(path: &Path) -> CommandResult<()> {
    if !path.exists() {
        return Err(app_error("INPUT_NOT_FOUND", "找不到输入文件。"));
    }

    if !path.is_file() {
        return Err(app_error("INPUT_NOT_FILE", "输入路径不是文件。"));
    }

    Ok(())
}

fn json_number(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .or_else(|| value.and_then(Value::as_str).and_then(|text| text.parse().ok()))
}

fn parse_ratio(value: &str) -> Option<f64> {
    if let Some((numerator, denominator)) = value.split_once('/') {
        let numerator = numerator.parse::<f64>().ok()?;
        let denominator = denominator.parse::<f64>().ok()?;
        if denominator == 0.0 {
            return None;
        }
        return Some(numerator / denominator);
    }

    value.parse::<f64>().ok()
}

fn json_u32(value: Option<&Value>) -> Option<u32> {
    value
        .and_then(Value::as_u64)
        .or_else(|| value.and_then(Value::as_str).and_then(|text| text.parse().ok()))
        .and_then(|v| u32::try_from(v).ok())
}

fn is_image_or_animated_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "bmp" | "webp" | "gif" | "apng" | "avif" | "tif" | "tiff"
            )
        })
        .unwrap_or(false)
}

fn is_image_or_animated_format(format_name: &str) -> bool {
    format_name.split(',').any(|token| {
        let t = token.trim().to_ascii_lowercase();
        matches!(t.as_str(), "gif" | "webp_anim" | "apng" | "image2") || t.ends_with("_pipe")
    })
}

fn probe_video_packets(ffprobe_bin: &Path, path: &str, video_ordinal: usize) -> Option<(u32, f64)> {
    let stream_spec = format!("v:{video_ordinal}");
    let output = new_hidden_command(ffprobe_bin)
        .args([
            "-v",
            "error",
            "-select_streams",
            &stream_spec,
            "-show_entries",
            "packet=pts_time,duration_time",
            "-of",
            "csv=p=0",
            path,
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut count: u32 = 0;
    let mut max_end = 0.0_f64;
    let mut sum_dur = 0.0_f64;
    for raw in stdout.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        count = count.saturating_add(1);
        let mut parts = line.split(',');
        let pts = parts
            .next()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v >= 0.0);
        let dur = parts
            .next()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v > 0.0);
        if let Some(d) = dur {
            sum_dur += d;
        }
        if let Some(p) = pts {
            let end = p + dur.unwrap_or(0.0);
            if end > max_end {
                max_end = end;
            }
        }
    }
    if count == 0 {
        return None;
    }
    let duration = if max_end > 0.0 { max_end } else { sum_dur };
    Some((count, duration))
}

/// Hydrates source dimensions, kind and video stream ordinal on a `RenderPlan`
/// from `probe_media`. Shared by export, frame extraction and frame preview.
pub(crate) fn fill_media_metadata(plan: &mut RenderPlan, media: &MediaInfo) {
    if plan.source_width.is_none() {
        plan.source_width = Some(media.width);
    }
    if plan.source_height.is_none() {
        plan.source_height = Some(media.height);
    }
    plan.source_kind = media.source_kind;
    plan.video_stream_ordinal = media.video_stream_ordinal;
}

/// Reads a media file's primary video stream with ffprobe, supporting videos,
/// still images and animated images (GIF, WebP, APNG, AVIF).
fn probe_video(path: &Path) -> CommandResult<MediaInfo> {
    validate_input_file(path)?;
    let path_string = path_to_string(path)?;
    let ffprobe_bin = resolve_binary("ffprobe");
    let output = new_hidden_command(&ffprobe_bin)
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration,nb_frames:format=format_name,duration",
            "-of",
            "json",
            &path_string,
        ])
        .output()
        .map_err(|error| {
            app_error(
                "FFPROBE_UNAVAILABLE",
                format!(
                    "无法启动 ffprobe（{}）：{}。请确保已下载 sidecar 或设置 FFPROBE_BINARY。",
                    ffprobe_bin.display(),
                    error
                ),
            )
        })?;

    if !output.status.success() {
        return Err(app_error(
            "MEDIA_PROBE_FAILED",
            "ffprobe 无法读取这个文件，可能是格式不支持或文件已损坏。",
        ));
    }

    let document: Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| app_error("MEDIA_PROBE_INVALID", "ffprobe 返回了无法解析的媒体信息。"))?;
    let streams = document
        .get("streams")
        .and_then(Value::as_array)
        .ok_or_else(|| app_error("NO_VIDEO_STREAM", "输入文件没有可用的画面流。"))?;

    let video_streams: Vec<(usize, &Value)> = streams
        .iter()
        .filter(|s| s.get("codec_type").and_then(Value::as_str) == Some("video"))
        .enumerate()
        .collect();
    if video_streams.is_empty() {
        return Err(app_error("NO_VIDEO_STREAM", "输入文件没有可用的画面流。"));
    }

    // Animated AVIF stores a 1-frame still cover in stream 0 and the animation
    // track in stream 1; prefer the animated stream when stream 0 is a single still.
    let (picked_ord, stream) = {
        let first = video_streams[0];
        let first_frames = json_u32(first.1.get("nb_frames"));
        let first_dur = json_number(first.1.get("duration")).filter(|v| v.is_finite() && *v > 0.0);
        if video_streams.len() > 1 && (first_frames.unwrap_or(1) <= 1 || first_dur.is_none()) {
            video_streams
                .iter()
                .copied()
                .find(|(_, s)| {
                    json_u32(s.get("nb_frames")).unwrap_or(0) > 1
                        || json_number(s.get("duration")).is_some_and(|v| v.is_finite() && v > 0.0)
                })
                .unwrap_or(first)
        } else {
            first
        }
    };

    let has_audio = streams
        .iter()
        .any(|s| s.get("codec_type").and_then(Value::as_str) == Some("audio"));

    let width = stream
        .get("width")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .ok_or_else(|| app_error("MEDIA_PROBE_INVALID", "无法读取画面宽度。"))?;
    let height = stream
        .get("height")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .ok_or_else(|| app_error("MEDIA_PROBE_INVALID", "无法读取画面高度。"))?;
    let mut fps = stream
        .get("avg_frame_rate")
        .and_then(Value::as_str)
        .and_then(parse_ratio)
        .filter(|value| value.is_finite() && *value > 0.0)
        .or_else(|| {
            stream
                .get("r_frame_rate")
                .and_then(Value::as_str)
                .and_then(parse_ratio)
                .filter(|value| value.is_finite() && *value > 0.0)
        })
        .unwrap_or(0.0);
    let mut duration_secs = json_number(stream.get("duration"))
        .or_else(|| {
            document
                .get("format")
                .and_then(|format| json_number(format.get("duration")))
        })
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or(0.0);
    let format = document
        .get("format")
        .and_then(|format| format.get("format_name"))
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("media")
        .to_string();

    let is_image_candidate = is_image_or_animated_extension(path) || is_image_or_animated_format(&format);
    let mut frame_count = json_u32(stream.get("nb_frames")).filter(|&n| n > 0);
    let mut source_kind = SourceKind::Video;

    if is_image_candidate {
        let mut packet_duration = 0.0_f64;
        if frame_count.is_none() || duration_secs <= 0.0 {
            if let Some((pkt_count, pkt_dur)) = probe_video_packets(&ffprobe_bin, &path_string, picked_ord) {
                if frame_count.is_none() {
                    frame_count = Some(pkt_count);
                }
                packet_duration = pkt_dur;
            }
        }
        let frames = frame_count.unwrap_or(1);
        if frames <= 1 {
            source_kind = SourceKind::StillImage;
            frame_count = Some(1);
            duration_secs = 1.0;
            fps = 0.0;
        } else {
            source_kind = SourceKind::AnimatedImage;
            frame_count = Some(frames);
            if duration_secs <= 0.0 {
                if packet_duration > 0.0 {
                    duration_secs = packet_duration;
                } else if fps > 0.0 {
                    duration_secs = f64::from(frames) / fps;
                } else {
                    duration_secs = (f64::from(frames) / 10.0).max(0.1);
                }
            }
            if fps <= 0.0 && duration_secs > 0.0 {
                fps = f64::from(frames) / duration_secs;
            }
        }
    }

    Ok(MediaInfo {
        path: path_string,
        file_name,
        format,
        duration_secs,
        width,
        height,
        fps,
        has_audio,
        media_kind: source_kind.as_media_kind().to_string(),
        frame_count,
        source_kind,
        video_stream_ordinal: (picked_ord > 0).then_some(picked_ord),
    })
}

/// `probe_video` of a source media file (video, animated image or still image).
fn probe_media(path: &Path) -> CommandResult<MediaInfo> {
    let media = probe_video(path)?;
    if media.duration_secs > 0.0 {
        Ok(media)
    } else {
        Err(app_error("MEDIA_PROBE_INVALID", "无法读取文件时长。"))
    }
}

fn check_has_audio_stream(ffprobe_bin: &Path, path: &str) -> bool {
    let output = new_hidden_command(ffprobe_bin)
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "json",
            path,
        ])
        .output();
    if let Ok(out) = output {
        if let Ok(val) = serde_json::from_slice::<Value>(&out.stdout) {
            if let Some(arr) = val.get("streams").and_then(|s| s.as_array()) {
                return !arr.is_empty();
            }
        }
    }
    false
}

fn check_file_has_audio(path: &Path) -> bool {
    let ffprobe_bin = resolve_binary("ffprobe");
    if let Ok(path_str) = path_to_string(path) {
        check_has_audio_stream(&ffprobe_bin, &path_str)
    } else {
        false
    }
}

fn input_has_audio(plan: &RenderPlan) -> bool {
    if let Some(ha) = plan.has_audio {
        return ha;
    }
    let p = Path::new(&plan.input_path);
    if p.exists() {
        check_file_has_audio(p)
    } else {
        true
    }
}

#[tauri::command]
fn media_probe(path: String) -> CommandResult<MediaInfo> {
    probe_media(Path::new(&path))
}

fn is_hex_color(value: &str) -> bool {
    (value.len() == 7 || value.len() == 9)
        && value.starts_with('#')
        && value[1..].chars().all(|character| character.is_ascii_hexdigit())
}

/// Range checks shared by the global adjustments and per-frame overrides.
fn validate_image_adjustments(adj: &ImageAdjustments) -> CommandResult<()> {
    if let Some(b) = adj.brightness {
        if !(-100..=100).contains(&b) {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "亮度调节范围必须在 -100 到 100 之间。"));
        }
    }
    if let Some(c) = adj.contrast {
        if !(-100..=100).contains(&c) {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "对比度调节范围必须在 -100 到 100 之间。"));
        }
    }
    if let Some(s) = adj.saturation {
        if !(-100..=100).contains(&s) {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "饱和度调节范围必须在 -100 到 100 之间。"));
        }
    }
    if let Some(sh) = adj.sharpen {
        if sh > 100 {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "锐化强度必须在 0 到 100 之间。"));
        }
    }
    if let Some(bl) = adj.blur {
        if bl > 100 {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "模糊强度必须在 0 到 100 之间。"));
        }
    }
    if let Some(h) = adj.hue {
        if !(-180..=180).contains(&h) {
            return Err(app_error("INVALID_IMAGE_ADJUSTMENTS", "色相偏移必须在 -180° 到 180° 之间。"));
        }
    }
    Ok(())
}

/// Maximum number of visible text layers per export (frontend uses the same limit).
const MAX_TEXT_LAYERS: usize = 16;

/// Full validation before an export.
fn validate_render_plan(plan: &RenderPlan, media: &MediaInfo) -> CommandResult<()> {
    validate_plan(plan, media, true)
}

/// Validation before a single-frame preview: like an export, but the output
/// path is never written, so it is not checked.
fn validate_preview_plan(plan: &RenderPlan, media: &MediaInfo) -> CommandResult<()> {
    validate_plan(plan, media, false)
}

/// The settings that decide which frames the base chain produces (time range,
/// output width, fps, crop); this is all frame extraction needs.
fn validate_frame_source(plan: &RenderPlan, media: &MediaInfo) -> CommandResult<()> {
    if !plan.start_secs.is_finite()
        || !plan.end_secs.is_finite()
        || plan.start_secs < 0.0
        || plan.end_secs <= plan.start_secs
        || plan.end_secs > media.duration_secs + 0.05
    {
        return Err(app_error(
            "INVALID_TIME_RANGE",
            format!("时间范围必须在 0 到 {:.2} 秒之间。", media.duration_secs),
        ));
    }

    if !(32..=1920).contains(&plan.output_width) {
        return Err(app_error("INVALID_OUTPUT_WIDTH", "输出宽度必须在 32 到 1920 之间。"));
    }

    if !(1..=60).contains(&plan.fps) {
        return Err(app_error("INVALID_FPS", "FPS 必须在 1 到 60 之间。"));
    }

    if let Some(crop) = &plan.crop {
        if crop.width == 0
            || crop.height == 0
            || crop.x >= media.width
            || crop.y >= media.height
            || crop.x.saturating_add(crop.width) > media.width
            || crop.y.saturating_add(crop.height) > media.height
        {
            return Err(app_error("INVALID_CROP", "裁切区域必须完整落在原视频画面内。"));
        }
    }
    Ok(())
}

fn validate_plan(plan: &RenderPlan, media: &MediaInfo, check_output: bool) -> CommandResult<()> {
    validate_frame_source(plan, media)?;

    if let Some(level) = plan.quality_level {
        if !(10..=100).contains(&level) {
            return Err(app_error("INVALID_QUALITY", "压缩画质必须在 10 到 100 之间。"));
        }
    }

    let active_layers = plan.active_text_layers();
    if active_layers.len() > MAX_TEXT_LAYERS {
        return Err(app_error(
            "INVALID_TEXT_LAYERS",
            format!("文字图层最多支持 {} 个。", MAX_TEXT_LAYERS),
        ));
    }
    for text in &active_layers {
        if text.text.trim().is_empty() {
            return Err(app_error("INVALID_TEXT", "文字叠加内容不能为空。"));
        }
        if text.text.chars().any(char::is_control) {
            return Err(app_error("INVALID_TEXT", "文字叠加不能包含控制字符。"));
        }
        if !(8..=512).contains(&text.size) || !is_hex_color(&text.color) {
            return Err(app_error("INVALID_TEXT_STYLE", "文字字号或颜色格式无效。"));
        }
        if let Some(stroke_c) = &text.stroke_color {
            if !is_hex_color(stroke_c) {
                return Err(app_error("INVALID_TEXT_STYLE", "文字描边颜色格式无效。"));
            }
        }
        if let Some(box_c) = &text.box_color {
            if !is_hex_color(box_c) {
                return Err(app_error("INVALID_TEXT_STYLE", "文字底框颜色格式无效。"));
            }
        }
        if let Some(rot) = text.rotation {
            if !(-360..=360).contains(&rot) {
                return Err(app_error("INVALID_TEXT_STYLE", "文字旋转角度必须在 -360° 到 360° 之间。"));
            }
        }
        if let Some(arc) = text.arc_radius {
            if !(-100..=100).contains(&arc) {
                return Err(app_error("INVALID_TEXT_STYLE", "文字弧度必须在 -100 到 100 之间。"));
            }
        }
        if let Some(shadow_off) = text.shadow_offset {
            if shadow_off > 100 {
                return Err(app_error("INVALID_TEXT_STYLE", "文字阴影偏移不能超过 100。"));
            }
        }
        if let Some(shadow_c) = &text.shadow_color {
            if !is_hex_color(shadow_c) {
                return Err(app_error("INVALID_TEXT_STYLE", "文字阴影颜色格式无效。"));
            }
        }
    }

    if let Some(image) = &plan.image_overlay {
        let image_path = Path::new(&image.path);
        validate_input_file(image_path)?;
        if image_path
            .extension()
            .and_then(|extension| extension.to_str())
            .map(|extension| extension.to_ascii_lowercase() != "png")
            .unwrap_or(true)
        {
            return Err(app_error("INVALID_IMAGE", "图案叠加目前只支持 PNG 文件。"));
        }
        if image.width == 0 || image.width > 3840 {
            return Err(app_error("INVALID_IMAGE_SIZE", "图案宽度必须在 1 到 3840 之间。"));
        }
    }

    if let Some(adj) = &plan.image_adjustments {
        validate_image_adjustments(adj)?;
    }

    if let Some(bgm) = &plan.bgm_overlay {
        if !bgm.path.trim().is_empty() {
            let bgm_path = Path::new(&bgm.path);
            validate_input_file(bgm_path)?;
            if let Some(vol) = bgm.volume {
                if !vol.is_finite() || !(0.0..=10.0).contains(&vol) {
                    return Err(app_error("INVALID_BGM_VOLUME", "背景音乐音量必须在 0 到 1000% 之间。"));
                }
            }
            if let Some(orig_vol) = bgm.orig_volume {
                if !orig_vol.is_finite() || !(0.0..=10.0).contains(&orig_vol) {
                    return Err(app_error("INVALID_ORIG_VOLUME", "原声音量必须在 0 到 1000% 之间。"));
                }
            }
        }
    }

    if check_output {
        validate_output_target(plan)?;
    }

    // Per-frame edits (signature, indices, holds, text frame ranges).
    frame_edits::validate_plan_frame_edits(plan, &active_layers)?;

    Ok(())
}

fn validate_output_target(plan: &RenderPlan) -> CommandResult<()> {
    let output_path = Path::new(&plan.output_path);
    let ext = output_path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase());
    match ext.as_deref() {
        Some("gif") | Some("webp") | Some("avif") | Some("mp4") => {}
        _ => {
            return Err(app_error(
                "INVALID_OUTPUT",
                "输出文件必须使用 .gif、.webp、.avif 或 .mp4 扩展名。",
            ));
        }
    }
    if let Some(fmt) = &plan.format {
        let fmt_lower = fmt.to_ascii_lowercase();
        if (fmt_lower == "webp" && ext.as_deref() != Some("webp"))
            || (fmt_lower == "gif" && ext.as_deref() != Some("gif"))
            || (fmt_lower == "avif" && ext.as_deref() != Some("avif"))
            || (fmt_lower == "mp4" && ext.as_deref() != Some("mp4"))
        {
            return Err(app_error(
                "INVALID_OUTPUT_FORMAT",
                "输出格式设置与文件扩展名不一致。",
            ));
        }
    }
    let parent = output_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.exists() || !parent.is_dir() {
        return Err(app_error("OUTPUT_DIRECTORY_INVALID", "输出目录不存在或不可用。"));
    }
    Ok(())
}

fn parse_numbered_stem(stem: &str) -> Option<(String, usize)> {
    if !stem.ends_with(')') {
        return None;
    }
    let open_paren = stem.rfind(" (")?;
    let inner_num_str = &stem[open_paren + 2..stem.len() - 1];
    let num = inner_num_str.parse::<usize>().ok()?;
    if num == 0 {
        return None;
    }
    let base_stem = stem[..open_paren].to_string();
    Some((base_stem, num + 1))
}

pub fn resolve_unique_output_path(target: &Path) -> PathBuf {
    if !target.exists() {
        return target.to_path_buf();
    }

    let parent = target.parent().unwrap_or_else(|| Path::new(""));
    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("");
    let stem = target.file_stem().and_then(|s| s.to_str()).unwrap_or("output");

    let (base_stem, start_num) = if let Some(caps) = parse_numbered_stem(stem) {
        caps
    } else {
        (stem.to_string(), 1)
    };

    let mut counter = start_num;
    while counter < 10000 {
        let new_file_name = if ext.is_empty() {
            format!("{} ({})", base_stem, counter)
        } else {
            format!("{} ({}).{}", base_stem, counter, ext)
        };

        let candidate = if parent.as_os_str().is_empty() {
            PathBuf::from(new_file_name)
        } else {
            parent.join(new_file_name)
        };

        if !candidate.exists() {
            return candidate;
        }

        counter += 1;
    }

    target.to_path_buf()
}

fn format_secs(value: f64) -> String {
    format!("{value:.3}")
}

/// Escapes a drawtext option value (text or font path) for use inside single
/// quotes in a filter graph (`text='…'`). Two FFmpeg parsers see the value:
/// the graph parser keeps quoted characters verbatim (so `,` `;` `[` `]` need
/// nothing), then the option parser unescapes it again. Therefore `\`, `'`
/// and `:` are option-escaped (`\\`, `\'`, `\:`), every `'` additionally
/// closes and reopens the graph-level quote (`'` → `\'\''`), and leading or
/// trailing spaces are escaped so the option parser does not trim them.
/// Always used together with `expansion=none`, so drawtext itself does not
/// interpret `%` or `\`.
fn escape_drawtext(value: &str) -> String {
    let leading_spaces_end = value.len() - value.trim_start_matches(' ').len();
    let trailing_spaces_start = value.trim_end_matches(' ').len();
    let mut out = String::with_capacity(value.len() + 16);
    for (index, character) in value.char_indices() {
        match character {
            '\\' => out.push_str("\\\\"),
            '\'' => out.push_str("\\'\\''"),
            ':' => out.push_str("\\:"),
            '\r' => {}
            ' ' if index < leading_spaces_end || index >= trailing_spaces_start => out.push_str("\\ "),
            other => out.push(other),
        }
    }
    out
}

fn color_for_filter(value: &str) -> String {
    if let Some(hex) = value.strip_prefix('#') {
        format!("0x{}", hex)
    } else {
        value.to_string()
    }
}

/// Role of the plan's `video_filter` key in the graph (design §4.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum VideoPreset {
    None,
    /// Colour preset applied to every frame right after `fps`.
    Color(&'static str),
    /// `setpts=0.5*PTS` before `fps`: samples every other source frame. After
    /// `fps` it produced fractional PTS and the CLI dropped frames (B1).
    Fast2x,
    /// `setpts=2.0*PTS` after `fps`: every frame lasts 2/F. After the overlays,
    /// `fps=F/2` (or the timing chain's `fps=F/2`) sets the matching frame rate.
    Slow05x,
    /// `reverse` after overlays and timing edits, so frame indices stay in
    /// source order.
    Reverse,
}

fn video_preset(key: Option<&str>) -> VideoPreset {
    let Some(key) = key.map(|value| value.trim().to_ascii_lowercase()) else {
        return VideoPreset::None;
    };
    match key.as_str() {
        "fast2x" => VideoPreset::Fast2x,
        "slow05x" => VideoPreset::Slow05x,
        "reverse" => VideoPreset::Reverse,
        // grayscale / contrast / vintage / invert share the per-frame effect filters.
        other => frame_edits::effect_filter(other).map_or(VideoPreset::None, VideoPreset::Color),
    }
}

/// Filters for one set of image adjustments, in graph order
/// (eq, hue, unsharp, gblur, vignette). Neutral values produce no filter.
fn image_adjustment_parts(adj: &ImageAdjustments) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();

    let brightness = adj.brightness.unwrap_or(0);
    let contrast = adj.contrast.unwrap_or(0);
    let saturation = adj.saturation.unwrap_or(0);
    if brightness != 0 || contrast != 0 || saturation != 0 {
        let mut eq_params: Vec<String> = Vec::new();
        if brightness != 0 {
            let b_val = (brightness as f64 * 0.005).clamp(-0.50, 0.50);
            eq_params.push(format!("brightness={:.3}", b_val));
        }
        if contrast != 0 {
            let c_val = (1.0 + contrast as f64 * 0.01).clamp(0.0, 2.0);
            eq_params.push(format!("contrast={:.2}", c_val));
        }
        if saturation != 0 {
            let s_val = if saturation >= 0 {
                (1.0 + saturation as f64 * 0.015).clamp(1.0, 2.5)
            } else {
                (1.0 + saturation as f64 * 0.01).clamp(0.0, 1.0)
            };
            eq_params.push(format!("saturation={:.2}", s_val));
        }
        parts.push(format!("eq={}", eq_params.join(":")));
    }

    let hue = adj.hue.unwrap_or(0);
    if hue != 0 {
        parts.push(format!("hue=h={}", hue.clamp(-180, 180)));
    }

    let sharpen = adj.sharpen.unwrap_or(0);
    if sharpen > 0 {
        let amount = ((sharpen.min(100) as f64 / 100.0) * 2.50).clamp(0.03, 2.50);
        parts.push(format!("unsharp=5:5:{:.2}:5:5:0.0", amount));
    }

    let blur = adj.blur.unwrap_or(0);
    if blur > 0 {
        let sigma = ((blur.min(100) as f64 / 100.0) * 8.00).clamp(0.08, 8.00);
        parts.push(format!("gblur=sigma={:.2}", sigma));
    }

    if adj.vignette.unwrap_or(false) {
        parts.push("vignette=PI/4".to_string());
    }

    parts
}

/// All adjustment filters as one comma-joined chain, or `None` when neutral.
#[cfg(test)]
fn build_image_adjustments_filter(adj: &ImageAdjustments) -> Option<String> {
    let parts = image_adjustment_parts(adj);
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(","))
    }
}

fn scale_text_overlay(text: &TextOverlay, crop_x: u32, crop_y: u32, scale_factor: f64) -> TextOverlay {
    if (scale_factor - 1.0).abs() < 1e-6 && crop_x == 0 && crop_y == 0 {
        return text.clone();
    }
    let rel_x = (text.x as f64 - crop_x as f64) * scale_factor;
    let rel_y = (text.y as f64 - crop_y as f64) * scale_factor;
    let scaled_x = rel_x.round().max(0.0) as u32;
    let scaled_y = rel_y.round().max(0.0) as u32;
    let scaled_size = ((text.size as f64) * scale_factor).round().clamp(8.0, 512.0) as u32;
    let scaled_stroke = text.stroke_width.map(|sw| {
        if sw == 0 {
            0
        } else {
            ((sw as f64) * scale_factor).round().clamp(1.0, 32.0) as u32
        }
    });
    let scaled_shadow = text.shadow_offset.map(|so| {
        if so == 0 {
            0
        } else {
            ((so as f64) * scale_factor).round().clamp(1.0, 64.0) as u32
        }
    });
    TextOverlay {
        x: scaled_x,
        y: scaled_y,
        size: scaled_size,
        stroke_width: scaled_stroke,
        shadow_offset: scaled_shadow,
        ..text.clone()
    }
}

fn scale_image_overlay(image: &ImageOverlay, crop_x: u32, crop_y: u32, scale_factor: f64) -> ImageOverlay {
    if (scale_factor - 1.0).abs() < 1e-6 && crop_x == 0 && crop_y == 0 {
        return image.clone();
    }
    let rel_x = (image.x as f64 - crop_x as f64) * scale_factor;
    let rel_y = (image.y as f64 - crop_y as f64) * scale_factor;
    let scaled_x = rel_x.round().max(0.0) as u32;
    let scaled_y = rel_y.round().max(0.0) as u32;
    let scaled_width = ((image.width as f64) * scale_factor).round().clamp(8.0, 1920.0) as u32;
    ImageOverlay {
        path: image.path.clone(),
        x: scaled_x,
        y: scaled_y,
        width: scaled_width,
    }
}

/// Shared prefix of every graph fed from the plan's video stream:
/// - Video: `crop?,scale,[setpts=0.5*PTS,]fps=F[,colour preset][,setpts=2.0*PTS]`
/// - Animated image: `trim=start=S:end=E,setpts=PTS-STARTPTS,` followed by the same chain
/// - Still image: `trim=end_frame=1,crop?,scale,settb=1/F,setpts=0[,colour preset]`
/// Frame extraction uses the same chain, so extracted file `n` is the frame
/// every timeline filter after it sees as `n`.
fn base_chain(plan: &RenderPlan) -> String {
    let mut chain = String::new();
    match plan.source_kind {
        SourceKind::StillImage => {
            chain.push_str("trim=end_frame=1,");
        }
        SourceKind::AnimatedImage => {
            chain.push_str(&format!(
                "trim=start={}:end={},setpts=PTS-STARTPTS,",
                format_secs(plan.start_secs),
                format_secs(plan.end_secs),
            ));
        }
        SourceKind::Video => {}
    }
    if let Some(crop) = &plan.crop {
        chain.push_str(&format!("crop={}:{}:{}:{},", crop.width, crop.height, crop.x, crop.y));
    }
    let scale_h = if plan.is_mp4() || plan.is_avif() { -2 } else { -1 };
    chain.push_str(&format!("scale={}:{}:flags=lanczos", plan.output_width, scale_h));
    let preset = video_preset(plan.video_filter.as_deref());
    if plan.source_kind == SourceKind::StillImage {
        chain.push_str(&format!(",settb=1/{},setpts=0", plan.fps));
        if let VideoPreset::Color(filter) = preset {
            chain.push(',');
            chain.push_str(filter);
        }
        return chain;
    }
    if preset == VideoPreset::Fast2x {
        chain.push_str(",setpts=0.5*PTS");
    }
    chain.push_str(&format!(",fps={}", plan.fps));
    match preset {
        VideoPreset::Color(filter) => {
            chain.push(',');
            chain.push_str(filter);
        }
        VideoPreset::Slow05x => chain.push_str(",setpts=2.0*PTS"),
        VideoPreset::None | VideoPreset::Fast2x | VideoPreset::Reverse => {}
    }
    chain
}

/// Colour stage between the base chain and the text (design §4.5), appended
/// to the base chain. Without per-frame adjustments or effects it is the
/// global adjustment chain (`,eq=…,vignette=…`). Otherwise the edited frames
/// are rendered on a side branch and swapped in:
///
/// `,split[pf_main][pf_side];[pf_main]<global>[pf_global];`
/// `[pf_side]scale,<global on effect-only frames>,<override groups>,<effects>,scale[pf_edit];`
/// `[pf_global][pf_edit]interleave,select='eq(mod(n,2),<edited(floor(n/2))>)',settb=1/F,setpts=N*M,fps=F/M`
///
/// The main path is exactly the chain without frame edits, and split,
/// interleave and select take any pixel format, while the two `scale`s let the
/// side filters use their own formats (colorchannelmixer only takes RGB; eq,
/// hue and unsharp only YUV). So no per-frame filter changes how FFmpeg
/// converts the other frames (inline, one RGB-only filter turned a whole MP4
/// into yuv420p→rgb24→yuv420p). interleave emits each main frame right before
/// its side copy (same timestamp, lower input first) and `select` keeps the
/// side copy of edited frames and the main frame otherwise. interleave
/// re-times in microseconds, drops the frame rate and ends the stream at the
/// last frame's timestamp (so `fps` alone would drop that frame), so `settb`
/// and `setpts=N*M` rebuild the timestamps and the end (M = 2 for slow05x,
/// whose frames sit 2/F apart), then `fps=F/M` declares the rate again.
fn colour_stage(plan: &RenderPlan, edits: Option<&NormalizedFrameEdits>) -> String {
    let global = plan
        .image_adjustments
        .as_ref()
        .map(image_adjustment_parts)
        .unwrap_or_default();
    let inline = |parts: &[String]| parts.iter().map(|part| format!(",{part}")).collect::<String>();
    let Some(edits) = edits else {
        return inline(&global);
    };

    let mut side: Vec<String> = Vec::new();
    let mut edited: Vec<&[(u32, u32)]> = Vec::new();
    let effect_runs = frame_edits::union_runs(edits.effect_groups.iter().map(|group| group.runs.as_slice()));
    if !global.is_empty() {
        // Overridden frames replace the global adjustments; frames with only an
        // effect keep them under the effect.
        edited.push(&edits.override_runs);
        let effect_only = frame_edits::subtract_runs(&effect_runs, &edits.override_runs);
        if !effect_only.is_empty() {
            let enable = frame_edits::enable_expr(&effect_only);
            side.extend(global.iter().map(|part| frame_edits::with_enable(part, &enable)));
        }
    }
    for group in &edits.adjustment_groups {
        let parts = image_adjustment_parts(&group.adjustments);
        if parts.is_empty() {
            continue;
        }
        let enable = frame_edits::enable_expr(&group.runs);
        side.extend(parts.iter().map(|part| frame_edits::with_enable(part, &enable)));
        edited.push(&group.runs);
    }
    for group in &edits.effect_groups {
        side.push(frame_edits::with_enable(group.filter, &frame_edits::enable_expr(&group.runs)));
    }
    edited.push(&effect_runs);
    let edited = frame_edits::union_runs(edited);
    if edited.is_empty() {
        return inline(&global);
    }

    let mut stage = String::from(",split[pf_main][pf_side];");
    let main = if global.is_empty() {
        "[pf_main]"
    } else {
        stage.push_str(&format!("[pf_main]{}[pf_global];", global.join(",")));
        "[pf_global]"
    };
    let edit = if side.is_empty() {
        // Only neutral overrides: the edited frames just skip the global adjustments.
        "[pf_side]"
    } else {
        stage.push_str(&format!("[pf_side]scale,{},scale[pf_edit];", side.join(",")));
        "[pf_edit]"
    };
    let fps = plan.fps;
    let retime = match frame_edits::timing_multiplier(plan.video_filter.as_deref()) {
        1 => format!("settb=1/{fps},setpts=N,fps={fps}"),
        m => format!("settb=1/{fps},setpts=N*{m},fps={fps}/{m}"),
    };
    stage.push_str(&format!(
        "{main}{edit}interleave,select='eq(mod(n,2),{})',{retime}",
        frame_edits::runs_indicator("floor(n/2)", &edited)
    ));
    stage
}

/// Filters that run after every overlay: the skip/hold timing chain (it ends
/// with `fps=F/M`), or `fps=F/2` for slow05x without one, then `reverse` for
/// the reverse preset.
fn post_overlay_filters(plan: &RenderPlan, edits: Option<&NormalizedFrameEdits>) -> Vec<String> {
    let mut filters = Vec::new();
    let preset = video_preset(plan.video_filter.as_deref());
    match edits.and_then(|edits| {
        edits.timing_chain(plan.fps, frame_edits::timing_multiplier(plan.video_filter.as_deref()))
    }) {
        Some(chain) => filters.push(chain),
        // `setpts=2.0*PTS` keeps the stream's frame rate at F: the AVIF encoder
        // then writes 1/F per frame (normal speed) and the other formats give
        // the last frame only 1/F. `fps=F/2` declares the real rate.
        None if preset == VideoPreset::Slow05x => filters.push(format!("fps={}/2", plan.fps)),
        None => {}
    }
    if preset == VideoPreset::Reverse {
        filters.push("reverse".to_string());
    }
    filters
}

/// Placement of a drawtext layer.
#[derive(Debug, Clone, Copy)]
enum DtAnchor {
    /// Top-left corner at output pixel coordinates (drawn on the main stream).
    At(u32, u32),
    /// Centered inside a transparent pad (advanced text).
    Centered,
}

/// `drawtext=…` (no leading comma, no labels) drawing `content` with the style
/// of `style`. `enable` must only be used for `DtAnchor::At`: inside a pad the
/// frame counter is the pad's own, so pads carry `enable` on their overlay.
fn drawtext_filter(
    style: &TextOverlay,
    content: &str,
    fontfile: Option<&str>,
    anchor: DtAnchor,
    enable: Option<&str>,
) -> String {
    let mut parts = Vec::new();
    if let Some(fontfile) = fontfile {
        parts.push(format!("fontfile='{}'", escape_drawtext(fontfile)));
    }
    // Literal text: no %{…} expansion, no backslash processing by drawtext.
    parts.push("expansion=none".to_string());
    parts.push(format!("text='{}'", escape_drawtext(content)));
    parts.push(format!("fontcolor={}", color_for_filter(&style.color)));
    parts.push(format!("fontsize={}", style.size));
    match anchor {
        DtAnchor::At(x, y) => {
            parts.push(format!("x={}", x));
            parts.push(format!("y={}", y));
        }
        DtAnchor::Centered => {
            parts.push("x=(w-text_w)/2".to_string());
            parts.push("y=(h-text_h)/2".to_string());
        }
    }

    let stroke_w = style.stroke_width.unwrap_or(0);
    if stroke_w > 0 {
        let stroke_c = style.stroke_color.as_deref().unwrap_or("#000000");
        parts.push(format!("borderw={}", stroke_w));
        parts.push(format!("bordercolor={}", color_for_filter(stroke_c)));
    }

    if style.use_box.unwrap_or(false) {
        let box_c = style.box_color.as_deref().unwrap_or("#000000");
        let box_op = style.box_opacity.unwrap_or(0.60);
        parts.push(format!(
            "box=1:boxcolor={}@{:.2}:boxborderw=8",
            color_for_filter(box_c),
            box_op
        ));
    } else {
        parts.push("box=0".to_string());
    }

    if let Some(offset) = style.shadow_offset {
        if offset > 0 {
            let shadow_c = style.shadow_color.as_deref().unwrap_or("#000000");
            parts.push(format!(
                "shadowx={}:shadowy={}:shadowcolor={}",
                offset,
                offset,
                color_for_filter(shadow_c)
            ));
        }
    }

    if let Some(enable) = enable {
        parts.push(format!("enable={}", enable));
    }

    format!("drawtext={}", parts.join(":"))
}

/// Rough rendered width of a text layer in output pixels.
fn estimate_text_width(text: &TextOverlay) -> u32 {
    (text.text.chars().map(|c| if c.is_ascii() { 0.6 } else { 1.0 }).sum::<f64>() * text.size as f64).round() as u32
}

/// Seconds a text pad lasts beyond the clip (see `build_filter_graph_for`).
const TEXT_PAD_SLACK_SECS: f64 = 60.0;

/// Transparent pad source with centered text, optional shear and rotation.
/// `rotation` is the already formatted angle in degrees.
fn text_pad_chain(
    style: &TextOverlay,
    content: &str,
    fontfile: Option<&str>,
    pad_w: u32,
    pad_h: u32,
    duration: f64,
    rotation: Option<String>,
) -> String {
    let mut chain = format!(
        "color=c=black@0.0:s={}x{}:d={:.2},format=rgba,{}",
        pad_w,
        pad_h,
        duration,
        drawtext_filter(style, content, fontfile, DtAnchor::Centered, None)
    );
    if style.is_italic.unwrap_or(false) {
        chain.push_str(",shear=shx=-0.22:c=none");
    }
    if let Some(angle) = rotation {
        chain.push_str(&format!(
            ",rotate={}*PI/180:c=none:ow=rotw({}*PI/180):oh=roth({}*PI/180)",
            angle, angle, angle
        ));
    }
    chain
}

/// Overlays a text pad centered at (`cx`, `cy`) on `main`. With
/// `eof_action=pass` the output follows the main stream frame by frame (the
/// pad never adds frames), so the pad must last longer than the clip.
fn pad_overlay(main: &str, pad: &str, cx: f64, cy: f64, enable: Option<&str>, output: &str) -> String {
    let mut filter = format!("{}{}overlay={:.0}-w/2:{:.0}-h/2:eof_action=pass", main, pad, cx, cy);
    if let Some(enable) = enable {
        filter.push_str(&format!(":enable={}", enable));
    }
    filter.push_str(output);
    filter
}

fn lerp_quality_u32(level: u32, at_10: f64, at_100: f64) -> u32 {
    let clamped = level.clamp(10, 100);
    let t = f64::from(clamped - 10) / 90.0;
    (at_10 + (at_100 - at_10) * t).round().max(0.0) as u32
}

fn gif_dither(quality: Option<&str>) -> &'static str {
    match quality {
        Some("low") => "bayer:bayer_scale=3",
        Some("high") => "sierra2_4a",
        Some("none") => "none",
        _ => "sierra2_4a",
    }
}

/// GIF palette tail, to be appended to the label of the composed stream.
/// `palettegen=stats_mode=diff` never counts the colours of the last frame it
/// receives, so the palette branch gets one extra black frame (B4).
fn gif_palette_tail(plan: &RenderPlan) -> String {
    let (palettegen, dither) = match plan.quality_level {
        Some(level) => {
            let max_colors = lerp_quality_u32(level, 32.0, 256.0).clamp(32, 256);
            let dither = if level <= 35 {
                "bayer:bayer_scale=2"
            } else if level <= 65 {
                "bayer:bayer_scale=3"
            } else {
                "sierra2_4a"
            };
            let gen = if max_colors < 256 {
                format!("palettegen=max_colors={max_colors}:stats_mode=diff")
            } else {
                "palettegen=stats_mode=diff".to_string()
            };
            (gen, dither)
        }
        None => {
            let gen = if plan.quality.as_deref() == Some("low") {
                "palettegen=max_colors=128:stats_mode=diff".to_string()
            } else {
                "palettegen=stats_mode=diff".to_string()
            };
            (gen, gif_dither(plan.quality.as_deref()))
        }
    };
    format!(
        "split[gif][palette];[palette]tpad=stop=1:stop_mode=add:color=black,{palettegen}[p];[gif][p]paletteuse=dither={dither}[vout]"
    )
}

fn build_filter_graph(plan: &RenderPlan) -> String {
    build_filter_graph_with_font(plan, detect_system_font().as_deref())
}

/// What a filter graph is built for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GraphTarget {
    /// The full export graph (timing chain, reverse and format tail included).
    Export,
    /// Single-frame preview of source-order frame `n`: everything up to the
    /// sticker overlay, then `select='eq(n,K)'` (no timing, reverse or format tail).
    Preview(u32),
}

/// Tail of a preview graph: keeps only source-order frame `frame`.
fn preview_select(frame: u32) -> String {
    format!("select='eq(n,{})'[vout]", frame)
}

/// Graph for a single-frame preview of `frame` (see `GraphTarget::Preview`).
fn build_preview_graph(plan: &RenderPlan, frame: u32) -> String {
    build_filter_graph_for(plan, detect_system_font().as_deref(), GraphTarget::Preview(frame))
}

/// `build_filter_graph` with an explicit font so graph strings are deterministic in tests.
fn build_filter_graph_with_font(plan: &RenderPlan, fontfile: Option<&str>) -> String {
    build_filter_graph_for(plan, fontfile, GraphTarget::Export)
}

fn build_filter_graph_for(plan: &RenderPlan, fontfile: Option<&str>, target: GraphTarget) -> String {
    let crop_x = plan.crop.as_ref().map(|c| c.x).unwrap_or(0);
    let crop_y = plan.crop.as_ref().map(|c| c.y).unwrap_or(0);
    let base_width = plan
        .crop
        .as_ref()
        .map(|c| c.width)
        .or(plan.source_width)
        .unwrap_or(plan.output_width)
        .max(1);
    let scale_factor = (plan.output_width.max(1) as f64) / (base_width as f64);

    let active_layers: Vec<TextOverlay> = plan
        .active_text_layers()
        .into_iter()
        .map(|l| scale_text_overlay(l, crop_x, crop_y, scale_factor))
        .collect();
    let scaled_image_overlay = plan
        .image_overlay
        .as_ref()
        .map(|img| scale_image_overlay(img, crop_x, crop_y, scale_factor));
    let has_advanced = active_layers.iter().any(|l| l.has_advanced_transform());
    let edits = plan.frame_edits.as_ref().map(frame_edits::normalize_frame_edits);
    // Frame ranges only mean something relative to a frame set.
    let text_enable = |layer: &TextOverlay| {
        edits
            .as_ref()
            .and_then(|edits| frame_edits::range_enable(layer.frame_range.as_ref(), edits.frame_count))
    };
    let post_filters = match target {
        GraphTarget::Export => post_overlay_filters(plan, edits.as_ref()),
        GraphTarget::Preview(_) => Vec::new(),
    };

    let mut source = base_chain(plan);
    source.push_str(&colour_stage(plan, edits.as_ref()));

    if !has_advanced {
        for text in &active_layers {
            source.push(',');
            source.push_str(&drawtext_filter(
                text,
                &text.text,
                fontfile,
                DtAnchor::At(text.x, text.y),
                text_enable(text).as_deref(),
            ));
        }

        let mut graph = format!("{}{}", plan.video_input_label(), source);
        if let Some(image) = &scaled_image_overlay {
            graph.push_str(&format!(
                "[base];[1:v]scale={}:{}:flags=lanczos[sticker];[base][sticker]overlay={}:{}:eof_action=pass",
                image.width, -1, image.x, image.y
            ));
        }
        for filter in &post_filters {
            graph.push(',');
            graph.push_str(filter);
        }
        if let GraphTarget::Preview(frame) = target {
            graph.push(',');
            graph.push_str(&preview_select(frame));
        } else if plan.is_webp() {
            graph.push_str("[vout]");
        } else if plan.is_avif() || plan.is_mp4() {
            graph.push_str(",format=yuv420p[vout]");
        } else {
            let label = if scaled_image_overlay.is_some() { "[composed]" } else { "[base]" };
            graph.push_str(&format!("{};{}{}", label, label, gif_palette_tail(plan)));
        }
        graph
    } else {
        // Advanced text pipeline (rotation, shear, arc curvature)
        let mut graph_parts: Vec<String> = vec![format!("{}{}[v0]", plan.video_input_label(), source)];
        let mut current_stream = "[v0]".to_string();
        let base_duration = (plan.end_secs - plan.start_secs).max(0.1);
        let clip_duration = if plan
            .video_filter
            .as_deref()
            .map(|s| s.trim().eq_ignore_ascii_case("slow05x"))
            .unwrap_or(false)
        {
            base_duration * 2.0
        } else {
            base_duration
        };
        // A pad that ends before the main stream drops its text from the last
        // frames: the base chain can emit a frame at or after the clip duration
        // (the last source frame lasts past `end`) and `{:.2}` rounds down. The
        // slack covers the last source frame even at very low frame rates;
        // with eof_action=pass a longer pad adds no frames.
        let duration = clip_duration + TEXT_PAD_SLACK_SECS;

        for (layer_idx, text) in active_layers.iter().enumerate() {
            let layer_no = layer_idx + 1;
            let enable = text_enable(text);
            if !text.has_advanced_transform() {
                let next_stream = format!("[v_{}]", layer_no);
                graph_parts.push(format!(
                    "{}{}{}",
                    current_stream,
                    drawtext_filter(text, &text.text, fontfile, DtAnchor::At(text.x, text.y), enable.as_deref()),
                    next_stream
                ));
                current_stream = next_stream;
            } else if text.arc_radius.unwrap_or(0) == 0 || text.text.chars().count() <= 1 {
                // Rotated and/or sheared layer (an arc of a single character is just rotated)
                let est_w = estimate_text_width(text);
                let est_h = text.size;
                let pad_w = ((est_w * 2 + 120).max(200) + 1) & !1;
                let pad_h = ((est_h * 3 + 120).max(120) + 1) & !1;
                let rot = text.rotation.unwrap_or(0);
                let pad_chain = text_pad_chain(
                    text,
                    &text.text,
                    fontfile,
                    pad_w,
                    pad_h,
                    duration,
                    (rot != 0).then(|| rot.to_string()),
                );
                let pad_label = format!("[t_{}]", layer_no);
                let next_stream = format!("[v_{}]", layer_no);
                graph_parts.push(format!("{}{}", pad_chain, pad_label));
                let cx = text.x as f64 + est_w as f64 / 2.0;
                let cy = text.y as f64 + est_h as f64 / 2.0;
                graph_parts.push(pad_overlay(&current_stream, &pad_label, cx, cy, enable.as_deref(), &next_stream));
                current_stream = next_stream;
            } else {
                // Arc curvature layer: one rotated pad per visible character
                let arc = text.arc_radius.unwrap_or(0);
                let chars: Vec<char> = text.text.chars().collect();
                let n = chars.len();
                let est_w = estimate_text_width(text);
                let est_h = text.size;
                let cx_base = text.x as f64 + est_w as f64 / 2.0;
                let cy_base = text.y as f64 + est_h as f64 / 2.0;
                let char_pad_size = ((text.size * 2 + 40).max(64) + 1) & !1;
                let max_angle_span = 70.0 * (arc as f64 / 100.0);
                let arc_amplitude = (arc as f64 / 100.0) * 0.22 * est_w as f64;

                for (char_idx, &ch) in chars.iter().enumerate() {
                    if ch.is_whitespace() {
                        continue;
                    }
                    let t_k = (char_idx as f64 - (n - 1) as f64 / 2.0) / ((n - 1) as f64 / 2.0);
                    let delta_theta = t_k * (max_angle_span / 2.0);
                    let total_rot = text.rotation.unwrap_or(0) as f64 + delta_theta;
                    let delta_x = t_k * (est_w as f64 / 2.0) * (delta_theta * std::f64::consts::PI / 180.0).cos();
                    let delta_y = arc_amplitude * t_k * t_k;
                    let char_cx = cx_base + delta_x;
                    let char_cy = cy_base + delta_y;

                    let pad_chain = text_pad_chain(
                        text,
                        &ch.to_string(),
                        fontfile,
                        char_pad_size,
                        char_pad_size,
                        duration,
                        (total_rot.abs() > 0.1).then(|| format!("{:.1}", total_rot)),
                    );
                    let pad_label = format!("[tc_{}_{}]", layer_no, char_idx);
                    let next_stream = format!("[v_{}_{}]", layer_no, char_idx);
                    graph_parts.push(format!("{}{}", pad_chain, pad_label));
                    graph_parts.push(pad_overlay(
                        &current_stream,
                        &pad_label,
                        char_cx,
                        char_cy,
                        enable.as_deref(),
                        &next_stream,
                    ));
                    current_stream = next_stream;
                }
            }
        }

        if let Some(image) = &scaled_image_overlay {
            graph_parts.push(format!(
                "[1:v]scale={}:{}:flags=lanczos[sticker];{}[sticker]overlay={}:{}:eof_action=pass[composed]",
                image.width, -1, current_stream, image.x, image.y
            ));
            current_stream = "[composed]".to_string();
        }

        let post_chain: String = post_filters.iter().map(|filter| format!("{},", filter)).collect();
        if let GraphTarget::Preview(frame) = target {
            graph_parts.push(format!("{}{}", current_stream, preview_select(frame)));
        } else if plan.is_webp() {
            // A label-only chain ("[v_1][vout]") is rejected by FFmpeg (B6).
            graph_parts.push(format!("{}{}null[vout]", current_stream, post_chain));
        } else if plan.is_avif() || plan.is_mp4() {
            graph_parts.push(format!("{}{}format=yuv420p[vout]", current_stream, post_chain));
        } else {
            graph_parts.push(format!("{}{}{}", current_stream, post_chain, gif_palette_tail(plan)));
        }

        graph_parts.join(";")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HardwareAccelerationInfo {
    pub supported: bool,
    pub engine: String,
    pub encoder: String,
    pub description: String,
}

pub fn detect_hardware_acceleration(ffmpeg_bin: &Path) -> HardwareAccelerationInfo {
    let output = new_hidden_command(ffmpeg_bin)
        .args(["-hide_banner", "-encoders"])
        .output();

    if let Ok(out) = output {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            let combined = format!("{}\n{}", stdout, stderr);

            // 1. macOS VideoToolbox (Apple Silicon / Intel Mac GPU)
            if cfg!(target_os = "macos") && combined.contains("h264_videotoolbox") {
                return HardwareAccelerationInfo {
                    supported: true,
                    engine: "VideoToolbox".to_string(),
                    encoder: "h264_videotoolbox".to_string(),
                    description: "Apple VideoToolbox 硬件加速 (Media Engine)".to_string(),
                };
            }

            // 2. NVIDIA NVENC (Windows / Linux)
            if combined.contains("h264_nvenc") {
                return HardwareAccelerationInfo {
                    supported: true,
                    engine: "NVENC".to_string(),
                    encoder: "h264_nvenc".to_string(),
                    description: "NVIDIA NVENC 硬件加速".to_string(),
                };
            }

            // 3. Intel QuickSync (Windows / Linux)
            if combined.contains("h264_qsv") {
                return HardwareAccelerationInfo {
                    supported: true,
                    engine: "QuickSync".to_string(),
                    encoder: "h264_qsv".to_string(),
                    description: "Intel QuickSync 硬件加速".to_string(),
                };
            }

            // 4. Linux VAAPI
            if combined.contains("h264_vaapi") {
                return HardwareAccelerationInfo {
                    supported: true,
                    engine: "VAAPI".to_string(),
                    encoder: "h264_vaapi".to_string(),
                    description: "Linux VAAPI 硬件加速".to_string(),
                };
            }
        }
    }

    HardwareAccelerationInfo {
        supported: false,
        engine: "None".to_string(),
        encoder: "libx264".to_string(),
        description: "未检测到可用硬件编码器，使用 CPU 软件压制".to_string(),
    }
}

#[tauri::command]
fn get_hardware_acceleration_info() -> CommandResult<HardwareAccelerationInfo> {
    let ffmpeg_bin = resolve_binary("ffmpeg");
    Ok(detect_hardware_acceleration(&ffmpeg_bin))
}

/// Hardware detection spawns `ffmpeg -encoders`; the result cannot change while
/// the app runs, and export, frame extraction and frame preview must make the
/// same `-hwaccel` decision, so it is detected once per process.
fn cached_hardware_info() -> &'static HardwareAccelerationInfo {
    static INFO: OnceLock<HardwareAccelerationInfo> = OnceLock::new();
    INFO.get_or_init(|| detect_hardware_acceleration(&resolve_binary("ffmpeg")))
}

/// Hardware decoding/encoding is used unless the plan disables it or none was detected.
fn hw_accel_enabled(plan: &RenderPlan, hw_info: &HardwareAccelerationInfo) -> bool {
    plan.hw_accel.as_deref() != Some("disabled") && hw_info.supported
}

/// Input arguments for the source media, shared by export, frame extraction and
/// frame preview so all three decode the same frames:
/// - Video: `[-hwaccel auto] -ss S -t D -i input`
/// - Animated / still images: `-i input` (time range is trimmed inside the graph)
fn input_args(plan: &RenderPlan, hw_info: &HardwareAccelerationInfo) -> Vec<String> {
    match plan.source_kind {
        SourceKind::Video => {
            let mut args = Vec::new();
            if hw_accel_enabled(plan, hw_info) {
                args.extend(["-hwaccel".to_string(), "auto".to_string()]);
            }
            args.extend([
                "-ss".to_string(),
                format_secs(plan.start_secs),
                "-t".to_string(),
                format_secs(plan.end_secs - plan.start_secs),
                "-i".to_string(),
                plan.input_path.clone(),
            ]);
            args
        }
        SourceKind::AnimatedImage | SourceKind::StillImage => {
            vec!["-i".to_string(), plan.input_path.clone()]
        }
    }
}

/// Input `[1:v]` of the graph: the looped sticker PNG, when there is one.
fn sticker_input_args(plan: &RenderPlan) -> Vec<String> {
    match &plan.image_overlay {
        Some(image) => vec![
            "-loop".to_string(),
            "1".to_string(),
            "-i".to_string(),
            image.path.clone(),
        ],
        None => Vec::new(),
    }
}

fn build_ffmpeg_args_with_hw(plan: &RenderPlan, hw_info: &HardwareAccelerationInfo) -> Vec<String> {
    let duration = plan.end_secs - plan.start_secs;
    let filter_graph = build_filter_graph(plan);
    let hw_enabled = hw_accel_enabled(plan, hw_info);

    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-nostats".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-n".to_string(),
    ];
    args.extend(input_args(plan, hw_info));
    args.extend(sticker_input_args(plan));

    if plan.is_mp4() {
        if let Some(bgm) = &plan.bgm_overlay {
            if !bgm.path.trim().is_empty() {
                args.extend(["-i".to_string(), bgm.path.clone()]);
            }
        }
    }

    if plan.is_webp() {
        let q_val = match plan.quality_level {
            Some(level) => level.clamp(10, 100).to_string(),
            None => match plan.quality.as_deref() {
                Some("low") => "55".to_string(),
                Some("high") => "90".to_string(),
                _ => "75".to_string(),
            },
        };
        args.extend([
            "-filter_complex".to_string(),
            filter_graph,
            "-map".to_string(),
            "[vout]".to_string(),
            "-c:v".to_string(),
            "libwebp".to_string(),
            "-q:v".to_string(),
            q_val,
            "-loop".to_string(),
            "0".to_string(),
            "-an".to_string(),
            plan.output_path.clone(),
        ]);
    } else if plan.is_avif() {
        let crf_val = match plan.quality_level {
            Some(level) => lerp_quality_u32(level, 48.0, 18.0).to_string(),
            None => match plan.quality.as_deref() {
                Some("low") => "38".to_string(),
                Some("high") => "26".to_string(),
                _ => "32".to_string(),
            },
        };
        args.extend([
            "-filter_complex".to_string(),
            filter_graph,
            "-map".to_string(),
            "[vout]".to_string(),
            "-c:v".to_string(),
            "libsvtav1".to_string(),
            "-preset".to_string(),
            "8".to_string(),
            "-crf".to_string(),
            crf_val,
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-an".to_string(),
            plan.output_path.clone(),
        ]);
    } else if plan.is_mp4() {
        let (vcodec, quality_args) = if hw_enabled && hw_info.encoder == "h264_videotoolbox" {
            let q_val = match plan.quality_level {
                Some(level) => lerp_quality_u32(level, 35.0, 85.0).to_string(),
                None => match plan.quality.as_deref() {
                    Some("low") => "50".to_string(),
                    Some("high") => "75".to_string(),
                    _ => "65".to_string(),
                },
            };
            ("h264_videotoolbox", vec!["-q:v".to_string(), q_val])
        } else if hw_enabled && hw_info.encoder == "h264_nvenc" {
            let q_val = match plan.quality_level {
                Some(level) => lerp_quality_u32(level, 34.0, 16.0).to_string(),
                None => match plan.quality.as_deref() {
                    Some("low") => "28".to_string(),
                    Some("high") => "19".to_string(),
                    _ => "23".to_string(),
                },
            };
            ("h264_nvenc", vec!["-cq".to_string(), q_val])
        } else if hw_enabled && hw_info.encoder == "h264_qsv" {
            let q_val = match plan.quality_level {
                Some(level) => lerp_quality_u32(level, 34.0, 16.0).to_string(),
                None => match plan.quality.as_deref() {
                    Some("low") => "28".to_string(),
                    Some("high") => "19".to_string(),
                    _ => "23".to_string(),
                },
            };
            ("h264_qsv", vec!["-global_quality".to_string(), q_val])
        } else {
            let crf_val = match plan.quality_level {
                Some(level) => lerp_quality_u32(level, 34.0, 16.0).to_string(),
                None => match plan.quality.as_deref() {
                    Some("low") => "28".to_string(),
                    Some("high") => "18".to_string(),
                    _ => "23".to_string(),
                },
            };
            ("libx264", vec![
                "-preset".to_string(),
                "medium".to_string(),
                "-crf".to_string(),
                crf_val,
            ])
        };

        let bgm_opt = plan.bgm_overlay.as_ref().filter(|b| !b.path.trim().is_empty());
        let (filter_graph_final, has_bgm_mixed) = if let Some(bgm) = bgm_opt {
            let bgm_vol = bgm.volume.unwrap_or(1.0);
            let orig_vol = bgm.orig_volume.unwrap_or(1.0);
            let bgm_idx = if plan.image_overlay.is_some() { 2 } else { 1 };
            let has_orig = input_has_audio(plan) && plan.include_audio.unwrap_or(true) && orig_vol > 0.001;
            let dur_str = format_secs(duration);

            let mut combined = filter_graph;
            if has_orig {
                let orig_tempo_part = match plan.video_filter.as_deref().map(|s| s.trim().to_ascii_lowercase()) {
                    Some(ref s) if s == "fast2x" => "atempo=2.0,",
                    Some(ref s) if s == "slow05x" => "atempo=0.5,",
                    Some(ref s) if s == "reverse" => "areverse,",
                    _ => "",
                };
                combined.push_str(&format!(
                    ";[0:a]{}volume={:.2}[a0];[{}:a]volume={:.2},atrim=0:{}[a1];[a0][a1]amix=inputs=2:duration=first:dropout_transition=0[aout]",
                    orig_tempo_part, orig_vol, bgm_idx, bgm_vol, dur_str
                ));
            } else {
                combined.push_str(&format!(
                    ";[{}:a]volume={:.2},atrim=0:{}[aout]",
                    bgm_idx, bgm_vol, dur_str
                ));
            }
            (combined, true)
        } else {
            (filter_graph, false)
        };

        args.extend([
            "-filter_complex".to_string(),
            filter_graph_final,
            "-map".to_string(),
            "[vout]".to_string(),
            "-c:v".to_string(),
            vcodec.to_string(),
        ]);
        args.extend(quality_args);
        args.extend([
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-movflags".to_string(),
            "+faststart".to_string(),
        ]);

        if has_bgm_mixed {
            args.extend([
                "-map".to_string(),
                "[aout]".to_string(),
                "-c:a".to_string(),
                "aac".to_string(),
                "-b:a".to_string(),
                "128k".to_string(),
            ]);
        } else {
            let include_audio = plan.include_audio.unwrap_or(true);
            if include_audio {
                args.extend([
                    "-map".to_string(),
                    "0:a?".to_string(),
                    "-c:a".to_string(),
                    "aac".to_string(),
                    "-b:a".to_string(),
                    "128k".to_string(),
                ]);

                if let Some(vk) = &plan.video_filter {
                    match vk.trim().to_ascii_lowercase().as_str() {
                        "fast2x" => {
                            args.extend(["-af".to_string(), "atempo=2.0".to_string()]);
                        }
                        "slow05x" => {
                            args.extend(["-af".to_string(), "atempo=0.5".to_string()]);
                        }
                        "reverse" => {
                            args.extend(["-af".to_string(), "areverse".to_string()]);
                        }
                        _ => {}
                    }
                }
            } else {
                args.push("-an".to_string());
            }
        }

        args.push(plan.output_path.clone());
    } else {
        args.extend([
            "-filter_complex".to_string(),
            filter_graph,
            "-map".to_string(),
            "[vout]".to_string(),
            "-an".to_string(),
            "-loop".to_string(),
            "0".to_string(),
            "-f".to_string(),
            "gif".to_string(),
            plan.output_path.clone(),
        ]);
    }
    args
}

fn build_ffmpeg_args(plan: &RenderPlan) -> Vec<String> {
    build_ffmpeg_args_with_hw(plan, cached_hardware_info())
}

fn ffmpeg_supports_filter(filter_name: &str) -> Option<bool> {
    let ffmpeg_bin = resolve_binary("ffmpeg");
    let output = new_hidden_command(&ffmpeg_bin)
        .args(["-hide_banner", "-filters"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Some(
        stdout
            .lines()
            .chain(stderr.lines())
            .any(|line| line.split_whitespace().any(|token| token == filter_name)),
    )
}

fn task_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    format!("render-{nanos}")
}

fn emit_progress(emit: &RenderEmitter, task_id: &str, stage: &str, progress: f32, message: &str) {
    emit(RenderEvent::Progress(RenderProgress {
        task_id: task_id.to_string(),
        stage: stage.to_string(),
        progress: progress.clamp(0.0, 100.0),
        message: message.to_string(),
    }));
}

fn failed_event(task_id: &str, code: &str, message: String) -> RenderEvent {
    RenderEvent::Failed(RenderFailed {
        task_id: task_id.to_string(),
        code: code.to_string(),
        message,
    })
}

fn progress_seconds(line: &str) -> Option<f64> {
    let value = line.strip_prefix("out_time_ms=")?.parse::<f64>().ok()?;
    Some(value / 1_000_000.0)
}

/// Number of frames written so far, from a `frame=N` line of `-progress` output.
fn progress_frames(line: &str) -> Option<u64> {
    line.strip_prefix("frame=")?.trim().parse::<u64>().ok()
}

/// What export progress is measured against.
#[derive(Debug, Clone, Copy, PartialEq)]
enum ProgressBasis {
    /// Expected number of output frames (exports with frame edits).
    Frames(u64),
    /// Expected output duration in seconds (exports without frame edits).
    Seconds(f64),
}

/// Output duration relative to the selected source range for a speed preset.
fn speed_duration_factor(video_filter: Option<&str>) -> f64 {
    match frame_edits::speed_class(video_filter) {
        "fast2x" => 0.5,
        "slow05x" => 2.0,
        _ => 1.0,
    }
}

/// With frame edits the exact number of output frames is known (kept frames plus
/// the extra copies of held frames); otherwise the output duration is
/// `(end − start) × speed factor`.
fn render_progress_basis(plan: &RenderPlan) -> ProgressBasis {
    match &plan.frame_edits {
        Some(edits) => {
            let frames = frame_edits::normalize_frame_edits(edits).output_frames;
            ProgressBasis::Frames(u64::from(frames.max(1)))
        }
        None => {
            let secs = (plan.end_secs - plan.start_secs) * speed_duration_factor(plan.video_filter.as_deref());
            ProgressBasis::Seconds(if secs.is_finite() && secs > 0.0 { secs } else { 1.0 })
        }
    }
}

/// Completed fraction (0..=1) reported by one `-progress` line, if the line is
/// the one the basis is measured with.
fn progress_fraction(line: &str, basis: ProgressBasis) -> Option<f64> {
    let fraction = match basis {
        ProgressBasis::Frames(total) => progress_frames(line)? as f64 / total.max(1) as f64,
        ProgressBasis::Seconds(total) => progress_seconds(line)? / total,
    };
    Some(if fraction.is_finite() { fraction.clamp(0.0, 1.0) } else { 0.0 })
}

fn trim_error(message: String) -> String {
    let message = message.trim().to_string();
    if message.is_empty() {
        return "FFmpeg 没有返回具体错误信息。".to_string();
    }
    message.chars().take(260).collect()
}

/// Spawns the FFmpeg binary with piped stdout/stderr and no stdin (FFmpeg never
/// waits for keyboard input and never touches the terminal of `tauri dev`).
fn spawn_ffmpeg(args: &[String]) -> CommandResult<Child> {
    let ffmpeg_bin = resolve_binary("ffmpeg");
    new_hidden_command(&ffmpeg_bin)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            app_error(
                "FFMPEG_UNAVAILABLE",
                format!(
                    "无法启动 ffmpeg（{}）：{}。请确保已下载 sidecar 或设置 FFMPEG_BINARY。",
                    ffmpeg_bin.display(),
                    error
                ),
            )
        })
}

/// How a supervised FFmpeg process ended.
#[derive(Debug)]
enum WaitOutcome {
    Exited(ExitStatus),
    /// The deadline passed while the process was still running.
    TimedOut,
    /// The process status could not be read.
    Unknown,
}

/// Polls the child every `poll` until it exits or `deadline` passes. The child
/// lock is only held for each `try_wait`, so `cancel_render` can kill it.
fn wait_for_exit(child: &Mutex<Child>, poll: Duration, deadline: Option<Instant>) -> WaitOutcome {
    loop {
        let status = match child.lock() {
            Ok(mut child) => child.try_wait().map_err(|_| ()),
            Err(_) => Err(()),
        };
        match status {
            Ok(Some(status)) => return WaitOutcome::Exited(status),
            Ok(None) => {
                if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                    return WaitOutcome::TimedOut;
                }
                thread::sleep(poll);
            }
            Err(_) => return WaitOutcome::Unknown,
        }
    }
}

/// Collects the last non-empty stderr line (FFmpeg's error message with `-loglevel error`).
fn spawn_last_line_reader(stderr: Option<ChildStderr>) -> Option<JoinHandle<String>> {
    stderr.map(|stderr| {
        thread::spawn(move || {
            let mut last_line = String::new();
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    last_line = line;
                }
            }
            last_line
        })
    })
}

fn join_last_line(reader: Option<JoinHandle<String>>) -> String {
    reader.and_then(|reader| reader.join().ok()).unwrap_or_default()
}

/// Kills the process if it is still running and reaps it.
fn kill_and_reap(process: &ManagedProcess) {
    if let Ok(mut child) = process.child.lock() {
        if let Ok(None) = child.try_wait() {
            let _ = child.kill();
        }
        let _ = child.wait();
    }
}

/// Makes a running process reachable by `cancel_render` and the exit hook.
/// After the exit hook ran, registration fails (the caller kills the process).
fn register_process(state: &RenderState, task_id: &str, process: &ManagedProcess) -> CommandResult<()> {
    let mut processes = state
        .processes
        .lock()
        .map_err(|_| app_error("TASK_STATE_UNAVAILABLE", "渲染任务状态暂时不可用。"))?;
    if state.closing.load(Ordering::SeqCst) {
        return Err(app_error("CANCELLED", "应用正在退出，任务已取消。"));
    }
    processes.insert(task_id.to_string(), process.clone());
    Ok(())
}

fn unregister_process(state: &RenderState, task_id: &str) {
    if let Ok(mut processes) = state.processes.lock() {
        processes.remove(task_id);
    }
}

/// Exit hook: stops new FFmpeg processes and pending frame extractions, then
/// marks every running process as cancelled, kills and reaps it, and deletes
/// the output of every export still registered (`run_render` reports an
/// export only after unregistering it, so none of them was reported as
/// completed). The app exits right after the hook: nothing may be left to the
/// supervising threads.
fn shutdown_processes(state: &RenderState) {
    let processes: Vec<ManagedProcess> = {
        let processes = state.processes.lock().unwrap_or_else(PoisonError::into_inner);
        state.closing.store(true, Ordering::SeqCst);
        frames::cancel_all_frame_tasks(state);
        processes.values().cloned().collect()
    };
    for process in processes {
        process.cancelled.store(true, Ordering::SeqCst);
        kill_and_reap(&process);
        if let Some(output) = &process.output {
            let _ = fs::remove_file(output);
        }
    }
}

/// Supervises one export's FFmpeg process until it exits and reports the
/// outcome through `emit`.
#[allow(clippy::too_many_arguments)]
fn run_render(
    emit: RenderEmitter,
    state: RenderState,
    task_id: String,
    process: ManagedProcess,
    stdout: Option<std::process::ChildStdout>,
    stderr: Option<std::process::ChildStderr>,
    output_path: PathBuf,
    progress_basis: ProgressBasis,
    graph_file: Option<TempDirGuard>,
) {
    let format_label = match output_path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("mp4") => "MP4 短视频",
        Some("webp") => "WebP 动图",
        Some("avif") => "AVIF 动图",
        _ => "GIF 动图",
    };
    let rendering_msg = format!("正在编码 {}…", format_label);

    let progress_task = stdout.map(|stdout| {
        let emit = emit.clone();
        let task_id = task_id.clone();
        let msg = rendering_msg.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(fraction) = progress_fraction(&line, progress_basis) {
                    let progress = 6.0 + (fraction as f32 * 88.0);
                    emit_progress(&emit, &task_id, "rendering", progress, &msg);
                } else if line == "progress=end" {
                    emit_progress(&emit, &task_id, "finalizing", 96.0, "正在验证输出…");
                }
            }
        })
    });
    let error_task = spawn_last_line_reader(stderr);

    let status = match wait_for_exit(&process.child, Duration::from_millis(60), None) {
        WaitOutcome::Exited(status) => Some(status),
        WaitOutcome::TimedOut | WaitOutcome::Unknown => None,
    };
    // FFmpeg has exited (or cannot be observed any more): the graph file is no
    // longer open on any branch below, so it can be deleted now (also on Windows).
    drop(graph_file);

    if let Some(progress_task) = progress_task {
        let _ = progress_task.join();
    }
    let error_message = join_last_line(error_task);
    // The outcome is settled, and a failed output deleted, while the task is
    // still registered: until it is unregistered the exit hook deletes the
    // output itself, so an exit at any point leaves no partial file behind.
    let mut event = settle_render(&process, &task_id, status, &output_path, error_message);
    unregister_process(&state, &task_id);
    if process.cancelled.load(Ordering::SeqCst) && matches!(event, RenderEvent::Completed(_)) {
        // cancel_render reached the task while its output was being checked.
        let _ = fs::remove_file(&output_path);
        event = cancelled_event(task_id.clone());
    }
    if matches!(event, RenderEvent::Completed(_)) {
        emit_progress(&emit, &task_id, "finalizing", 100.0, "GIF 导出完成。");
    }
    emit(event);
}

fn cancelled_event(task_id: String) -> RenderEvent {
    RenderEvent::Cancelled(RenderCancelled {
        task_id,
        message: "任务已取消，未保留不完整的输出文件。".to_string(),
    })
}

/// Outcome of an export whose FFmpeg exited (`status`, `None` when it cannot
/// be observed): the output is checked, and deleted unless it is complete.
fn settle_render(
    process: &ManagedProcess,
    task_id: &str,
    status: Option<std::process::ExitStatus>,
    output_path: &Path,
    error_message: String,
) -> RenderEvent {
    let failed = |code: &str, message: String| {
        let _ = fs::remove_file(output_path);
        failed_event(task_id, code, message)
    };
    if process.cancelled.load(Ordering::SeqCst) {
        let _ = fs::remove_file(output_path);
        return cancelled_event(task_id.to_string());
    }
    let Some(status) = status else {
        // The process state is unknown: the output is left alone.
        return failed_event(task_id, "PROCESS_STATUS_UNKNOWN", "无法读取 FFmpeg 进程状态。".to_string());
    };
    if !status.success() {
        return failed("FFMPEG_FAILED", trim_error(error_message));
    }
    let output_bytes = match fs::metadata(output_path) {
        Ok(metadata) if metadata.len() > 0 => metadata.len(),
        _ => return failed("OUTPUT_INVALID", "FFmpeg 完成了，但没有生成可用的 GIF 文件。".to_string()),
    };
    // The output must be readable with a video stream; its duration is not
    // required (animated WebP declares none).
    if let Err(error) = probe_video(output_path) {
        return failed("OUTPUT_NOT_READABLE", error.message);
    }
    RenderEvent::Completed(RenderCompleted {
        task_id: task_id.to_string(),
        output_path: output_path.to_string_lossy().to_string(),
        output_bytes,
    })
}

/// Body of `render_gif`: validates the plan, starts FFmpeg and hands it to a
/// `run_render` thread that reports through `emit`. Graph files go under
/// `root`, or this instance's root when `None`. Returns the task id and the
/// supervising thread (the command detaches it).
fn start_render(
    emit: RenderEmitter,
    state: &RenderState,
    mut plan: RenderPlan,
    root: Option<&Path>,
) -> CommandResult<(String, JoinHandle<()>)> {
    let media = probe_media(Path::new(&plan.input_path))?;
    fill_media_metadata(&mut plan, &media);
    plan.output_path = resolve_unique_output_path(Path::new(&plan.output_path))
        .to_string_lossy()
        .to_string();
    validate_render_plan(&plan, &media)?;
    if !plan.active_text_layers().is_empty() && ffmpeg_supports_filter("drawtext") == Some(false) {
        return Err(app_error(
            "DRAW_TEXT_UNAVAILABLE",
            "当前 FFmpeg 构建不包含 drawtext，请换用带 libfreetype 的 FFmpeg。",
        ));
    }
    // The task id exists before anything is spawned: it names the graph file.
    let task_id = task_id();
    let mut args = build_ffmpeg_args(&plan);
    // Long graphs (and every graph with frame edits) go through
    // `-/filter_complex <file>`; the guard deletes the file after FFmpeg exits,
    // or right away when anything below fails before the render thread owns it.
    let has_frame_edits = plan.frame_edits.is_some();
    let graph_file = match root {
        Some(root) => frames::use_graph_file_in(&mut args, has_frame_edits, root, &task_id)?,
        None => frames::use_graph_file_if_needed(&mut args, has_frame_edits, &task_id)?,
    };
    let mut child = spawn_ffmpeg(&args)?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let output_path = PathBuf::from(&plan.output_path);
    let process = ManagedProcess {
        child: Arc::new(Mutex::new(child)),
        cancelled: Arc::new(AtomicBool::new(false)),
        output: Some(output_path.clone()),
    };
    let progress_basis = render_progress_basis(&plan);
    if let Err(error) = register_process(state, &task_id, &process) {
        // Never leave an FFmpeg process running that nothing can cancel.
        kill_and_reap(&process);
        let _ = fs::remove_file(&output_path);
        return Err(error);
    }

    emit_progress(&emit, &task_id, "starting", 2.0, "正在启动 FFmpeg…");
    let render_state = state.clone();
    let render_task_id = task_id.clone();
    let supervisor = thread::spawn(move || {
        run_render(
            emit,
            render_state,
            render_task_id,
            process,
            stdout,
            stderr,
            output_path,
            progress_basis,
            graph_file,
        );
    });

    Ok((task_id, supervisor))
}

#[tauri::command]
fn render_gif(
    app: AppHandle,
    state: State<'_, RenderState>,
    plan: RenderPlan,
) -> CommandResult<String> {
    start_render(app_render_emitter(app), state.inner(), plan, None).map(|(task_id, _)| task_id)
}

#[tauri::command]
fn cancel_render(state: State<'_, RenderState>, task_id: String) -> CommandResult<()> {
    cancel_task(state.inner(), &task_id)
}

/// Body of `cancel_render`: kills the export, extraction or preview registered
/// under `task_id` (its supervisor then reports the cancellation).
fn cancel_task(state: &RenderState, task_id: &str) -> CommandResult<()> {
    let process = {
        let processes = state
            .processes
            .lock()
            .map_err(|_| app_error("TASK_STATE_UNAVAILABLE", "渲染任务状态暂时不可用。"))?;
        match processes.get(task_id) {
            Some(process) => process.clone(),
            // A frame extraction that has not started FFmpeg yet stops on its own;
            // one that has not even reserved its id yet finds the cancel waiting.
            None if frames::cancel_frame_task(state, task_id) => return Ok(()),
            None => return Err(app_error("TASK_NOT_FOUND", "渲染任务不存在或已经结束。")),
        }
    };
    process.cancelled.store(true, Ordering::SeqCst);
    let mut child = process
        .child
        .lock()
        .map_err(|_| app_error("PROCESS_UNAVAILABLE", "无法访问 FFmpeg 进程。"))?;
    match child
        .try_wait()
        .map_err(|error| app_error("PROCESS_UNAVAILABLE", format!("无法读取 FFmpeg 状态：{}", error)))?
    {
        Some(_) => return Ok(()),
        None => child
            .kill()
            .map_err(|error| app_error("CANCEL_FAILED", format!("无法取消 FFmpeg：{}", error)))?,
    }
    Ok(())
}

#[tauri::command]
fn copy_file_to_clipboard(path: String) -> CommandResult<()> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(app_error("FILE_NOT_FOUND", "文件不存在，无法复制。"));
    }
    #[cfg(target_os = "macos")]
    {
        let escaped = path.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!("set the clipboard to (POSIX file \"{}\")", escaped);
        let status = Command::new("osascript")
            .arg("-e")
            .arg(&script)
            .status();
        match status {
            Ok(s) if s.success() => return Ok(()),
            Ok(s) => return Err(app_error("CLIPBOARD_ERROR", format!("剪贴板复制失败，进程退出码: {:?}", s.code()))),
            Err(e) => return Err(app_error("CLIPBOARD_ERROR", format!("执行剪贴板命令失败: {}", e))),
        }
    }
    #[cfg(target_os = "windows")]
    {
        let escaped = path.replace('\'', "''");
        let script = format!("Set-Clipboard -Path '{}'", escaped);
        let status = new_hidden_command("powershell")
            .args(["-NoProfile", "-Command", &script])
            .status();
        match status {
            Ok(s) if s.success() => return Ok(()),
            Ok(s) => return Err(app_error("CLIPBOARD_ERROR", format!("剪贴板复制失败: {:?}", s.code()))),
            Err(e) => return Err(app_error("CLIPBOARD_ERROR", format!("执行剪贴板命令失败: {}", e))),
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(())
    }
}

#[tauri::command]
fn read_file_as_data_url(path: String) -> CommandResult<String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(app_error("FILE_NOT_FOUND", "文件不存在。"));
    }
    let metadata = fs::metadata(p).map_err(|e| app_error("FILE_READ_ERROR", format!("无法读取文件信息: {}", e)))?;
    if metadata.len() > 15 * 1024 * 1024 {
        return Err(app_error("FILE_TOO_LARGE", "文件过大，无法生成缩略图。"));
    }
    let bytes = fs::read(p).map_err(|e| app_error("FILE_READ_ERROR", format!("读取文件失败: {}", e)))?;
    let encoded = BASE64.encode(&bytes);
    let lower = path.to_lowercase();
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".avif") {
        "image/avif"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".m4a") || lower.ends_with(".aac") {
        "audio/mp4"
    } else {
        "image/gif"
    };
    Ok(format!("data:{};base64,{}", mime, encoded))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinSticker {
    pub id: String,
    pub name: String,
    pub category: String,
    pub path: String,
    pub data_url: String,
    pub default_width: u32,
}

struct StickerDef {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    filename: &'static str,
    default_width: u32,
}

const BUILTIN_STICKERS: &[StickerDef] = &[
    StickerDef { id: "deal_with_it", name: "暴徒墨镜", category: "classic", filename: "deal_with_it.png", default_width: 140 },
    StickerDef { id: "red_question", name: "经典问号", category: "classic", filename: "red_question.png", default_width: 90 },
    StickerDef { id: "confused_questions", name: "连环问号", category: "classic", filename: "confused_questions.png", default_width: 120 },
    StickerDef { id: "doge_face", name: "旺柴狗头", category: "classic", filename: "doge_face.png", default_width: 120 },
    StickerDef { id: "panda_face", name: "搞笑熊猫头", category: "classic", filename: "panda_face.png", default_width: 130 },
    StickerDef { id: "clown_nose", name: "小丑红鼻", category: "classic", filename: "clown_nose.png", default_width: 90 },
    StickerDef { id: "sweat_smile", name: "流汗黄豆", category: "emotion", filename: "sweat_smile.png", default_width: 120 },
    StickerDef { id: "approved_stamp", name: "绝赞印章", category: "emotion", filename: "approved_stamp.png", default_width: 130 },
    StickerDef { id: "rejected_stamp", name: "驳回印章", category: "emotion", filename: "rejected_stamp.png", default_width: 130 },
    StickerDef { id: "anger_vein", name: "暴青筋", category: "emotion", filename: "anger_vein.png", default_width: 80 },
    StickerDef { id: "sweat_drop", name: "汗颜汗滴", category: "emotion", filename: "sweat_drop.png", default_width: 70 },
    StickerDef { id: "sparkle_stars", name: "崇拜闪光", category: "emotion", filename: "sparkle_stars.png", default_width: 100 },
    StickerDef { id: "heart_eyes", name: "爱心桃心眼", category: "emotion", filename: "heart_eyes.png", default_width: 120 },
    StickerDef { id: "fire_flame", name: "高能烈火", category: "emotion", filename: "fire_flame.png", default_width: 110 },
    StickerDef { id: "crying_tears", name: "面条宽泪", category: "emotion", filename: "crying_tears.png", default_width: 120 },
    StickerDef { id: "thumbs_up", name: "超赞大拇指", category: "emotion", filename: "thumbs_up.png", default_width: 100 },
    StickerDef { id: "shout_bubble", name: "尖角咆哮气泡", category: "bubble", filename: "shout_bubble.png", default_width: 160 },
    StickerDef { id: "dots_bubble", name: "无语省略号气泡", category: "bubble", filename: "dots_bubble.png", default_width: 150 },
];

fn resolve_stickers_dir() -> Option<PathBuf> {
    if let Ok(val) = env::var("MEME_STUDIO_STICKERS_DIR") {
        let p = PathBuf::from(val);
        if p.is_dir() {
            return Some(fs::canonicalize(&p).unwrap_or(p));
        }
    }

    if let Ok(current_exe) = env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            let prod_candidates = [
                exe_dir.join("stickers"),
                exe_dir.join("../Resources/stickers"),
                exe_dir.join("../Resources"),
            ];
            for cand in prod_candidates {
                if cand.is_dir() && cand.join("deal_with_it.png").exists() {
                    return Some(fs::canonicalize(&cand).unwrap_or(cand));
                }
            }
        }
    }

    let dev_candidates = [
        PathBuf::from("src-tauri").join("stickers"),
        PathBuf::from("stickers"),
        PathBuf::from("..").join("src-tauri").join("stickers"),
        PathBuf::from("..").join("stickers"),
    ];
    for cand in dev_candidates {
        if cand.is_dir() && cand.join("deal_with_it.png").exists() {
            return Some(fs::canonicalize(&cand).unwrap_or(cand));
        }
    }
    None
}

#[tauri::command]
fn get_builtin_stickers() -> CommandResult<Vec<BuiltinSticker>> {
    let dir = resolve_stickers_dir().ok_or_else(|| {
        app_error("STICKERS_DIR_NOT_FOUND", "找不到内置贴纸素材目录。")
    })?;

    let mut result = Vec::with_capacity(BUILTIN_STICKERS.len());
    for def in BUILTIN_STICKERS {
        let file_path = dir.join(def.filename);
        if !file_path.exists() {
            continue;
        }
        let path_str = path_to_string(&file_path)?;
        let data_url = read_file_as_data_url(path_str.clone())?;
        result.push(BuiltinSticker {
            id: def.id.to_string(),
            name: def.name.to_string(),
            category: def.category.to_string(),
            path: path_str,
            data_url,
            default_width: def.default_width,
        });
    }
    Ok(result)
}

struct SfxDef {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    filename: &'static str,
    duration: f64,
}

const BUILTIN_SFX: &[SfxDef] = &[
    SfxDef { id: "censor_bleep", name: "消音哔哔", category: "reaction", filename: "censor_bleep.mp3", duration: 0.8 },
    SfxDef { id: "crisp_ding", name: "绝了清脆叮", category: "reaction", filename: "crisp_ding.mp3", duration: 0.8 },
    SfxDef { id: "boom_808", name: "震撼低音808", category: "drama", filename: "boom_808.mp3", duration: 1.2 },
    SfxDef { id: "alarm_danger", name: "高能警报", category: "drama", filename: "alarm_danger.mp3", duration: 1.5 },
    SfxDef { id: "boing_spring", name: "弹簧搞笑", category: "funny", filename: "boing_spring.mp3", duration: 0.8 },
    SfxDef { id: "victory_cheer", name: "欢呼和弦", category: "funny", filename: "victory_cheer.mp3", duration: 1.6 },
    SfxDef { id: "face_slap", name: "打脸啪啪", category: "reaction", filename: "face_slap.mp3", duration: 0.35 },
    SfxDef { id: "goofy_laugh", name: "滑稽笑声", category: "funny", filename: "goofy_laugh.mp3", duration: 1.5 },
];

fn resolve_sfx_dir() -> Option<PathBuf> {
    if let Ok(val) = env::var("MEME_STUDIO_SFX_DIR") {
        let p = PathBuf::from(val);
        if p.is_dir() {
            return Some(fs::canonicalize(&p).unwrap_or(p));
        }
    }

    if let Ok(current_exe) = env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            let prod_candidates = [
                exe_dir.join("sfx"),
                exe_dir.join("../Resources/sfx"),
                exe_dir.join("../Resources"),
            ];
            for cand in prod_candidates {
                if cand.is_dir() && cand.join("censor_bleep.mp3").exists() {
                    return Some(fs::canonicalize(&cand).unwrap_or(cand));
                }
            }
        }
    }

    let dev_candidates = [
        PathBuf::from("src-tauri").join("sfx"),
        PathBuf::from("sfx"),
        PathBuf::from("..").join("src-tauri").join("sfx"),
        PathBuf::from("..").join("sfx"),
    ];
    for cand in dev_candidates {
        if cand.is_dir() && cand.join("censor_bleep.mp3").exists() {
            return Some(fs::canonicalize(&cand).unwrap_or(cand));
        }
    }
    None
}

#[tauri::command]
fn get_builtin_sfx() -> CommandResult<Vec<BuiltinSfx>> {
    let dir = resolve_sfx_dir().ok_or_else(|| {
        app_error("SFX_DIR_NOT_FOUND", "找不到内置音效素材目录。")
    })?;

    let mut result = Vec::with_capacity(BUILTIN_SFX.len());
    for def in BUILTIN_SFX {
        let file_path = dir.join(def.filename);
        if !file_path.exists() {
            continue;
        }
        let path_str = path_to_string(&file_path)?;
        let data_url = read_file_as_data_url(path_str.clone())?;
        result.push(BuiltinSfx {
            id: def.id.to_string(),
            name: def.name.to_string(),
            category: def.category.to_string(),
            path: path_str,
            data_url,
            duration: def.duration,
        });
    }
    Ok(result)
}

#[tauri::command]
fn extract_video_frame(
    path: String,
    time_secs: f64,
    max_width: Option<u32>,
) -> CommandResult<String> {
    let p = Path::new(&path);
    validate_input_file(p)?;
    if !time_secs.is_finite() || time_secs < 0.0 {
        return Err(app_error("INVALID_TIME", "截取时间点必须大于等于 0 秒。"));
    }

    let ffmpeg_bin = resolve_binary("ffmpeg");
    let limit_w = max_width.unwrap_or(640).clamp(160, 1920);
    let scale_filter = format!("scale='min({},iw)':-2", limit_w);
    let time_str = format_secs(time_secs);

    let probed = probe_video(p).ok();
    let source_kind = probed.as_ref().map(|m| m.source_kind).unwrap_or(SourceKind::Video);
    let stream_map = probed
        .as_ref()
        .and_then(|m| m.video_stream_ordinal)
        .filter(|&ord| ord > 0)
        .map(|ord| format!("0:v:{ord}"));

    let mut args: Vec<String> = Vec::new();
    match source_kind {
        SourceKind::Video => {
            args.extend(["-ss".to_string(), time_str, "-i".to_string(), path.clone()]);
            args.extend(["-vf".to_string(), scale_filter]);
        }
        SourceKind::AnimatedImage => {
            args.extend(["-i".to_string(), path.clone()]);
            if let Some(map) = stream_map {
                args.extend(["-map".to_string(), map]);
            }
            let vf = if time_secs > 0.0 {
                format!("trim=start={},setpts=PTS-STARTPTS,{}", time_str, scale_filter)
            } else {
                scale_filter
            };
            args.extend(["-vf".to_string(), vf]);
        }
        SourceKind::StillImage => {
            args.extend(["-i".to_string(), path.clone()]);
            if let Some(map) = stream_map {
                args.extend(["-map".to_string(), map]);
            }
            args.extend(["-vf".to_string(), scale_filter]);
        }
    }
    args.extend([
        "-frames:v".to_string(),
        "1".to_string(),
        "-pix_fmt".to_string(),
        "yuvj420p".to_string(),
        "-f".to_string(),
        "image2pipe".to_string(),
        "-vcodec".to_string(),
        "mjpeg".to_string(),
        "-q:v".to_string(),
        "3".to_string(),
        "-".to_string(),
    ]);

    let output = new_hidden_command(&ffmpeg_bin)
        .args(&args)
        .output()
        .map_err(|e| app_error("FFMPEG_SPAWN_ERROR", format!("启动 FFmpeg 抽帧失败: {}", e)))?;

    if !output.status.success() || output.stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(app_error(
            "FRAME_EXTRACT_FAILED",
            format!("抽帧失败: {}", stderr.lines().last().unwrap_or("未能获取画面帧")),
        ));
    }

    let encoded = BASE64.encode(&output.stdout);
    Ok(format!("data:image/jpeg;base64,{}", encoded))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(RenderState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|_app| {
            // Remove temp directories left behind by instances that are no
            // longer running; off the main thread so startup is not delayed.
            thread::spawn(|| match frames::sweep_stale_instances() {
                Ok(0) => {}
                Ok(removed) => eprintln!("[meme-studio] removed {removed} stale temp instance dir(s)"),
                Err(error) => eprintln!("[meme-studio] temp sweep failed: {error}"),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            get_app_info,
            media_probe,
            render_gif,
            cancel_render,
            copy_file_to_clipboard,
            read_file_as_data_url,
            get_builtin_stickers,
            get_builtin_sfx,
            get_hardware_acceleration_info,
            extract_video_frame,
            frames::extract_frames,
            frames::release_frames,
            frames::render_frame_preview
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // Kill every FFmpeg child (renders, extractions, previews) and
                // only then delete this instance's temp root.
                shutdown_processes(app.state::<RenderState>().inner());
                frames::cleanup_instance_root();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame_edits::{FrameHold, FrameOverride};

    #[test]
    fn parses_fractional_frame_rate() {
        assert!((parse_ratio("30000/1001").unwrap() - 29.970029).abs() < 0.0001);
        assert!(parse_ratio("0/0").is_none());
    }

    #[test]
    fn escapes_drawtext_filter_delimiters() {
        // B5: option-level escaping of `\` `'` `:` inside a graph-level quoted
        // value; `,` and `%` stay literal (graph quotes + expansion=none).
        assert_eq!(escape_drawtext("a:b, 100%"), "a\\:b, 100%");
        assert_eq!(escape_drawtext("it's"), "it\\'\\''s");
        assert_eq!(escape_drawtext("a\\b"), "a\\\\b");
        assert_eq!(escape_drawtext("  hi  "), "\\ \\ hi\\ \\ ");
        assert_eq!(escape_drawtext("x;y[z]=w"), "x;y[z]=w");
    }

    #[test]
    fn builds_palette_filter_graph() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 480,
            fps: 12,
            quality: None,
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: None,
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(graph.contains("palettegen"));
        assert!(graph.contains("paletteuse=dither=sierra2_4a"));
        assert!(graph.contains("scale=480:-1"));
    }

    #[test]
    fn builds_drawtext_filter_graph_with_font() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 320,
            fps: 10,
            quality: Some("low".to_string()),
            text_overlay: Some(TextOverlay {
                id: None,
                text: "测试文字".to_string(),
                x: 10,
                y: 20,
                size: 24,
                color: "#ff0000".to_string(),
                stroke_width: Some(3),
                stroke_color: Some("#000000".to_string()),
                use_box: Some(true),
                box_color: Some("#111111".to_string()),
                box_opacity: Some(0.65),
                visible: Some(true),
                ..Default::default()
            }),
            text_layers: None,
            image_overlay: None,
            format: Some("gif".to_string()),
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(graph.contains("drawtext="));
        assert!(graph.contains("测试文字"));
        assert!(graph.contains("borderw=3"));
        assert!(graph.contains("bordercolor=0x000000"));
        assert!(graph.contains("box=1:boxcolor=0x111111@0.65"));
        assert!(graph.contains("paletteuse=dither=bayer:bayer_scale=3"));
    }

    #[test]
    fn builds_drawtext_filter_graph_without_box_and_stroke() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 320,
            fps: 10,
            quality: None,
            text_overlay: Some(TextOverlay {
                id: None,
                text: "无底框纯字".to_string(),
                x: 10,
                y: 20,
                size: 24,
                color: "#ffffff".to_string(),
                stroke_width: None,
                stroke_color: None,
                use_box: Some(false),
                box_color: None,
                box_opacity: None,
                visible: Some(true),
                ..Default::default()
            }),
            text_layers: None,
            image_overlay: None,
            format: None,
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(graph.contains("box=0"));
        assert!(!graph.contains("borderw="));
    }

    #[test]
    fn builds_multi_text_layers_filter_graph() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 320,
            fps: 10,
            quality: None,
            text_overlay: None,
            text_layers: Some(vec![
                TextOverlay {
                    id: Some("layer-top".to_string()),
                    text: "顶部吐槽".to_string(),
                    x: 10,
                    y: 10,
                    size: 24,
                    color: "#ffffff".to_string(),
                    stroke_width: Some(2),
                    stroke_color: Some("#000000".to_string()),
                    use_box: Some(true),
                    box_color: Some("#000000".to_string()),
                    box_opacity: Some(0.5),
                    visible: Some(true),
                    ..Default::default()
                },
                TextOverlay {
                    id: Some("layer-hidden".to_string()),
                    text: "隐藏不渲染".to_string(),
                    x: 50,
                    y: 50,
                    size: 20,
                    color: "#ffff00".to_string(),
                    visible: Some(false),
                    ..Default::default()
                },
                TextOverlay {
                    id: Some("layer-bottom".to_string()),
                    text: "底部反转".to_string(),
                    x: 10,
                    y: 150,
                    size: 28,
                    color: "#ff0000".to_string(),
                    stroke_width: None,
                    stroke_color: None,
                    use_box: None,
                    box_color: None,
                    box_opacity: None,
                    visible: Some(true),
                    ..Default::default()
                },
            ]),
            image_overlay: None,
            format: Some("gif".to_string()),
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(graph.contains("顶部吐槽"));
        assert!(graph.contains("底部反转"));
        assert!(!graph.contains("隐藏不渲染"));
        assert_eq!(graph.matches("drawtext=").count(), 2);
    }

    #[test]
    fn builds_webp_filter_graph_without_palette() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.webp".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: None,
            output_width: 480,
            fps: 15,
            quality: Some("high".to_string()),
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("webp".to_string()),
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(!graph.contains("palettegen"));
        assert!(!graph.contains("paletteuse"));
        assert!(graph.ends_with("[vout]"));

        let args = build_ffmpeg_args(&plan);
        assert!(args.iter().any(|arg| arg == "libwebp"));
        assert!(args.iter().any(|arg| arg == "-q:v"));
        assert!(args.iter().any(|arg| arg == "90"));
        assert!(!args.iter().any(|arg| arg == "-f"));
    }

    #[test]
    fn builds_avif_filter_graph_and_args() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.avif".to_string(),
            start_secs: 1.0,
            end_secs: 3.5,
            crop: None,
            output_width: 320,
            fps: 12,
            quality: Some("low".to_string()),
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("avif".to_string()),
            video_filter: None,
            include_audio: None,
            hw_accel: None,
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(!graph.contains("palettegen"));
        assert!(!graph.contains("paletteuse"));
        assert!(graph.contains("format=yuv420p[vout]"));

        let args = build_ffmpeg_args(&plan);
        assert!(args.iter().any(|arg| arg == "libsvtav1"));
        assert!(args.iter().any(|arg| arg == "-crf"));
        assert!(args.iter().any(|arg| arg == "38"));
        assert!(args.iter().any(|arg| arg == "-preset"));
        assert!(args.iter().any(|arg| arg == "8"));
        assert!(args.iter().any(|arg| arg == "-pix_fmt"));
        assert!(args.iter().any(|arg| arg == "yuv420p"));
    }

    #[test]
    fn builds_filter_graph_with_video_filters() {
        let base_plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 300,
            fps: 10,
            quality: None,
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("gif".to_string()),
            video_filter: None,
            include_audio: None,
            hw_accel: None,
            ..Default::default()
        };

        // 1. Grayscale
        let mut p = base_plan.clone();
        p.video_filter = Some("grayscale".to_string());
        let g = build_filter_graph(&p);
        assert!(g.contains("hue=s=0"));

        // 2. Invert / Negate
        p.video_filter = Some("invert".to_string());
        let g = build_filter_graph(&p);
        assert!(g.contains("negate"));

        // 3. Fast 2x
        p.video_filter = Some("fast2x".to_string());
        let g = build_filter_graph(&p);
        assert!(g.contains("setpts=0.5*PTS"));

        // 4. Reverse
        p.video_filter = Some("reverse".to_string());
        let g = build_filter_graph(&p);
        assert!(g.contains("reverse"));

        // 5. None or invalid
        p.video_filter = Some("none".to_string());
        let g = build_filter_graph(&p);
        assert!(!g.contains("hue=s=0"));
        assert!(!g.contains("negate"));
    }

    #[test]
    fn validates_render_plan_supports_gif_webp_and_avif() {
        let media = MediaInfo {
            path: "in.mp4".to_string(),
            file_name: "in.mp4".to_string(),
            format: "mov,mp4,m4a,3gp,3g2,mj2".to_string(),
            duration_secs: 5.0,
            width: 1280,
            height: 720,
            fps: 30.0,
            has_audio: false,
            ..Default::default()
        };

        let temp_dir = env::temp_dir();
        let webp_out = temp_dir.join("test_valid.webp");
        let plan_webp = RenderPlan {
            input_path: "in.mp4".to_string(),
            output_path: webp_out.to_string_lossy().to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: None,
            output_width: 320,
            fps: 15,
            quality: None,
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("webp".to_string()),
            ..Default::default()
        };
        assert!(validate_render_plan(&plan_webp, &media).is_ok());

        let avif_out = temp_dir.join("test_valid.avif");
        let plan_avif = RenderPlan {
            output_path: avif_out.to_string_lossy().to_string(),
            format: Some("avif".to_string()),
            ..plan_webp.clone()
        };
        assert!(validate_render_plan(&plan_avif, &media).is_ok());

        let mp4_out = temp_dir.join("test_valid.mp4");
        let plan_mp4 = RenderPlan {
            output_path: mp4_out.to_string_lossy().to_string(),
            format: Some("mp4".to_string()),
            include_audio: Some(true),
            ..plan_webp.clone()
        };
        assert!(validate_render_plan(&plan_mp4, &media).is_ok());

        // 测试格式不匹配
        let mismatch_plan = RenderPlan {
            output_path: avif_out.to_string_lossy().to_string(),
            format: Some("gif".to_string()),
            ..plan_webp.clone()
        };
        assert!(validate_render_plan(&mismatch_plan, &media).is_err());
    }

    #[test]
    fn builds_mp4_filter_graph_and_args() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.5,
            end_secs: 2.5,
            crop: None,
            output_width: 320,
            fps: 24,
            quality: Some("high".to_string()),
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("mp4".to_string()),
            video_filter: None,
            include_audio: Some(true),
            hw_accel: None,
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(!graph.contains("palettegen"));
        assert!(!graph.contains("paletteuse"));
        assert!(graph.contains("format=yuv420p[vout]"));
        assert!(graph.contains("scale=320:-2:flags=lanczos"));

        let args = build_ffmpeg_args(&plan);
        assert!(args.iter().any(|arg| arg == "libx264" || arg == "h264_videotoolbox"));
        assert!(args.iter().any(|arg| arg == "+faststart"));
        assert!(args.iter().any(|arg| arg == "-crf" || arg == "-q:v"));
        assert!(args.iter().any(|arg| arg == "0:a?"));
        assert!(args.iter().any(|arg| arg == "aac"));
        assert!(args.iter().any(|arg| arg == "128k"));
        assert!(!args.iter().any(|arg| arg == "-an"));
    }

    #[test]
    fn builds_mp4_args_muted_when_include_audio_false() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            crop: None,
            output_width: 320,
            fps: 15,
            quality: None,
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("mp4".to_string()),
            video_filter: None,
            include_audio: Some(false),
            hw_accel: None,
            ..Default::default()
        };
        let args = build_ffmpeg_args(&plan);
        assert!(args.iter().any(|arg| arg == "-an"));
        assert!(!args.iter().any(|arg| arg == "0:a?"));
        assert!(!args.iter().any(|arg| arg == "aac"));
    }

    #[test]
    fn builds_mp4_args_with_audio_filters_when_speed_active() {
        let mut plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: None,
            output_width: 320,
            fps: 20,
            quality: None,
            text_overlay: None,
            text_layers: None,
            image_overlay: None,
            format: Some("mp4".to_string()),
            video_filter: Some("fast2x".to_string()),
            include_audio: Some(true),
            hw_accel: None,
            ..Default::default()
        };

        // 1. fast2x -> atempo=2.0
        let args1 = build_ffmpeg_args(&plan);
        let af_pos = args1.iter().position(|a| a == "-af").expect("-af should exist");
        assert_eq!(args1[af_pos + 1], "atempo=2.0");

        // 2. slow05x -> atempo=0.5
        plan.video_filter = Some("slow05x".to_string());
        let args2 = build_ffmpeg_args(&plan);
        let af_pos2 = args2.iter().position(|a| a == "-af").expect("-af should exist");
        assert_eq!(args2[af_pos2 + 1], "atempo=0.5");

        // 3. reverse -> areverse
        plan.video_filter = Some("reverse".to_string());
        let args3 = build_ffmpeg_args(&plan);
        let af_pos3 = args3.iter().position(|a| a == "-af").expect("-af should exist");
        assert_eq!(args3[af_pos3 + 1], "areverse");
    }

    #[test]
    fn resolves_binary_with_env_override() {
        env::set_var("MOCK_BIN_BINARY", "/custom/bin/mock");
        let resolved = resolve_binary("mock_bin");
        assert_eq!(resolved, PathBuf::from("/custom/bin/mock"));
        env::remove_var("MOCK_BIN_BINARY");
    }

    #[test]
    fn read_file_as_data_url_fails_on_missing_file() {
        let res = read_file_as_data_url("/path/to/nonexistent/file.gif".to_string());
        assert!(res.is_err());
        assert_eq!(res.unwrap_err().code, "FILE_NOT_FOUND");
    }

    #[test]
    fn read_file_as_data_url_encodes_valid_file() {
        let temp_dir = env::temp_dir();
        let test_file = temp_dir.join("test_sample.gif");
        fs::write(&test_file, b"GIF89a_test_bytes").unwrap();
        let res = read_file_as_data_url(test_file.to_string_lossy().to_string());
        assert!(res.is_ok());
        let url = res.unwrap();
        assert!(url.starts_with("data:image/gif;base64,"));
        let _ = fs::remove_file(test_file);
    }

    #[test]
    fn read_file_as_data_url_encodes_mp4_file() {
        let temp_dir = env::temp_dir();
        let test_file = temp_dir.join("test_sample.mp4");
        fs::write(&test_file, b"\x00\x00\x00 ftypisom").unwrap();
        let res = read_file_as_data_url(test_file.to_string_lossy().to_string());
        assert!(res.is_ok());
        let url = res.unwrap();
        assert!(url.starts_with("data:video/mp4;base64,"));
        let _ = fs::remove_file(test_file);
    }

    #[test]
    fn copy_file_to_clipboard_fails_on_missing_file() {
        let res = copy_file_to_clipboard("/path/to/nonexistent/file.gif".to_string());
        assert!(res.is_err());
        assert_eq!(res.unwrap_err().code, "FILE_NOT_FOUND");
    }

    #[test]
    fn resolves_stickers_dir_and_loads_builtin_stickers() {
        let stickers = get_builtin_stickers();
        assert!(stickers.is_ok(), "get_builtin_stickers should succeed");
        let list = stickers.unwrap();
        assert_eq!(list.len(), 18, "Should load all 18 builtin stickers");
        assert!(list.iter().any(|s| s.id == "deal_with_it"));
        assert!(list.iter().any(|s| s.id == "doge_face"));
        assert!(list.iter().any(|s| s.id == "approved_stamp"));
        for s in &list {
            assert!(s.data_url.starts_with("data:image/png;base64,"));
            assert!(Path::new(&s.path).exists());
            assert!(s.default_width >= 50 && s.default_width <= 200);
        }
    }

    #[test]
    fn detects_hardware_acceleration_info() {
        let ffmpeg_bin = resolve_binary("ffmpeg");
        let info = detect_hardware_acceleration(&ffmpeg_bin);
        if cfg!(target_os = "macos") && ffmpeg_bin.exists() {
            assert!(info.supported);
            assert_eq!(info.engine, "VideoToolbox");
            assert_eq!(info.encoder, "h264_videotoolbox");
        }
    }

    #[test]
    fn builds_mp4_args_with_hardware_acceleration_when_available() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 20,
            quality: Some("high".to_string()),
            format: Some("mp4".to_string()),
            hw_accel: Some("auto".to_string()),
            include_audio: Some(true),
            ..Default::default()
        };

        let mock_hw = HardwareAccelerationInfo {
            supported: true,
            engine: "VideoToolbox".to_string(),
            encoder: "h264_videotoolbox".to_string(),
            description: "Mock VideoToolbox".to_string(),
        };

        let args = build_ffmpeg_args_with_hw(&plan, &mock_hw);
        assert!(args.iter().any(|a| a == "-hwaccel"));
        assert!(args.iter().any(|a| a == "h264_videotoolbox"));
        assert!(args.iter().any(|a| a == "-q:v"));
        assert!(args.iter().any(|a| a == "75"));
        assert!(!args.iter().any(|a| a == "libx264"));
    }

    #[test]
    fn builds_mp4_args_with_software_when_hw_disabled() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 20,
            quality: Some("medium".to_string()),
            format: Some("mp4".to_string()),
            hw_accel: Some("disabled".to_string()),
            include_audio: Some(true),
            ..Default::default()
        };

        let mock_hw = HardwareAccelerationInfo {
            supported: true,
            engine: "VideoToolbox".to_string(),
            encoder: "h264_videotoolbox".to_string(),
            description: "Mock VideoToolbox".to_string(),
        };

        let args = build_ffmpeg_args_with_hw(&plan, &mock_hw);
        assert!(!args.iter().any(|a| a == "-hwaccel"));
        assert!(args.iter().any(|a| a == "libx264"));
        assert!(args.iter().any(|a| a == "-crf"));
        assert!(args.iter().any(|a| a == "23"));
        assert!(!args.iter().any(|a| a == "h264_videotoolbox"));
    }

    #[test]
    fn read_file_as_data_url_encodes_mp3_file() {
        let temp_dir = env::temp_dir();
        let test_file = temp_dir.join("test_sample.mp3");
        fs::write(&test_file, b"ID3\x04\x00\x00\x00\x00\x00\x00").unwrap();
        let res = read_file_as_data_url(test_file.to_string_lossy().to_string());
        assert!(res.is_ok());
        let url = res.unwrap();
        assert!(url.starts_with("data:audio/mpeg;base64,"));
        let _ = fs::remove_file(test_file);
    }

    #[test]
    fn resolves_sfx_dir_and_loads_builtin_sfx() {
        let sfx_res = get_builtin_sfx();
        assert!(sfx_res.is_ok(), "get_builtin_sfx should succeed");
        let list = sfx_res.unwrap();
        assert_eq!(list.len(), 8, "Should load all 8 builtin sfx files");
        assert!(list.iter().any(|s| s.id == "censor_bleep"));
        assert!(list.iter().any(|s| s.id == "crisp_ding"));
        assert!(list.iter().any(|s| s.id == "boom_808"));
        assert!(list.iter().any(|s| s.id == "alarm_danger"));
        assert!(list.iter().any(|s| s.id == "boing_spring"));
        assert!(list.iter().any(|s| s.id == "victory_cheer"));
        assert!(list.iter().any(|s| s.id == "face_slap"));
        assert!(list.iter().any(|s| s.id == "goofy_laugh"));
        for s in &list {
            assert!(s.data_url.starts_with("data:audio/mpeg;base64,"));
            assert!(Path::new(&s.path).exists());
            assert!(s.duration > 0.0);
        }
    }

    #[test]
    fn builds_mp4_args_with_bgm_mixing() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            output_width: 320,
            fps: 20,
            format: Some("mp4".to_string()),
            has_audio: Some(true),
            include_audio: Some(true),
            bgm_overlay: Some(BgmOverlay {
                path: "test_bgm.mp3".to_string(),
                volume: Some(0.8),
                orig_volume: Some(0.5),
            }),
            ..Default::default()
        };

        let args = build_ffmpeg_args(&plan);
        // BGM input should be passed
        let bgm_pos = args.iter().position(|a| a == "test_bgm.mp3").expect("BGM input exists");
        assert_eq!(args[bgm_pos - 1], "-i");

        // Filter graph should contain amix
        let fc_pos = args.iter().position(|a| a == "-filter_complex").expect("-filter_complex exists");
        let fc = &args[fc_pos + 1];
        assert!(fc.contains("amix=inputs=2:duration=first:dropout_transition=0"));
        assert!(fc.contains("volume=0.50[a0]"));
        assert!(fc.contains("[1:a]volume=0.80,atrim=0:2.000[a1]"));
        assert!(fc.contains("[aout]"));

        // Audio mapping should map [aout]
        let aout_pos = args.iter().position(|a| a == "[aout]").expect("[aout] mapped");
        assert_eq!(args[aout_pos - 1], "-map");
        assert!(args.iter().any(|a| a == "aac"));
    }

    #[test]
    fn builds_mp4_args_with_bgm_when_orig_muted_or_no_audio() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 1.5,
            output_width: 320,
            fps: 20,
            format: Some("mp4".to_string()),
            has_audio: Some(false),
            include_audio: Some(true),
            bgm_overlay: Some(BgmOverlay {
                path: "test_bgm.mp3".to_string(),
                volume: Some(0.9),
                orig_volume: Some(1.0),
            }),
            ..Default::default()
        };

        let args = build_ffmpeg_args(&plan);
        let fc_pos = args.iter().position(|a| a == "-filter_complex").expect("-filter_complex exists");
        let fc = &args[fc_pos + 1];
        // Must NOT reference [0:a] or amix when original has no audio!
        assert!(!fc.contains("[0:a]"));
        assert!(!fc.contains("amix"));
        assert!(fc.contains("[1:a]volume=0.90,atrim=0:1.500[aout]"));
        assert!(args.iter().any(|a| a == "[aout]"));
    }

    #[test]
    fn builds_mp4_args_with_bgm_and_sticker_overlay() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            output_width: 320,
            fps: 20,
            format: Some("mp4".to_string()),
            has_audio: Some(true),
            include_audio: Some(true),
            image_overlay: Some(ImageOverlay {
                path: "sticker.png".to_string(),
                x: 10,
                y: 10,
                width: 100,
            }),
            bgm_overlay: Some(BgmOverlay {
                path: "test_bgm.mp3".to_string(),
                volume: Some(1.0),
                orig_volume: Some(1.0),
            }),
            ..Default::default()
        };

        let args = build_ffmpeg_args(&plan);
        // Input 0: input.mp4, Input 1: sticker.png, Input 2: test_bgm.mp3
        let fc_pos = args.iter().position(|a| a == "-filter_complex").expect("-filter_complex exists");
        let fc = &args[fc_pos + 1];
        // BGM input index should be 2!
        assert!(fc.contains("[2:a]volume=1.00,atrim=0:2.000[a1]"));
        assert!(fc.contains("[0:a]volume=1.00[a0]"));
        assert!(fc.contains("amix=inputs=2:duration=first:dropout_transition=0"));
    }

    #[test]
    fn builds_drawtext_filter_graph_with_shadow() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 15,
            text_overlay: Some(TextOverlay {
                text: "阴影测试".to_string(),
                x: 20,
                y: 30,
                size: 24,
                color: "#FFFFFF".to_string(),
                shadow_offset: Some(4),
                shadow_color: Some("#112233".to_string()),
                ..Default::default()
            }),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("shadowx=4:shadowy=4:shadowcolor=0x112233"));
    }

    #[test]
    fn builds_drawtext_filter_graph_with_rotation() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 15,
            text_overlay: Some(TextOverlay {
                text: "旋转45度".to_string(),
                x: 40,
                y: 50,
                size: 28,
                color: "#FFFF00".to_string(),
                rotation: Some(45),
                ..Default::default()
            }),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("color=c=black@0.0:s="));
        assert!(graph.contains("rotate=45*PI/180:c=none:ow=rotw(45*PI/180):oh=roth(45*PI/180)"));
        assert!(graph.contains("overlay="));
    }

    #[test]
    fn builds_drawtext_filter_graph_with_italic_shear() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.mp4".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 15,
            text_overlay: Some(TextOverlay {
                text: "斜体动感".to_string(),
                x: 10,
                y: 20,
                size: 30,
                color: "#FFFFFF".to_string(),
                is_italic: Some(true),
                ..Default::default()
            }),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("shear=shx=-0.22:c=none"));
        assert!(graph.contains("format=yuv420p[vout]"));
    }

    #[test]
    fn builds_drawtext_filter_graph_with_arc_curvature() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 15,
            text_overlay: Some(TextOverlay {
                text: "高能预警".to_string(),
                x: 60,
                y: 40,
                size: 26,
                color: "#FF0000".to_string(),
                arc_radius: Some(60),
                ..Default::default()
            }),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("text='高'"));
        assert!(graph.contains("text='能'"));
        assert!(graph.contains("text='预'"));
        assert!(graph.contains("text='警'"));
        assert!(graph.contains("tc_1_"));
    }

    #[test]
    fn builds_drawtext_filter_graph_combined_advanced_effects() {
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.webp".to_string(),
            start_secs: 0.0,
            end_secs: 1.0,
            output_width: 320,
            fps: 15,
            text_overlay: Some(TextOverlay {
                text: "全能特效".to_string(),
                x: 30,
                y: 30,
                size: 32,
                color: "#00FFCC".to_string(),
                rotation: Some(-25),
                is_italic: Some(true),
                stroke_width: Some(3),
                stroke_color: Some("#000000".to_string()),
                shadow_offset: Some(6),
                shadow_color: Some("#222222".to_string()),
                ..Default::default()
            }),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("shear=shx=-0.22:c=none"));
        assert!(graph.contains("rotate=-25*PI/180"));
        assert!(graph.contains("borderw=3"));
        assert!(graph.contains("shadowx=6:shadowy=6:shadowcolor=0x222222"));
        assert!(graph.ends_with("[vout]"));
    }

    #[test]
    fn extract_video_frame_fails_on_missing_file() {
        let res = extract_video_frame("/path/not/exist.mp4".to_string(), 0.0, Some(320));
        assert!(res.is_err());
        assert_eq!(res.unwrap_err().code, "INPUT_NOT_FOUND");
    }

    #[test]
    fn extract_video_frame_fails_on_negative_time() {
        let temp_dir = env::temp_dir();
        let test_file = temp_dir.join("test_dummy.mp4");
        fs::write(&test_file, b"test").unwrap();
        let res = extract_video_frame(test_file.to_string_lossy().to_string(), -1.0, Some(320));
        assert!(res.is_err());
        assert_eq!(res.unwrap_err().code, "INVALID_TIME");
        let _ = fs::remove_file(test_file);
    }

    #[test]
    fn parses_numbered_stem_correctly() {
        assert_eq!(parse_numbered_stem("output"), None);
        assert_eq!(parse_numbered_stem("output()"), None);
        assert_eq!(parse_numbered_stem("output (0)"), None);
        assert_eq!(parse_numbered_stem("output (abc)"), None);
        assert_eq!(parse_numbered_stem("output (1)"), Some(("output".to_string(), 2)));
        assert_eq!(parse_numbered_stem("my meme (5)"), Some(("my meme".to_string(), 6)));
        assert_eq!(parse_numbered_stem("nested (meme) (2)"), Some(("nested (meme)".to_string(), 3)));
    }

    #[test]
    fn resolves_unique_output_path_without_overwrite() {
        let temp_dir = env::temp_dir().join(format!("meme_test_unique_{}", task_id()));
        fs::create_dir_all(&temp_dir).unwrap();

        let base_file = temp_dir.join("meme.gif");
        // 1. File doesn't exist yet -> returns base_file directly
        let res1 = resolve_unique_output_path(&base_file);
        assert_eq!(res1, base_file);

        // 2. Create base_file -> resolves to "meme (1).gif"
        fs::write(&base_file, b"data 0").unwrap();
        let res2 = resolve_unique_output_path(&base_file);
        assert_eq!(res2, temp_dir.join("meme (1).gif"));

        // 3. Create "meme (1).gif" -> resolves to "meme (2).gif"
        fs::write(&res2, b"data 1").unwrap();
        let res3 = resolve_unique_output_path(&base_file);
        assert_eq!(res3, temp_dir.join("meme (2).gif"));

        // 4. Starting from already-numbered file "meme (1).gif" when it exists -> resolves to "meme (2).gif"
        let res4 = resolve_unique_output_path(&temp_dir.join("meme (1).gif"));
        assert_eq!(res4, temp_dir.join("meme (2).gif"));

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn scales_text_and_sticker_from_source_resolution_to_output_width() {
        // Source 1920x1080 -> Output 320x180 (scale_factor = 1/6)
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: None,
            output_width: 320,
            fps: 12,
            source_width: Some(1920),
            source_height: Some(1080),
            text_overlay: Some(TextOverlay {
                text: "居中中文字幕".to_string(),
                x: 600,
                y: 900,
                size: 120,
                color: "#ffffff".to_string(),
                stroke_width: Some(6),
                stroke_color: Some("#000000".to_string()),
                visible: Some(true),
                ..Default::default()
            }),
            image_overlay: Some(ImageOverlay {
                path: "sticker.png".to_string(),
                x: 900,
                y: 480,
                width: 480,
            }),
            format: Some("gif".to_string()),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        // Text: x = 600/6 = 100, y = 900/6 = 150, fontsize = 120/6 = 20, borderw = 6/6 = 1
        assert!(graph.contains("fontsize=20:x=100:y=150:borderw=1"));
        // Sticker: width = 480/6 = 80, x = 900/6 = 150, y = 480/6 = 80
        assert!(graph.contains("[1:v]scale=80:-1:flags=lanczos[sticker]"));
        assert!(graph.contains("[base][sticker]overlay=150:80:eof_action=pass[composed]"));
    }

    #[test]
    fn scales_text_and_sticker_with_crop_offset_and_scale() {
        // Source 1920x1080, Crop at (320, 140) size 640x360 -> Output 320x180 (scale_factor = 320/640 = 0.5)
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: Some(CropArea {
                x: 320,
                y: 140,
                width: 640,
                height: 360,
            }),
            output_width: 320,
            fps: 12,
            source_width: Some(1920),
            source_height: Some(1080),
            text_overlay: Some(TextOverlay {
                text: "裁切内文字".to_string(),
                x: 420, // rel_x = 100 -> scaled_x = 50
                y: 340, // rel_y = 200 -> scaled_y = 100
                size: 48, // scaled_size = 24
                color: "#ffe600".to_string(),
                visible: Some(true),
                ..Default::default()
            }),
            image_overlay: Some(ImageOverlay {
                path: "sticker.png".to_string(),
                x: 520, // rel_x = 200 -> scaled_x = 100
                y: 240, // rel_y = 100 -> scaled_y = 50
                width: 160, // scaled_width = 80
            }),
            format: Some("gif".to_string()),
            ..Default::default()
        };

        let graph = build_filter_graph(&plan);
        assert!(graph.contains("crop=640:360:320:140,scale=320:-1:flags=lanczos"));
        assert!(graph.contains("fontsize=24:x=50:y=100"));
        assert!(graph.contains("[1:v]scale=80:-1:flags=lanczos[sticker]"));
        assert!(graph.contains("[base][sticker]overlay=100:50:eof_action=pass[composed]"));
    }

    #[test]
    fn detect_system_font_prefers_cjk_font_on_macos() {
        if cfg!(target_os = "macos") {
            let font = detect_system_font();
            assert!(font.is_some());
            let f = font.unwrap();
            assert!(
                f.contains("STHeiti") || f.contains("Hiragino") || f.contains("PingFang") || f.contains("Songti"),
                "Expected CJK-capable font on macOS, got: {}",
                f
            );
        }
    }

    #[test]
    fn builds_image_adjustments_filter_chain_for_all_frames() {
        // Default / zero adjustments produce no extra FFmpeg filter
        let zero = ImageAdjustments::default();
        assert_eq!(build_image_adjustments_filter(&zero), None);

        // Brightness +25, Contrast +30, Saturation +40, Sharpen 50, Blur 20, Hue -45, Vignette true
        let adj = ImageAdjustments {
            brightness: Some(25),
            contrast: Some(30),
            saturation: Some(40),
            sharpen: Some(50),
            blur: Some(20),
            hue: Some(-45),
            vignette: Some(true),
        };
        let chain = build_image_adjustments_filter(&adj).expect("filter chain");
        assert!(chain.contains("eq=brightness=0.125:contrast=1.30:saturation=1.60"));
        assert!(chain.contains("hue=h=-45"));
        assert!(chain.contains("unsharp=5:5:1.25:5:5:0.0"));
        assert!(chain.contains("gblur=sigma=1.60"));
        assert!(chain.contains("vignette=PI/4"));

        // Verify integration into build_filter_graph before drawtext/sticker
        let plan = RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: "output.gif".to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            crop: None,
            output_width: 320,
            fps: 12,
            image_adjustments: Some(adj),
            format: Some("gif".to_string()),
            ..Default::default()
        };
        let graph = build_filter_graph(&plan);
        assert!(graph.contains("scale=320:-1:flags=lanczos,fps=12,eq=brightness=0.125:contrast=1.30:saturation=1.60,hue=h=-45,unsharp=5:5:1.25:5:5:0.0,gblur=sigma=1.60,vignette=PI/4[base]"));
    }

    #[test]
    fn windows_font_path_and_unc_prefix_compatibility() {
        // Verify Windows drive colon is escaped cleanly without backslash ambiguity when normalized to '/'
        let win_font = "C:/Windows/Fonts/msyh.ttc";
        assert_eq!(escape_drawtext(win_font), r"C\:/Windows/Fonts/msyh.ttc");

        // Verify extended-length Windows UNC prefix \\?\ is stripped by path_to_string
        let unc_path = Path::new(r"\\?\C:\Users\meme\stickers\deal_with_it.png");
        assert_eq!(
            path_to_string(unc_path).unwrap(),
            r"C:\Users\meme\stickers\deal_with_it.png"
        );
    }

    const TEST_FONT: &str = "/fonts/Test Sans.ttf";

    /// Graph with a pinned font so drawtext strings are deterministic.
    fn graph_with_test_font(plan: &RenderPlan) -> String {
        build_filter_graph_with_font(plan, Some(TEST_FONT))
    }

    fn small_plan(output_path: &str) -> RenderPlan {
        let format = output_path.rsplit('.').next().unwrap_or("gif").to_string();
        RenderPlan {
            input_path: "input.mp4".to_string(),
            output_path: output_path.to_string(),
            start_secs: 0.0,
            end_secs: 2.0,
            output_width: 320,
            fps: 10,
            format: Some(format),
            source_width: Some(640),
            source_height: Some(360),
            ..Default::default()
        }
    }

    fn sticker() -> ImageOverlay {
        // Source pixels; scaled by 320/640 to 80 px wide at (50, 50).
        ImageOverlay {
            path: "sticker.png".to_string(),
            x: 100,
            y: 100,
            width: 160,
        }
    }

    fn quote_text() -> TextOverlay {
        // Source pixels; scaled by 0.5 to size 24 at (20, 30) with a 1 px stroke.
        TextOverlay {
            text: "it's 100%".to_string(),
            x: 40,
            y: 60,
            size: 48,
            color: "#ffffff".to_string(),
            stroke_width: Some(2),
            stroke_color: Some("#000000".to_string()),
            ..Default::default()
        }
    }

    #[test]
    fn builds_exact_gif_graph_without_frame_edits() {
        let plan = RenderPlan {
            text_layers: Some(vec![quote_text()]),
            image_overlay: Some(sticker()),
            ..small_plan("output.gif")
        };
        assert_eq!(
            graph_with_test_font(&plan),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,\
             drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='it\\'\\''s 100%':fontcolor=0xffffff:fontsize=24:x=20:y=30:borderw=1:bordercolor=0x000000:box=0[base];\
             [1:v]scale=80:-1:flags=lanczos[sticker];[base][sticker]overlay=50:50:eof_action=pass[composed];\
             [composed]split[gif][palette];[palette]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[p];[gif][p]paletteuse=dither=sierra2_4a[vout]"
        );
    }

    #[test]
    fn drawtext_uses_literal_expansion_and_escapes_font_path() {
        let plan = RenderPlan {
            text_layers: Some(vec![TextOverlay {
                text: " a\\b: c, d ".to_string(),
                x: 0,
                y: 0,
                size: 40,
                color: "#ff0000".to_string(),
                ..Default::default()
            }]),
            ..small_plan("output.webp")
        };
        assert_eq!(
            build_filter_graph_with_font(&plan, Some("C:/Windows/Fonts/msyh.ttc")),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,\
             drawtext=fontfile='C\\:/Windows/Fonts/msyh.ttc':expansion=none:text='\\ a\\\\b\\: c, d\\ ':fontcolor=0xff0000:fontsize=20:x=0:y=0:box=0[vout]"
        );
        // Without a font file, expansion=none is the first option.
        assert!(build_filter_graph_with_font(&plan, None).contains("drawtext=expansion=none:text='"));
    }

    #[test]
    fn places_speed_presets_around_fps_and_reverse_after_overlays() {
        let with_preset = |output: &str, preset: &str| RenderPlan {
            video_filter: Some(preset.to_string()),
            ..small_plan(output)
        };

        // B1: fast2x samples before fps instead of retiming after it.
        assert_eq!(
            graph_with_test_font(&with_preset("output.gif", "fast2x")),
            "[0:v]scale=320:-1:flags=lanczos,setpts=0.5*PTS,fps=10[base];\
             [base]split[gif][palette];[palette]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[p];[gif][p]paletteuse=dither=sierra2_4a[vout]"
        );
        assert_eq!(
            graph_with_test_font(&with_preset("output.mp4", "slow05x")),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,setpts=2.0*PTS,fps=10/2,format=yuv420p[vout]"
        );
        // After text and sticker overlays, before the format tail.
        let slow_gif = RenderPlan {
            text_layers: Some(vec![quote_text()]),
            image_overlay: Some(sticker()),
            ..with_preset("output.gif", "slow05x")
        };
        assert!(graph_with_test_font(&slow_gif)
            .contains("[base][sticker]overlay=50:50:eof_action=pass,fps=10/2[composed];[composed]split[gif][palette]"));
        let slow_webp = RenderPlan {
            text_layers: Some(vec![TextOverlay { rotation: Some(15), ..quote_text() }]),
            ..with_preset("output.webp", "slow05x")
        };
        assert!(graph_with_test_font(&slow_webp).ends_with(":eof_action=pass[v_1];[v_1]fps=10/2,null[vout]"));
        assert_eq!(
            graph_with_test_font(&with_preset("output.avif", " Grayscale ")),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,hue=s=0,format=yuv420p[vout]"
        );

        // Reverse runs after text and sticker overlays.
        let reverse_webp = RenderPlan {
            image_overlay: Some(sticker()),
            ..with_preset("output.webp", "reverse")
        };
        assert_eq!(
            graph_with_test_font(&reverse_webp),
            "[0:v]scale=320:-1:flags=lanczos,fps=10[base];[1:v]scale=80:-1:flags=lanczos[sticker];\
             [base][sticker]overlay=50:50:eof_action=pass,reverse[vout]"
        );
        let reverse_gif = RenderPlan {
            text_layers: Some(vec![quote_text()]),
            ..with_preset("output.gif", "reverse")
        };
        assert_eq!(
            graph_with_test_font(&reverse_gif),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,\
             drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='it\\'\\''s 100%':fontcolor=0xffffff:fontsize=24:x=20:y=30:borderw=1:bordercolor=0x000000:box=0,reverse[base];\
             [base]split[gif][palette];[palette]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[p];[gif][p]paletteuse=dither=sierra2_4a[vout]"
        );
        let reverse_mp4 = RenderPlan {
            image_overlay: Some(sticker()),
            ..with_preset("output.mp4", "reverse")
        };
        assert!(graph_with_test_font(&reverse_mp4)
            .ends_with("[base][sticker]overlay=50:50:eof_action=pass,reverse,format=yuv420p[vout]"));
    }

    #[test]
    fn webp_advanced_text_graph_ends_with_null_filter() {
        let rotated = TextOverlay {
            text: "旋转".to_string(),
            x: 80,
            y: 100,
            size: 56,
            color: "#FFFF00".to_string(),
            rotation: Some(45),
            ..Default::default()
        };
        let plan = RenderPlan {
            text_layers: Some(vec![rotated]),
            ..small_plan("output.webp")
        };
        // B6: "[v_1][vout]" alone is not a valid chain; "[v_1]null[vout]" is.
        assert_eq!(
            graph_with_test_font(&plan),
            "[0:v]scale=320:-1:flags=lanczos,fps=10[v0];\
             color=c=black@0.0:s=232x204:d=62.00,format=rgba,\
             drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='旋转':fontcolor=0xFFFF00:fontsize=28:x=(w-text_w)/2:y=(h-text_h)/2:box=0,\
             rotate=45*PI/180:c=none:ow=rotw(45*PI/180):oh=roth(45*PI/180)[t_1];\
             [v0][t_1]overlay=68-w/2:64-h/2:eof_action=pass[v_1];[v_1]null[vout]"
        );

        let reversed = RenderPlan {
            video_filter: Some("reverse".to_string()),
            ..plan.clone()
        };
        assert!(graph_with_test_font(&reversed).ends_with("[v_1]reverse,null[vout]"));
    }

    #[test]
    fn validates_up_to_sixteen_text_layers() {
        let media = MediaInfo {
            path: "in.mp4".to_string(),
            file_name: "in.mp4".to_string(),
            format: "mov,mp4,m4a,3gp,3g2,mj2".to_string(),
            duration_secs: 5.0,
            width: 1280,
            height: 720,
            fps: 30.0,
            has_audio: false,
            ..Default::default()
        };
        let layer = TextOverlay {
            text: "层".to_string(),
            x: 10,
            y: 10,
            size: 24,
            color: "#ffffff".to_string(),
            ..Default::default()
        };
        let plan = RenderPlan {
            output_path: env::temp_dir().join("test_layers.gif").to_string_lossy().to_string(),
            text_layers: Some(vec![layer.clone(); 16]),
            ..small_plan("output.gif")
        };
        assert!(validate_render_plan(&plan, &media).is_ok());
        let too_many = RenderPlan {
            text_layers: Some(vec![layer; 17]),
            ..plan
        };
        assert_eq!(
            validate_render_plan(&too_many, &media).expect_err("17 layers").code,
            "INVALID_TEXT_LAYERS"
        );
    }

    fn frame_set(frame_count: u32) -> FrameEdits {
        FrameEdits {
            frame_count,
            signature: "v1:test".to_string(),
            ..Default::default()
        }
    }

    fn ranged(mut layer: TextOverlay, start: u32, end: u32) -> TextOverlay {
        layer.frame_range = Some(FrameRange { start, end });
        layer
    }

    fn rotated_text() -> TextOverlay {
        // Source pixels; scaled by 0.5 to size 28 at (40, 50): pad 232x204 centered at (68, 64).
        TextOverlay {
            text: "旋转".to_string(),
            x: 80,
            y: 100,
            size: 56,
            color: "#FFFF00".to_string(),
            rotation: Some(45),
            ..Default::default()
        }
    }

    fn arc_text() -> TextOverlay {
        TextOverlay {
            text: "高 能".to_string(),
            x: 80,
            y: 100,
            size: 40,
            color: "#FF0000".to_string(),
            arc_radius: Some(50),
            ..Default::default()
        }
    }

    const GIF_TAIL: &str = "split[gif][palette];[palette]tpad=stop=1:stop_mode=add:color=black,palettegen=stats_mode=diff[p];[gif][p]paletteuse=dither=sierra2_4a[vout]";
    const QUOTE_DRAWTEXT: &str = "drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='it\\'\\''s 100%':fontcolor=0xffffff:fontsize=24:x=20:y=30:borderw=1:bordercolor=0x000000:box=0";

    #[test]
    fn renders_global_and_override_adjustments_per_frame() {
        let contrast = ImageAdjustments {
            contrast: Some(20),
            ..Default::default()
        };
        let edits = FrameEdits {
            overrides: vec![
                FrameOverride {
                    frame: 3,
                    adjustments: Some(contrast.clone()),
                    effect: None,
                },
                FrameOverride {
                    frame: 2,
                    adjustments: Some(contrast),
                    effect: None,
                },
                // Neutral override: frame 9 simply drops the global adjustments.
                FrameOverride {
                    frame: 9,
                    adjustments: Some(ImageAdjustments::default()),
                    effect: None,
                },
            ],
            ..frame_set(20)
        };
        let plan = RenderPlan {
            image_adjustments: Some(ImageAdjustments {
                brightness: Some(40),
                vignette: Some(true),
                ..Default::default()
            }),
            frame_edits: Some(edits),
            ..small_plan("output.gif")
        };
        // The main path keeps the global adjustments on every frame; overridden
        // frames come from the side branch, which applies only their group.
        assert_eq!(
            graph_with_test_font(&plan),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,split[pf_main][pf_side];\
                 [pf_main]eq=brightness=0.200,vignette=PI/4[pf_global];\
                 [pf_side]scale,eq=contrast=1.20:enable='between(n,2,3)',scale[pf_edit];\
                 [pf_global][pf_edit]interleave,\
                 select='eq(mod(n,2),between(floor(n/2),2,3)+between(floor(n/2),9,9))',\
                 settb=1/10,setpts=N,fps=10[base];[base]{GIF_TAIL}"
            )
        );

        // Without global adjustments a neutral override changes nothing.
        let neutral_only = RenderPlan {
            image_adjustments: None,
            frame_edits: Some(FrameEdits {
                overrides: vec![FrameOverride {
                    frame: 9,
                    adjustments: Some(ImageAdjustments::default()),
                    effect: None,
                }],
                ..frame_set(20)
            }),
            ..plan.clone()
        };
        assert_eq!(
            graph_with_test_font(&neutral_only),
            format!("[0:v]scale=320:-1:flags=lanczos,fps=10[base];[base]{GIF_TAIL}")
        );
        // With them, it swaps in the frame without global adjustments.
        let neutral = RenderPlan {
            image_adjustments: plan.image_adjustments.clone(),
            ..neutral_only
        };
        assert_eq!(
            graph_with_test_font(&neutral),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,split[pf_main][pf_side];\
                 [pf_main]eq=brightness=0.200,vignette=PI/4[pf_global];\
                 [pf_global][pf_side]interleave,select='eq(mod(n,2),between(floor(n/2),9,9))',\
                 settb=1/10,setpts=N,fps=10[base];[base]{GIF_TAIL}"
            )
        );
    }

    #[test]
    fn renders_per_frame_effects_on_top_of_global_adjustments() {
        let effect = |frame: u32, key: &str| FrameOverride {
            frame,
            adjustments: None,
            effect: Some(key.to_string()),
        };
        let plan = RenderPlan {
            image_adjustments: Some(ImageAdjustments {
                brightness: Some(40),
                ..Default::default()
            }),
            frame_edits: Some(FrameEdits {
                overrides: vec![effect(5, "invert"), effect(6, "grayscale"), effect(7, "grayscale")],
                ..frame_set(20)
            }),
            ..small_plan("output.mp4")
        };
        // Frames with only an effect keep the global adjustments under it.
        assert_eq!(
            graph_with_test_font(&plan),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,split[pf_main][pf_side];\
             [pf_main]eq=brightness=0.200[pf_global];\
             [pf_side]scale,eq=brightness=0.200:enable='between(n,5,7)',\
             hue=s=0:enable='between(n,6,7)',negate=enable='between(n,5,5)',scale[pf_edit];\
             [pf_global][pf_edit]interleave,select='eq(mod(n,2),between(floor(n/2),5,7))',\
             settb=1/10,setpts=N,fps=10,format=yuv420p[vout]"
        );

        // An override replaces the global adjustments, the effect stacks on top;
        // slow05x restores its 2/F frame rate after interleave.
        let mixed = RenderPlan {
            video_filter: Some("slow05x".to_string()),
            frame_edits: Some(FrameEdits {
                overrides: vec![
                    FrameOverride {
                        frame: 5,
                        adjustments: Some(ImageAdjustments { blur: Some(10), ..Default::default() }),
                        effect: Some("vintage".to_string()),
                    },
                    effect(8, "contrast"),
                ],
                ..frame_set(20)
            }),
            ..plan.clone()
        };
        assert_eq!(
            graph_with_test_font(&mixed),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,setpts=2.0*PTS,split[pf_main][pf_side];\
             [pf_main]eq=brightness=0.200[pf_global];\
             [pf_side]scale,eq=brightness=0.200:enable='between(n,8,8)',\
             gblur=sigma=0.80:enable='between(n,5,5)',\
             colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:enable='between(n,5,5)',\
             eq=contrast=1.6:saturation=1.4:enable='between(n,8,8)',scale[pf_edit];\
             [pf_global][pf_edit]interleave,\
             select='eq(mod(n,2),between(floor(n/2),5,5)+between(floor(n/2),8,8))',\
             settb=1/10,setpts=N*2,fps=10/2,fps=10/2,format=yuv420p[vout]"
        );
    }

    #[test]
    fn renders_text_frame_ranges_in_simple_path() {
        let plan = RenderPlan {
            text_layers: Some(vec![ranged(quote_text(), 2, 4), ranged(quote_text(), 0, 19)]),
            frame_edits: Some(frame_set(20)),
            ..small_plan("output.gif")
        };
        // A range covering the whole frame set gets no enable.
        assert_eq!(
            graph_with_test_font(&plan),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,\
                 {QUOTE_DRAWTEXT}:enable='between(n,2,4)',{QUOTE_DRAWTEXT}[base];[base]{GIF_TAIL}"
            )
        );

        // Without a frame set the range is ignored (validation rejects such plans).
        let no_set = RenderPlan {
            frame_edits: None,
            ..plan.clone()
        };
        assert!(!graph_with_test_font(&no_set).contains("enable="));
    }

    #[test]
    fn renders_text_frame_ranges_on_every_pad_overlay() {
        let rotated = RenderPlan {
            text_layers: Some(vec![ranged(rotated_text(), 2, 4)]),
            frame_edits: Some(frame_set(20)),
            ..small_plan("output.webp")
        };
        assert_eq!(
            graph_with_test_font(&rotated),
            "[0:v]scale=320:-1:flags=lanczos,fps=10[v0];\
             color=c=black@0.0:s=232x204:d=62.00,format=rgba,\
             drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='旋转':fontcolor=0xFFFF00:fontsize=28:x=(w-text_w)/2:y=(h-text_h)/2:box=0,\
             rotate=45*PI/180:c=none:ow=rotw(45*PI/180):oh=roth(45*PI/180)[t_1];\
             [v0][t_1]overlay=68-w/2:64-h/2:eof_action=pass:enable='between(n,2,4)'[v_1];[v_1]null[vout]"
        );

        let arc = RenderPlan {
            text_layers: Some(vec![ranged(quote_text(), 0, 9), ranged(arc_text(), 10, 19)]),
            frame_edits: Some(frame_set(20)),
            ..small_plan("output.gif")
        };
        assert_eq!(
            graph_with_test_font(&arc),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10[v0];\
                 [v0]{QUOTE_DRAWTEXT}:enable='between(n,0,9)'[v_1];\
                 color=c=black@0.0:s=80x80:d=62.00,format=rgba,\
                 drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='高':fontcolor=0xFF0000:fontsize=20:x=(w-text_w)/2:y=(h-text_h)/2:box=0,\
                 rotate=-17.5*PI/180:c=none:ow=rotw(-17.5*PI/180):oh=roth(-17.5*PI/180)[tc_2_0];\
                 [v_1][tc_2_0]overlay=41-w/2:66-h/2:eof_action=pass:enable='between(n,10,19)'[v_2_0];\
                 color=c=black@0.0:s=80x80:d=62.00,format=rgba,\
                 drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='能':fontcolor=0xFF0000:fontsize=20:x=(w-text_w)/2:y=(h-text_h)/2:box=0,\
                 rotate=17.5*PI/180:c=none:ow=rotw(17.5*PI/180):oh=roth(17.5*PI/180)[tc_2_2];\
                 [v_2_0][tc_2_2]overlay=91-w/2:66-h/2:eof_action=pass:enable='between(n,10,19)'[v_2_2];\
                 [v_2_2]{GIF_TAIL}"
            )
        );
    }

    #[test]
    fn renders_skip_and_hold_timing_chains() {
        let timed = |output: &str, skipped: Vec<u32>, holds: Vec<FrameHold>| RenderPlan {
            frame_edits: Some(FrameEdits {
                skipped_frames: skipped,
                holds,
                ..frame_set(20)
            }),
            ..small_plan(output)
        };
        let hold = |frame: u32, repeat: u32| FrameHold { frame, repeat };

        assert_eq!(
            graph_with_test_font(&timed("output.webp", vec![1, 0], vec![])),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,\
             select='not(between(n,0,1))',settb=1/10,setpts='(N)*1',fps=10[vout]"
        );
        assert_eq!(
            graph_with_test_font(&timed("output.gif", vec![], vec![hold(5, 3)])),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,\
                 settb=1/10,setpts='(N+gte(N,6)*2)*1',fps=10[base];[base]{GIF_TAIL}"
            )
        );
        assert_eq!(
            graph_with_test_font(&timed("output.mp4", vec![], vec![hold(19, 5)])),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,\
             settb=1/10,setpts='(N)*1',fps=10,tpad=stop_mode=clone:stop=4,format=yuv420p[vout]"
        );
        // Source 17 is the last kept frame once 18-19 are skipped (K' = 15 of 16).
        assert_eq!(
            graph_with_test_font(&timed("output.avif", vec![3, 7, 18, 19], vec![hold(5, 2), hold(17, 3)])),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,\
             select='not(between(n,3,3)+between(n,7,7)+between(n,18,19))',settb=1/10,\
             setpts='(N+gte(N,5)*1)*1',fps=10,tpad=stop_mode=clone:stop=2,format=yuv420p[vout]"
        );
    }

    #[test]
    fn renders_timing_chain_with_speed_presets() {
        let timed = |output: &str, preset: &str, edits: FrameEdits| RenderPlan {
            video_filter: Some(preset.to_string()),
            frame_edits: Some(edits),
            ..small_plan(output)
        };
        let skip3_hold5 = |frame_count: u32| FrameEdits {
            skipped_frames: vec![3],
            holds: vec![FrameHold { frame: 5, repeat: 2 }],
            ..frame_set(frame_count)
        };
        let skip0_hold_last = |frame_count: u32| FrameEdits {
            skipped_frames: vec![0],
            holds: vec![
                FrameHold {
                    frame: frame_count - 1,
                    repeat: 3,
                },
                FrameHold { frame: 2, repeat: 2 },
            ],
            ..frame_set(frame_count)
        };

        // fast2x samples at F/2 before fps (10 frames for 2 s @ 10 fps); M = 1.
        assert_eq!(
            graph_with_test_font(&timed("output.gif", "fast2x", skip3_hold5(10))),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,setpts=0.5*PTS,fps=10,\
                 select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10[base];[base]{GIF_TAIL}"
            )
        );
        assert_eq!(
            graph_with_test_font(&timed("output.webp", "fast2x", skip0_hold_last(10))),
            "[0:v]scale=320:-1:flags=lanczos,setpts=0.5*PTS,fps=10,\
             select='not(between(n,0,0))',settb=1/10,setpts='(N+gte(N,2)*1)*1',fps=10,tpad=stop_mode=clone:stop=2[vout]"
        );
        // slow05x frames sit on a 2/F grid: M = 2 and fps=F/2.
        assert_eq!(
            graph_with_test_font(&timed("output.gif", "slow05x", skip3_hold5(20))),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,setpts=2.0*PTS,\
                 select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*2',fps=10/2[base];[base]{GIF_TAIL}"
            )
        );
        assert_eq!(
            graph_with_test_font(&timed("output.webp", "slow05x", skip0_hold_last(20))),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,setpts=2.0*PTS,\
             select='not(between(n,0,0))',settb=1/10,setpts='(N+gte(N,2)*1)*2',fps=10/2,tpad=stop_mode=clone:stop=2[vout]"
        );
        // reverse runs after the timing chain; colour presets stay in the base chain.
        assert_eq!(
            graph_with_test_font(&timed("output.gif", "reverse", skip3_hold5(20))),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,\
                 select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10,reverse[base];[base]{GIF_TAIL}"
            )
        );
        assert_eq!(
            graph_with_test_font(&timed("output.webp", "reverse", skip0_hold_last(20))),
            "[0:v]scale=320:-1:flags=lanczos,fps=10,\
             select='not(between(n,0,0))',settb=1/10,setpts='(N+gte(N,2)*1)*1',fps=10,tpad=stop_mode=clone:stop=2,reverse[vout]"
        );
        assert_eq!(
            graph_with_test_font(&timed("output.gif", "invert", skip3_hold5(20))),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,negate,\
                 select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10[base];[base]{GIF_TAIL}"
            )
        );
    }

    #[test]
    fn reverse_runs_after_text_sticker_and_timing() {
        let plan = RenderPlan {
            video_filter: Some("reverse".to_string()),
            image_overlay: Some(sticker()),
            text_layers: Some(vec![ranged(quote_text(), 1, 2)]),
            frame_edits: Some(FrameEdits {
                skipped_frames: vec![3],
                holds: vec![FrameHold { frame: 5, repeat: 2 }],
                ..frame_set(20)
            }),
            ..small_plan("output.gif")
        };
        assert_eq!(
            graph_with_test_font(&plan),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,{QUOTE_DRAWTEXT}:enable='between(n,1,2)'[base];\
                 [1:v]scale=80:-1:flags=lanczos[sticker];[base][sticker]overlay=50:50:eof_action=pass,\
                 select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10,reverse[composed];\
                 [composed]{GIF_TAIL}"
            )
        );
    }

    #[test]
    fn timing_chain_precedes_every_format_tail() {
        let timing = FrameEdits {
            skipped_frames: vec![3],
            holds: vec![FrameHold { frame: 5, repeat: 2 }],
            ..frame_set(20)
        };
        let chain = "select='not(between(n,3,3))',settb=1/10,setpts='(N+gte(N,5)*1)*1',fps=10";
        let pad = "color=c=black@0.0:s=232x204:d=62.00,format=rgba,\
                   drawtext=fontfile='/fonts/Test Sans.ttf':expansion=none:text='旋转':fontcolor=0xFFFF00:fontsize=28:x=(w-text_w)/2:y=(h-text_h)/2:box=0,\
                   rotate=45*PI/180:c=none:ow=rotw(45*PI/180):oh=roth(45*PI/180)[t_1];\
                   [v0][t_1]overlay=68-w/2:64-h/2:eof_action=pass[v_1]";
        let overlay = "[1:v]scale=80:-1:flags=lanczos[sticker];[base][sticker]overlay=50:50:eof_action=pass";
        let cases = [
            (
                "output.webp",
                format!("[0:v]scale=320:-1:flags=lanczos,fps=10[v0];{pad};[v_1]{chain},null[vout]"),
                format!("[0:v]scale=320:-1:flags=lanczos,fps=10[base];{overlay},{chain}[vout]"),
            ),
            (
                "output.gif",
                format!("[0:v]scale=320:-1:flags=lanczos,fps=10[v0];{pad};[v_1]{chain},{GIF_TAIL}"),
                format!("[0:v]scale=320:-1:flags=lanczos,fps=10[base];{overlay},{chain}[composed];[composed]{GIF_TAIL}"),
            ),
            (
                "output.mp4",
                format!("[0:v]scale=320:-2:flags=lanczos,fps=10[v0];{pad};[v_1]{chain},format=yuv420p[vout]"),
                format!("[0:v]scale=320:-2:flags=lanczos,fps=10[base];{overlay},{chain},format=yuv420p[vout]"),
            ),
            (
                "output.avif",
                format!("[0:v]scale=320:-2:flags=lanczos,fps=10[v0];{pad};[v_1]{chain},format=yuv420p[vout]"),
                format!("[0:v]scale=320:-2:flags=lanczos,fps=10[base];{overlay},{chain},format=yuv420p[vout]"),
            ),
        ];
        for (output, advanced, simple) in cases {
            let advanced_plan = RenderPlan {
                text_layers: Some(vec![rotated_text()]),
                frame_edits: Some(timing.clone()),
                ..small_plan(output)
            };
            assert_eq!(graph_with_test_font(&advanced_plan), advanced, "{output} advanced");
            let simple_plan = RenderPlan {
                image_overlay: Some(sticker()),
                frame_edits: Some(timing.clone()),
                ..small_plan(output)
            };
            assert_eq!(graph_with_test_font(&simple_plan), simple, "{output} simple");
        }
    }

    #[test]
    fn frame_set_without_edits_keeps_graph_identical() {
        let layer_sets = [
            vec![quote_text()],
            vec![quote_text(), rotated_text()],
            vec![arc_text(), quote_text()],
        ];
        for output in ["output.gif", "output.webp", "output.avif", "output.mp4"] {
            for preset in [None, Some("fast2x"), Some("slow05x"), Some("reverse"), Some("vintage")] {
                for layers in &layer_sets {
                    let plain = RenderPlan {
                        video_filter: preset.map(str::to_string),
                        text_layers: Some(layers.clone()),
                        image_overlay: Some(sticker()),
                        image_adjustments: Some(ImageAdjustments {
                            hue: Some(30),
                            ..Default::default()
                        }),
                        ..small_plan(output)
                    };
                    let with_empty_set = RenderPlan {
                        // Full-range text and an effect-free, adjustment-free override.
                        text_layers: Some(layers.iter().cloned().map(|layer| ranged(layer, 0, 19)).collect()),
                        frame_edits: Some(FrameEdits {
                            overrides: vec![FrameOverride {
                                frame: 4,
                                adjustments: None,
                                effect: Some("none".to_string()),
                            }],
                            ..frame_set(20)
                        }),
                        ..plain.clone()
                    };
                    assert_eq!(
                        graph_with_test_font(&with_empty_set),
                        graph_with_test_font(&plain),
                        "{output} {preset:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn validate_render_plan_checks_frame_edits() {
        let input = env::temp_dir().join(format!("meme-validate-frame-edits-{}.mp4", std::process::id()));
        fs::write(&input, b"frame set source").expect("write input");
        let media = MediaInfo {
            path: input.to_string_lossy().to_string(),
            file_name: "input.mp4".to_string(),
            format: "mov,mp4,m4a,3gp,3g2,mj2".to_string(),
            duration_secs: 5.0,
            width: 640,
            height: 360,
            fps: 30.0,
            has_audio: false,
            ..Default::default()
        };
        let plan = RenderPlan {
            input_path: input.to_string_lossy().to_string(),
            output_path: env::temp_dir().join("test_frame_edits.gif").to_string_lossy().to_string(),
            text_layers: Some(vec![ranged(quote_text(), 2, 4)]),
            ..small_plan("output.gif")
        };
        let signature = frame_edits::plan_frame_signature(&plan, 20).expect("signature");
        let valid = RenderPlan {
            frame_edits: Some(FrameEdits {
                frame_count: 20,
                signature,
                skipped_frames: vec![0],
                ..Default::default()
            }),
            ..plan.clone()
        };
        let code = |plan: &RenderPlan| validate_render_plan(plan, &media).err().map(|error| error.code);

        assert_eq!(code(&valid), None);
        // Text frame ranges need a frame set.
        assert_eq!(code(&plan).as_deref(), Some("INVALID_FRAME_EDITS"));
        // Another start time is another frame set.
        let stale = RenderPlan {
            start_secs: 0.5,
            ..valid.clone()
        };
        assert_eq!(code(&stale).as_deref(), Some("FRAME_EDITS_STALE"));
        let mut all_skipped = valid.clone();
        if let Some(edits) = all_skipped.frame_edits.as_mut() {
            edits.skipped_frames = (0..20).collect();
        }
        assert_eq!(code(&all_skipped).as_deref(), Some("ALL_FRAMES_SKIPPED"));
        let mut out_of_range = valid.clone();
        out_of_range.text_layers = Some(vec![ranged(quote_text(), 2, 20)]);
        assert_eq!(code(&out_of_range).as_deref(), Some("INVALID_FRAME_EDITS"));

        let _ = fs::remove_file(&input);
    }

    #[test]
    fn parses_progress_lines() {
        assert_eq!(progress_frames("frame=42"), Some(42));
        assert_eq!(progress_frames("frame=0"), Some(0));
        assert_eq!(progress_frames("frame=N/A"), None);
        assert_eq!(progress_frames("fps=12.5"), None);
        assert_eq!(progress_seconds("out_time_ms=1500000"), Some(1.5));
        assert_eq!(progress_seconds("out_time_ms=N/A"), None);

        let frames = ProgressBasis::Frames(20);
        assert_eq!(progress_fraction("frame=5", frames), Some(0.25));
        assert_eq!(progress_fraction("frame=40", frames), Some(1.0));
        assert_eq!(progress_fraction("out_time_ms=1000000", frames), None);
        let seconds = ProgressBasis::Seconds(2.0);
        assert_eq!(progress_fraction("out_time_ms=1000000", seconds), Some(0.5));
        assert_eq!(progress_fraction("out_time_ms=-5000", seconds), Some(0.0));
        assert_eq!(progress_fraction("frame=5", seconds), None);
        assert_eq!(progress_fraction("progress=end", seconds), None);
    }

    #[test]
    fn progress_basis_follows_frame_edits_and_speed() {
        let plan = small_plan("output.gif");
        assert_eq!(render_progress_basis(&plan), ProgressBasis::Seconds(2.0));
        let fast = RenderPlan {
            video_filter: Some("fast2x".to_string()),
            ..plan.clone()
        };
        assert_eq!(render_progress_basis(&fast), ProgressBasis::Seconds(1.0));
        let slow = RenderPlan {
            video_filter: Some("slow05x".to_string()),
            ..plan.clone()
        };
        assert_eq!(render_progress_basis(&slow), ProgressBasis::Seconds(4.0));
        // Kept frames plus the extra copies of held frames: 20 − 2 + (3 − 1).
        let edited = RenderPlan {
            frame_edits: Some(FrameEdits {
                skipped_frames: vec![3, 4],
                holds: vec![FrameHold { frame: 5, repeat: 3 }],
                ..frame_set(20)
            }),
            ..slow
        };
        assert_eq!(render_progress_basis(&edited), ProgressBasis::Frames(20));
    }

    #[test]
    fn preview_graph_stops_after_the_overlays() {
        let plan = RenderPlan {
            video_filter: Some("reverse".to_string()),
            image_overlay: Some(sticker()),
            text_layers: Some(vec![ranged(quote_text(), 1, 2)]),
            frame_edits: Some(FrameEdits {
                skipped_frames: vec![3],
                holds: vec![FrameHold { frame: 5, repeat: 2 }],
                ..frame_set(20)
            }),
            ..small_plan("output.gif")
        };
        let preview = |plan: &RenderPlan, frame| build_filter_graph_for(plan, Some(TEST_FONT), GraphTarget::Preview(frame));
        // No timing chain, no reverse and no palette: source-order frame K after every overlay.
        assert_eq!(
            preview(&plan, 7),
            format!(
                "[0:v]scale=320:-1:flags=lanczos,fps=10,{QUOTE_DRAWTEXT}:enable='between(n,1,2)'[base];\
                 [1:v]scale=80:-1:flags=lanczos[sticker];[base][sticker]overlay=50:50:eof_action=pass,\
                 select='eq(n,7)'[vout]"
            )
        );
        // The export graph of the same plan is unchanged by the preview target.
        assert_eq!(build_filter_graph_for(&plan, Some(TEST_FONT), GraphTarget::Export), graph_with_test_font(&plan));

        let simple = small_plan("output.mp4");
        assert_eq!(
            preview(&simple, 0),
            "[0:v]scale=320:-2:flags=lanczos,fps=10,select='eq(n,0)'[vout]"
        );
        // Advanced text (pad overlays) and WebP: the preview tail replaces `null[vout]`.
        let advanced = RenderPlan {
            text_layers: Some(vec![rotated_text(), arc_text()]),
            frame_edits: Some(frame_set(20)),
            ..small_plan("output.webp")
        };
        let graph = preview(&advanced, 19);
        assert!(graph.ends_with(";[v_2_2]select='eq(n,19)'[vout]"), "{graph}");
        assert!(!graph.contains("null[vout]") && !graph.contains("reverse"));
        assert_eq!(graph.matches("[vout]").count(), 1);
    }

    #[test]
    fn preview_validation_ignores_the_output_path() {
        let input = env::temp_dir().join(format!("meme-validate-preview-{}.mp4", std::process::id()));
        fs::write(&input, b"preview source").expect("write input");
        let media = MediaInfo {
            path: input.to_string_lossy().to_string(),
            file_name: "input.mp4".to_string(),
            format: "mov,mp4,m4a,3gp,3g2,mj2".to_string(),
            duration_secs: 5.0,
            width: 640,
            height: 360,
            fps: 30.0,
            has_audio: false,
            ..Default::default()
        };
        let plan = RenderPlan {
            input_path: input.to_string_lossy().to_string(),
            output_path: "/no/such/dir/output.gif".to_string(),
            ..small_plan("output.gif")
        };
        assert_eq!(
            validate_render_plan(&plan, &media).err().map(|error| error.code).as_deref(),
            Some("OUTPUT_DIRECTORY_INVALID")
        );
        assert!(validate_preview_plan(&plan, &media).is_ok());
        // Content and frame edits are still checked.
        let stale = RenderPlan {
            frame_edits: Some(FrameEdits {
                signature: "v1:stale".to_string(),
                ..frame_set(20)
            }),
            ..plan.clone()
        };
        assert_eq!(
            validate_preview_plan(&stale, &media).err().map(|error| error.code).as_deref(),
            Some("FRAME_EDITS_STALE")
        );
        let wide = RenderPlan {
            output_width: 4000,
            ..plan.clone()
        };
        assert_eq!(
            validate_preview_plan(&wide, &media).err().map(|error| error.code).as_deref(),
            Some("INVALID_OUTPUT_WIDTH")
        );
        assert!(validate_frame_source(&wide, &media).is_err());
        let _ = fs::remove_file(&input);
    }

    #[test]
    fn maps_custom_quality_level_across_formats_and_validates_bounds() {
        let media = MediaInfo {
            path: "in.mp4".to_string(),
            file_name: "in.mp4".to_string(),
            format: "mov,mp4,m4a,3gp,3g2,mj2".to_string(),
            duration_secs: 5.0,
            width: 640,
            height: 360,
            fps: 30.0,
            has_audio: false,
            ..Default::default()
        };
        let invalid_low = RenderPlan { quality_level: Some(9), ..small_plan("out.gif") };
        assert_eq!(
            validate_preview_plan(&invalid_low, &media).err().map(|e| e.code).as_deref(),
            Some("INVALID_QUALITY")
        );
        let invalid_high = RenderPlan { quality_level: Some(101), ..small_plan("out.gif") };
        assert_eq!(
            validate_preview_plan(&invalid_high, &media).err().map(|e| e.code).as_deref(),
            Some("INVALID_QUALITY")
        );

        let gif_low_tier = RenderPlan { quality: Some("low".to_string()), ..small_plan("out.gif") };
        let gif_low_graph = build_filter_graph_with_font(&gif_low_tier, None);
        assert!(gif_low_graph.contains("palettegen=max_colors=128:stats_mode=diff"));
        assert!(gif_low_graph.contains("paletteuse=dither=bayer:bayer_scale=3"));

        let gif_custom = RenderPlan { quality_level: Some(25), ..small_plan("out.gif") };
        let gif_custom_graph = build_filter_graph_with_font(&gif_custom, None);
        assert!(gif_custom_graph.contains("palettegen=max_colors=69:stats_mode=diff"));
        assert!(gif_custom_graph.contains("paletteuse=dither=bayer:bayer_scale=2"));

        let hw_off = HardwareAccelerationInfo {
            supported: false,
            engine: String::new(),
            encoder: String::new(),
            description: String::new(),
        };
        let webp_args = build_ffmpeg_args_with_hw(
            &RenderPlan { format: Some("webp".to_string()), quality_level: Some(30), ..small_plan("out.webp") },
            &hw_off,
        );
        assert!(webp_args.windows(2).any(|w| w == ["-q:v", "30"]));

        let avif_args = build_ffmpeg_args_with_hw(
            &RenderPlan { format: Some("avif".to_string()), quality_level: Some(10), ..small_plan("out.avif") },
            &hw_off,
        );
        assert!(avif_args.windows(2).any(|w| w == ["-crf", "48"]));

        let mp4_args = build_ffmpeg_args_with_hw(
            &RenderPlan { format: Some("mp4".to_string()), quality_level: Some(100), ..small_plan("out.mp4") },
            &hw_off,
        );
        assert!(mp4_args.windows(2).any(|w| w == ["-crf", "16"]));
    }
}
