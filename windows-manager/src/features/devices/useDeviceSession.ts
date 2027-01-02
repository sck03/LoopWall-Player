import { useState } from "react";
import { call, chooseFiles, chooseFolder, savePath } from "../../api";
import {
  basename,
  formatBytes,
  joinRemote,
  type DeviceConfig,
  type DeviceInfo,
  type RemoteEntry,
} from "../../types";
import { deviceIdentity } from "../../project";
import type { Workspace } from "../editor/useWorkspace";
import { directoryFor, emptyDirectory, readProfiles, saveProfiles } from "./deviceState";

export function useDeviceSession(work: Workspace, report: (message: string) => void) {
  const { project, run, log, ask, confirm, current, deviceEpoch: epoch, edit, locked } = work;
  const config = project.device;
  const [snapshot, setSnapshot] = useState(() => emptyDirectory(epoch, config));
  const directory = directoryFor(snapshot, epoch, config);
  const [profiles, setProfiles] = useState(readProfiles);
  const target = config.address + " · " + config.root;
  function check() {
    if (current.current.deviceEpoch !== epoch) throw new Error("设备配置已变化，请重新读取目录");
  }
  function validEntry(entry: RemoteEntry) {
    check();
    if (!directory.entries.includes(entry)) throw new Error("所选项目已失效，请刷新目录");
  }
  function persist(values: DeviceConfig[]) {
    saveProfiles(values);
    setProfiles(values);
  }
  async function remember() {
    check();
    await call("save_settings", { config });
    check();
    if (config.address.trim())
      persist([config, ...profiles.filter((p) => deviceIdentity(p) !== deviceIdentity(config))]);
  }
  async function forget() {
    if (
      !(await confirm(
        "移除设备预设",
        target + "\n仅移除本机列表中的这条预设。设备与当前工程保持不变。",
        true,
        "移除预设",
      ))
    )
      return;
    await run("移除预设", async () =>
      persist(profiles.filter((p) => deviceIdentity(p) !== deviceIdentity(config))),
    );
  }
  async function read(path: string, info = directory.info) {
    check();
    const entries = await call<RemoteEntry[]>("list_directory", { config, path });
    check();
    setSnapshot({ epoch, path, info, entries, loaded: true });
    return entries.length;
  }
  function browse(path = directory.path) {
    return run(
      "读取设备目录",
      async () => {
        const n = await read(path);
        log(`已读取 ${config.address} · ${path} · ${n} 项`);
      },
      () => void browse(path),
    );
  }
  function connect() {
    return run(
      "连接设备",
      async () => {
        check();
        setSnapshot(emptyDirectory(epoch, config));
        const info = await call<DeviceInfo>("connect_device", { config });
        check();
        setSnapshot({ ...emptyDirectory(epoch, config), info });
        await read(config.root, info);
        await remember();
        log(`已连接 ${info.model || info.serial} · Player ${info.playerVersion || "版本未知"}`);
      },
      () => void connect(),
    );
  }
  async function refreshAfter(message: string) {
    check();
    setSnapshot({ ...directory, entries: [], loaded: false, usage: undefined });
    try {
      await read(directory.path);
      log(message);
    } catch (error) {
      log(message + "，目录刷新失败 · " + String(error), true);
    }
  }
  function usage(path: string) {
    return run(
      "读取空间占用",
      async () => {
        check();
        const value = await call<string>("directory_usage", { config, path });
        check();
        setSnapshot({ ...directory, usage: path + "\n" + value });
      },
      () => void usage(path),
    );
  }
  function upload(folder = false) {
    return run("上传到设备", async () => {
      const local = folder ? await chooseFolder() : (await chooseFiles(undefined, false))[0];
      if (!local) return;
      const v = await ask(
        "确认上传位置",
        target + "\n同名目标会保留备份后替换，网页目录保留内部结构。",
        [{ key: "remote", label: "设备目标路径", value: joinRemote(directory.path, basename(local)) }],
      );
      if (!v) return;
      check();
      await call("upload_path", { config, local, remote: v.remote });
      await refreshAfter("上传完成 · " + v.remote);
    });
  }
  async function newFolder() {
    const v = await ask("新建设备目录", config.address + " · " + directory.path, [
      { key: "name", label: "文件夹名称", value: "新文件夹" },
    ]);
    if (!v) return;
    await run("新建目录", async () => {
      check();
      if (!v.name.trim() || /[\\/]/.test(v.name) || [".", ".."].includes(v.name))
        throw new Error("请填写有效的单层目录名称");
      await call("create_directory", { config, path: joinRemote(directory.path, v.name) });
      await refreshAfter("目录已创建");
    });
  }
  const refs = (entry: RemoteEntry) =>
    project.assets.filter(
      (a) => a.devicePath === entry.path || a.devicePath.startsWith(entry.path + "/"),
    );
  async function rename(entry: RemoteEntry) {
    const v = await ask(
      "重命名或移动设备文件",
      target + "\n原位置 " + entry.path + "\n同名目标将被拒绝，请填写未占用的完整路径。",
      [{ key: "path", label: "新位置", value: entry.path }],
    );
    if (!v || entry.path === v.path) return;
    const affected = refs(entry);
    if (
      (locked || affected.length) &&
      !(await confirm(
        "确认变更素材位置",
        `${config.address} · ${entry.path} → ${v.path}\n` +
          (locked
            ? "原文保留模式不会改写 XML，请手动核对所有引用。"
            : "将同步更新当前工程中的设备路径 · " + affected.map((a) => a.name).join("、")),
        false,
        "继续移动",
      ))
    )
      return;
    await run("移动设备文件", async () => {
      validEntry(entry);
      await call("move_remote", { config, from: entry.path, to: v.path });
      check();
      if (!locked && affected.length) {
        const ids = new Set(affected.map((a) => a.id));
        edit((p) => ({
          ...p,
          assets: p.assets.map((a) =>
            ids.has(a.id) ? { ...a, devicePath: v.path + a.devicePath.slice(entry.path.length) } : a,
          ),
        }));
      }
      await refreshAfter("已移动到 " + v.path);
    });
  }
  async function remove(entry: RemoteEntry) {
    const affected = refs(entry);
    const description = [
      target,
      entry.path,
      entry.isDirectory ? "目录及全部子项" : "文件 · " + formatBytes(entry.size),
      affected.length
        ? "当前工程引用 · " + affected.map((a) => a.name).join("、")
        : "其他 SMIL 或网页仍可能使用此路径。",
      "永久删除后无法撤销。",
    ].join("\n");
    if (!(await confirm("永久删除设备文件", description, true, "永久删除"))) return;
    await run("删除设备文件", async () => {
      validEntry(entry);
      await call("delete_remote", { config, path: entry.path });
      await refreshAfter("已删除 " + entry.path);
    });
  }
  function download(entries: RemoteEntry[]) {
    return run("下载到电脑", async () => {
      const first = entries[0];
      if (!first) return;
      const multi = entries.length > 1;
      const folder = multi || first.isDirectory;
      const path = folder
        ? await chooseFolder()
        : await savePath(first.name, first.name.split(".").at(-1) || "dat");
      if (!path) return;
      const root = multi ? path + "/LoopWall-" + Date.now() : path;
      const seen = new Set<string>();
      for (const entry of entries) {
        const name = entry.name.toLowerCase();
        if (folder && (/[<>:"/\\|?*]/.test(name) || /[. ]$/.test(name) || seen.has(name)))
          throw new Error("本机文件名无效或重复 · " + entry.name);
        seen.add(name);
      }
      for (const [i, entry] of entries.entries()) {
        validEntry(entry);
        report(`下载 ${i + 1}/${entries.length} · ${entry.name}`);
        await call("download_path", {
          config,
          remote: entry.path,
          local: folder ? root + "/" + entry.name : path,
        });
      }
      log(`已下载 ${entries.length} 项 · ${root}`);
    });
  }
  return {
    directory,
    target,
    profiles,
    remember,
    forget,
    connect,
    browse,
    usage,
    upload,
    newFolder,
    rename,
    remove,
    download,
    check,
  };
}
export type DeviceSession = ReturnType<typeof useDeviceSession>;
