# 跨平台自动化构建、Windows 加固与远程更新检查实现与测试文档 (Implementation)

- **状态**: merged
- **分支**: `feature/cross-platform-release-updater`
- **日期**: 2026-10-23

## 1. 变更文件清单

- `.github/workflows/build-release.yml`：新增 Windows (`.exe` / `.msi`) 与 macOS (`.dmg`) 双端自动化构建与 GitHub Release 发布工作流。
- `scripts/download-ffmpeg-sidecar.mjs`：放开全平台（Windows / macOS / Linux）同架构下的 FFmpeg 二进制版本与 `drawtext` 滤镜校验。
- `src-tauri/src/lib.rs`：
  - 新增 `new_hidden_command()`，在 Windows 下自动注入 `CREATE_NO_WINDOW (0x08000000)` 防止黑框闪现。
  - 升级 `detect_system_font()` 的 Windows 中文字体候选列表并统一为 `/` 分隔符，在 `path_to_string()` 中剥离 Windows `\\?\` 扩展路径前缀，新增 `windows_font_path_and_unc_prefix_compatibility` 单元测试。
- `src/lib/desktop.ts`：
  - 新增 `UpdateInfo`、`compareSemver()`、`checkGitHubUpdate()` 与 `openExternalUrl()`。
- `src/App.vue` & `src/styles.css`：
  - 顶栏新增版本与更新检查按钮（支持红点提示新版本），新增更新详情模态框与一键下载跳转。

## 2. 迁移与回滚策略

- 所有改动向后兼容；若网络离线或 GitHub API 尚未创建 Release，后台静默检查不会打断用户操作，手动检查会给出清晰的当前版本状态提示。

## 3. 自测记录

- **平台信息**：macOS (aarch64-apple-darwin)
- **测试命令与结果**：
  1. `pnpm install && pnpm build`
     - **预期结果**：`vue-tsc --noEmit` 类型检查通过，Vite 构建成功。
     - **实际结果**：通过（`dist/assets/index-BTLjsSlL.js 189.33 kB`）。
  2. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo check --manifest-path src-tauri/Cargo.toml --locked`
     - **预期结果**：Rust 编译检查通过且零警告。
     - **实际结果**：通过（`Finished dev profile in 2.11s`）。
  3. `PATH=/Users/ryantorres/.cargo/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml`
     - **预期结果**：包含新增 `windows_font_path_and_unc_prefix_compatibility` 在内的全部单元测试通过。
     - **实际结果**：通过（`41 passed; 0 failed`）。
- **已知限制**：
  - GitHub Actions 首次运行需推送到远程仓库后在 GitHub 页面点击 `Run workflow` 或推送 `v*` 标签触发。

## 4. 安装包命名与签名修复（2026-12-22，`fix/release-installer-naming-signing`，verifying）

### 4.1 变更
- `scripts/build-dmg.mjs`：DMG 改名为 `MemeStudio_<version>_aarch64.dmg`；未配置证书时补完整 ad-hoc 签名。
- `scripts/verify-bundle.mjs`：新增 `codesign --verify --deep --strict` 校验。
- `.github/workflows/build-release.yml`：Windows 安装包上传前改为英文名；Release 说明增加首次打开步骤。

### 4.2 迁移与回滚
- 应用名、安装目录和应用标识不变，用户无需迁移。回滚时还原以上三个文件即可。

### 4.3 自测记录（macOS，Apple Silicon）

| 检查 | 结果 |
| --- | --- |
| 线上 v0.2.4 DMG | 能启动；签名校验失败：`code has no resources but signature indicates they must be present` |
| `pnpm build`、`cargo check --locked` | 通过 |
| `pnpm test:unit` | 95 项全部通过 |
| `pnpm build:dmg` | 通过，生成 `MemeStudio_0.2.4_aarch64.dmg`（64.08 MB） |
| 从新 DMG 复制出 App | 签名校验通过；启动 5 秒后仍在运行；内置 ffmpeg 能导出 GIF |
| Windows 重命名步骤 | 在 macOS 上用同名空文件执行工作流中的脚本，结果正确 |

### 4.4 未覆盖
- 没有在浏览器下载后双击打开，未实际确认系统拦截弹窗的样式。
- 没有在 Windows 上安装运行；Windows 重命名步骤未在 GitHub Actions 上执行。
- ad-hoc 签名不能消除首次打开的拦截，需要 Developer ID 签名加公证；SmartScreen 需要 Windows 代码签名证书。
