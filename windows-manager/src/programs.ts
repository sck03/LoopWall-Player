import type { DeviceConfig, Project } from "./types";
import type { PlayerPreview } from "./playerPreview";

export type Program = {
  id: string;
  name: string;
  index: string;
  createdAt: number;
  bytes: number;
  count: number;
  managed: boolean;
  current: boolean;
  hidden: boolean;
  available: boolean;
  returnTarget: boolean;
};

export type Library = {
  programs: Program[];
  deviceTime: number;
  returnAt: number;
  root: string;
  currentIndex: string;
  freeBytes: number;
  primary: boolean;
  passwordEnabled: boolean;
  previewSupported?: boolean;
};

export type ProgramFile = { path: string; size: number; sha256: string };

export type LibraryAction =
  | { op: "profiles" | "probe" | "list" | "invite" | "cancelReturn" }
  | { op: "preview"; config?: DeviceConfig; thumbnail?: boolean }
  | { op: "login"; password: string; fingerprint: string; remember: boolean }
  | { op: "pair"; fingerprint: string; code: string }
  | { op: "setPassword"; password: string }
  | { op: "disablePassword" }
  | { op: "provision"; config: DeviceConfig; replace: boolean }
  | { op: "forget"; permanent: boolean }
  | { op: "play"; id: string; until: number }
  | { op: "remove"; id: string; purge: boolean }
  | { op: "restore" | "files"; id: string }
  | { op: "download"; id: string; item: ProgramFile; destination: string }
  | { op: "check"; project: Project; directory: string }
  | { op: "upload"; project: Project };

export type LibraryReply = {
  count?: number;
  bytes?: number;
  warnings?: string[];
  fingerprint?: string;
  addresses?: string[];
  library?: Library;
  remembered?: boolean;
  files?: ProgramFile[];
  uploaded?: string;
  code?: string;
  preview?: PlayerPreview;
};

export function defaultAddress(adb: string) {
  const ip = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(adb.trim())?.[1];
  return ip && ip.split(".").every((part) => String(+part) === part && +part <= 255) && ip !== "0.0.0.0"
    ? `${ip}:19876`
    : "";
}

export function deviceClock(library: Library, receivedAt: number, now: number) {
  const offset = library.deviceTime - receivedAt;
  return { estimated: now + offset, skewed: Math.abs(offset) > 120_000 };
}

// Cap long waits to the browser timer range. After an overdue snapshot wait for a
// manual refresh, so a device with a failed return cannot trigger a request loop.
export function returnRefreshDelay(library: Library, receivedAt: number, now: number) {
  if (!library.returnAt || library.returnAt <= library.deviceTime) return undefined;
  const remaining = library.returnAt - deviceClock(library, receivedAt, now).estimated;
  return Math.min(2_000_000_000, Math.max(0, remaining + 3500));
}

export const prettyPin = (value: string) =>
  value
    .toUpperCase()
    .match(/.{1,8}/g)
    ?.join("  ") || "—";

export function visiblePrograms(library: Library, hidden: boolean, search: string) {
  const query = search.trim().toLowerCase();
  return library.programs
    .filter(
      (p) => p.hidden === hidden && [p.name, p.id, p.index].some((s) => s.toLowerCase().includes(query)),
    )
    .sort(
      (a, b) =>
        Number(b.current) - Number(a.current) ||
        Number(b.returnTarget) - Number(a.returnTarget) ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    );
}

export function protection(item: Program) {
  if (item.current) return "播放中，请先切换到其他节目";
  if (item.returnTarget) return "已定时切回，请先取消定时";
  return "";
}

export function temporaryBlock(item: Program, library: Library) {
  if (!item.available || item.hidden) return "请先恢复可用的节目";
  if (!library.programs.some((p) => p.current && p.available)) return "请先播放一个可恢复的本机节目";
  if (item.current || item.returnTarget) return "请选另一个临时节目";
  return "";
}

export function displayTime(ms: number) {
  return ms ? new Date(ms).toLocaleString("zh-CN", { hour12: false }) : "—";
}

export function dateInput(ms: number) {
  const value = new Date(ms);
  return new Date(ms - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function programTitle(p: Program) {
  return p.managed ? `${p.name} · ${p.id.slice(0, 8)}` : p.name;
}

export function deliveryCopy(project: Project, name: string): Project {
  // A portable program never needs the computer's ADB configuration or imported XML.
  const used = new Set(project.regions.flatMap((region) => region.items.map((item) => item.assetId)));
  return {
    ...project,
    name,
    assets: project.assets.filter((asset) => used.has(asset.id)),
    device: { ...project.device, address: "", adbPath: "", activity: "" },
    rawSmil: undefined,
    importedXml: undefined,
  };
}
