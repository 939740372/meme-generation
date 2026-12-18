# 细化 TODO：现代化桌面客户端 UI 重构 (modern-desktop-ui)

- 状态：implementing
- Feature slug：modern-desktop-ui
- 分支：feature/modern-desktop-ui
- 负责人：Claude (AI pair programmer)
- 日期：2026-12-17

每项任务都要写清动作、对象和完成条件。开发中发现范围变化时，先同步需求/设计文档。

## 1. 文档准备

- [x] 完成 research.md，补齐事实、假设、未决问题和参考资料
- [x] 完成 requirements.md，补齐范围、需求和验收标准
- [x] 完成 design.md，补齐模块、数据、错误和平台方案
- [x] 完成 implementation.md，补齐文件计划和测试计划

## 2. 基础实现

- [x] 安装 `@lucide/vue` 并配置 `@` 别名，完成条件：`pnpm build` 通过
- [x] 把 App.vue 脚本迁移到 `src/lib/{catalog,format}.ts` 与 `src/state/*.ts`，完成条件：模板未改动时类型检查通过、界面与基线截图一致、导入关系无环
- [x] 新增 `tokens.css` / `base.css`，完成条件：与 design §8.1 令牌一致
- [x] 实现 UI 基础控件与 `v-tooltip`、弹出层定位，完成条件：gallery 中各控件默认/hover/focus/disabled/选中状态正确，下拉/分段/标签页/开关支持键盘
- [x] 实现布局组件（顶栏、导轨、状态栏、结果卡片、Toast、更新弹窗），完成条件：覆盖 R1/R2/R12/R15 全部绑定
- [x] 实现画布组件（工具条、预览舞台、播控时间栏），完成条件：覆盖 R3–R6 全部绑定与拖拽，坐标换算不变
- [x] 实现检查器组件（外壳 + 四个 Tab），完成条件：覆盖 R7–R11 全部控件，控件按盘点表换为新基础控件
- [x] 实现素材面板（五个面板），完成条件：覆盖 R13 全部绑定，非模态
- [x] 实现存为模板弹窗，完成条件：覆盖 R14，回车提交、自动聚焦
- [x] 集成 App.vue 布局壳并删除旧 `styles.css`，完成条件：构建通过、无控制台错误
- [x] 窗口改为可缩放（最小 1120×720），完成条件：`tauri.conf.json` 生效

## 3. 错误和边界

- [ ] 非桌面运行时提示与禁用逻辑保持，完成条件：浏览器打开时显示提示且导入按钮行为与旧版一致
- [ ] 弹出层靠近窗口边缘自动翻转，完成条件：在检查器底部打开下拉不被裁切
- [x] `prefers-reduced-motion` 下禁用非必要动画，完成条件：base.css 中有对应规则
- [ ] 窄窗口 + 素材面板打开时画布保持 ≥ 420px，完成条件：1120×720 截图检查

## 4. 测试和验证

- [x] 执行 git diff --check
- [x] 执行 pnpm build
- [ ] 执行 Rust check
- [ ] 完成必要的桌面冒烟和功能验收（Playwright 多尺寸截图 + 交互、行为一致性审查、tauri:dev）
- [ ] 将真实结果写入 implementation.md

## 5. 合并准备

- [ ] 同步五份 feature 文档状态和内容
- [ ] 同步根目录 TODO.md
- [ ] 检查敏感文件、用户媒体和生成物未进入提交
- [ ] 确认工作区和 diff 范围清晰
- [ ] 提交；推送与 PR 合并需经用户确认（本仓库通过 PR 合并 main）
