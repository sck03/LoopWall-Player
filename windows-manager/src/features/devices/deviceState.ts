import type { DeviceConfig, DeviceInfo, RemoteEntry } from "../../types";

export type Directory = {
  epoch: number;
  path: string;
  info?: DeviceInfo;
  usage?: string;
  entries: RemoteEntry[];
  loaded: boolean;
};
export function emptyDirectory(epoch: number, config: DeviceConfig): Directory {
  return { epoch, path: config.root, entries: [], loaded: false };
}

export function directoryFor(state: Directory, epoch: number, config: DeviceConfig) {
  return state.epoch === epoch ? state : emptyDirectory(epoch, config);
}

export function breadcrumbs(root: string, path: string) {
  const base = root.replace(/\/+$/, "");
  const result = [{ path: base, name: "根目录" }];
  if (path.startsWith(base + "/")) {
    for (const name of path
      .slice(base.length + 1)
      .split("/")
      .filter(Boolean))
      result.push({ name, path: result.at(-1)!.path + "/" + name });
  }
  return result;
}

export function endpointHost(value: string) {
  const v = value.trim().toLowerCase();
  if (v.startsWith("[")) return v.slice(1, v.indexOf("]"));
  return v.split(":").length === 2 ? v.split(":")[0] : v;
}

export function differentTargets(adb: string, tls: string) {
  return !!(adb && tls && endpointHost(adb) !== endpointHost(tls));
}

export interface Backup {
  path: string;
  original: string;
  bytes: number;
  createdAt: number;
  legacy: boolean;
  protected: boolean;
}

export function eligibleBackups(backups: Backup[], keep: number) {
  const counts = new Map<string, number>();
  return backups.filter((item) => {
    const position = (counts.get(item.original) ?? 0) + 1;
    counts.set(item.original, position);
    return position > keep && !item.protected;
  });
}

const PROFILES = "loopwall.adb-profiles.v1";
export function readProfiles(): DeviceConfig[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(PROFILES) ?? "[]");
    return Array.isArray(values)
      ? values.filter(
          (value) =>
            value &&
            ["address", "adbPath", "root", "smilPath", "packageName", "activity"].every(
              (k) => typeof value[k] === "string",
            ),
        )
      : [];
  } catch {
    return [];
  }
}
export function saveProfiles(values: DeviceConfig[]) {
  localStorage.setItem(PROFILES, JSON.stringify(values));
}
