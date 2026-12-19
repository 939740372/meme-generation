//! Managed temp files and the frame-mode commands (docs/features/frame-editor/design.md §5, §6, §8).
//!
//! Temp layout, one root per running app instance:
//!
//! ```text
//! {temp_dir}/meme-studio-{uid}/instances/{pid}-{start_nanos}/    (Windows: meme-studio/)
//! ├── .lock                       exclusive lock held for the whole process lifetime
//! ├── frames/{task_id}-{seq}/     frame_00000.jpg … (extract_frames; removed by release_frames)
//! └── graphs/{task_id}.txt        filter graphs passed with -/filter_complex (removed after FFmpeg exits)
//! ```
//!
//! On Unix every level is created with mode 0700 and the per-user base must be
//! a real directory of this user that nobody else can enter (`/tmp` is shared
//! on Linux), so other users can neither read frames nor plant symlinks.
//!
//! The root is created on first use and removed on `RunEvent::Exit`. At startup
//! `sweep_stale_instances` removes the roots of instances that are no longer
//! running (their `.lock` can be locked again), so a crash leaves nothing behind
//! for longer than the next start.

use std::{
    env,
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, BufRead, BufReader, Read},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::Engine as _;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::{
    app_error, base_chain, build_preview_graph, cached_hardware_info, fill_media_metadata,
    frame_edits, input_args, join_last_line, kill_and_reap, path_to_string, probe_media,
    progress_frames, register_process, spawn_ffmpeg, spawn_last_line_reader, sticker_input_args,
    trim_error, unregister_process, validate_frame_source, validate_preview_plan, wait_for_exit,
    AppError, CommandResult, HardwareAccelerationInfo, ManagedProcess, MediaInfo, RenderPlan,
    RenderState, SourceKind, WaitOutcome, BASE64,
};

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, MetadataExt};

pub(crate) const FRAMES_DIR: &str = "frames";
pub(crate) const GRAPHS_DIR: &str = "graphs";
const LOCK_FILE: &str = ".lock";
/// An unlocked `.lock` younger than this is left alone: its instance may be
/// between creating and locking it.
const LOCK_GRACE: Duration = Duration::from_secs(60);
/// Instance directories without a `.lock` are removed once this old.
const UNLOCKED_DIR_MAX_AGE: Duration = Duration::from_secs(60 * 60);
/// Above this many bytes a filter graph is always passed through a file (FR-17).
pub(crate) const GRAPH_FILE_THRESHOLD: usize = 8 * 1024;
/// Deadline of a single-frame preview.
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------------------
// Instance root, lock and sweep

/// Creates one directory level, private to this user on Unix (mode 0700).
fn create_private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.create(path)
}

/// `create_private_dir` that accepts an existing directory.
fn ensure_private_dir(path: &Path) -> io::Result<()> {
    match create_private_dir(path) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists && path.is_dir() => Ok(()),
        result => result,
    }
}

/// Uid this process creates files with: the owner of a fresh probe directory.
#[cfg(unix)]
fn current_uid(temp: &Path) -> io::Result<u32> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let probe = temp.join(format!(
        ".meme-studio-probe-{}-{}-{}",
        std::process::id(),
        now_nanos(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    create_private_dir(&probe)?;
    let uid = fs::symlink_metadata(&probe).map(|metadata| metadata.uid());
    let _ = fs::remove_dir(&probe);
    uid
}

/// A real directory (not a symlink) owned by `uid` that no other user can access.
#[cfg(unix)]
fn is_private_dir(path: &Path, uid: u32) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|metadata| metadata.is_dir() && metadata.uid() == uid && metadata.mode() & 0o077 == 0)
}

/// Per-user base directory under `temp`: `meme-studio-{uid}` (mode 0700). When
/// that path exists but is not a private directory of this user (another user
/// created it in a shared `/tmp`, it is a symlink, or others can write it), a
/// fresh `meme-studio-{uid}-{pid}-{nanos}` is used instead.
#[cfg(unix)]
fn private_base_in(temp: &Path) -> io::Result<PathBuf> {
    let uid = current_uid(temp)?;
    let preferred = temp.join(format!("meme-studio-{uid}"));
    match create_private_dir(&preferred) {
        Ok(()) => return Ok(preferred),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    if is_private_dir(&preferred, uid) {
        return Ok(preferred);
    }
    eprintln!(
        "[meme-studio] {} is not a private directory of this user; using a fresh one",
        preferred.display()
    );
    for attempt in 0..16u128 {
        let fresh = temp.join(format!("meme-studio-{uid}-{}-{}", std::process::id(), now_nanos() + attempt));
        match create_private_dir(&fresh) {
            Ok(()) => return Ok(fresh),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "no private temp directory is available"))
}

/// Per-user base directory under `temp`: `%TEMP%` is already private per user.
#[cfg(not(unix))]
fn private_base_in(temp: &Path) -> io::Result<PathBuf> {
    let base = temp.join("meme-studio");
    fs::create_dir_all(&base)?;
    Ok(base)
}

/// `{per-user base}/instances`: the only directory the sweep ever looks into.
/// The base is resolved once per process.
fn instances_dir() -> io::Result<PathBuf> {
    static BASE: Mutex<Option<PathBuf>> = Mutex::new(None);
    let mut base = BASE.lock().unwrap_or_else(PoisonError::into_inner);
    if base.is_none() {
        *base = Some(private_base_in(&env::temp_dir())?);
    }
    Ok(base.as_ref().expect("resolved base").join("instances"))
}

struct Instance {
    root: PathBuf,
    /// Keeps the exclusive lock on `{root}/.lock` until the instance is cleaned up.
    _lock: File,
}

enum InstanceState {
    Uninit,
    Ready(Instance),
    /// `cleanup_instance_root` ran: the app is exiting, nothing may be created any more.
    Closed,
}

static INSTANCE: Mutex<InstanceState> = Mutex::new(InstanceState::Uninit);

fn lock_instance() -> MutexGuard<'static, InstanceState> {
    INSTANCE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default()
}

/// Creates `{instances}/{pid}-{start_nanos}/` (mode 0700 on Unix) with an
/// exclusively locked `.lock`. `instances`' parent must exist.
fn create_instance_root_in(instances: &Path) -> io::Result<Instance> {
    ensure_private_dir(instances)?;
    let root = instances.join(format!("{}-{}", std::process::id(), now_nanos()));
    create_private_dir(&root)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(root.join(LOCK_FILE))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => {
            drop(lock);
            let _ = fs::remove_dir_all(&root);
            return Err(io::Error::new(io::ErrorKind::WouldBlock, "instance lock is already held"));
        }
        // Locking is unsupported on this file system. Other instances cannot
        // lock the file either, so their sweep keeps this directory.
        Err(TryLockError::Error(error)) => {
            eprintln!("[meme-studio] temp root is not locked ({error}); it will not be swept while it exists");
        }
    }
    Ok(Instance { root, _lock: lock })
}

/// This instance's temp root, created (and locked) on first use.
pub(crate) fn instance_root() -> CommandResult<PathBuf> {
    let mut state = lock_instance();
    match &*state {
        InstanceState::Ready(instance) => return Ok(instance.root.clone()),
        InstanceState::Closed => {
            return Err(app_error("TEMP_DIR_UNAVAILABLE", "应用正在退出，临时目录已清理。"));
        }
        InstanceState::Uninit => {}
    }
    let instance = instances_dir()
        .and_then(|instances| create_instance_root_in(&instances))
        .map_err(|error| app_error("TEMP_DIR_UNAVAILABLE", format!("无法创建临时目录：{error}")))?;
    let root = instance.root.clone();
    *state = InstanceState::Ready(instance);
    Ok(root)
}

fn current_instance_root() -> Option<PathBuf> {
    match &*lock_instance() {
        InstanceState::Ready(instance) => Some(instance.root.clone()),
        InstanceState::Uninit | InstanceState::Closed => None,
    }
}

/// Exit cleanup: releases the lock and deletes this instance's temp root. Call
/// it after every FFmpeg child is dead (Windows cannot delete open files).
/// Afterwards `instance_root` refuses to create a new root.
pub(crate) fn cleanup_instance_root() {
    let previous = std::mem::replace(&mut *lock_instance(), InstanceState::Closed);
    if let InstanceState::Ready(Instance { root, _lock }) = previous {
        drop(_lock);
        if let Err(error) = fs::remove_dir_all(&root) {
            if error.kind() != io::ErrorKind::NotFound {
                eprintln!("[meme-studio] could not remove temp root {}: {error}", root.display());
            }
        }
    }
}

/// Startup sweep of `{temp_dir}/meme-studio/instances`: removes the roots of
/// instances that are no longer running. Returns how many were removed.
pub(crate) fn sweep_stale_instances() -> io::Result<usize> {
    let own = current_instance_root();
    sweep_instances_in(&instances_dir()?, own.as_deref(), SystemTime::now())
}

/// Names this module gives instance roots: `{pid}-{nanos}`.
fn is_instance_dir_name(name: &std::ffi::OsStr) -> bool {
    let Some((pid, nanos)) = name.to_str().and_then(|name| name.split_once('-')) else {
        return false;
    };
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    digits(pid) && digits(nanos)
}

fn age(time: io::Result<SystemTime>, now: SystemTime) -> Duration {
    time.ok()
        .and_then(|time| now.duration_since(time).ok())
        .unwrap_or(Duration::ZERO)
}

/// Only direct children of `instances` that are real directories named like an
/// instance root are considered; symlinks and anything else are never touched.
fn sweep_instances_in(instances: &Path, keep: Option<&Path>, now: SystemTime) -> io::Result<usize> {
    let entries = match fs::read_dir(instances) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if Some(path.as_path()) == keep || !is_instance_dir_name(&entry.file_name()) {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !metadata.is_dir() || !is_dead_instance(&path, &metadata, now) {
            continue;
        }
        match fs::remove_dir_all(&path) {
            Ok(()) => removed += 1,
            Err(error) => {
                eprintln!("[meme-studio] could not remove stale temp dir {}: {error}", path.display())
            }
        }
    }
    Ok(removed)
}

/// `.lock` present: dead when it can be locked (the OS releases the lock of an
/// exited or crashed process). `.lock` missing: dead when the directory is
/// older than an hour.
fn is_dead_instance(dir: &Path, metadata: &fs::Metadata, now: SystemTime) -> bool {
    let lock_path = dir.join(LOCK_FILE);
    match fs::symlink_metadata(&lock_path) {
        Ok(lock_metadata) if lock_metadata.is_file() => {
            if age(lock_metadata.modified(), now) < LOCK_GRACE {
                return false;
            }
            let Ok(file) = File::open(&lock_path) else {
                return false;
            };
            // `file` (and with it the lock) is dropped before the caller deletes the directory.
            matches!(file.try_lock(), Ok(()))
        }
        Ok(_) => false,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            age(metadata.modified(), now) >= UNLOCKED_DIR_MAX_AGE
        }
        Err(_) => false,
    }
}

// ---------------------------------------------------------------------------
// Task ids, temp guards and graph files

/// Task ids name directories and files, so only `[A-Za-z0-9_-]{1,64}` is accepted.
pub(crate) fn validate_task_id(task_id: &str) -> CommandResult<()> {
    let valid = (1..=64).contains(&task_id.len())
        && task_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-');
    if valid {
        Ok(())
    } else {
        Err(app_error(
            "INVALID_TASK_ID",
            "任务 ID 只能包含字母、数字、下划线和连字符，长度 1 到 64。",
        ))
    }
}

fn remove_path(path: &Path) {
    let result = match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    };
    if let Err(error) = result {
        eprintln!("[meme-studio] could not remove temp path {}: {error}", path.display());
    }
}

/// Deletes a per-task temp directory or file when dropped, unless `keep` was called.
#[derive(Debug)]
pub(crate) struct TempDirGuard {
    path: PathBuf,
    armed: bool,
}

impl TempDirGuard {
    pub(crate) fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    /// Disarms the guard and hands the path over to the caller.
    pub(crate) fn keep(mut self) -> PathBuf {
        self.armed = false;
        std::mem::take(&mut self.path)
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if self.armed {
            remove_path(&self.path);
        }
    }
}

fn temp_error(error: io::Error) -> AppError {
    app_error("TEMP_DIR_UNAVAILABLE", format!("无法写入临时目录：{error}"))
}

/// Graphs with frame edits always go through a file (predictable, and their
/// size grows with the edits); other graphs only above `GRAPH_FILE_THRESHOLD` bytes.
pub(crate) fn needs_graph_file(has_frame_edits: bool, graph: &str) -> bool {
    has_frame_edits || graph.len() > GRAPH_FILE_THRESHOLD
}

/// Index of the `-filter_complex` value in `args` when it must go through a file.
fn graph_arg_needing_file(args: &[String], has_frame_edits: bool) -> Option<usize> {
    let value = args.iter().position(|arg| arg == "-filter_complex")? + 1;
    needs_graph_file(has_frame_edits, args.get(value)?).then_some(value)
}

/// Writes the graph at `args[value]` to `{root}/graphs/{task_id}.txt` and turns
/// `-filter_complex G` into `-/filter_complex <path>` (FFmpeg reads the option
/// value from the file). The returned guard deletes the file; drop it only
/// after FFmpeg has exited.
fn move_graph_to_file(args: &mut [String], value: usize, root: &Path, task_id: &str) -> CommandResult<TempDirGuard> {
    validate_task_id(task_id)?;
    let dir = root.join(GRAPHS_DIR);
    fs::create_dir_all(&dir).map_err(temp_error)?;
    let path = dir.join(format!("{task_id}.txt"));
    let guard = TempDirGuard::new(path.clone());
    fs::write(&path, args[value].as_bytes()).map_err(temp_error)?;
    args[value] = path_to_string(&path)?;
    args[value - 1] = "-/filter_complex".to_string();
    Ok(guard)
}

/// `move_graph_to_file` under an explicit temp root, when the graph needs a file.
pub(crate) fn use_graph_file_in(
    args: &mut [String],
    has_frame_edits: bool,
    root: &Path,
    task_id: &str,
) -> CommandResult<Option<TempDirGuard>> {
    match graph_arg_needing_file(args, has_frame_edits) {
        Some(value) => move_graph_to_file(args, value, root, task_id).map(Some),
        None => Ok(None),
    }
}

/// `move_graph_to_file` under this instance's root, when the graph needs a file.
/// Ordinary short exports never create the temp root.
pub(crate) fn use_graph_file_if_needed(
    args: &mut [String],
    has_frame_edits: bool,
    task_id: &str,
) -> CommandResult<Option<TempDirGuard>> {
    match graph_arg_needing_file(args, has_frame_edits) {
        Some(value) => move_graph_to_file(args, value, &instance_root()?, task_id).map(Some),
        None => Ok(None),
    }
}

/// Early cancels are kept this long for an extraction that has not reserved its id yet.
const EARLY_CANCEL_TTL: Duration = Duration::from_secs(10);
/// At most this many early cancels are remembered.
const MAX_EARLY_CANCELS: usize = 64;

/// Frame extractions of one `RenderState`: reserved task ids with their cancel
/// flag (so two extractions never share an id and a cancel that arrives before
/// FFmpeg starts is not lost), and cancels that arrived before their
/// extraction reserved the id (`cancel_render` right after `extract_frames`:
/// the async command body may start after the cancel). Lock order everywhere:
/// `RenderState::processes`, then this.
#[derive(Debug, Default)]
pub(crate) struct FrameTasks {
    active: Vec<(String, Arc<AtomicBool>)>,
    early_cancels: Vec<(String, Instant)>,
}

fn lock_tasks(tasks: &Mutex<FrameTasks>) -> MutexGuard<'_, FrameTasks> {
    tasks.lock().unwrap_or_else(PoisonError::into_inner)
}

struct TaskReservation {
    tasks: Arc<Mutex<FrameTasks>>,
    /// Shared with the task's `ManagedProcess` once FFmpeg runs; also identifies
    /// the reservation in `FrameTasks::active`.
    cancelled: Arc<AtomicBool>,
}

impl TaskReservation {
    /// Reserves `task_id`. `CANCELLED` when a cancel for it arrived in the last
    /// `EARLY_CANCEL_TTL` or the app is exiting.
    fn acquire(state: &RenderState, task_id: &str) -> CommandResult<Self> {
        let processes = state
            .processes
            .lock()
            .map_err(|_| app_error("TASK_STATE_UNAVAILABLE", "渲染任务状态暂时不可用。"))?;
        let mut tasks = lock_tasks(&state.frame_tasks);
        if state.closing.load(Ordering::SeqCst) {
            return Err(cancelled_error());
        }
        if processes.contains_key(task_id) || tasks.active.iter().any(|(id, _)| id == task_id) {
            return Err(app_error("INVALID_TASK_ID", "该任务 ID 正在使用中。"));
        }
        let now = Instant::now();
        tasks.early_cancels.retain(|(_, at)| now.duration_since(*at) < EARLY_CANCEL_TTL);
        if let Some(index) = tasks.early_cancels.iter().position(|(id, _)| id == task_id) {
            tasks.early_cancels.remove(index);
            return Err(cancelled_error());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        tasks.active.push((task_id.to_string(), cancelled.clone()));
        Ok(Self {
            tasks: state.frame_tasks.clone(),
            cancelled,
        })
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    /// Creates the task's directory unless the task was cancelled. The exit hook
    /// flags every reservation under the same lock before the temp root is
    /// deleted, so no directory appears after that.
    fn create_dir(&self, dir: &Path) -> CommandResult<TempDirGuard> {
        let _tasks = lock_tasks(&self.tasks);
        if self.is_cancelled() {
            return Err(cancelled_error());
        }
        if let Some(parent) = dir.parent() {
            fs::create_dir_all(parent).map_err(temp_error)?;
        }
        create_private_dir(dir).map_err(temp_error)?;
        Ok(TempDirGuard::new(dir.to_path_buf()))
    }

    /// Ends the task: `CANCELLED` when a cancel reached it first; later
    /// cancels find no task (it is over).
    fn finish(self) -> CommandResult<()> {
        let mut tasks = lock_tasks(&self.tasks);
        tasks.active.retain(|(_, flag)| !Arc::ptr_eq(flag, &self.cancelled));
        if self.is_cancelled() {
            Err(cancelled_error())
        } else {
            Ok(())
        }
    }
}

impl Drop for TaskReservation {
    fn drop(&mut self) {
        lock_tasks(&self.tasks)
            .active
            .retain(|(_, flag)| !Arc::ptr_eq(flag, &self.cancelled));
    }
}

/// `cancel_render` for an id without a registered process: flags the
/// extraction that reserved it (it stops before or right after spawning
/// FFmpeg) and returns true; otherwise remembers the cancel for an extraction
/// that is about to reserve it and returns false. Call with
/// `RenderState::processes` locked.
pub(crate) fn cancel_frame_task(state: &RenderState, task_id: &str) -> bool {
    let mut tasks = lock_tasks(&state.frame_tasks);
    if let Some((_, cancelled)) = tasks.active.iter().find(|(id, _)| id == task_id) {
        cancelled.store(true, Ordering::SeqCst);
        return true;
    }
    if validate_task_id(task_id).is_ok() {
        let now = Instant::now();
        tasks.early_cancels.retain(|(_, at)| now.duration_since(*at) < EARLY_CANCEL_TTL);
        if tasks.early_cancels.len() >= MAX_EARLY_CANCELS {
            tasks.early_cancels.remove(0);
        }
        tasks.early_cancels.push((task_id.to_string(), now));
    }
    false
}

/// Exit hook: flags every reserved extraction. Call with
/// `RenderState::processes` locked after setting `RenderState::closing`.
pub(crate) fn cancel_all_frame_tasks(state: &RenderState) {
    for (_, cancelled) in &lock_tasks(&state.frame_tasks).active {
        cancelled.store(true, Ordering::SeqCst);
    }
}

fn cancelled_error() -> AppError {
    app_error("CANCELLED", "抽帧已取消。")
}

fn fill_source_size(plan: &mut RenderPlan, media: &MediaInfo) {
    fill_media_metadata(plan, media);
}

fn blocking_task_error(error: impl std::fmt::Display) -> AppError {
    app_error("TASK_FAILED", format!("后台任务异常结束：{error}"))
}

// ---------------------------------------------------------------------------
// extract_frames

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExtractedFrame {
    pub(crate) index: u32,
    pub(crate) path: String,
    pub(crate) source_ms: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FrameSetResult {
    pub(crate) task_id: String,
    pub(crate) dir: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) fps: u32,
    pub(crate) sample_fps: f64,
    pub(crate) start_secs: f64,
    pub(crate) frame_count: u32,
    pub(crate) signature: String,
    pub(crate) frames: Vec<ExtractedFrame>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FramesProgress {
    task_id: String,
    progress: f32,
    message: String,
}

fn frame_file_name(index: u32) -> String {
    format!("frame_{index:05}.jpg")
}

/// Number of consecutive `frame_%05d.jpg` files starting at index 0.
fn count_frames(dir: &Path) -> u32 {
    let mut count = 0;
    while dir.join(frame_file_name(count)).is_file() {
        count += 1;
    }
    count
}

/// Width and height from the first SOF marker of a JPEG file.
fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2;
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            return None;
        }
        let marker = bytes[i + 1];
        match marker {
            0xFF => {
                i += 1;
                continue;
            }
            0x01 | 0xD0..=0xD8 => {
                i += 2;
                continue;
            }
            0xD9 | 0xDA => return None,
            _ => {}
        }
        let length = usize::from(u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]));
        if length < 2 {
            return None;
        }
        let is_sof = (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC);
        if is_sof {
            if i + 9 > bytes.len() {
                return None;
            }
            let height = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
            let width = u32::from(u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]));
            return (width > 0 && height > 0).then_some((width, height));
        }
        i += 2 + length;
    }
    None
}

/// image2 output pattern `{dir}/frame_%05d.jpg`. The muxer reads every `%` of
/// the path as a directive, so a `%` in the directory (a user name in %TEMP%
/// or TMPDIR) is written as `%%`.
fn image2_pattern(dir: &Path) -> CommandResult<String> {
    let dir = path_to_string(dir)?.replace('%', "%%");
    path_to_string(&Path::new(&dir).join("frame_%05d.jpg"))
}

/// Directory names of extractions are unique per process: `{task_id}-{seq}`.
fn next_extraction_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

/// `[hwaccel] -ss S -t D -i input -filter_complex [0:v]<base chain>[vout] … frame_%05d.jpg`:
/// the export's input arguments and base chain, one JPEG per frame, file index = frame n.
fn extract_args(plan: &RenderPlan, hw_info: &HardwareAccelerationInfo, pattern: String) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-y"]
        .map(String::from)
        .to_vec();
    args.extend(input_args(plan, hw_info));
    args.extend([
        "-filter_complex".to_string(),
        format!("{}{}[vout]", plan.video_input_label(), base_chain(plan)),
        "-map".to_string(),
        "[vout]".to_string(),
        "-an".to_string(),
        "-fps_mode".to_string(),
        "passthrough".to_string(),
        "-pix_fmt".to_string(),
        "yuvj420p".to_string(),
        "-start_number".to_string(),
        "0".to_string(),
        "-q:v".to_string(),
        "2".to_string(),
        "-f".to_string(),
        "image2".to_string(),
        pattern,
    ]);
    args
}

fn too_many_frames(count: u32) -> AppError {
    app_error(
        "TOO_MANY_FRAMES",
        format!(
            "逐帧模式最多支持 {} 帧，当前片段约 {} 帧。请缩短片段或降低帧率。",
            frame_edits::MAX_FRAME_COUNT,
            count
        ),
    )
}

/// Blocking body of `extract_frames`, writing into `{root}/frames/{task_id}/`.
pub(crate) fn run_extract_frames(
    state: &RenderState,
    mut plan: RenderPlan,
    task_id: &str,
    root: &Path,
    report: &dyn Fn(f32, &str),
) -> CommandResult<FrameSetResult> {
    validate_task_id(task_id)?;
    let reservation = TaskReservation::acquire(state, task_id)?;
    let media = probe_media(Path::new(&plan.input_path))?;
    fill_source_size(&mut plan, &media);
    validate_frame_source(&plan, &media)?;
    let sample_fps = frame_edits::sample_fps(plan.fps, plan.video_filter.as_deref());
    let estimate = if plan.source_kind == SourceKind::StillImage {
        1
    } else {
        frame_edits::estimate_frame_count(plan.start_secs, plan.end_secs, sample_fps)
    };
    // The estimate can be one short, so the real count is checked again after
    // extracting. A bound that never falls short (`max_frame_count`) would
    // reject clips with exactly 600 frames (20 s at 30 fps from a 30 fps source).
    if estimate > frame_edits::MAX_FRAME_COUNT {
        return Err(too_many_frames(estimate));
    }
    let source_key = frame_edits::frame_source_key(
        &plan.input_path,
        plan.start_secs,
        plan.end_secs,
        plan.fps,
        plan.video_filter.as_deref(),
    )?;

    // A fresh directory per extraction: a re-extraction with the same id, or an
    // id that differs only in case on a case-insensitive file system, never
    // touches another frame set.
    let dir = root
        .join(FRAMES_DIR)
        .join(format!("{task_id}-{}", next_extraction_seq()));
    let guard = reservation.create_dir(&dir)?;
    let args = extract_args(&plan, cached_hardware_info(), image2_pattern(guard.path())?);

    if reservation.is_cancelled() {
        return Err(cancelled_error());
    }
    let mut child = spawn_ffmpeg(&args)?;
    let stdout = child.stdout.take();
    let errors = spawn_last_line_reader(child.stderr.take());
    let process = ManagedProcess {
        child: Arc::new(Mutex::new(child)),
        cancelled: reservation.cancelled.clone(),
        output: None,
    };
    if let Err(error) = register_process(state, task_id, &process) {
        kill_and_reap(&process);
        return Err(error);
    }
    if process.cancelled.load(Ordering::SeqCst) {
        // Cancelled between the check above and the registration.
        kill_and_reap(&process);
    }
    report(0.0, "正在抽帧…");
    // Progress lines end when FFmpeg exits or is killed by cancel_render.
    if let Some(stdout) = stdout {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(done) = progress_frames(&line) {
                let done = done.min(u64::from(estimate));
                let progress = (done as f64 * 100.0 / f64::from(estimate)).min(99.0) as f32;
                report(progress, &format!("正在抽帧… {done}/{estimate}"));
            }
        }
    }
    let outcome = wait_for_exit(&process.child, Duration::from_millis(30), None);
    let last_error = join_last_line(errors);
    unregister_process(state, task_id);

    // Every early return below drops `guard`, which deletes the frames directory.
    if process.cancelled.load(Ordering::SeqCst) {
        return Err(cancelled_error());
    }
    match outcome {
        WaitOutcome::Exited(status) if status.success() => {}
        WaitOutcome::Exited(_) => return Err(app_error("FFMPEG_FAILED", trim_error(last_error))),
        WaitOutcome::TimedOut | WaitOutcome::Unknown => {
            return Err(app_error("FFMPEG_FAILED", "无法读取 FFmpeg 进程状态。"));
        }
    }

    let frame_count = count_frames(&dir);
    if frame_count == 0 {
        return Err(app_error("NO_FRAMES", "所选片段没有可用的画面帧。"));
    }
    if frame_count > frame_edits::MAX_FRAME_COUNT {
        return Err(too_many_frames(frame_count));
    }
    let signature = frame_edits::signature_with_count(&source_key, frame_count);
    let first = fs::read(dir.join(frame_file_name(0))).map_err(temp_error)?;
    let (width, height) = jpeg_dimensions(&first)
        .ok_or_else(|| app_error("FFMPEG_FAILED", "无法读取抽帧图片的尺寸。"))?;
    let frames = (0..frame_count)
        .map(|index| {
            Ok(ExtractedFrame {
                index,
                path: path_to_string(&dir.join(frame_file_name(index)))?,
                source_ms: frame_edits::frame_source_ms(plan.start_secs, index, sample_fps),
            })
        })
        .collect::<CommandResult<Vec<_>>>()?;
    // A cancel that arrived after FFmpeg exited still wins (the guard then
    // deletes the frames); once finished, the result belongs to the caller.
    reservation.finish()?;
    let dir = path_to_string(&guard.keep())?;
    report(100.0, "抽帧完成。");
    Ok(FrameSetResult {
        task_id: task_id.to_string(),
        dir,
        width,
        height,
        fps: plan.fps,
        sample_fps,
        start_secs: plan.start_secs,
        frame_count,
        signature,
        frames,
    })
}

/// Extracts the frames of the plan's clip as JPEGs (one per base-chain frame,
/// file index = frame n) into a fresh `frames/{taskId}-{seq}` directory and
/// emits `frames_progress`. Use a new task id per extraction. Cancel with
/// `cancel_render(taskId)`, also right after invoking (the cancel is kept for
/// a few seconds; `cancel_render` then still answers `TASK_NOT_FOUND`): the
/// command then fails with `CANCELLED`, unless it had already finished, in
/// which case its result must be released too. The frames stay until
/// `release_frames(dir)` or exit.
#[tauri::command]
pub(crate) async fn extract_frames(
    app: AppHandle,
    state: State<'_, RenderState>,
    plan: RenderPlan,
    task_id: String,
) -> CommandResult<FrameSetResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        validate_task_id(&task_id)?;
        let root = instance_root()?;
        let report = |progress: f32, message: &str| {
            let _ = app.emit(
                "frames_progress",
                FramesProgress {
                    task_id: task_id.clone(),
                    progress: progress.clamp(0.0, 100.0),
                    message: message.to_string(),
                },
            );
        };
        run_extract_frames(&state, plan, &task_id, &root, &report)
    })
    .await
    .map_err(blocking_task_error)?
}

// ---------------------------------------------------------------------------
// release_frames

/// `fs::canonicalize` that also works for paths that do not exist (any more):
/// the longest existing ancestor is canonicalized and the rest appended.
fn canonicalize_lenient(path: &Path) -> io::Result<PathBuf> {
    match fs::canonicalize(path) {
        Ok(canonical) => Ok(canonical),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
                return Err(error);
            };
            Ok(canonicalize_lenient(parent)?.join(name))
        }
        Err(error) => Err(error),
    }
}

/// Deletes `dir` if it lies strictly inside `{root}/frames/` (after resolving
/// symlinks); a directory that no longer exists is fine.
pub(crate) fn release_frames_in(root: &Path, dir: &str) -> CommandResult<()> {
    let invalid = || app_error("INVALID_FRAMES_DIR", "只能释放本次运行创建的抽帧目录。");
    let requested = Path::new(dir);
    if dir.trim().is_empty()
        || !requested.is_absolute()
        || requested
            .components()
            .any(|component| matches!(component, Component::ParentDir | Component::CurDir))
    {
        return Err(invalid());
    }
    let frames_root = canonicalize_lenient(&root.join(FRAMES_DIR)).map_err(|_| invalid())?;
    let target = canonicalize_lenient(requested).map_err(|_| invalid())?;
    if !target.starts_with(&frames_root) || target == frames_root {
        return Err(invalid());
    }
    match fs::symlink_metadata(&target) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(&target)
            .map_err(|error| app_error("RELEASE_FAILED", format!("无法删除抽帧目录：{error}"))),
        Ok(_) => Err(invalid()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(app_error("RELEASE_FAILED", format!("无法访问抽帧目录：{error}"))),
    }
}

/// Deletes a frame directory returned by `extract_frames`.
#[tauri::command]
pub(crate) async fn release_frames(dir: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || release_frames_in(&instance_root()?, &dir))
        .await
        .map_err(blocking_task_error)?
}

// ---------------------------------------------------------------------------
// render_frame_preview

fn next_preview_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    format!("preview-{}-{}", now_nanos(), COUNTER.fetch_add(1, Ordering::Relaxed))
}

/// Same inputs as the export, the preview graph, and exactly one PNG on stdout.
fn preview_args(plan: &RenderPlan, hw_info: &HardwareAccelerationInfo, graph: String) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostats"]
        .map(String::from)
        .to_vec();
    args.extend(input_args(plan, hw_info));
    args.extend(sticker_input_args(plan));
    args.extend(
        [
            "-filter_complex",
            &graph,
            "-map",
            "[vout]",
            "-an",
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-c:v",
            "png",
            "-",
        ]
        .map(String::from),
    );
    args
}

/// Blocking body of `render_frame_preview` without a caller task id; graph
/// files go under `root` (or this instance's root when `None`).
#[cfg(test)]
pub(crate) fn run_frame_preview(
    state: &RenderState,
    plan: RenderPlan,
    frame_index: u32,
    root: Option<&Path>,
) -> CommandResult<String> {
    run_frame_preview_task(state, plan, frame_index, root, None)
}

fn preview_cancelled_error() -> AppError {
    app_error("CANCELLED", "单帧渲染已取消。")
}

/// Blocking body of `render_frame_preview`. With `task_id` the preview is
/// reserved and registered under that id, so `cancel_render(taskId)` stops it
/// (also before FFmpeg starts, or right after invoking: the early cancel is
/// kept like an extraction's); without one an internal id is used.
pub(crate) fn run_frame_preview_task(
    state: &RenderState,
    mut plan: RenderPlan,
    frame_index: u32,
    root: Option<&Path>,
    task_id: Option<&str>,
) -> CommandResult<String> {
    let reservation = match task_id {
        Some(id) => {
            validate_task_id(id)?;
            Some(TaskReservation::acquire(state, id).map_err(|error| {
                if error.code == "CANCELLED" {
                    preview_cancelled_error()
                } else {
                    error
                }
            })?)
        }
        None => None,
    };
    let media = probe_media(Path::new(&plan.input_path))?;
    fill_source_size(&mut plan, &media);
    validate_preview_plan(&plan, &media)?;
    // With a frame set its count is exact. Without one, every index the base
    // chain can produce is allowed (the estimate is often one frame short); an
    // index past the real end selects nothing and is reported below.
    let (frame_limit, known_count) = match &plan.frame_edits {
        Some(edits) => (edits.frame_count, true),
        None => (
            frame_edits::max_frame_count(
                plan.start_secs,
                plan.end_secs,
                frame_edits::sample_fps(plan.fps, plan.video_filter.as_deref()),
                media.fps,
            ),
            false,
        ),
    };
    let out_of_range = || {
        let message = if known_count {
            format!("帧号 {frame_index} 超出范围（共 {frame_limit} 帧）。")
        } else {
            format!("帧号 {frame_index} 超出所选片段的帧范围。")
        };
        app_error("FRAME_OUT_OF_RANGE", message)
    };
    if frame_index >= frame_limit {
        return Err(out_of_range());
    }

    let preview_id = task_id.map(str::to_string).unwrap_or_else(next_preview_id);
    let has_edits = plan.frame_edits.is_some();
    let mut args = preview_args(&plan, cached_hardware_info(), build_preview_graph(&plan, frame_index));
    let graph_file = match root {
        Some(root) => use_graph_file_in(&mut args, has_edits, root, &preview_id)?,
        None => use_graph_file_if_needed(&mut args, has_edits, &preview_id)?,
    };
    if reservation.as_ref().is_some_and(TaskReservation::is_cancelled) {
        return Err(preview_cancelled_error());
    }
    let mut child = spawn_ffmpeg(&args)?;
    let png_reader = child.stdout.take().map(|mut stdout| {
        thread::spawn(move || {
            let mut png = Vec::new();
            let _ = stdout.read_to_end(&mut png);
            png
        })
    });
    let errors = spawn_last_line_reader(child.stderr.take());
    let process = ManagedProcess {
        child: Arc::new(Mutex::new(child)),
        cancelled: reservation
            .as_ref()
            .map(|reservation| reservation.cancelled.clone())
            .unwrap_or_else(|| Arc::new(AtomicBool::new(false))),
        output: None,
    };
    // Registered so the exit hook (and `cancel_render` with the caller's id) can kill it.
    if let Err(error) = register_process(state, &preview_id, &process) {
        kill_and_reap(&process);
        return Err(error);
    }
    if process.cancelled.load(Ordering::SeqCst) {
        // Cancelled between the check above and the registration.
        kill_and_reap(&process);
    }
    let outcome = wait_for_exit(
        &process.child,
        Duration::from_millis(15),
        Some(Instant::now() + PREVIEW_TIMEOUT),
    );
    if matches!(outcome, WaitOutcome::TimedOut | WaitOutcome::Unknown) {
        kill_and_reap(&process);
    }
    drop(graph_file);
    let png = png_reader
        .and_then(|reader| reader.join().ok())
        .unwrap_or_default();
    let last_error = join_last_line(errors);
    unregister_process(state, &preview_id);
    // A cancel after the registration ended still marks the result as unwanted.
    drop(reservation);

    match outcome {
        _ if process.cancelled.load(Ordering::SeqCst) => Err(preview_cancelled_error()),
        WaitOutcome::TimedOut => Err(app_error("TIMEOUT", "单帧渲染超过 30 秒，已停止。")),
        WaitOutcome::Unknown => Err(app_error("FFMPEG_FAILED", "无法读取 FFmpeg 进程状态。")),
        WaitOutcome::Exited(status) if !status.success() => {
            Err(app_error("FFMPEG_FAILED", trim_error(last_error)))
        }
        // The clip has fewer frames than expected: nothing was selected.
        WaitOutcome::Exited(_) if png.is_empty() => Err(out_of_range()),
        WaitOutcome::Exited(_) => Ok(format!("data:image/png;base64,{}", BASE64.encode(&png))),
    }
}

/// Renders source-order frame `frameIndex` exactly as the export would before
/// timing, reverse and the format tail (GIF palette is not applied), as a PNG data URL.
/// With an optional `taskId` it can be stopped with `cancel_render(taskId)` (then `CANCELLED`).
#[tauri::command]
pub(crate) async fn render_frame_preview(
    state: State<'_, RenderState>,
    plan: RenderPlan,
    frame_index: u32,
    task_id: Option<String>,
) -> CommandResult<String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        run_frame_preview_task(&state, plan, frame_index, None, task_id.as_deref())
    })
        .await
        .map_err(blocking_task_error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Fresh scratch directory for one test; removed when dropped.
    fn scratch(name: &str) -> TempDirGuard {
        let dir = env::temp_dir().join(format!("meme-studio-test-{name}-{}", now_nanos()));
        fs::create_dir_all(&dir).unwrap();
        TempDirGuard::new(dir)
    }

    fn code(result: CommandResult<()>) -> String {
        result.err().map(|error| error.code).unwrap_or_default()
    }

    #[test]
    fn validates_task_ids() {
        for id in ["a", "frames-1", "Frames_2-x", &"x".repeat(64)] {
            assert!(validate_task_id(id).is_ok(), "{id}");
        }
        for id in ["", &"x".repeat(65), "../x", "a/b", "a\\b", "a b", "a.b", ".", "..", "帧", "a\0"] {
            assert_eq!(code(validate_task_id(id)), "INVALID_TASK_ID", "{id:?}");
        }
    }

    #[test]
    fn task_ids_cannot_be_reused_while_running() {
        let state = RenderState::default();
        let first = TaskReservation::acquire(&state, "frames-dup").unwrap();
        assert_eq!(
            TaskReservation::acquire(&state, "frames-dup").err().unwrap().code,
            "INVALID_TASK_ID"
        );
        // A cancel before FFmpeg is registered reaches the reservation.
        assert!(!first.is_cancelled());
        assert!(cancel_frame_task(&state, "frames-dup"));
        assert!(first.is_cancelled());
        // Reservations belong to their RenderState.
        assert!(TaskReservation::acquire(&RenderState::default(), "frames-dup").is_ok());
        drop(first);
        assert!(TaskReservation::acquire(&state, "frames-dup").is_ok());
    }

    #[test]
    fn previews_with_a_task_id_honour_cancels_before_ffmpeg_starts() {
        let state = RenderState::default();
        let plan = RenderPlan {
            input_path: "/nonexistent/meme-studio-preview.mp4".to_string(),
            ..Default::default()
        };
        // cancel_render right after render_frame_preview: CANCELLED before probing.
        assert!(!cancel_frame_task(&state, "preview-early"));
        let error = run_frame_preview_task(&state, plan.clone(), 0, None, Some("preview-early")).unwrap_err();
        assert_eq!((error.code.as_str(), error.message.as_str()), ("CANCELLED", "单帧渲染已取消。"));
        // An invalid id is rejected; a valid one gets past the reservation and
        // fails on the missing input, leaving no reservation or process behind.
        assert_eq!(
            run_frame_preview_task(&state, plan.clone(), 0, None, Some("../x")).unwrap_err().code,
            "INVALID_TASK_ID"
        );
        assert_ne!(
            run_frame_preview_task(&state, plan, 0, None, Some("preview-1")).unwrap_err().code,
            "CANCELLED"
        );
        assert!(lock_tasks(&state.frame_tasks).active.is_empty());
        assert!(state.processes.lock().unwrap().is_empty());
    }

    #[test]
    fn cancels_before_the_reservation_are_kept_briefly() {
        let state = RenderState::default();
        // cancel_render right after extract_frames, before the command reserved the id.
        assert!(!cancel_frame_task(&state, "early"));
        assert_eq!(TaskReservation::acquire(&state, "early").err().unwrap().code, "CANCELLED");
        // The cancel is consumed: a new extraction with that id runs.
        assert!(TaskReservation::acquire(&state, "early").is_ok());
        // Invalid ids are never remembered; old cancels expire.
        assert!(!cancel_frame_task(&state, "../x"));
        assert!(lock_tasks(&state.frame_tasks).early_cancels.is_empty());
        assert!(!cancel_frame_task(&state, "late"));
        lock_tasks(&state.frame_tasks).early_cancels[0].1 -= EARLY_CANCEL_TTL;
        assert!(TaskReservation::acquire(&state, "late").is_ok());
        for index in 0..MAX_EARLY_CANCELS + 5 {
            cancel_frame_task(&state, &format!("finished-{index}"));
        }
        assert_eq!(lock_tasks(&state.frame_tasks).early_cancels.len(), MAX_EARLY_CANCELS);

        // A cancel while the task runs wins over its result; after finish it does not.
        let running = TaskReservation::acquire(&state, "running").unwrap();
        assert!(cancel_frame_task(&state, "running"));
        assert_eq!(running.finish().err().unwrap().code, "CANCELLED");
        let done = TaskReservation::acquire(&state, "done").unwrap();
        assert!(done.finish().is_ok());
        assert!(!cancel_frame_task(&state, "done"), "a finished task is not found");

        // The exit hook flags reservations; afterwards nothing can be reserved.
        let pending = TaskReservation::acquire(&state, "pending").unwrap();
        state.closing.store(true, Ordering::SeqCst);
        cancel_all_frame_tasks(&state);
        assert!(pending.is_cancelled());
        let dir = scratch("closing");
        assert_eq!(pending.create_dir(&dir.path().join("frames").join("pending-1")).err().unwrap().code, "CANCELLED");
        assert!(!dir.path().join("frames").exists());
        assert_eq!(TaskReservation::acquire(&state, "fresh").err().unwrap().code, "CANCELLED");
    }

    /// `sleep 30` registered like an FFmpeg process of `RenderState`.
    #[cfg(unix)]
    fn sleeper(state: &RenderState, task_id: &str, output: Option<PathBuf>) -> CommandResult<ManagedProcess> {
        let child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
        let process = ManagedProcess {
            child: Arc::new(Mutex::new(child)),
            cancelled: Arc::new(AtomicBool::new(false)),
            output,
        };
        match register_process(state, task_id, &process) {
            Ok(()) => Ok(process),
            Err(error) => {
                kill_and_reap(&process);
                Err(error)
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn exit_hook_stops_everything_and_deletes_unreported_exports() {
        let scratch = scratch("exit-hook");
        let state = RenderState::default();
        let partial = scratch.path().join("partial.mp4");
        fs::write(&partial, b"truncated").unwrap();
        let export = sleeper(&state, "render-1", Some(partial.clone())).unwrap();
        let preview = sleeper(&state, "preview-1", None).unwrap();
        let unrelated = scratch.path().join("keep.mp4");
        fs::write(&unrelated, b"x").unwrap();
        // An extraction that reserved its id but has not started FFmpeg yet.
        let pending = TaskReservation::acquire(&state, "frames-1").unwrap();

        crate::shutdown_processes(&state);
        for process in [&export, &preview] {
            assert!(process.cancelled.load(Ordering::SeqCst));
            assert!(process.child.lock().unwrap().try_wait().unwrap().is_some(), "killed and reaped");
        }
        assert!(!partial.exists(), "the export's output is deleted by the hook itself");
        assert!(unrelated.exists());
        assert!(pending.is_cancelled());
        assert_eq!(pending.finish().err().unwrap().code, "CANCELLED");
        // Nothing new can start.
        assert_eq!(sleeper(&state, "render-2", None).err().unwrap().code, "CANCELLED");
        assert_eq!(TaskReservation::acquire(&state, "frames-2").err().unwrap().code, "CANCELLED");
    }

    #[test]
    fn image2_pattern_escapes_percent_signs() {
        let dir = Path::new("tmp").join("50%off").join("a%dz");
        let expected = Path::new("tmp").join("50%%off").join("a%%dz").join("frame_%05d.jpg");
        assert_eq!(image2_pattern(&dir).unwrap(), expected.to_str().unwrap());
        let plain = Path::new("tmp").join("frames").join("clip-1");
        assert_eq!(image2_pattern(&plain).unwrap(), plain.join("frame_%05d.jpg").to_str().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn temp_base_is_a_private_directory_of_this_user() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path| fs::symlink_metadata(path).unwrap().mode() & 0o777;
        let temp = scratch("base");
        let uid = fs::metadata(temp.path()).unwrap().uid();
        let base = private_base_in(temp.path()).unwrap();
        assert_eq!(base, temp.path().join(format!("meme-studio-{uid}")));
        assert_eq!(mode(&base), 0o700);
        assert_eq!(private_base_in(temp.path()).unwrap(), base, "reused while private");
        let entries = || fs::read_dir(temp.path()).unwrap().count();
        assert_eq!(entries(), 1, "the uid probe is removed");

        // Every level below is private as well.
        let instance = create_instance_root_in(&base.join("instances")).unwrap();
        assert_eq!(mode(&base.join("instances")), 0o700);
        assert_eq!(mode(&instance.root), 0o700);
        drop(instance);

        // A base other users can enter (left by someone else in a shared /tmp,
        // or loosened) is never used: a fresh private one is.
        fs::set_permissions(&base, fs::Permissions::from_mode(0o755)).unwrap();
        let fresh = private_base_in(temp.path()).unwrap();
        assert_ne!(fresh, base);
        let name = fresh.file_name().unwrap().to_str().unwrap().to_string();
        assert!(name.starts_with(&format!("meme-studio-{uid}-")), "{name}");
        assert_eq!(mode(&fresh), 0o700);

        // Neither is a symlink planted under the expected name.
        let other = scratch("base-link");
        let target = other.path().join("target");
        create_private_dir(&target).unwrap();
        std::os::unix::fs::symlink(&target, other.path().join(format!("meme-studio-{uid}"))).unwrap();
        let fresh = private_base_in(other.path()).unwrap();
        assert!(fs::symlink_metadata(&fresh).unwrap().is_dir());
        assert_ne!(fresh, other.path().join(format!("meme-studio-{uid}")));
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0, "nothing is created through the link");
    }

    #[test]
    fn guard_removes_dirs_and_files_unless_kept() {
        let scratch = scratch("guard");
        let dir = scratch.path().join("task");
        fs::create_dir_all(dir.join("nested")).unwrap();
        fs::write(dir.join("nested/frame.jpg"), b"x").unwrap();
        drop(TempDirGuard::new(dir.clone()));
        assert!(!dir.exists());

        let file = scratch.path().join("graph.txt");
        fs::write(&file, b"g").unwrap();
        drop(TempDirGuard::new(file.clone()));
        assert!(!file.exists());

        fs::create_dir_all(&dir).unwrap();
        assert_eq!(TempDirGuard::new(dir.clone()).keep(), dir);
        assert!(dir.exists());
        // A missing path is not an error.
        drop(TempDirGuard::new(scratch.path().join("missing")));
    }

    #[test]
    fn release_frames_only_accepts_dirs_inside_the_frames_root() {
        let scratch = scratch("release");
        let root = scratch.path().join("1-1");
        let frames = root.join(FRAMES_DIR);
        let task = frames.join("task-1");
        let outside = scratch.path().join("outside");
        fs::create_dir_all(&task).unwrap();
        fs::write(task.join(frame_file_name(0)), b"x").unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"x").unwrap();
        let release = |dir: &Path| code(release_frames_in(&root, dir.to_str().unwrap()));

        assert_eq!(release(&outside), "INVALID_FRAMES_DIR");
        assert_eq!(release(&task.join("..").join("..").join("..").join("outside")), "INVALID_FRAMES_DIR");
        assert_eq!(release(&task.join("..")), "INVALID_FRAMES_DIR");
        assert_eq!(release(&frames), "INVALID_FRAMES_DIR");
        assert_eq!(release(&root), "INVALID_FRAMES_DIR");
        assert_eq!(release(Path::new("frames/task-1")), "INVALID_FRAMES_DIR");
        assert_eq!(code(release_frames_in(&root, "")), "INVALID_FRAMES_DIR");
        assert_eq!(release(&scratch.path().join("missing-outside")), "INVALID_FRAMES_DIR");
        // A file inside the frames root is not a frame directory.
        fs::write(frames.join("stray.txt"), b"x").unwrap();
        assert_eq!(release(&frames.join("stray.txt")), "INVALID_FRAMES_DIR");
        assert!(frames.join("stray.txt").exists());

        #[cfg(unix)]
        {
            let link = frames.join("escape");
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert_eq!(release(&link), "INVALID_FRAMES_DIR");
            assert!(link.exists());
            let dangling = frames.join("dangling");
            std::os::unix::fs::symlink(scratch.path().join("nowhere"), &dangling).unwrap();
            assert_eq!(release(&dangling), "INVALID_FRAMES_DIR");
        }
        assert!(outside.join("keep.txt").exists());

        assert_eq!(release(&task), "");
        assert!(!task.exists());
        // Releasing twice (or a directory that was never created) is fine.
        assert_eq!(release(&task), "");
        assert_eq!(release(&frames.join("never-created")), "");
        assert!(frames.exists());
    }

    #[test]
    fn instance_root_holds_an_exclusive_lock() {
        let scratch = scratch("instance");
        let instances = scratch.path().join("instances");
        let instance = create_instance_root_in(&instances).unwrap();
        let name = instance.root.file_name().unwrap().to_owned();
        assert!(is_instance_dir_name(&name));
        assert!(name.to_str().unwrap().starts_with(&format!("{}-", std::process::id())));
        let other = File::open(instance.root.join(LOCK_FILE)).unwrap();
        assert!(matches!(other.try_lock(), Err(TryLockError::WouldBlock)));
        drop(other);

        let later = SystemTime::now() + Duration::from_secs(3 * 60 * 60);
        assert_eq!(sweep_instances_in(&instances, None, later).unwrap(), 0);
        assert!(instance.root.exists());
        let root = instance.root.clone();
        drop(instance);
        assert_eq!(sweep_after_unlock(&instances, None, later), 1);
        assert!(!root.exists());
    }

    /// Sweep right after a lock was dropped. Other tests spawn processes
    /// concurrently, and a child being spawned briefly shares every open file
    /// (and with it the lock) until its exec closes the CLOEXEC descriptors, so
    /// the release can take a moment to become visible.
    fn sweep_after_unlock(instances: &Path, keep: Option<&Path>, now: SystemTime) -> usize {
        for _ in 0..200 {
            let removed = sweep_instances_in(instances, keep, now).unwrap();
            if removed > 0 {
                return removed;
            }
            thread::sleep(Duration::from_millis(10));
        }
        0
    }

    /// The only test that touches the process-global instance root (it ends closed).
    #[test]
    fn global_instance_root_lifecycle() {
        let root = instance_root().unwrap();
        assert_eq!(instance_root().unwrap(), root, "created once");
        assert_eq!(root.parent().unwrap(), instances_dir().unwrap().as_path());
        assert_eq!(current_instance_root().as_deref(), Some(root.as_path()));
        let other = File::open(root.join(LOCK_FILE)).unwrap();
        assert!(matches!(other.try_lock(), Err(TryLockError::WouldBlock)));
        drop(other);

        let mut args: Vec<String> = ["-filter_complex", "[0:v]null[vout]"].map(String::from).to_vec();
        let graph = use_graph_file_if_needed(&mut args, true, "render-global").unwrap().unwrap();
        assert!(graph.path().starts_with(root.join(GRAPHS_DIR)));
        let mut short: Vec<String> = ["-filter_complex", "[0:v]null[vout]"].map(String::from).to_vec();
        assert!(use_graph_file_if_needed(&mut short, false, "render-short").unwrap().is_none());

        cleanup_instance_root();
        assert!(!root.exists());
        drop(graph); // the file is already gone with the root
        assert_eq!(instance_root().err().unwrap().code, "TEMP_DIR_UNAVAILABLE");
        assert!(current_instance_root().is_none());
        cleanup_instance_root(); // idempotent
    }

    #[test]
    fn sweep_removes_dead_instances_and_keeps_live_ones() {
        let scratch = scratch("sweep");
        let instances = scratch.path().join("instances");
        let make = |name: &str, with_lock: bool| {
            let dir = instances.join(name);
            fs::create_dir_all(dir.join(FRAMES_DIR).join("t")).unwrap();
            fs::write(dir.join(FRAMES_DIR).join("t").join(frame_file_name(0)), b"x").unwrap();
            if with_lock {
                fs::write(dir.join(LOCK_FILE), b"").unwrap();
            }
            dir
        };
        let dead = make("100-1", true);
        let live = make("200-2", true);
        let unlocked = make("300-3", false);
        let own = make("400-4", true);
        let foreign = make("keep-me", true);
        fs::write(instances.join("500-5"), b"not a dir").unwrap();
        // The running instance holds its lock through another handle.
        let live_lock = File::open(live.join(LOCK_FILE)).unwrap();
        live_lock.try_lock().unwrap();
        #[cfg(unix)]
        let target = {
            let target = scratch.path().join("symlink-target");
            fs::create_dir_all(&target).unwrap();
            std::os::unix::fs::symlink(&target, instances.join("600-6")).unwrap();
            target
        };

        let now = SystemTime::now();
        // Within the grace period nothing is removed, even with an unlocked `.lock`.
        assert_eq!(sweep_instances_in(&instances, Some(&own), now).unwrap(), 0);
        assert!(dead.exists());

        let soon = now + Duration::from_secs(2 * 60);
        assert_eq!(sweep_instances_in(&instances, Some(&own), soon).unwrap(), 1);
        assert!(!dead.exists());
        assert!(live.exists());
        assert!(unlocked.exists(), "no lock and younger than an hour");

        let later = now + Duration::from_secs(2 * 60 * 60);
        assert_eq!(sweep_instances_in(&instances, Some(&own), later).unwrap(), 1);
        assert!(!unlocked.exists());
        assert!(live.exists());
        assert!(own.exists(), "the caller's own root is never swept");
        assert!(foreign.exists(), "only {{pid}}-{{nanos}} directories are considered");
        assert!(instances.join("500-5").exists());
        #[cfg(unix)]
        {
            assert!(instances.join("600-6").exists());
            assert!(target.exists());
        }

        drop(live_lock);
        assert_eq!(sweep_after_unlock(&instances, Some(&own), later), 1);
        assert!(!live.exists());
        // A missing instances directory is not an error.
        assert_eq!(
            sweep_instances_in(&scratch.path().join("missing"), None, later).unwrap(),
            0
        );
    }

    #[test]
    fn graph_file_threshold_and_switch() {
        assert!(!needs_graph_file(false, &"x".repeat(GRAPH_FILE_THRESHOLD)));
        assert!(needs_graph_file(false, &"x".repeat(GRAPH_FILE_THRESHOLD + 1)));
        assert!(needs_graph_file(true, "[0:v]null[vout]"));

        let scratch = scratch("graph");
        let args = |graph: &str| -> Vec<String> {
            ["-i", "in.mp4", "-filter_complex", graph, "-map", "[vout]", "out.gif"]
                .map(String::from)
                .to_vec()
        };
        let short = "[0:v]fps=10[vout]";
        let mut inline = args(short);
        assert!(use_graph_file_in(&mut inline, false, scratch.path(), "render-1").unwrap().is_none());
        assert_eq!(inline, args(short));
        assert!(!scratch.path().join(GRAPHS_DIR).exists());

        let long = format!("[0:v]{}null[vout]", "null,".repeat(2000));
        for (graph, edits) in [(long.as_str(), false), (short, true)] {
            let mut switched = args(graph);
            let guard = use_graph_file_in(&mut switched, edits, scratch.path(), "render-2")
                .unwrap()
                .expect("graph file");
            let path = scratch.path().join(GRAPHS_DIR).join("render-2.txt");
            assert_eq!(guard.path(), path.as_path());
            assert_eq!(&switched[2..4], ["-/filter_complex".to_string(), path_to_string(&path).unwrap()]);
            assert!(!switched.iter().any(|arg| arg == "-filter_complex"));
            assert_eq!(fs::read_to_string(&path).unwrap(), graph);
            drop(guard);
            assert!(!path.exists());
        }

        // No graph argument: nothing to do.
        let mut plain: Vec<String> = ["-i", "in.mp4", "out.jpg"].map(String::from).to_vec();
        assert!(use_graph_file_in(&mut plain, true, scratch.path(), "render-3").unwrap().is_none());
        // The task id names the file, so it is validated.
        let mut bad = args(short);
        assert_eq!(
            use_graph_file_in(&mut bad, true, scratch.path(), "../x").err().unwrap().code,
            "INVALID_TASK_ID"
        );
    }

    #[test]
    fn frame_set_result_uses_camel_case() {
        let result = FrameSetResult {
            task_id: "frames-1".to_string(),
            dir: "/tmp/f".to_string(),
            width: 320,
            height: 180,
            fps: 10,
            sample_fps: 5.0,
            start_secs: 1.5,
            frame_count: 1,
            signature: "v1:1:2:1500:2500:10:fast2x".to_string(),
            frames: vec![ExtractedFrame {
                index: 0,
                path: "/tmp/f/frame_00000.jpg".to_string(),
                source_ms: 1500,
            }],
        };
        let value = serde_json::to_value(&result).unwrap();
        let mut keys: Vec<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["dir", "fps", "frameCount", "frames", "height", "sampleFps", "signature", "startSecs", "taskId", "width"]
        );
        assert_eq!(
            value["frames"][0],
            serde_json::json!({"index": 0, "path": "/tmp/f/frame_00000.jpg", "sourceMs": 1500})
        );
        let progress = serde_json::to_value(FramesProgress {
            task_id: "frames-1".to_string(),
            progress: 50.0,
            message: "m".to_string(),
        })
        .unwrap();
        assert_eq!(progress, serde_json::json!({"taskId": "frames-1", "progress": 50.0, "message": "m"}));
    }

    #[test]
    fn reads_jpeg_dimensions_from_the_sof_marker() {
        // SOI, APP0 (len 16), DQT stub (len 4), SOF0 320x180, EOI
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        jpeg.extend([0u8; 14]);
        jpeg.extend([0xFF, 0xDB, 0x00, 0x04, 0x00, 0x00]);
        jpeg.extend([0xFF, 0xC0, 0x00, 0x11, 0x08, 0x00, 0xB4, 0x01, 0x40, 0x03]);
        jpeg.extend([0u8; 9]);
        jpeg.extend([0xFF, 0xD9]);
        assert_eq!(jpeg_dimensions(&jpeg), Some((320, 180)));
        // Progressive SOF2 works too; DHT (0xC4) is not a SOF.
        let mut progressive = vec![0xFF, 0xD8, 0xFF, 0xC4, 0x00, 0x02, 0xFF, 0xC2, 0x00, 0x11, 0x08, 0x00, 0x24, 0x00, 0x40];
        progressive.extend([0u8; 12]);
        assert_eq!(jpeg_dimensions(&progressive), Some((64, 36)));
        assert_eq!(jpeg_dimensions(b"\x89PNG\r\n"), None);
        assert_eq!(jpeg_dimensions(&[0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02]), None);
        assert_eq!(jpeg_dimensions(&[0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08]), None);
    }

    #[test]
    fn extract_and_preview_args_share_the_export_inputs() {
        let hw = HardwareAccelerationInfo {
            supported: true,
            engine: "VideoToolbox".to_string(),
            encoder: "h264_videotoolbox".to_string(),
            description: String::new(),
        };
        let plan = RenderPlan {
            input_path: "in put.mp4".to_string(),
            output_path: "out.gif".to_string(),
            start_secs: 1.5,
            end_secs: 3.5,
            output_width: 320,
            fps: 10,
            video_filter: Some("fast2x".to_string()),
            image_overlay: Some(crate::ImageOverlay {
                path: "s.png".to_string(),
                x: 0,
                y: 0,
                width: 10,
            }),
            ..Default::default()
        };
        let export = crate::build_ffmpeg_args_with_hw(&plan, &hw);
        let inputs = input_args(&plan, &hw);
        assert_eq!(inputs, ["-hwaccel", "auto", "-ss", "1.500", "-t", "2.000", "-i", "in put.mp4"]);
        let position = |args: &[String]| args.windows(inputs.len()).position(|window| window == inputs.as_slice());
        assert!(position(&export).is_some());

        let extract = extract_args(&plan, &hw, "/t/frames/x/frame_%05d.jpg".to_string());
        assert!(position(&extract).is_some());
        assert!(extract.ends_with(
            &[
                "-filter_complex",
                "[0:v]scale=320:-1:flags=lanczos,setpts=0.5*PTS,fps=10[vout]",
                "-map",
                "[vout]",
                "-an",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "yuvj420p",
                "-start_number",
                "0",
                "-q:v",
                "2",
                "-f",
                "image2",
                "/t/frames/x/frame_%05d.jpg",
            ]
            .map(String::from)
        ));

        let preview = preview_args(&plan, &hw, "G".to_string());
        assert!(position(&preview).is_some());
        assert!(preview.windows(4).any(|w| w == ["-loop", "1", "-i", "s.png"]));
        assert!(preview.ends_with(
            &["-filter_complex", "G", "-map", "[vout]", "-an", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]
                .map(String::from)
        ));

        let disabled = RenderPlan { hw_accel: Some("disabled".to_string()), ..plan };
        assert_eq!(input_args(&disabled, &hw)[0], "-ss");
    }
}
