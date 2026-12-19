// 全局样式先于任何组件加载：令牌 → 基础样式，组件 <style scoped> 在其后注入并可覆盖基础规则。
import "./styles/tokens.css";
import "./styles/base.css";
import { createApp } from "vue";
import App from "./App.vue";

if (import.meta.env.DEV && location.hash === "#ui-gallery") {
  void mountUiGallery();
} else {
  createApp(App).mount("#app");
}

/**
 * 开发模式控件预览页：仅 `pnpm dev` 且地址带 `#ui-gallery` 时挂载。
 * 生产构建中 import.meta.env.DEV 恒为 false，整个分支与动态导入被剔除。
 */
async function mountUiGallery(): Promise<void> {
  const { default: UiGallery } = await import("./dev/UiGallery.vue");
  createApp(UiGallery).mount("#app");
}
