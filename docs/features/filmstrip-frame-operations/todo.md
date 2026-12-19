# 胶片条直接操作（帧删除、复制粘贴、批量多选与拖拽排序） — 细化 TODO

状态：`ready-to-merge`

- [x] 在 `src-tauri/src/frame_edits.rs` 增加 `frame_sequence` 校验、最小分段分解与 FFmpeg 重组滤镜链，并补齐 Rust 单测
- [x] 在 `src/lib/desktop.ts`、`src/lib/frameMath.ts`、`src/state/frames.ts`、`src/state/keyboard.ts` 实现帧槽位模型、跳选/连选/全选、删除/复制/粘贴到前后/原地复制/移动/撤销/重置与快捷键
- [x] 升级 `FilmStrip.vue`、`FrameTransport.vue`、`FrameInspector.vue`，提供胶片条快捷操作栏、悬浮操作、右键菜单与 Pointer 拖拽重排
- [x] 新增前端单元测试（`tests/frameSequence.test.ts`）与真实 FFmpeg 像素顺序集成测试，跑通全量验证
