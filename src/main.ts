import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";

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
  // 预览页只展示新设计系统：移除旧全局样式（其 :root 令牌与元素规则会干扰控件外观）
  document.querySelectorAll('style[data-vite-dev-id$="/src/styles.css"]').forEach((node) => node.remove());
  await import("./styles/tokens.css");
  await import("./styles/base.css");
  const { default: UiGallery } = await import("./dev/UiGallery.vue");
  createApp(UiGallery).mount("#app");
}
