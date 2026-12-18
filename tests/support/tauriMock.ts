// 状态模块测试用的 Tauri IPC 替身：安装 window.__TAURI_INTERNALS__，按命令名分派到可替换的处理函数，
// 并记录每次调用。必须在导入任何 src/state 模块之前调用 installTauriMock()（isDesktop 在首次求值时缓存）。
import { register } from "node:module";

export type InvokeHandler = (args: Record<string, unknown>) => unknown;

export interface InvokeCall {
  cmd: string;
  args: Record<string, unknown>;
}

export const calls: InvokeCall[] = [];
export const handlers = new Map<string, InvokeHandler>();

let callbackSeq = 0;

/** 注册 "@/" 与无扩展名相对导入的解析钩子，并安装 IPC 替身与 localStorage。 */
export function installTauriMock(): void {
  register(new URL("./alias-hooks.mjs", import.meta.url));
  const storage = new Map<string, string>();
  const globals = globalThis as unknown as Record<string, unknown>;
  globals.localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
    clear: () => storage.clear(),
  };
  globals.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        if (cmd === "plugin:event|listen") return (callbackSeq += 1);
        if (cmd === "plugin:event|unlisten") return null;
        const handler = handlers.get(cmd);
        if (!handler) throw { code: "NOT_MOCKED", message: `no mock for ${cmd}` };
        return handler(args);
      },
      transformCallback: () => (callbackSeq += 1),
      convertFileSrc: (path: string) => `asset://localhost${path}`,
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  };
}

/** 某命令的全部调用参数。 */
export function callsOf(cmd: string): Record<string, unknown>[] {
  return calls.filter((call) => call.cmd === cmd).map((call) => call.args);
}

/** 让出事件循环若干次，等待 promise 链与 Vue 的 pre-flush 回调完成。 */
export async function settle(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 与 Rust extract_frames 同形的结果（源顺序帧号、源时间按 sampleFps 推算）。 */
export function fakeFrameSet(options: {
  taskId: string;
  dir: string;
  startSecs: number;
  fps: number;
  sampleFps?: number;
  frameCount: number;
}) {
  const sampleFps = options.sampleFps ?? options.fps;
  return {
    taskId: options.taskId,
    dir: options.dir,
    width: 320,
    height: 180,
    fps: options.fps,
    sampleFps,
    startSecs: options.startSecs,
    frameCount: options.frameCount,
    signature: `v2:1:1:${Math.round(options.startSecs * 1000)}:0:${options.fps}:normal:${options.frameCount}`,
    frames: Array.from({ length: options.frameCount }, (_, index) => ({
      index,
      path: `${options.dir}/frame_${String(index).padStart(5, "0")}.jpg`,
      sourceMs: Math.round(options.startSecs * 1000 + (index * 1000) / sampleFps),
    })),
  };
}
