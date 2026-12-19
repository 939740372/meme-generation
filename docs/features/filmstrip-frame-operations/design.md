# 胶片条直接操作（帧删除、复制粘贴、批量多选与拖拽排序） — 设计文档

状态：`ready-to-merge`

## 1. 数据模型

### 1.1 Rust / IPC 契约（`FrameEdits`）
- 新增可选字段 `frame_sequence: Option<Vec<u32>>`（camelCase: `frameSequence`）：
  - 源顺序（pre-reverse）帧索引数组，每项 `< frame_count`，总长 `1..=MAX_OUTPUT_FRAMES`。
  - 为 `None` 时走既有 `skipped_frames` + `holds` 逻辑，100% 向后兼容。
  - 为 `Some(seq)` 时作为权威输出序列，经 `segment_sequence(&seq)` 分解为最小 `Increasing(runs)` / `Repeat { frame, count }` 段列表（限制 `<= MAX_SEQUENCE_SEGMENTS = 192` 防极端图爆炸），生成 FFmpeg 滤镜段。

### 1.2 前端状态（`src/state/frames.ts`）
- `FrameSlot { id: string; sourceFrame: number }`：
  - `customSequence: ref<FrameSlot[] | null>` 存储源顺序槽位；为 `null` 时按 `0..N-1` 虚拟映射。
  - `visibleSlots`：按显示顺序（倒放时反向）提供给 `FilmStrip` 渲染。
  - `activeSlotIndex` + `selectedSlotIds: Set<string>` + `selectionAnchorSlot`：支持单选、连选、`Cmd/Ctrl` 跳选、全选，并自动同步 `currentFrame` 与 `selection`。
  - `frameClipboard: ref<number[]>`：按显示顺序存储已复制的源帧索引数组。
  - `sequenceUndoStack: FrameSlot[][]`：最多保留 30 步快照支持 `Cmd/Ctrl + Z`。
- 持久化：`FrameEditsBySource` 新增可选 `sequence?: number[]`（源时间毫秒数组），自动随草稿存储与恢复。

## 2. 交互与快捷键

- `FrameTransport.vue` 增加紧凑胶片编辑操作条（复制、粘贴到前/后、原地复制、删除、撤销、恢复原序，带已选帧数与剪贴板帧数提示）。
- `FilmStrip.vue`：
  - 每帧缩略图支持点击 / `Shift+点击` / `Cmd/Ctrl+点击`、悬停快捷复制/删除按钮、右键上下文菜单与 Pointer 拖拽重排（含左右插入指示线与边缘自动滚动）。
- `keyboard.ts`：逐帧模式（焦点不在输入框时）支持 `Delete`/`Backspace` 删除、`Cmd/Ctrl+C` 复制、`Cmd/Ctrl+V` 粘贴到后、`Cmd/Ctrl+D` 原地复制、`Cmd/Ctrl+Z` 撤销、`Cmd/Ctrl+A` 全选。
