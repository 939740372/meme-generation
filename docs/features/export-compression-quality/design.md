# 导出压缩画质控制 — 设计文档

状态：`ready-to-merge`

## 1. 状态与数据契约

- `src/lib/catalog.ts`：定义 `QUALITY_TIER_LEVEL: Record<PresetQuality, number> = { low: 45, medium: 75, high: 92 }`。
- `src/state/exportSettings.ts`：
  - `customQualityLevel = ref<number | null>(null)`（`null` 表示沿用 `currentQuality` 档位默认参数）。
  - `effectiveQualityLevel = computed(() => customQualityLevel.value ?? QUALITY_TIER_LEVEL[currentQuality.value])`。
  - `setQualityTier(tier)`：设置 `currentQuality = tier`，清空 `customQualityLevel`，调用 `onManualParameterChange()`。
  - `setQualityLevel(value)`：钳制到 `10..=100` 整数；若恰好等于某档默认值（45/75/92），回落到对应档位并清空 `customQualityLevel`；否则写入 `customQualityLevel` 并按阈值（`<=55` / `<=83` / `>83`）同步 `currentQuality`，调用 `onManualParameterChange()`。
- `RenderPlan` / `StudioDraft`：新增可选字段 `qualityLevel?: number`（Rust 侧 `#[serde(default)] quality_level: Option<u32>`）。

## 2. Rust 编码参数映射

当 `quality_level` 为 `None` 时：
- GIF：`low` → `max_colors=128` + `bayer:bayer_scale=3`；`medium` / `high` → 默认 256 色 + `sierra2_4a`（兼容既有精确滤镜图断言）。
- WebP / AVIF / MP4：沿用既有 `low` / `medium` / `high` 映射。

当 `quality_level` 为 `Some(q)`（`10..=100`）时：
- GIF：`max_colors = round(32 + (q - 10) * 224 / 90)`（32~256）；`dither` 按 `q <= 35`（`bayer:bayer_scale=2`）、`q <= 65`（`bayer:bayer_scale=3`）、`> 65`（`sierra2_4a`）。
- WebP：`-quality q`（10~100）。
- AVIF：`-crf round(48 - (q - 10) * 30 / 90)`（48~18）。
- MP4：`libx264/nvenc/qsv` 为 `round(34 - (q - 10) * 18 / 90)`（34~16）；`h264_videotoolbox` 为 `round(35 + (q - 10) * 50 / 90)`（35~85）。
