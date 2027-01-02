import { useCallback, useMemo, useState } from "react";
import { localDate, resizeProject } from "../../project";
import {
  id,
  type PlaylistItem,
  type Region,
  type Asset,
  type DeviceConfig,
  type Project,
} from "../../types";
import type { Host } from "../tasks/useTasks";
import { useProjectHistory } from "./useProjectHistory";

export type Page = "editor" | "assets" | "calendar" | "programs" | "files" | "publish" | "maintenance";
export type Preview = { asset?: Asset; simulation?: boolean };

export function useWorkspace(host: Host) {
  const history = useProjectHistory();
  const { project, edit, reset } = history;
  const { ask, log, confirm } = host;
  const [page, setPage] = useState<Page>("editor");
  const [selectedRegion, setSelectedRegion] = useState("screen");
  const [selectedItem, setSelectedItem] = useState("");
  const [selectedAsset, setSelectedAsset] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [playing, setPlaying] = useState(true);
  const [canvasFocused, setCanvasFocused] = useState(false);
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);
  const region = project.regions.find((r) => r.id === selectedRegion) || project.regions[0];
  const item = region?.items.find((i) => i.id === selectedItem);
  const itemAsset = item && assetMap.get(item.assetId);
  const asset = assetMap.get(selectedAsset) ?? project.assets[0];
  const locked = project.smilMode === "preserve";
  const updateRegion = (fn: (r: Region) => Region) => {
    if (!region || locked) return;
    edit((p) => {
      const before = p.regions.find((r) => r.id === region.id);
      if (!before) return p;
      const next = fn(before);
      return next === before ? p : { ...p, regions: p.regions.map((r) => (r === before ? next : r)) };
    });
  };
  const updateItem = (fn: (i: PlaylistItem) => PlaylistItem) =>
    updateRegion((r) => ({
      ...r,
      items: r.items.map((i) => (i.id === item?.id ? fn(i) : i)),
    }));
  const updateAsset = (fn: (a: Asset) => Asset) => {
    if (!asset || locked) return;
    edit((p) => ({
      ...p,
      assets: p.assets.map((a) => (a.id === asset.id ? fn(a) : a)),
    }));
  };
  const updateDevice = (key: keyof DeviceConfig, value: string) =>
    edit((p) => (p.device[key] === value ? p : { ...p, device: { ...p.device, [key]: value } }));
  const load = useCallback(
    (p: Project, path = "", clean = true) => {
      reset(p, clean);
      setProjectPath(path);
      setSelectedRegion(p.regions[0]?.id || "");
      setSelectedItem("");
      setSelectedAsset(p.assets[0]?.id || "");
      setCanvasFocused(false);
      setPreview(null);
    },
    [reset],
  );

  function changeCanvas(width: number, height: number) {
    if (locked) return;
    try {
      edit((p) => resizeProject(p, width, height));
      log(`画布已切换为 ${width} × ${height}，已有分区按比例缩放。设备系统方向保持原设置。`);
    } catch (e) {
      log(e instanceof Error ? e.message : String(e), true);
    }
  }
  function addItem(assetId: string) {
    if (!region || locked) return;
    const a = assetMap.get(assetId);
    if (!a) return;
    const n: PlaylistItem = {
      id: id(),
      assetId,
      duration: a.kind === "video" ? "media" : "10s",
      repeat: "1",
    };
    updateRegion((r) => ({ ...r, items: [...r.items, n] }));
    setSelectedItem(n.id);
    setPage("editor");
    log(`已将“${a.name}”加入“${region.name}”`);
  }
  async function addRegion() {
    if (locked) return;
    const v = await ask("添加播放分区", "分区将与其他分区同时播放。", [
      {
        key: "name",
        label: "分区名称",
        value: `分区 ${project.regions.length + 1}`,
      },
    ]);
    if (!v) return;
    const r: Region = {
      id: "r_" + id().replace(/-/g, ""),
      name: v.name || "新分区",
      x: Math.round(project.width * 0.1),
      y: Math.round(project.height * 0.1),
      width: Math.max(1, Math.round(project.width * 0.8)),
      height: Math.max(1, Math.round(project.height * 0.4)),
      z: project.regions.length,
      fit: "meet",
      repeat: "indefinite",
      items: [],
    };
    edit((p) => ({ ...p, regions: [...p.regions, r] }));
    setSelectedRegion(r.id);
    setSelectedItem("");
  }
  async function removeRegion() {
    if (!region || locked) return;
    if (
      !(await confirm(
        "删除分区",
        `删除“${region.name}”及其 ${region.items.length} 项播放编排。素材文件不会被删除。`,
        true,
        "删除分区",
      ))
    )
      return;
    edit((p) => ({
      ...p,
      regions: p.regions.filter((r) => r.id !== region.id),
    }));
    setSelectedRegion(project.regions.find((r) => r.id !== region.id)?.id || "");
    setSelectedItem("");
  }
  async function removeAsset(a: Asset) {
    if (locked) return;
    const refs = project.regions
      .filter((r) => r.items.some((i) => i.assetId === a.id))
      .map((r) => r.name);
    if (
      !(await confirm(
        "移除素材",
        `“${a.name}”${refs.length ? "在 " + refs.join("、") + " 中被引用，相关播放项也会移除。" : "将从当前工程移除。"}\n本地文件与设备文件均保持不变。`,
        true,
        "移除",
      ))
    )
      return;
    edit((p) => ({
      ...p,
      assets: p.assets.filter((x) => x.id !== a.id),
      regions: p.regions.map((r) => ({
        ...r,
        items: r.items.filter((i) => i.assetId !== a.id),
      })),
    }));
    setSelectedAsset("");
  }
  async function setSchedule(enabled: boolean) {
    if (!item) return;
    if (!enabled) {
      updateItem((i) => ({ ...i, schedule: undefined }));
      return;
    }
    const today = localDate();
    updateItem((i) => ({
      ...i,
      schedule: {
        startDate: today,
        endDate: "",
        weekdays: [],
        startTime: "08:00",
        endTime: "18:00",
        priority: 10,
      },
    }));
  }
  async function convertImported() {
    if (
      !(await confirm(
        "创建可视化副本",
        "原始 SMIL 将保留在当前工程的 importedXml 中。新副本仅包含当前可视化识别的布局和媒体；未识别的高级节点不会参与新输出。请另存工程以保留原件。",
        false,
        "创建副本",
      ))
    )
      return;
    edit((p) => ({
      ...p,
      smilMode: "generated",
      importedXml: p.rawSmil ?? p.importedXml,
      rawSmil: undefined,
      name: p.name + " · 可视化副本",
    }));
    setProjectPath("");
    log("已创建可视化副本，请检查编排后另存");
  }
  return {
    ...host,
    ...history,
    page,
    setPage,
    projectPath,
    setProjectPath,
    load,
    selectedRegion,
    setSelectedRegion,
    selectedAsset,
    setSelectedAsset,
    selectedItem,
    setSelectedItem,
    preview,
    setPreview,
    playing,
    setPlaying,
    canvasFocused,
    setCanvasFocused,
    assetMap,
    asset,
    region,
    item,
    itemAsset,
    locked,
    updateRegion,
    updateAsset,
    updateItem,
    updateDevice,
    changeCanvas,
    addItem,
    addRegion,
    removeRegion,
    removeAsset,
    setSchedule,
    convertImported,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
