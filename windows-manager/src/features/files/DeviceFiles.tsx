import { useMemo, useState } from "react";
import {
  ArrowUp,
  Download,
  File,
  Folder,
  HardDrive,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { Button, Empty, IconButton } from "../../components/ui";
import { VirtualList } from "../../components/VirtualList";
import { formatBytes } from "../../types";
import type { Workspace } from "../editor/useWorkspace";
import type { DeviceSession } from "../devices/useDeviceSession";
import { breadcrumbs } from "../devices/deviceState";
import { Connection } from "../devices/Connection";
import { BackupPanel } from "./BackupPanel";

type Props = { work: Workspace; device: DeviceSession; localDataDir: string };
const collator = new Intl.Collator("zh-CN", { numeric: true });

export function DeviceFiles(props: Props) {
  return (
    <div className="files-page">
      <Connection {...props} />
      <FileBrowser key={props.work.deviceEpoch + ":" + props.device.directory.path} {...props} />
      <BackupPanel key={props.work.deviceEpoch} work={props.work} device={props.device} />
    </div>
  );
}

function FileBrowser({ work, device }: Props) {
  const { directory } = device;
  const {
    project: { device: config },
  } = work;
  const [path, setPath] = useState(directory.path);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const entries = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return directory.entries
      .filter((x) => x.name.toLowerCase().includes(query))
      .sort(
        (a, b) =>
          Number(b.isDirectory) - Number(a.isDirectory) ||
          (sort === "size"
            ? b.size - a.size
            : sort === "modified"
              ? b.modified.localeCompare(a.modified)
              : 0) ||
          collator.compare(a.name, b.name),
      );
  }, [directory.entries, filter, sort]);
  const selected = entries.filter((e) => checked.has(e.path));
  const trail = breadcrumbs(config.root, directory.path);
  const read = async (next: string) => {
    setFilter("");
    setChecked(new Set());
    await device.browse(next);
  };
  const directoryChanged = path !== directory.path;
  return (
    <section className="panel file-browser">
      <div className="files-actions">
        <IconButton
          title="上级目录"
          disabled={trail.length < 2}
          onClick={() => void read(trail.at(-2)!.path)}
        >
          <ArrowUp size={16} />
        </IconButton>
        <form
          className="files-path"
          onSubmit={(e) => {
            e.preventDefault();
            void read(path);
          }}
        >
          <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="设备目录路径" />
          <IconButton title="读取目录" onClick={() => void read(path)}>
            <RefreshCw size={16} />
          </IconButton>
        </form>
        <Button kind="small" onClick={() => device.upload()} disabled={directoryChanged}>
          <Upload size={15} />
          上传文件
        </Button>
        <Button kind="small" onClick={() => device.upload(true)} disabled={directoryChanged}>
          <Folder size={15} />
          上传目录
        </Button>
        <Button kind="small" onClick={device.newFolder} disabled={directoryChanged}>
          <Plus size={15} />
          新建目录
        </Button>
        <Button kind="small" onClick={() => device.usage(directory.path)}>
          <HardDrive size={15} />
          占用
        </Button>
      </div>
      <div className="files-controls">
        <div className="crumbs" aria-label="已读取路径">
          {trail.map((c, i) => (
            <button key={c.path} onClick={() => read(c.path)}>
              {i > 0 ? " / " : ""}
              {c.name}
            </button>
          ))}
        </div>
        <Button
          kind="small"
          disabled={!selected.length || directoryChanged}
          onClick={() => device.download(selected)}
        >
          <Download size={15} />
          下载 {selected.length} 项
        </Button>
        <select aria-label="设备文件排序" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="name">按名称</option>
          <option value="size">从大到小</option>
          <option value="modified">最近修改</option>
        </select>
        <div className="search-input compact">
          <Search size={15} />
          <input
            aria-label="搜索设备文件"
            value={filter}
            placeholder="查找文件"
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>
      {directoryChanged && <div className="file-reminder">路径已编辑，按回车读取后再操作文件。</div>}
      {entries.length ? (
        <div inert={directoryChanged} className="file-rows">
          <div className="file-line file-header">
            <input
              type="checkbox"
              aria-label="选择筛选结果"
              checked={selected.length === entries.length}
              onChange={(e) =>
                setChecked(e.target.checked ? new Set(entries.map((row) => row.path)) : new Set())
              }
            />
            <b>名称 · {entries.length} 项</b>
            <span>大小</span>
            <span>修改时间</span>
            <span>操作</span>
          </div>
          <VirtualList
            className="file-virtual"
            label="设备文件"
            height={48}
            items={entries}
            getKey={(entry) => entry.path}
          >
            {(entry) => (
              <div className="file-line">
                <input
                  type="checkbox"
                  aria-label={"选择 " + entry.name}
                  checked={checked.has(entry.path)}
                  onChange={(e) => {
                    const next = new Set(checked);
                    if (e.target.checked) next.add(entry.path);
                    else next.delete(entry.path);
                    setChecked(next);
                  }}
                />
                <button
                  className="file-link"
                  title={entry.path}
                  onClick={() => (entry.isDirectory ? read(entry.path) : device.download([entry]))}
                >
                  {entry.isDirectory ? <Folder size={17} /> : <File size={17} />}
                  <span>{entry.name}</span>
                </button>
                <small>{entry.isDirectory ? "目录" : formatBytes(entry.size)}</small>
                <small>
                  {entry.modified.includes("T")
                    ? new Date(entry.modified).toLocaleString("zh-CN")
                    : entry.modified}
                </small>
                <div className="row-actions">
                  {entry.isDirectory && (
                    <IconButton title="统计目录占用" onClick={() => device.usage(entry.path)}>
                      <Info size={15} />
                    </IconButton>
                  )}
                  <IconButton title="下载到电脑" onClick={() => device.download([entry])}>
                    <Download size={15} />
                  </IconButton>
                  <IconButton title="重命名或移动" onClick={() => device.rename(entry)}>
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton title="删除设备文件" danger onClick={() => device.remove(entry)}>
                    <Trash2 size={15} />
                  </IconButton>
                </div>
              </div>
            )}
          </VirtualList>
        </div>
      ) : (
        <Empty
          icon={<HardDrive size={28} />}
          title={directory.loaded ? (filter ? "未找到匹配项" : "目录为空") : "连接广告机后浏览设备文件"}
          detail={
            directory.loaded ? directory.path : "指定 ADB 地址和管理根目录，可单独管理文件或网页包。"
          }
          action={
            <Button
              kind="soft"
              onClick={() => (directory.loaded ? read(directory.path) : device.connect())}
            >
              <RefreshCw size={15} />
              {directory.loaded ? "刷新目录" : "连接并读取"}
            </Button>
          }
        />
      )}
      {directory.usage && <pre className="usage-box">{directory.usage}</pre>}
    </section>
  );
}
