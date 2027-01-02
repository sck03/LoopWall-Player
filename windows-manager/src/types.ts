export type AssetKind = "image" | "video" | "web";
export interface DeviceConfig {
  adbPath: string;
  address: string;
  root: string;
  smilPath: string;
  packageName: string;
  activity: string;
}
export interface Schedule {
  startDate: string;
  endDate: string;
  weekdays: number[];
  startTime: string;
  endTime: string;
  priority: number;
}
export interface PlaylistItem {
  id: string;
  assetId: string;
  duration: string;
  repeat: string;
  transitionFill?: boolean;
  schedule?: Schedule;
}
export interface Region {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  fit: "meet" | "slice" | "fill";
  repeat: string;
  items: PlaylistItem[];
}
export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  source: string;
  entry: string;
  devicePath: string;
  isDirectory: boolean;
}
export interface Project {
  version: number;
  name: string;
  width: number;
  height: number;
  background: string;
  regions: Region[];
  assets: Asset[];
  device: DeviceConfig;
  importedXml?: string;
  smilMode: "generated" | "preserve";
  rawSmil?: string;
}
export interface AssetInfo {
  name: string;
  kind: AssetKind;
  source: string;
  entry: string;
  isDirectory: boolean;
  bytes: number;
  fileCount: number;
  warnings: string[];
}
export interface CompileResult {
  xml: string;
  warnings: string[];
}
export interface DeviceInfo {
  serial: string;
  state: string;
  model: string;
  androidVersion: string;
  playerVersion: string;
  clock: string;
  space: string;
}
export interface RemoteEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modified: string;
}
export interface DeployResult {
  log: string[];
  smilPath: string;
  applicationError?: string;
}
export const defaultDevice: DeviceConfig = {
  adbPath: "",
  address: "",
  root: "/sdcard/garlic-player",
  smilPath: "/sdcard/garlic-player/manager.smil",
  packageName: "com.sagiadinos.garlic.player",
  activity: "",
};
export const id = () => crypto.randomUUID();
export const newProject = (device = defaultDevice): Project => ({
  version: 1,
  name: "未命名播放方案",
  width: 1080,
  height: 1920,
  background: "#101b24",
  regions: [
    {
      id: "screen",
      name: "主画面",
      x: 0,
      y: 0,
      width: 1080,
      height: 1920,
      z: 0,
      fit: "meet",
      repeat: "indefinite",
      items: [],
    },
  ],
  assets: [],
  device: { ...device },
  smilMode: "generated",
});
export const assetLabel = { image: "图片", video: "视频", web: "网页" };
export function formatBytes(n: number) {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const k = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${(n / 1024 ** k).toFixed(k > 1 ? 1 : 0)} ${["B", "KB", "MB", "GB", "TB"][k]}`;
}
export function basename(p: string) {
  return p.replace(/\\/g, "/").replace(/\/$/, "").split("/").pop() || p;
}
export function joinRemote(...s: string[]) {
  return s.join("/").replace(/\/+/g, "/");
}
