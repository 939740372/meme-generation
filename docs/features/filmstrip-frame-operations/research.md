# 胶片条直接操作（帧删除、复制粘贴、批量多选与拖拽排序） — 需求调研

状态：`ready-to-merge`

## 1. 背景与痛点

现有逐帧模式虽已支持单帧画质/特效覆盖、逐帧文字、跳帧（“导出时跳过”）与原地定格，但存在明显体验短板：
1. 跳帧入口藏在右侧检查器，且无法直观从胶片条移除；
2. 仅支持连续区间选择（`Shift + 点击`），不能 `Cmd/Ctrl + 点击` 跳选不连续的多帧；
3. 底层 `FrameEdits` 仅支持 `skippedFrames` 与原地 `holds`，无法复制单帧或一堆帧并粘贴/插入到其他任意位置，也无法拖拽重排帧顺序。

## 2. 技术可行性验证（基于捆绑 FFmpeg 9.0.2 实测）

- 在 `FrameEdits` 增加可选字段 `frame_sequence: Option<Vec<u32>>`（范围 `1..=MAX_OUTPUT_FRAMES`，每项为源帧索引 `0..frame_count`）。
- 贪心分段算法将任意序列分解为最少的**严格递增段**（`select='between(...)+...'`）与**同帧连续重复段**（`select='eq(n,k)',loop=loop=c-1:size=1:start=0`）：
  - 删除任意数量帧（哪怕不连续）仅需 **1 段**（无 `split`/`concat`）；
  - 复制一堆帧并粘贴到别处仅需 **2~3 段**；
  - 实测 23 帧复制粘贴、7 帧乱序重复、含 `slow05x + reverse` 以及 60 段压力测试均在 <0.3s 内像素级精确输出，GIF/WebP/AVIF/MP4 全格式兼容。
- 胶片条拖拽排序使用 **Pointer Events**（6px 拖拽阈值 + 边缘自动滚动），不依赖 HTML5 `draggable`，避免与 Tauri 2 原生文件拖放（`dragDropEnabled: true`）冲突。
