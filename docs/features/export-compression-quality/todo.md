# 导出压缩画质控制 — 细化 TODO

状态：`ready-to-merge`

- [x] 在 `src-tauri/src/lib.rs` 为 `RenderPlan` 增加 `quality_level` 校验及四格式编码参数映射（含 GIF `max_colors` 压缩），完成条件是既有 93 个 Rust 单测与新增画质单测全通过
- [x] 在 `src/lib/*` 与 `src/state/*` 实现 `customQualityLevel`、`effectiveQualityLevel`、`setQualityTier`、`setQualityLevel` 及草稿/历史持久化，完成条件是预设与画质双向联动且默认档位导出计划保持向后兼容
- [x] 在 `src/components/inspector/ExportInspector.vue` 新增“压缩画质”分组（三档分段 + 精细画质滑块 + 按格式实时说明），完成条件是样式遵循设计令牌且逐帧模式下可编辑
- [x] 补充前端单元测试与 Rust 真实 FFmpeg 压缩体积验证测试，升级版本至 `0.2.3` 并通过全量检查，PR 合并至 `main`
