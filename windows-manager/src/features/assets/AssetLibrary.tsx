import { useMemo, useState } from "react";
import {
  FileArchive,
  Folder,
  FolderOpen,
  Info,
  Link2,
  Play,
  Plus,
  Search,
  Trash2,
  RefreshCw,
} from "lucide-react";
import { assetIcon } from "../../components/mediaLabels";
import { Button, Empty, FieldRow, IconButton } from "../../components/ui";
import { VirtualList } from "../../components/VirtualList";
import { call, chooseFiles, chooseFolder } from "../../api";
import { assetUsage } from "../../project";
import { assetLabel, type Asset, type AssetInfo } from "../../types";
import { assetImporter } from "./importAssets";
import type { Workspace } from "../editor/useWorkspace";

export function AssetLibrary({ work }: { work: Workspace }) {
  const {
    project,
    asset,
    setSelectedAsset,
    region,
    locked,
    setSelectedRegion,
    updateAsset,
    removeAsset,
    setPreview,
    setPlaying,
    addItem,
    run,
    log,
  } = work;
  const importAssets = assetImporter(work);
  const [filter, setFilter] = useState("");
  const [group, setGroup] = useState("all");
  const [check, setCheck] = useState<{ assets: Asset[]; missing: Set<string> }>();
  const usage = useMemo(() => assetUsage(project.regions), [project.regions]);
  const missing = project.assets === check?.assets ? check.missing : undefined;
  const sourceType = (a: Asset) =>
    !a.source
      ? "device"
      : /^https?:/i.test(a.source)
        ? "online"
        : missing?.has(a.id)
          ? "missing"
          : "local";
  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return project.assets.filter(
      (a) =>
        (group === "all" ||
          group === a.kind ||
          group === sourceType(a) ||
          (group === "unused" && !usage.has(a.id))) &&
        (!q || [a.name, a.source, a.devicePath].some((s) => s.toLowerCase().includes(q))),
    );
  }, [project.assets, filter, group, usage, missing]);
  const inspect = () =>
    run("核对本机素材", async () => {
      const ids = await call<string[]>("missing_sources", { assets: project.assets });
      setCheck({ assets: project.assets, missing: new Set(ids) });
      log(
        ids.length ? `发现 ${ids.length} 项本机资源缺失，请筛选并重新关联。` : "本机素材路径检查完成",
        !!ids.length,
      );
    });
  const relink = () =>
    run("重新关联素材", async () => {
      if (!asset || locked) return;
      const source = asset.isDirectory ? await chooseFolder() : (await chooseFiles(undefined, false))[0];
      if (!source) return;
      const info = await call<AssetInfo>("inspect_asset", {
        path: source,
        entry: asset.entry || undefined,
      });
      if (info.kind !== asset.kind || info.isDirectory !== asset.isDirectory)
        throw new Error("请选择与原素材类型一致的文件或目录");
      updateAsset((a) => ({ ...a, source: info.source, entry: info.entry }));
      log(info.warnings.length ? info.warnings.join("\n") : "已重新关联本机源");
    });
  return (
    <div className="assets-page">
      <div className="assets-toolbar">
        <div className="search-input">
          <Search size={16} />
          <input
            aria-label="搜索素材"
            value={filter}
            placeholder="名称、本地路径或设备路径"
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <select aria-label="筛选素材" value={group} onChange={(e) => setGroup(e.target.value)}>
          {Object.entries({
            all: "全部素材",
            ...assetLabel,
            unused: "未引用",
            device: "仅设备路径",
            online: "在线",
            missing: "本机缺失",
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
              {k === "missing" && missing ? " · " + missing.size : ""}
            </option>
          ))}
        </select>
        <span>
          {rows.length} / {project.assets.length} 项
        </span>
        <Button kind="small" onClick={inspect} disabled={!project.assets.length}>
          <RefreshCw size={14} />
          检查缺失
        </Button>
        <Button kind="small" onClick={() => importAssets("zip")} disabled={locked}>
          <FileArchive size={15} />
          导入 ZIP
        </Button>
      </div>
      <div className="assets-layout">
        <section className="panel asset-library">
          {rows.length ? (
            <VirtualList
              label="素材列表"
              className="asset-virtual"
              items={rows}
              getKey={(a) => a.id}
              height={72}
              active={rows.findIndex((a) => a.id === asset?.id)}
            >
              {(a) => (
                <button
                  className={`source-row ${a.id === asset?.id ? "selected" : ""}`}
                  onClick={() => setSelectedAsset(a.id)}
                >
                  <span className={`asset-icon ${a.kind}`}>{assetIcon(a.kind)}</span>
                  <span>
                    <b>{a.name}</b>
                    <small>{a.source || a.devicePath || "未设置路径"}</small>
                  </span>
                  <span className={missing?.has(a.id) ? "amber-text" : ""}>
                    {
                      {
                        device: "仅设备",
                        online: "在线",
                        missing: "本机缺失",
                        local: a.isDirectory ? "网页包" : assetLabel[a.kind],
                      }[sourceType(a)]
                    }
                    <small>{usage.get(a.id) ?? 0} 次引用</small>
                  </span>
                </button>
              )}
            </VirtualList>
          ) : project.assets.length ? (
            <Empty
              icon={<Search size={24} />}
              title="没有匹配的素材"
              detail={
                group === "missing" && !missing ? "请先检查本机素材路径。" : "可更换关键词或筛选条件。"
              }
            />
          ) : (
            <Empty
              icon={<FolderOpen size={36} />}
              title="让屏幕有内容"
              detail="导入图片、视频、HTML，或整个网页目录。资源留在你的电脑，投放时才上传到设备。"
              action={
                <div className="empty-actions">
                  <Button kind="primary" onClick={() => void importAssets("files")}>
                    <Plus size={16} />
                    导入本地素材
                  </Button>
                  <Button onClick={() => void importAssets("folder")}>
                    <Folder size={16} />
                    选择网页目录
                  </Button>
                </div>
              }
            />
          )}
        </section>
        <section className="panel asset-details">
          <div className="panel-heading">
            <div>
              <Info size={17} />
              <b>素材详情</b>
            </div>
            {asset && (
              <IconButton
                title="移除素材"
                danger
                disabled={locked}
                onClick={() => void removeAsset(asset)}
              >
                <Trash2 size={16} />
              </IconButton>
            )}
          </div>
          {asset ? (
            <div className="asset-detail-body">
              <div className={`asset-detail-icon ${asset.kind}`}>{assetIcon(asset.kind, 38)}</div>
              <span className="eyebrow">
                {asset.isDirectory ? "WEB PACKAGE" : asset.kind.toUpperCase()}
              </span>
              <FieldRow label="显示名称">
                <input
                  value={asset.name}
                  disabled={locked}
                  onChange={(e) => updateAsset((a) => ({ ...a, name: e.target.value }))}
                />
              </FieldRow>
              <FieldRow label={/^https?:/.test(asset.source) ? "在线地址" : "本地源路径"}>
                <textarea
                  rows={3}
                  value={asset.source}
                  disabled={locked}
                  onChange={(e) =>
                    updateAsset((a) => ({
                      ...a,
                      source: e.target.value,
                      devicePath: /^https?:\/\//.test(e.target.value) ? e.target.value : a.devicePath,
                    }))
                  }
                />
              </FieldRow>
              {!locked && !/^https?:/i.test(asset.source) && (
                <Button kind="small" onClick={relink}>
                  重新关联本机源
                </Button>
              )}
              {asset.isDirectory && (
                <FieldRow label="网页入口（相对目录）">
                  <input
                    value={asset.entry}
                    disabled={locked}
                    onChange={(e) =>
                      updateAsset((a) => ({
                        ...a,
                        entry: e.target.value,
                      }))
                    }
                  />
                </FieldRow>
              )}
              {!/^https?:\/\//.test(asset.source) && (
                <FieldRow
                  label="设备端播放路径"
                  hint={
                    asset.isDirectory
                      ? "完整目录会上传到此入口对应的父目录。"
                      : "SMIL 将引用此路径。在线资源填写完整 URL。"
                  }
                >
                  <textarea
                    rows={3}
                    value={asset.devicePath}
                    disabled={locked}
                    onChange={(e) =>
                      updateAsset((a) => ({
                        ...a,
                        devicePath: e.target.value,
                      }))
                    }
                  />
                </FieldRow>
              )}
              <div className="asset-reference">
                <Link2 size={14} />
                {usage.get(asset.id) ?? 0} 个播放项引用
              </div>
              <Button
                className="full"
                onClick={() => {
                  setPreview({ asset });
                  setPlaying(true);
                }}
              >
                <Play size={16} />
                预览内容
              </Button>
              <FieldRow label="添加到分区">
                <select value={region?.id || ""} onChange={(e) => setSelectedRegion(e.target.value)}>
                  {project.regions.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <Button
                kind="primary"
                className="full"
                disabled={!region || locked}
                onClick={() => addItem(asset.id)}
              >
                <Plus size={16} />
                加入播放列表
              </Button>
            </div>
          ) : (
            <Empty
              icon={<Info size={24} />}
              title="选择一个素材"
              detail="查看资源信息、修改投放位置，或添加到播放列表。"
            />
          )}
        </section>
      </div>
    </div>
  );
}
