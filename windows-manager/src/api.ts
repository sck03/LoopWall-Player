import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { activity, supportsCancel } from "./features/tasks/capabilities";
import type { LibraryAction, LibraryReply } from "./programs";
export const desktop = isTauri();

export function requestLibrary(address: string, action: LibraryAction) {
  return call<LibraryReply>("manage_programs", { address, action });
}

export async function call<T = void>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!desktop) throw new Error("此操作需要 Windows 桌面版。浏览器仅用于界面预览。");
  const cancellable = supportsCancel(command, args);
  if (cancellable) activity(true);
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
  } finally {
    if (cancellable) activity(false);
  }
}
export async function chooseFiles(filters?: { name: string; extensions: string[] }[], multiple = true) {
  if (!desktop) throw new Error("请选择 Windows 桌面程序中的文件。");
  const p = await open({ multiple, filters });
  return p ? (Array.isArray(p) ? p : [p]) : [];
}
export async function chooseFolder() {
  if (!desktop) throw new Error("请选择 Windows 桌面程序中的目录。");
  return (await open({ directory: true, multiple: false })) as string | null;
}
export async function savePath(name: string, extension: string) {
  if (!desktop) throw new Error("保存功能请在 Windows 桌面程序中使用。");
  return await save({
    defaultPath: name,
    filters: [{ name: extension.toUpperCase() + " 文件", extensions: [extension] }],
  });
}
