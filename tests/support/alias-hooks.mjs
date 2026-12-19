// node --test 的模块解析钩子：把 "@/x" 映射到 src/x(.ts)，并为 src 内无扩展名的相对导入补 .ts，
// 让状态模块（vite 写法）可以在 Node 中直接加载。只用于测试，无额外依赖。
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = new URL("../../src/", import.meta.url);

function withTsExtension(url) {
  const path = fileURLToPath(url);
  if (existsSync(path) && !path.endsWith("/")) {
    if (/\.[cm]?[jt]s$/.test(path)) return url.href;
  }
  for (const candidate of [`${path}.ts`, `${path}/index.ts`]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const target = withTsExtension(new URL(specifier.slice(2), SRC));
    if (target) return { url: target, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith(SRC.href)) {
    const target = withTsExtension(new URL(specifier, context.parentURL));
    if (target) return { url: target, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
