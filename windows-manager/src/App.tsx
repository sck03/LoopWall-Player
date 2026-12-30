import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  LayoutDashboard,
  Layers3,
  FolderOpen,
  CalendarDays,
  Monitor,
  FileCode2,
  Plus,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Upload,
  Download,
  Trash2,
  Pencil,
  Copy,
  Save,
  Undo2,
  Redo2,
  Play,
  Pause,
  X,
  Check,
  CheckCircle2,
  AlertTriangle,
  Image as ImageIcon,
  Film,
  Globe2,
  Folder,
  File,
  RefreshCw,
  Link2,
  Settings2,
  HardDrive,
  Wifi,
  ChevronRight,
  ExternalLink,
  Search,
  FileArchive,
  LoaderCircle,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  Circle,
  Square,
  Info,
  Send,
  Power,
  MoreHorizontal,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { call, chooseFiles, chooseFolder, desktop, savePath } from "./api";
import { resizeProject, scheduleActive, localDate } from "./project";
import { requestRuntimeNotice } from "./runtimeConsent";
import { createCloseGuard } from "./closeGuard";
import { fitCanvasScale, stepCanvasScale } from "./canvas";
import {
  type Project,
  type Region,
  type Asset,
  type AssetInfo,
  type PlaylistItem,
  type Schedule,
  type DeviceInfo,
  type RemoteEntry,
  type CompileResult,
  type DeployResult,
  type DeviceConfig,
  defaultDevice,
  newProject,
  id,
  assetLabel,
  formatBytes,
  basename,
  joinRemote,
} from "./types";

type Page = "editor" | "assets" | "calendar" | "files" | "publish";
type Log = { time: string; message: string; error?: boolean };
type Field = {
  key: string;
  label: string;
  value?: string;
  placeholder?: string;
  type?: string;
  hint?: string;
  options?: { value: string; label: string }[];
};
type DialogSpec = {
  title: string;
  description?: string;
  fields: Field[];
  danger?: boolean;
  submit?: string;
  resolve: (v: Record<string, string> | null) => void;
};
const colors = [
  "#24a98d",
  "#4e8cdd",
  "#b882d8",
  "#d39446",
  "#e17283",
  "#7c9c51",
];
const week = ["一", "二", "三", "四", "五", "六", "日"];
const assetIcon = (kind: string, size = 18) =>
  kind === "image" ? (
    <ImageIcon size={size} />
  ) : kind === "video" ? (
    <Film size={size} />
  ) : (
    <Globe2 size={size} />
  );
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const prettyTime = (s: string) =>
  s === "indefinite"
    ? "持续显示"
    : s === "media" || !s
      ? "完整播放"
      : /^\d+(\.\d+)?s$/.test(s)
        ? s.replace("s", " 秒")
        : s;
function Button({
  children,
  onClick,
  kind = "",
  disabled = false,
  title = "",
  className = "",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  kind?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`btn ${kind} ${className}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}
function IconButton({
  children,
  onClick,
  title,
  disabled = false,
  danger = false,
}: {
  children: ReactNode;
  onClick: () => void;
  title: string;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      className={`icon-btn ${danger ? "danger-text" : ""}`}
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Empty({
  icon,
  title,
  detail,
  action,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <strong>{title}</strong>
      <p>{detail}</p>
      {action}
    </div>
  );
}
function FieldRow({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function Num({
  value,
  onChange,
  min = 0,
  max = 99999,
  disabled = false,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <input
      type="number"
      disabled={disabled}
      value={value}
      min={min}
      max={max}
      onChange={(e) =>
        onChange(Math.min(max, Math.max(min, Number(e.target.value) || 0)))
      }
    />
  );
}

function FormDialog({ spec, close }: { spec: DialogSpec; close: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(spec.fields.map((f) => [f.key, f.value || ""])),
  );
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          spec.resolve(null);
          close();
        }
      }}
    >
      <form
        className="modal form-modal"
        onSubmit={(e) => {
          e.preventDefault();
          spec.resolve(values);
          close();
        }}
      >
        <div className="modal-title">
          <h2>{spec.title}</h2>
          <IconButton
            title="关闭"
            onClick={() => {
              spec.resolve(null);
              close();
            }}
          >
            <X size={20} />
          </IconButton>
        </div>
        {spec.description && (
          <p className="dialog-description">{spec.description}</p>
        )}
        {spec.fields.map((f) => (
          <FieldRow key={f.key} label={f.label} hint={f.hint}>
            {f.options ? (
              <select
                value={values[f.key]}
                onChange={(e) =>
                  setValues({ ...values, [f.key]: e.target.value })
                }
              >
                {f.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                autoFocus={f === spec.fields[0]}
                type={f.type || "text"}
                value={values[f.key]}
                placeholder={f.placeholder}
                onChange={(e) =>
                  setValues({ ...values, [f.key]: e.target.value })
                }
              />
            )}
          </FieldRow>
        ))}
        <div className="modal-actions">
          <Button
            onClick={() => {
              spec.resolve(null);
              close();
            }}
          >
            取消
          </Button>
          <Button type="submit" kind={spec.danger ? "danger" : "primary"}>
            {spec.danger ? <Trash2 size={15} /> : <Check size={16} />}{" "}
            {spec.submit || "确定"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function PreviewMedia({
  asset,
  playing = true,
  fit = "meet",
  onEnded,
}: {
  asset?: Asset;
  playing?: boolean;
  fit?: string;
  onEnded?: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let current = true;
    setUrl("");
    setError("");
    if (!asset) return;
    if (/^https?:\/\//i.test(asset.source)) {
      setUrl(asset.source);
      return;
    }
    call<string>("preview_url", {
      path: asset.source,
      entry: asset.isDirectory ? asset.entry : undefined,
    })
      .then((u) => {
        if (current) setUrl(u);
      })
      .catch((e) => {
        if (current) setError(String(e.message || e));
      });
    return () => {
      current = false;
    };
  }, [asset?.source, asset?.entry, asset?.isDirectory]);
  useEffect(() => {
    if (video.current) {
      if (playing) video.current.play().catch(() => {});
      else video.current.pause();
    }
  }, [playing, url]);
  if (!asset)
    return (
      <div className="preview-placeholder">
        <Layers3 size={28} />
        <span>空分区</span>
      </div>
    );
  if (error)
    return (
      <div className="preview-placeholder error">
        <AlertTriangle size={24} />
        <span>{error}</span>
      </div>
    );
  if (!url)
    return (
      <div className="preview-placeholder">
        <LoaderCircle className="spin" size={24} />
        <span>正在加载资源…</span>
      </div>
    );
  const objectFit =
    fit === "slice" ? "cover" : fit === "fill" ? "fill" : "contain";
  return asset.kind === "image" ? (
    <img
      src={url}
      alt={asset.name}
      style={{ objectFit }}
      onError={() => setError("图片无法解码，请检查素材格式")}
    />
  ) : asset.kind === "video" ? (
    <video
      ref={video}
      src={url}
      controls
      autoPlay={playing}
      playsInline
      onEnded={onEnded}
      style={{ objectFit }}
      onError={() =>
        setError("视频无法播放。请检查源文件及 WebView2 的编码支持。")
      }
    />
  ) : (
    <iframe
      title={asset.name}
      src={url}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      referrerPolicy="no-referrer"
    />
  );
}

function SimulatedRegion({
  region,
  assets,
  playing,
}: {
  region: Region;
  assets: Asset[];
  playing: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [videoPass, setVideoPass] = useState(0);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [playing]);
  const scheduled = region.items
    .filter((i) => i.schedule && scheduleActive(i.schedule, now))
    .sort((a, b) => (b.schedule?.priority || 0) - (a.schedule?.priority || 0));
  const pool = scheduled.length
    ? [scheduled[0]]
    : region.items.filter((i) => !i.schedule);
  const signature = pool.map((i) => i.id).join(",");
  const finished =
    region.repeat !== "indefinite" &&
    !scheduled.length &&
    index >= pool.length * (Number(region.repeat) || 1);
  const item = finished ? undefined : pool[index % Math.max(1, pool.length)];
  useEffect(() => {
    setIndex(0);
    setVideoPass(0);
  }, [signature]);
  useEffect(() => {
    if (
      !playing ||
      !item ||
      item.duration === "indefinite" ||
      item.repeat === "indefinite" ||
      item.duration === "media" ||
      !item.duration
    )
      return;
    const n = parseFloat(item.duration);
    if (!Number.isFinite(n) || n <= 0) return;
    const repeats = Number(item.repeat) || 1;
    const timer = setTimeout(
      () => setIndex((v) => v + 1),
      Math.min(n * repeats * 1000, 2147483647),
    );
    return () => clearTimeout(timer);
  }, [playing, index, item?.id, item?.duration, item?.repeat, signature]);
  return (
    <div
      className="sim-region"
      style={{
        left: region.x,
        top: region.y,
        width: region.width,
        height: region.height,
        zIndex: region.z,
      }}
    >
      <PreviewMedia
        key={`${item?.id || "empty"}-${index}-${videoPass}`}
        asset={assets.find((a) => a.id === item?.assetId)}
        playing={playing}
        fit={region.fit}
        onEnded={() => {
          if (item?.duration === "media" || !item?.duration) {
            if (
              item?.repeat === "indefinite" ||
              videoPass + 1 < (Number(item?.repeat) || 1)
            )
              setVideoPass((v) => v + 1);
            else {
              setVideoPass(0);
              setIndex((v) => v + 1);
            }
          }
        }}
      />
    </div>
  );
}

export default function App() {
  const [project, setProject] = useState<Project>(() => newProject());
  const projectRef = useRef(project);
  projectRef.current = project;
  const [page, setPage] = useState<Page>("editor");
  const [selectedRegion, setSelectedRegion] = useState("screen");
  const [selectedItem, setSelectedItem] = useState("");
  const [selectedAsset, setSelectedAsset] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [past, setPast] = useState<Project[]>([]),
    [future, setFuture] = useState<Project[]>([]);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [busy, setBusy] = useState("");
  const [cancelRequested, setCancelRequested] = useState(false);
  const [logs, setLogs] = useState<Log[]>([]);
  const [toast, setToast] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [remotePath, setRemotePath] = useState(defaultDevice.root);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [remoteFilter, setRemoteFilter] = useState("");
  const [usage, setUsage] = useState("");
  const [localDataDir, setLocalDataDir] = useState(desktop ? "正在读取本机数据目录…" : "程序目录/data");
  const [compiled, setCompiled] = useState<CompileResult | null>(null);
  const [xml, setXml] = useState("");
  const [applyAfterDeploy, setApplyAfterDeploy] = useState(false);
  const [lastDeploy, setLastDeploy] = useState("");
  const [preview, setPreview] = useState<{
    asset?: Asset;
    simulation?: boolean;
  } | null>(null);
  const [playing, setPlaying] = useState(true);
  const [showLogs, setShowLogs] = useState(false);
  const [assetFilter, setAssetFilter] = useState("");
  const [previewScale, setPreviewScale] = useState(0.25);
  const [canvasViewport, setCanvasViewport] = useState({ width: 600, height: 600 });
  const [canvasZoom, setCanvasZoom] = useState<number | null>(null);
  const [canvasFocused, setCanvasFocused] = useState(false);
  const canvasFitScale = fitCanvasScale(canvasViewport, project.width, project.height);
  const canvasScale = canvasZoom ?? canvasFitScale;
  const canvasHost = useRef<HTMLDivElement>(null);
  const previewHost = useRef<HTMLDivElement>(null);
  const [livePreview, setLivePreview] = useState(false);
  const log = useCallback((message: string, error = false) => {
    const record = {
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      message,
      error,
    };
    setLogs((v) => [...v.slice(-199), record]);
    setToast({ message, error });
  }, []);
  const ask = useCallback(
    (
      title: string,
      description: string,
      fields: Field[] = [],
      danger = false,
      submit?: string,
    ) =>
      new Promise<Record<string, string> | null>((resolve) =>
        setDialog({ title, description, fields, danger, submit, resolve }),
      ),
    [],
  );
  const confirm = useCallback(
    async (
      title: string,
      description: string,
      danger = false,
      submit?: string,
    ) => !!(await ask(title, description, [], danger, submit)),
    [ask],
  );
  const edit = useCallback((fn: (p: Project) => Project, history = true) => {
    const previous = projectRef.current,
      next = fn(clone(previous));
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (history) {
      setPast((v) => [...v.slice(-49), clone(previous)]);
      setFuture([]);
    }
    projectRef.current = next;
    setProject(next);
    setDirty(true);
    setCompiled(null);
  }, []);
  const load = useCallback((p: Project, path = "") => {
    projectRef.current = p;
    setProject(p);
    setProjectPath(path);
    setPast([]);
    setFuture([]);
    setDirty(false);
    setCompiled(null);
    setXml(p.rawSmil || p.importedXml || "");
    setSelectedRegion(p.regions[0]?.id || "");
    setSelectedItem("");
    setSelectedAsset(p.assets[0]?.id || "");
    setRemotePath(p.device.root);
    setDeviceInfo(null);
    setEntries([]);
  }, []);
  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label);
      setCancelRequested(false);
      try {
        return await fn();
      } catch (e) {
        log(`${label}：${e instanceof Error ? e.message : String(e)}`, true);
        return undefined;
      } finally {
        setBusy("");
        setCancelRequested(false);
      }
    },
    [log],
  );
  const region =
    project.regions.find((r) => r.id === selectedRegion) || project.regions[0];
  const item = region?.items.find((i) => i.id === selectedItem);
  const itemAsset = project.assets.find((a) => a.id === item?.assetId);
  const asset =
    project.assets.find((a) => a.id === selectedAsset) || project.assets[0];
  const locked = project.smilMode === "preserve";
  const updateRegion = (fn: (r: Region) => Region, history = true) => {
    if (!region || locked) return;
    edit(
      (p) => ({
        ...p,
        regions: p.regions.map((r) => (r.id === region.id ? fn(r) : r)),
      }),
      history,
    );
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
    edit((p) => ({ ...p, device: { ...p.device, [key]: value } }));
  const undo = () => {
    if (!past.length) return;
    const previous = past[past.length - 1];
    setFuture((v) => [clone(project), ...v]);
    setPast((v) => v.slice(0, -1));
    projectRef.current = previous;
    setProject(previous);
    setDirty(true);
    setCompiled(null);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setPast((v) => [...v, clone(project)]);
    setFuture((v) => v.slice(1));
    projectRef.current = next;
    setProject(next);
    setDirty(true);
    setCompiled(null);
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    document.title = `${dirty ? "● " : ""}${project.name} — Garlic Manager`;
  }, [project.name, dirty]);
  useEffect(() => {
    if (!desktop) return;
    let off: (() => void) | undefined;
    listen<{ message: string }>("task-progress", (e) => {
      setLogs((v) => [
        ...v.slice(-199),
        {
          time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
          message: e.payload.message,
        },
      ]);
    }).then((f) => (off = f));
    call<DeviceConfig>("get_settings")
      .then((config) => {
        if (!dirtyRef.current) {
          edit((p) => ({ ...p, device: config }), false);
          setDirty(false);
          setRemotePath(config.root);
        }
      })
      .catch(() => {});
    call<{ dataDir: string }>("get_storage_info")
      .then((info) => setLocalDataDir(info.dataDir))
      .catch(() => setLocalDataDir("无法读取，请检查程序目录写入权限"));
    return () => off?.();
  }, []);
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", f);
    let off: (() => void) | undefined;
    let disposed = false;
    if (desktop)
      getCurrentWindow()
        .onCloseRequested(
          createCloseGuard(
            dirtyRef,
            () => confirm(
                "关闭前有未保存更改",
                "关闭后将丢失本次未保存的编排。可先取消并保存工程。",
                true,
                "放弃并关闭",
              ),
            (error) => log(`无法关闭窗口：${String(error)}`, true),
          ),
        )
        .then((unlisten) => {
          if (disposed) unlisten();
          else off = unlisten;
        })
        .catch((error) => log(`无法注册关闭保护：${String(error)}`, true));
    return () => {
      disposed = true;
      window.removeEventListener("beforeunload", f);
      off?.();
    };
  }, [confirm, log]);
  useEffect(() => {
    const host = canvasHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCanvasViewport({ width, height });
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [page]);
  useEffect(() => setCanvasZoom(null), [project.width, project.height]);
  useEffect(() => {
    const host = previewHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPreviewScale(
        Math.max(
          0.03,
          Math.min(
            (width - 48) / project.width,
            (height - 48) / project.height,
            1,
          ),
        ),
      );
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [preview, project.width, project.height]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === "Escape") {
        setPreview(null);
        if (canvasFocused) setCanvasFocused(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveProject(e.shiftKey);
        return;
      }
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [project, projectPath, past, future, canvasFocused]);

  async function mayReplace() {
    return (
      !dirty ||
      (await confirm(
        "当前工程有未保存更改",
        "继续将丢弃当前未保存内容。请确认已保存需要保留的编排。",
        true,
        "继续",
      ))
    );
  }
  async function saveProject(as = false) {
    await run("保存工程", async () => {
      const path =
        as || !projectPath
          ? await savePath(`${project.name}.garlic.json`, "json")
          : projectPath;
      if (!path) return;
      await call("save_project", { path, project: projectRef.current });
      setProjectPath(path);
      setDirty(false);
      log("工程已保存：" + path);
    });
  }
  async function openProject() {
    if (!(await mayReplace())) return;
    await run("打开工程", async () => {
      const paths = await chooseFiles(
        [
          {
            name: "Garlic 工程 / SMIL",
            extensions: ["json", "smil", "smi", "xml"],
          },
        ],
        false,
      );
      if (!paths.length) return;
      const path = paths[0];
      if (/\.(smil|smi|xml)$/i.test(path)) {
        const original = await call<string>("read_text", { path });
        const p = await call<Project>("import_smil", { xml: original });
        load(p);
        setPage("editor");
        log(
          p.smilMode === "preserve"
            ? "已保留原始 SMIL。高级语法可在 SMIL 页面编辑。"
            : "已打开 SMIL 并恢复可视化编排",
        );
      } else {
        load(await call<Project>("load_project", { path }), path);
        setPage("editor");
        log("已打开工程");
      }
    });
  }
  async function createProject() {
    if (!(await mayReplace())) return;
    const values = await ask(
      "新建播放方案",
      "默认竖屏适用于当前广告机；横屏与自定义同样支持。此处设置项目布局，不改变 Android 系统旋转。",
      [
        { key: "name", label: "方案名称", value: "新的播放方案" },
        {
          key: "preset",
          label: "方向与分辨率",
          value: "portrait",
          options: [
            { value: "portrait", label: "竖屏 · 1080 × 1920（当前设备）" },
            { value: "landscape", label: "横屏 · 1920 × 1080" },
            { value: "custom", label: "自定义尺寸（使用下方宽高）" },
          ],
        },
        {
          key: "width",
          label: "自定义宽度（像素）",
          value: "1080",
          type: "number",
        },
        {
          key: "height",
          label: "自定义高度（像素）",
          value: "1920",
          type: "number",
        },
      ],
    );
    if (!values) return;
    const width =
        values.preset === "portrait"
          ? 1080
          : values.preset === "landscape"
            ? 1920
            : Number(values.width),
      height =
        values.preset === "portrait"
          ? 1920
          : values.preset === "landscape"
            ? 1080
            : Number(values.height);
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 16 ||
      height < 16 ||
      width > 16384 ||
      height > 16384
    ) {
      log("画布尺寸应介于 16–16384 像素", true);
      return;
    }
    const p = newProject(project.device);
    p.name = values.name.trim() || "新的播放方案";
    p.width = width;
    p.height = height;
    p.regions[0].width = width;
    p.regions[0].height = height;
    load(p);
    setDirty(true);
    setPage("editor");
  }
  function changeCanvas(width: number, height: number) {
    if (locked) return;
    try {
      edit((p) => resizeProject(p, width, height));
      log(
        `画布已切换为 ${width} × ${height}，已有分区按比例缩放。设备系统方向保持原设置。`,
      );
    } catch (e) {
      log(e instanceof Error ? e.message : String(e), true);
    }
  }
  async function compile() {
    const result = await call<CompileResult>("compile_smil", {
      project: projectRef.current,
    });
    setCompiled(result);
    setXml(result.xml);
    return result;
  }
  async function exportSmil() {
    await run("导出 SMIL", async () => {
      const result = await compile();
      const path = await savePath(`${project.name}.smil`, "smil");
      if (!path) return;
      await call("write_text", { path, content: result.xml });
      log(
        `SMIL 已导出${result.warnings.length ? `，有 ${result.warnings.length} 条提示` : ""}：${path}`,
      );
    });
  }
  async function importAssets(kind: "files" | "folder" | "zip" | "url") {
    if (locked) {
      log("当前为原文保留模式，请先创建可视化副本后添加素材", true);
      return;
    }
    if (kind === "url") {
      const v = await ask("添加在线网页", "设备播放此资源时需要访问网络。", [
        { key: "name", label: "显示名称", value: "在线网页" },
        { key: "url", label: "网页地址", placeholder: "https://example.com" },
      ]);
      if (!v) return;
      try {
        const u = new URL(v.url);
        if (!["https:", "http:"].includes(u.protocol)) throw Error();
        const a: Asset = {
          id: id(),
          name: v.name || u.hostname,
          kind: "web",
          source: u.href,
          devicePath: u.href,
          entry: "",
          isDirectory: false,
        };
        edit((p) => ({ ...p, assets: [...p.assets, a] }));
        setSelectedAsset(a.id);
        log("已添加在线网页");
      } catch {
        log("请输入有效的 http 或 https 地址", true);
      }
      return;
    }
    await run("导入资源", async () => {
      let paths: string[] = [];
      if (kind === "folder") {
        const folder = await chooseFolder();
        if (folder) paths = [folder];
      } else
        paths = await chooseFiles(
          kind === "zip"
            ? [{ name: "ZIP 网页资源包", extensions: ["zip"] }]
            : [
                {
                  name: "图片 / 视频 / 网页",
                  extensions: [
                    "png",
                    "jpg",
                    "jpeg",
                    "webp",
                    "gif",
                    "svg",
                    "bmp",
                    "mp4",
                    "webm",
                    "mov",
                    "m4v",
                    "mkv",
                    "html",
                    "htm",
                  ],
                },
              ],
        );
      const added: Asset[] = [];
      for (const path of paths) {
        let info = await call<AssetInfo>(
          kind === "zip" ? "extract_zip" : "inspect_asset",
          { path },
        );
        if (info.isDirectory) {
          const fields = await ask(
            "网页目录入口",
            `目录：${info.source}\n保留完整相对目录结构上传。请核对入口。`,
            [
              {
                key: "entry",
                label: "相对目录的入口文件",
                value: info.entry || "index.html",
              },
              {
                key: "target",
                label: "设备目录",
                value: joinRemote(
                  project.device.root,
                  basename(path).replace(/\.zip$/i, ""),
                ),
              },
            ],
          );
          if (!fields) continue;
          info = await call<AssetInfo>("inspect_asset", {
            path: info.source,
            entry: fields.entry,
          });
          const a: Asset = {
            id: id(),
            name: info.name,
            kind: "web",
            source: info.source,
            entry: info.entry,
            devicePath: joinRemote(fields.target, info.entry),
            isDirectory: true,
          };
          added.push(a);
        } else
          added.push({
            id: id(),
            name: info.name,
            kind: info.kind,
            source: info.source,
            entry: info.entry || "",
            devicePath: joinRemote(project.device.root, info.name),
            isDirectory: false,
          });
        info.warnings?.forEach((w) => log(w));
      }
      if (added.length) {
        edit((p) => ({ ...p, assets: [...p.assets, ...added] }));
        setSelectedAsset(added[0].id);
        log(`已导入 ${added.length} 项资源。请在素材详情核对设备路径。`);
      }
    });
  }
  function addItem(assetId: string) {
    if (!region || locked) return;
    const a = project.assets.find((a) => a.id === assetId);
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
      width: Math.round(project.width * 0.8),
      height: Math.round(project.height * 0.4),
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
    setSelectedRegion(
      project.regions.find((r) => r.id !== region.id)?.id || "",
    );
    setSelectedItem("");
  }
  async function removeAsset(a: Asset) {
    const refs = project.regions.flatMap((r) =>
      r.items.filter((i) => i.assetId === a.id).map(() => r.name),
    );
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
  async function browse(path = remotePath) {
    await run("读取设备目录", async () => {
      const list = await call<RemoteEntry[]>("list_directory", {
        config: project.device,
        path,
      });
      setEntries(
        list.sort(
          (a, b) =>
            Number(b.isDirectory) - Number(a.isDirectory) ||
            a.name.localeCompare(b.name, "zh-CN"),
        ),
      );
      setRemotePath(path);
      setUsage("");
      log(`已读取 ${path} · ${list.length} 项`);
    });
  }
  async function connect() {
    await run("连接设备", async () => {
      const info = await call<DeviceInfo>("connect_device", {
        config: project.device,
      });
      setDeviceInfo(info);
      await call("save_settings", { config: project.device });
      setRemotePath(project.device.root);
      log(
        `已连接 ${info.model || info.serial} · Garlic ${info.playerVersion || "版本未知"}`,
      );
      try {
        const list = await call<RemoteEntry[]>("list_directory", {
          config: project.device,
          path: project.device.root,
        });
        setEntries(
          list.sort(
            (a, b) =>
              Number(b.isDirectory) - Number(a.isDirectory) ||
              a.name.localeCompare(b.name, "zh-CN"),
          ),
        );
      } catch (e) {
        log("设备已连接，目录读取失败：" + String(e), true);
      }
    });
  }
  async function remoteUpload(folder = false) {
    await run("上传到设备", async () => {
      const local = folder
        ? await chooseFolder()
        : (await chooseFiles(undefined, false))[0];
      if (!local) return;
      const v = await ask(
        "确认上传位置",
        "同名文件会被覆盖。网页目录将保留内部结构。",
        [
          {
            key: "remote",
            label: "设备目标路径",
            value: joinRemote(remotePath, basename(local)),
          },
        ],
      );
      if (!v) return;
      await call("upload_path", {
        config: project.device,
        local,
        remote: v.remote,
      });
      log("上传完成：" + v.remote);
      const list = await call<RemoteEntry[]>("list_directory", {
        config: project.device,
        path: remotePath,
      });
      setEntries(
        list.sort(
          (a, b) =>
            Number(b.isDirectory) - Number(a.isDirectory) ||
            a.name.localeCompare(b.name, "zh-CN"),
        ),
      );
    });
  }
  async function remoteNewFolder() {
    const v = await ask("新建设备目录", "将在当前目录下创建文件夹。", [
      { key: "name", label: "文件夹名称", value: "新文件夹" },
    ]);
    if (!v) return;
    await run("新建目录", async () => {
      await call("create_directory", {
        config: project.device,
        path: joinRemote(remotePath, v.name),
      });
      log("目录已创建");
    });
    await browse();
  }
  async function remoteRename(entry: RemoteEntry) {
    const v = await ask(
      "重命名 / 移动设备文件",
      `原位置：${entry.path}\n请填写完整设备目标路径。同名目标可能被覆盖。`,
      [{ key: "path", label: "新位置", value: entry.path }],
    );
    if (!v || v.path === entry.path) return;
    const refs = project.assets.filter(
      (a) =>
        a.devicePath === entry.path ||
        a.devicePath.startsWith(entry.path + "/"),
    );
    if (
      refs.length &&
      !(await confirm(
        "所选路径已被工程引用",
        `引用：${refs.map((a) => a.name).join("、")}\n移动成功后将同步更新当前工程中的设备路径。`,
        false,
        "继续移动",
      ))
    )
      return;
    await run("移动设备文件", async () => {
      await call("move_remote", {
        config: project.device,
        from: entry.path,
        to: v.path,
      });
      if (refs.length)
        edit((p) => ({
          ...p,
          assets: p.assets.map((a) =>
            refs.some((r) => r.id === a.id)
              ? {
                  ...a,
                  devicePath: v.path + a.devicePath.slice(entry.path.length),
                }
              : a,
          ),
        }));
      log("已移动到：" + v.path);
    });
    await browse();
  }
  async function remoteDelete(entry: RemoteEntry) {
    const refs = project.assets.filter(
      (a) =>
        a.devicePath === entry.path ||
        a.devicePath.startsWith(entry.path + "/"),
    );
    const description = `实际目标：${entry.path}\n类型：${entry.isDirectory ? "目录（包含所有子目录和文件）" : "文件"}${entry.size ? " · " + formatBytes(entry.size) : ""}\n${refs.length ? "当前工程引用：" + refs.map((a) => a.name).join("、") : "当前工程未发现直接引用。其他 SMIL 或网页动态依赖仍可能使用此路径。"}\n删除后无法撤销。`;
    if (!(await confirm("永久删除设备文件", description, true, "永久删除")))
      return;
    await run("删除设备文件", async () => {
      await call("delete_remote", { config: project.device, path: entry.path });
      log("已删除：" + entry.path);
    });
    await browse();
  }
  async function remoteDownload(entry: RemoteEntry) {
    await run("下载到电脑", async () => {
      let local: string | null;
      if (entry.isDirectory) {
        const root = await chooseFolder();
        local = root ? root.replace(/[\\/]$/, "") + "/" + entry.name : null;
      } else
        local = await savePath(
          entry.name,
          entry.name.includes(".") ? entry.name.split(".").pop()! : "dat",
        );
      if (!local) return;
      await call("download_path", {
        config: project.device,
        remote: entry.path,
        local,
      });
      log("已下载：" + local);
    });
  }
  async function deploy() {
    await run("投放工程", async () => {
      const result = await compile();
      const localCount = project.assets.filter(
        (a) => !/^https?:\/\//i.test(a.source),
      ).length;
      if (
        !(await confirm(
          "确认投放到广告机",
          `设备：${project.device.address}\n目标 SMIL：${project.device.smilPath}\n本地资源：${localCount} 项；先上传校验资源，再提交入口文件。\n${applyAfterDeploy ? "将切换播放器入口并重新开始播放。" : "仅上传，不切换当前播放器入口。"}${result.warnings.length ? "\n\n提示：\n" + result.warnings.join("\n") : ""}`,
          false,
          applyAfterDeploy ? "上传并应用" : "开始上传",
        ))
      )
        return;
      const output = await call<DeployResult>("deploy_project", {
        config: project.device,
        project,
        xml: result.xml,
        apply: applyAfterDeploy,
      });
      output.log.forEach((line) => log(line));
      setLastDeploy(output.smilPath);
      log("投放完成：" + output.smilPath);
    });
  }
  async function applyPlayer() {
    const path = lastDeploy || project.device.smilPath;
    if (
      !(await confirm(
        "应用播放入口",
        `将播放器切换到 ${path} 并重新加载，当前播放会从头开始。`,
        false,
        "应用并重载",
      ))
    )
      return;
    await run("应用播放入口", async () => {
      await call("apply_player", { config: project.device, smilPath: path });
      log("已发送入口应用请求：" + path + "。请在广告机上确认播放效果。");
    });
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
      rawSmil: undefined,
      name: p.name + " · 可视化副本",
    }));
    setProjectPath("");
    log("已创建可视化副本，请检查编排后另存");
  }
  const [drag, setDrag] = useState<{
    regionId: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
    snapshot: Project;
    scale: number;
  } | null>(null);
  function startDrag(e: React.PointerEvent, r: Region) {
    setSelectedRegion(r.id);
    setSelectedItem("");
    if (locked || livePreview) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      regionId: r.id,
      startX: e.clientX,
      startY: e.clientY,
      x: r.x,
      y: r.y,
      snapshot: clone(projectRef.current),
      scale: canvasScale,
    });
  }
  function moveDrag(e: React.PointerEvent) {
    if (!drag) return;
    const x = Math.round(
        Math.max(
          0,
          Math.min(
            project.width - 16,
            drag.x + (e.clientX - drag.startX) / drag.scale,
          ),
        ),
      ),
      y = Math.round(
        Math.max(
          0,
          Math.min(
            project.height - 16,
            drag.y + (e.clientY - drag.startY) / drag.scale,
          ),
        ),
      );
    edit(
      (p) => ({
        ...p,
        regions: p.regions.map((r) =>
          r.id === drag.regionId ? { ...r, x, y } : r,
        ),
      }),
      false,
    );
  }
  function endDrag() {
    if (!drag) return;
    if (JSON.stringify(drag.snapshot) !== JSON.stringify(projectRef.current)) {
      setPast((v) => [...v.slice(-49), drag.snapshot]);
      setFuture([]);
    }
    setDrag(null);
  }

  const pages: { id: Page; label: string; sub: string; icon: ReactNode }[] = [
    {
      id: "editor",
      label: "播放编排",
      sub: "EDITOR",
      icon: <LayoutDashboard size={19} />,
    },
    {
      id: "assets",
      label: "素材资源",
      sub: "ASSETS",
      icon: <FolderOpen size={19} />,
    },
    {
      id: "calendar",
      label: "播放排期",
      sub: "SCHEDULE",
      icon: <CalendarDays size={19} />,
    },
    {
      id: "files",
      label: "设备文件",
      sub: "DEVICE",
      icon: <HardDrive size={19} />,
    },
    {
      id: "publish",
      label: "SMIL 与投放",
      sub: "PUBLISH",
      icon: <Send size={19} />,
    },
  ];

  return (
    <div className={`app-shell ${canvasFocused && page === "editor" ? "canvas-focused" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <span />
            <span />
            <span />
          </div>
          <div>
            <b>
              Garlic<span> Manager</span>
            </b>
            <small>PLAYER 2.x · WINDOWS</small>
          </div>
        </div>
        <div className="workspace-label">
          工作空间 <span>LOCAL</span>
        </div>
        <nav>
          {pages.map((p) => (
            <button
              key={p.id}
              className={page === p.id ? "active" : ""}
              onClick={() => setPage(p.id)}
            >
              {p.icon}
              <span>
                {p.label}
                <small>{p.sub}</small>
              </span>
              {p.id === "assets" && <i>{project.assets.length}</i>}
              {page === p.id && <ChevronRight size={15} />}
            </button>
          ))}
        </nav>
        <div className="sidebar-project">
          <span className="eyebrow">当前方案</span>
          <strong>{project.name}</strong>
          <div>
            {project.width} × {project.height} <span>·</span>{" "}
            {project.regions.length} 个分区
          </div>
          <p>
            <span className={`status-dot ${dirty ? "amber" : ""}`} />
            {dirty
              ? "尚未保存更改"
              : projectPath
                ? "已保存到本地"
                : "新建本地工程"}
          </p>
        </div>
        <div className="sidebar-bottom">
          <div className="device-indicator">
            <Monitor size={19} />
            <div>
              <b>
                {deviceInfo
                  ? deviceInfo.model || "广告机已连接"
                  : "广告机未连接"}
              </b>
              <small>{project.device.address}</small>
            </div>
            <span className={`status-dot ${deviceInfo ? "" : "muted"}`} />
          </div>
          <button onClick={() => setPage("files")}>
            设备设置 <Settings2 size={14} />
          </button>
          <button onClick={requestRuntimeNotice}>
            关于与运行组件许可 <Info size={14} />
          </button>
          <div className="build-info">
            <span>RUST + TAURI</span>
            <span>v0.1.1</span>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>本地工作区</span>
            <ChevronRight size={14} />
            <strong>{project.name}</strong>
            {dirty && <span className="dirty-dot" />}
          </div>
          <div className="header-actions">
            <IconButton
              title="撤销 Ctrl+Z"
              onClick={undo}
              disabled={!past.length || !!busy}
            >
              <Undo2 size={17} />
            </IconButton>
            <IconButton
              title="重做 Ctrl+Y"
              onClick={redo}
              disabled={!future.length || !!busy}
            >
              <Redo2 size={17} />
            </IconButton>
            <span className="toolbar-separator" />
            <Button onClick={() => void openProject()} disabled={!!busy}>
              <FolderOpen size={16} />
              打开
            </Button>
            <Button onClick={() => void saveProject()} disabled={!!busy}>
              <Save size={16} />
              保存工程
            </Button>
            <IconButton
              title="另存工程 Ctrl+Shift+S"
              onClick={() => void saveProject(true)}
              disabled={!!busy}
            >
              <Copy size={16} />
            </IconButton>
            <Button
              kind="primary"
              onClick={() => {
                setPage("publish");
                void run("生成 SMIL", compile);
              }}
              disabled={!!busy}
            >
              <Send size={16} />
              准备投放
              <ArrowRight size={15} />
            </Button>
          </div>
        </header>
        {!desktop && (
          <div className="environment-banner">
            <Info size={15} />
            浏览器界面预览 · 文件、SMIL 编译和设备功能请使用 Windows 桌面程序。
          </div>
        )}
        {locked && (
          <div className="preserve-banner">
            <FileCode2 size={17} />
            <span>
              <b>原文保留模式</b> · 已导入的 SMIL
              可能包含高级语法，画布仅供查看。可在“SMIL 与投放”编辑原文。
            </span>
            <button onClick={() => void convertImported()}>
              创建可视化副本 <ArrowRight size={14} />
            </button>
          </div>
        )}
        <main className={`page page-${page}`} inert={!!busy}>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {pages.find((p) => p.id === page)?.sub} / GARLIC PLAYER
              </div>
              <h1>{pages.find((p) => p.id === page)?.label}</h1>
              <p>
                {page === "editor"
                  ? "把素材编排成独立运行的屏幕内容。"
                  : page === "assets"
                    ? "管理本地素材、在线网页与设备路径映射。"
                    : page === "calendar"
                      ? "按日期、星期与每日时段自动播放，由广告机独立执行。"
                      : page === "files"
                        ? "直接管理广告机存储目录中的文件与资源包。"
                        : "检查播放器文档，将完整资源与 SMIL 安全投放到设备。"}
              </p>
            </div>
            <div className="heading-actions">
              {page === "editor" ? (
                <>
                  <Button onClick={() => void createProject()}>
                    <Plus size={16} />
                    新建方案
                  </Button>
                  <Button
                    onClick={() => {
                      setPlaying(true);
                      setPreview({ simulation: true });
                    }}
                    disabled={!project.regions.some((r) => r.items.length)}
                  >
                    <Play size={16} />
                    预览编排
                  </Button>
                </>
              ) : page === "assets" ? (
                <>
                  <Button onClick={() => void importAssets("url")}>
                    <Link2 size={16} />
                    在线网页
                  </Button>
                  <Button onClick={() => void importAssets("folder")}>
                    <Folder size={16} />
                    网页目录
                  </Button>
                  <Button
                    kind="primary"
                    onClick={() => void importAssets("files")}
                  >
                    <Plus size={17} />
                    导入素材
                  </Button>
                </>
              ) : page === "files" ? (
                <Button
                  kind="primary"
                  onClick={() => void connect()}
                  disabled={!!busy}
                >
                  <Wifi size={16} />
                  {deviceInfo ? "重新检测" : "连接设备"}
                </Button>
              ) : page === "calendar" ? (
                <Button
                  onClick={() => {
                    setPage("editor");
                    if (region?.items[0]) setSelectedItem(region.items[0].id);
                  }}
                >
                  <Pencil size={16} />
                  编辑播放项
                </Button>
              ) : (
                <Button onClick={() => void exportSmil()} disabled={!!busy}>
                  <Download size={16} />
                  导出 SMIL
                </Button>
              )}
            </div>
          </div>

          {page === "editor" && (
            <div className="editor-grid">
              <section className="panel canvas-panel">
                <div className="panel-heading">
                  <div>
                    <Monitor size={17} />
                    <b>屏幕画布</b>
                    <span className="pill">
                      {project.width} × {project.height}
                    </span>
                  </div>
                  <div className="canvas-tools">
                    <button
                      className="canvas-focus-toggle"
                      onClick={() => setCanvasFocused(!canvasFocused)}
                      aria-pressed={canvasFocused}
                    >
                      {canvasFocused ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                      {canvasFocused ? "退出专注" : "专注画布"}
                    </button>
                    <IconButton
                      title="画布分辨率与背景"
                      onClick={() =>
                        void (async () => {
                          const v = await ask(
                            "画布设置",
                            "修改宽高时，已有分区的位置与尺寸会按比例缩放。此设置只调整项目布局，不改变广告机系统方向。",
                            [
                              {
                                key: "name",
                                label: "方案名称",
                                value: project.name,
                              },
                              {
                                key: "width",
                                label: "宽度（像素）",
                                value: String(project.width),
                                type: "number",
                              },
                              {
                                key: "height",
                                label: "高度（像素）",
                                value: String(project.height),
                                type: "number",
                              },
                              {
                                key: "background",
                                label: "背景颜色",
                                value: project.background,
                              },
                            ],
                          );
                          if (v) {
                            const w = Number(v.width),
                              h = Number(v.height);
                            if (
                              !Number.isInteger(w) ||
                              !Number.isInteger(h) ||
                              w < 16 ||
                              h < 16 ||
                              w > 16384 ||
                              h > 16384
                            ) {
                              log("画布尺寸应为 16–16384 像素", true);
                              return;
                            }
                            edit((p) => ({
                              ...resizeProject(p, w, h),
                              name: v.name || p.name,
                              background: v.background || "#000000",
                            }));
                          }
                        })()
                      }
                      disabled={locked}
                    >
                      <Settings2 size={17} />
                    </IconButton>
                    <IconButton
                      title={livePreview ? "关闭画布内容预览" : "显示画布内容"}
                      onClick={() => setLivePreview(!livePreview)}
                    >
                      <Play size={17} />
                    </IconButton>
                  </div>
                </div>
                <div className="orientation-toolbar">
                  <span>方向</span>
                  <button
                    className={
                      project.width === 1080 && project.height === 1920
                        ? "selected"
                        : ""
                    }
                    disabled={locked}
                    onClick={() => changeCanvas(1080, 1920)}
                  >
                    <Monitor size={12} className="portrait-icon" />
                    竖屏 <small>1080 × 1920</small>
                  </button>
                  <button
                    className={
                      project.width === 1920 && project.height === 1080
                        ? "selected"
                        : ""
                    }
                    disabled={locked}
                    onClick={() => changeCanvas(1920, 1080)}
                  >
                    <Monitor size={12} />
                    横屏 <small>1920 × 1080</small>
                  </button>
                  <div className="canvas-zoom-controls" role="group" aria-label="画布缩放">
                    <IconButton title="缩小画布" onClick={() => setCanvasZoom(stepCanvasScale(canvasScale, -1))} disabled={canvasScale <= 0.1}>
                      <ZoomOut size={17} />
                    </IconButton>
                    <select
                      aria-label="画布缩放比例"
                      value={canvasZoom === null ? "fit" : String(canvasZoom)}
                      onChange={event => setCanvasZoom(event.target.value === "fit" ? null : Number(event.target.value))}
                    >
                      <option value="fit">自适应 · {Math.round(canvasFitScale * 100)}%</option>
                      {[...new Set([0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, ...(canvasZoom === null ? [] : [canvasZoom])])].sort((a, b) => a - b).map(scale => (
                        <option key={scale} value={scale}>{Math.round(scale * 100)}%</option>
                      ))}
                    </select>
                    <IconButton title="放大画布" onClick={() => setCanvasZoom(stepCanvasScale(canvasScale, 1))} disabled={canvasScale >= 2}>
                      <ZoomIn size={17} />
                    </IconButton>
                    <button className="canvas-fit-button" onClick={() => setCanvasZoom(null)} title="完整显示画布">自适应</button>
                  </div>
                </div>
                <div
                  ref={canvasHost}
                  className={`canvas-workspace ${livePreview ? "is-live" : ""}`}
                >
                  <div
                    className="canvas-stage"
                    style={{
                      width: Math.max(canvasViewport.width, project.width * canvasScale + 40),
                      height: Math.max(canvasViewport.height, project.height * canvasScale + 40),
                    }}
                  >
                  <div
                    className="screen-wrap"
                    style={{
                      width: project.width * canvasScale,
                      height: project.height * canvasScale,
                    }}
                  >
                    <div
                      className="screen"
                      style={{
                        width: project.width,
                        height: project.height,
                        background: project.background,
                        transform: `scale(${canvasScale})`,
                      }}
                    >
                      {project.regions.map((r, ri) => {
                        const first = project.assets.find(
                          (a) => a.id === r.items[0]?.assetId,
                        );
                        return (
                          <div
                            key={r.id}
                            className={`canvas-region ${region?.id === r.id ? "selected" : ""}`}
                            style={
                              {
                                left: r.x,
                                top: r.y,
                                width: r.width,
                                height: r.height,
                                zIndex: r.z,
                                borderColor: colors[ri % colors.length],
                                background: colors[ri % colors.length] + "13",
                                "--region-color": colors[ri % colors.length],
                                "--inverse-scale": 1 / canvasScale,
                              } as React.CSSProperties
                            }
                            onPointerDown={(e) => startDrag(e, r)}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                          >
                            {livePreview ? (
                              <SimulatedRegion
                                region={{ ...r, x: 0, y: 0 }}
                                assets={project.assets}
                                playing
                              />
                            ) : (
                              <div
                                className="region-content"
                                  style={{ fontSize: 16 / canvasScale }}
                              >
                                <span
                                  className="region-symbol"
                                  style={{
                                    width: 42 / canvasScale,
                                    height: 42 / canvasScale,
                                  }}
                                >
                                  {first ? (
                                    assetIcon(first.kind, 22 / canvasScale)
                                  ) : (
                                    <Layers3 size={22 / canvasScale} />
                                  )}
                                </span>
                                <strong>{r.name}</strong>
                                <span>
                                  {r.items.length
                                    ? `${r.items.length} 项内容`
                                    : "添加素材开始编排"}
                                </span>
                              </div>
                            )}
                            <div
                              className="region-tag"
                              style={{
                                fontSize: 13 / canvasScale,
                                padding: `${4 / canvasScale}px ${7 / canvasScale}px`,
                                background: colors[ri % colors.length],
                              }}
                            >
                              {String(ri + 1).padStart(2, "0")} · {r.name}
                            </div>
                            {region?.id === r.id && !livePreview && (
                              <>
                                <i className="handle tl" />
                                <i className="handle tr" />
                                <i className="handle bl" />
                                <i className="handle br" />
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  </div>
                  {!project.regions.length && (
                    <Empty
                      icon={<Layers3 size={28} />}
                      title="创建第一个播放分区"
                      detail="分区用于划分不同的播放区域。"
                      action={
                        <Button onClick={() => void addRegion()} kind="primary">
                          <Plus size={15} />
                          添加分区
                        </Button>
                      }
                    />
                  )}
                </div>
                <div className="canvas-footer">
                  <span>
                    <span className="status-dot" />
                    {livePreview
                      ? "内容预览中 · 点击右上角可关闭"
                      : canvasFocused ? "拖动分区调整位置 · 退出专注可编辑精确尺寸" : "拖动分区调整位置 · 右侧设置精确尺寸"}
                  </span>
                  <span>
                    {project.height > project.width ? "竖屏" : "横屏"}{" "}
                    <Maximize2 size={13} />
                  </span>
                </div>
              </section>
              <div className="editor-properties">
                <section className="panel regions-panel">
                  <div className="panel-heading">
                    <div>
                      <Layers3 size={17} />
                      <b>播放分区</b>
                      <span className="counter">{project.regions.length}</span>
                    </div>
                    <IconButton
                      title="添加分区"
                      onClick={() => void addRegion()}
                      disabled={locked}
                    >
                      <Plus size={18} />
                    </IconButton>
                  </div>
                  <div className="region-tabs">
                    {project.regions.map((r, i) => (
                      <button
                        key={r.id}
                        className={r.id === region?.id ? "selected" : ""}
                        onClick={() => {
                          setSelectedRegion(r.id);
                          setSelectedItem("");
                        }}
                      >
                        <i style={{ background: colors[i % colors.length] }} />
                        <span>{r.name}</span>
                        <small>{r.items.length}</small>
                      </button>
                    ))}
                  </div>
                  {region && (
                    <div className="region-properties">
                      <div className="section-line">
                        <span>分区属性</span>
                        <IconButton
                          title="删除分区"
                          onClick={() => void removeRegion()}
                          disabled={locked}
                          danger
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </div>
                      <FieldRow label="名称">
                        <input
                          value={region.name}
                          disabled={locked}
                          onChange={(e) =>
                            updateRegion((r) => ({
                              ...r,
                              name: e.target.value,
                            }))
                          }
                        />
                      </FieldRow>
                      <div className="field-grid four">
                        <FieldRow label="X">
                          <Num
                            disabled={locked}
                            value={region.x}
                            max={project.width}
                            onChange={(x) => updateRegion((r) => ({ ...r, x }))}
                          />
                        </FieldRow>
                        <FieldRow label="Y">
                          <Num
                            disabled={locked}
                            value={region.y}
                            max={project.height}
                            onChange={(y) => updateRegion((r) => ({ ...r, y }))}
                          />
                        </FieldRow>
                        <FieldRow label="宽度">
                          <Num
                            disabled={locked}
                            value={region.width}
                            min={1}
                            onChange={(width) =>
                              updateRegion((r) => ({ ...r, width }))
                            }
                          />
                        </FieldRow>
                        <FieldRow label="高度">
                          <Num
                            disabled={locked}
                            value={region.height}
                            min={1}
                            onChange={(height) =>
                              updateRegion((r) => ({ ...r, height }))
                            }
                          />
                        </FieldRow>
                      </div>
                      <div className="field-grid">
                        <FieldRow label="缩放方式">
                          <select
                            value={region.fit}
                            disabled={locked}
                            onChange={(e) =>
                              updateRegion((r) => ({
                                ...r,
                                fit: e.target.value as Region["fit"],
                              }))
                            }
                          >
                            <option value="meet">完整显示（留边）</option>
                            <option value="slice">填满裁切</option>
                            <option value="fill">拉伸填满</option>
                          </select>
                        </FieldRow>
                        <FieldRow label="层次 Z">
                          <Num
                            disabled={locked}
                            value={region.z}
                            min={-999}
                            max={999}
                            onChange={(z) => updateRegion((r) => ({ ...r, z }))}
                          />
                        </FieldRow>
                      </div>
                      <FieldRow label="列表循环">
                        <select
                          value={region.repeat}
                          disabled={locked}
                          onChange={(e) =>
                            updateRegion((r) => ({
                              ...r,
                              repeat: e.target.value,
                            }))
                          }
                        >
                          <option value="indefinite">持续循环</option>
                          <option value="1">播放一次</option>
                          <option value="2">循环 2 次</option>
                          <option value="3">循环 3 次</option>
                          <option value="5">循环 5 次</option>
                          <option value="10">循环 10 次</option>
                        </select>
                      </FieldRow>
                    </div>
                  )}
                </section>
                <section className="panel playlist-panel">
                  <div className="panel-heading">
                    <div>
                      <Play size={17} />
                      <b>播放列表</b>
                      <span className="counter">
                        {region?.items.length || 0}
                      </span>
                    </div>
                    <button
                      className="text-btn"
                      onClick={() => setPage("assets")}
                    >
                      选择素材 <Plus size={14} />
                    </button>
                  </div>
                  {!region?.items.length ? (
                    <Empty
                      icon={<Film size={25} />}
                      title="播放列表还是空的"
                      detail="导入图片、视频或网页，然后添加到此分区。"
                      action={
                        <Button kind="soft" onClick={() => setPage("assets")}>
                          <Plus size={15} />
                          选择素材
                        </Button>
                      }
                    />
                  ) : (
                    <div className="playlist">
                      {region.items.map((i, index) => {
                        const a = project.assets.find(
                          (a) => a.id === i.assetId,
                        );
                        return (
                          <button
                            key={i.id}
                            className={`playlist-item ${i.id === item?.id ? "selected" : ""}`}
                            onClick={() => setSelectedItem(i.id)}
                          >
                            <span className="playlist-index">
                              {String(index + 1).padStart(2, "0")}
                            </span>
                            <span className={`asset-icon ${a?.kind}`}>
                              {assetIcon(a?.kind || "web")}
                            </span>
                            <span className="playlist-copy">
                              <b>{a?.name || "资源缺失"}</b>
                              <small>
                                {prettyTime(i.duration)}
                                {i.schedule ? " · 定时播放" : ""}
                                {i.repeat !== "1" ? " · ×" + i.repeat : ""}
                              </small>
                            </span>
                            {i.schedule ? (
                              <CalendarDays size={15} />
                            ) : (
                              <ChevronRight size={15} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {item && itemAsset && (
                    <div className="item-properties">
                      <div className="section-line">
                        <span>播放项设置</span>
                        <div>
                          <IconButton
                            title="上移播放项"
                            disabled={locked || region.items[0]?.id === item.id}
                            onClick={() =>
                              updateRegion((r) => {
                                const index = r.items.findIndex(
                                  (i) => i.id === item.id,
                                );
                                [r.items[index - 1], r.items[index]] = [
                                  r.items[index],
                                  r.items[index - 1],
                                ];
                                return r;
                              })
                            }
                          >
                            <ArrowUp size={14} />
                          </IconButton>
                          <IconButton
                            title="下移播放项"
                            disabled={
                              locked || region.items.at(-1)?.id === item.id
                            }
                            onClick={() =>
                              updateRegion((r) => {
                                const index = r.items.findIndex(
                                  (i) => i.id === item.id,
                                );
                                [r.items[index + 1], r.items[index]] = [
                                  r.items[index],
                                  r.items[index + 1],
                                ];
                                return r;
                              })
                            }
                          >
                            <ArrowDown size={14} />
                          </IconButton>
                          <IconButton
                            title="移除此播放项"
                            disabled={locked}
                            danger
                            onClick={() => {
                              updateRegion((r) => ({
                                ...r,
                                items: r.items.filter((i) => i.id !== item.id),
                              }));
                              setSelectedItem("");
                            }}
                          >
                            <Trash2 size={14} />
                          </IconButton>
                        </div>
                      </div>
                      <div className="field-grid">
                        <FieldRow label="播放时长">
                          <select
                            value={
                              ["media", "indefinite"].includes(item.duration)
                                ? item.duration
                                : "custom"
                            }
                            disabled={locked}
                            onChange={(e) =>
                              updateItem((i) => ({
                                ...i,
                                duration:
                                  e.target.value === "custom"
                                    ? "10s"
                                    : e.target.value,
                              }))
                            }
                          >
                            <option value="custom">指定时长</option>
                            {itemAsset.kind === "video" && (
                              <option value="media">视频完整播放</option>
                            )}
                            <option value="indefinite">持续显示</option>
                          </select>
                        </FieldRow>
                        <FieldRow label="单项循环">
                          <input
                            value={item.repeat}
                            disabled={locked}
                            placeholder="1 / indefinite"
                            onChange={(e) =>
                              updateItem((i) => ({
                                ...i,
                                repeat: e.target.value,
                              }))
                            }
                          />
                        </FieldRow>
                      </div>
                      {!["media", "indefinite"].includes(item.duration) && (
                        <FieldRow label="时长（秒）">
                          <input
                            type="number"
                            min="0.1"
                            step="0.1"
                            value={parseFloat(item.duration) || ""}
                            disabled={locked}
                            onChange={(e) =>
                              updateItem((i) => ({
                                ...i,
                                duration: e.target.value + "s",
                              }))
                            }
                          />
                        </FieldRow>
                      )}
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={!!item.schedule}
                          disabled={locked}
                          onChange={(e) => void setSchedule(e.target.checked)}
                        />
                        <span>为此内容指定日期与时段</span>
                        <CalendarDays size={15} />
                      </label>
                      {item.schedule && (
                        <ScheduleFields
                          value={item.schedule}
                          disabled={locked}
                          onChange={(schedule) =>
                            updateItem((i) => ({ ...i, schedule }))
                          }
                        />
                      )}
                      <Button
                        className="full"
                        onClick={() => {
                          setPreview({ asset: itemAsset });
                          setPlaying(true);
                        }}
                      >
                        <Play size={15} />
                        预览此内容
                      </Button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {page === "assets" && (
            <>
              <div className="assets-toolbar">
                <div className="search-input">
                  <Search size={17} />
                  <input
                    placeholder="按名称或路径查找素材"
                    value={assetFilter}
                    onChange={(e) => setAssetFilter(e.target.value)}
                  />
                </div>
                <div className="asset-type-counts">
                  <span>
                    <ImageIcon size={14} />
                    {
                      project.assets.filter((a) => a.kind === "image").length
                    }{" "}
                    图片
                  </span>
                  <span>
                    <Film size={14} />
                    {
                      project.assets.filter((a) => a.kind === "video").length
                    }{" "}
                    视频
                  </span>
                  <span>
                    <Globe2 size={14} />
                    {project.assets.filter((a) => a.kind === "web").length} 网页
                  </span>
                </div>
                <Button
                  onClick={() => void importAssets("zip")}
                  disabled={!!busy || locked}
                >
                  <FileArchive size={16} />
                  导入 ZIP 网页包
                </Button>
              </div>
              <div className="assets-layout">
                <section className="panel asset-library">
                  {project.assets.length ? (
                    <div className="asset-grid">
                      {project.assets
                        .filter((a) =>
                          (a.name + a.source + a.devicePath)
                            .toLowerCase()
                            .includes(assetFilter.toLowerCase()),
                        )
                        .map((a) => (
                          <button
                            key={a.id}
                            className={`asset-card ${a.id === asset?.id ? "selected" : ""}`}
                            onClick={() => setSelectedAsset(a.id)}
                          >
                            <div className={`asset-thumbnail ${a.kind}`}>
                              {assetIcon(a.kind, 38)}
                              <span className="asset-badge">
                                {a.isDirectory ? "网页包" : assetLabel[a.kind]}
                              </span>
                            </div>
                            <div className="asset-card-info">
                              <strong>{a.name}</strong>
                              <small>
                                {a.isDirectory
                                  ? a.entry
                                  : /^https?:/.test(a.source)
                                    ? "在线资源"
                                    : basename(a.source)}
                              </small>
                            </div>
                            {a.id === asset?.id && (
                              <span className="asset-selected">
                                <Check size={12} />
                              </span>
                            )}
                          </button>
                        ))}
                    </div>
                  ) : (
                    <Empty
                      icon={<FolderOpen size={36} />}
                      title="让屏幕有内容"
                      detail="导入图片、视频、HTML，或整个网页目录。资源留在你的电脑，投放时才上传到设备。"
                      action={
                        <div className="empty-actions">
                          <Button
                            kind="primary"
                            onClick={() => void importAssets("files")}
                          >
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
                      <div className={`asset-detail-icon ${asset.kind}`}>
                        {assetIcon(asset.kind, 38)}
                      </div>
                      <span className="eyebrow">
                        {asset.isDirectory
                          ? "WEB PACKAGE"
                          : asset.kind.toUpperCase()}
                      </span>
                      <FieldRow label="显示名称">
                        <input
                          value={asset.name}
                          disabled={locked}
                          onChange={(e) =>
                            updateAsset((a) => ({ ...a, name: e.target.value }))
                          }
                        />
                      </FieldRow>
                      <FieldRow
                        label={
                          /^https?:/.test(asset.source)
                            ? "在线地址"
                            : "本地源路径"
                        }
                      >
                        <textarea
                          rows={3}
                          value={asset.source}
                          disabled={locked}
                          onChange={(e) =>
                            updateAsset((a) => ({
                              ...a,
                              source: e.target.value,
                            }))
                          }
                        />
                      </FieldRow>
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
                      <div className="asset-reference">
                        <Link2 size={14} />
                        {project.regions.reduce(
                          (n, r) =>
                            n +
                            r.items.filter((i) => i.assetId === asset.id)
                              .length,
                          0,
                        )}{" "}
                        个播放项引用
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
                        <select
                          value={region?.id || ""}
                          onChange={(e) => setSelectedRegion(e.target.value)}
                        >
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
            </>
          )}

          {page === "calendar" && (
            <>
              <div className="schedule-summary">
                <div>
                  <span className="summary-icon">
                    <CalendarDays size={22} />
                  </span>
                  <div>
                    <b>
                      {project.regions.reduce(
                        (n, r) => n + r.items.filter((i) => i.schedule).length,
                        0,
                      )}
                    </b>
                    <span>定时播放项</span>
                  </div>
                </div>
                <div>
                  <span className="summary-icon muted">
                    <Play size={22} />
                  </span>
                  <div>
                    <b>
                      {project.regions.reduce(
                        (n, r) => n + r.items.filter((i) => !i.schedule).length,
                        0,
                      )}
                    </b>
                    <span>默认轮播项</span>
                  </div>
                </div>
                <p>
                  <CheckCircle2 size={18} />
                  <span>
                    排期写入 SMIL，Windows 关闭后
                    <br />
                    广告机仍按设备本地时间独立播放。
                  </span>
                </p>
              </div>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <CalendarDays size={18} />
                    <b>内容排期</b>
                  </div>
                  <span className="subtle">
                    高优先级先播放 · 同级按列表顺序
                  </span>
                </div>
                {project.regions.some((r) => r.items.length) ? (
                  <div className="table-scroll">
                    <table className="schedule-table">
                      <thead>
                        <tr>
                          <th>内容 / 分区</th>
                          <th>播放日期</th>
                          <th>星期</th>
                          <th>每日时段</th>
                          <th>优先级</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {project.regions.flatMap((r) =>
                          r.items.map((i) => {
                            const a = project.assets.find(
                              (a) => a.id === i.assetId,
                            );
                            return (
                              <tr key={i.id}>
                                <td>
                                  <div className="table-title">
                                    {assetIcon(a?.kind || "web")}
                                    <div>
                                      <b>{a?.name || "缺失素材"}</b>
                                      <small>
                                        {r.name} · {prettyTime(i.duration)}
                                      </small>
                                    </div>
                                  </div>
                                </td>
                                <td>
                                  {i.schedule ? (
                                    <>
                                      <span>
                                        {i.schedule.startDate || "不限开始"}
                                      </span>
                                      <small className="block">
                                        至 {i.schedule.endDate || "不限结束"}
                                      </small>
                                    </>
                                  ) : (
                                    <span className="pill">默认内容</span>
                                  )}
                                </td>
                                <td>
                                  {i.schedule
                                    ? i.schedule.weekdays.length
                                      ? i.schedule.weekdays
                                          .map((d) => week[d - 1])
                                          .join(" / ")
                                      : "每天"
                                    : "每天"}
                                </td>
                                <td>
                                  {i.schedule ? (
                                    <>
                                      <b>
                                        {i.schedule.startTime} —{" "}
                                        {i.schedule.endTime}
                                      </b>
                                      {i.schedule.startTime >
                                        i.schedule.endTime && (
                                        <small className="block amber-text">
                                          跨午夜至次日
                                        </small>
                                      )}
                                    </>
                                  ) : (
                                    "时段外循环播放"
                                  )}
                                </td>
                                <td>
                                  {i.schedule ? (
                                    <span className="priority-chip">
                                      {i.schedule.priority}
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td>
                                  <Button
                                    kind="small"
                                    onClick={() => {
                                      setSelectedRegion(r.id);
                                      setSelectedItem(i.id);
                                      setPage("editor");
                                    }}
                                  >
                                    <Pencil size={14} />
                                    编辑
                                  </Button>
                                </td>
                              </tr>
                            );
                          }),
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    icon={<CalendarDays size={30} />}
                    title="先添加要播放的内容"
                    detail="在播放编排中选择播放项，即可设置日期、星期与时段。"
                    action={
                      <Button onClick={() => setPage("assets")} kind="soft">
                        前往素材资源 <ArrowRight size={15} />
                      </Button>
                    }
                  />
                )}
              </section>
              <div className="notes-grid">
                <div className="note-card">
                  <span>01</span>
                  <h3>默认与定时内容</h3>
                  <p>
                    未设置日期时段的项目组成默认轮播列表。指定时段生效时，将优先播放满足条件的内容。
                  </p>
                </div>
                <div className="note-card">
                  <span>02</span>
                  <h3>重叠与跨午夜</h3>
                  <p>
                    同一分区的定时内容按优先级选择，高数值优先；相同优先级按列表顺序。跨午夜时段按开始日期和星期计算。
                  </p>
                </div>
                <div className="note-card">
                  <span>03</span>
                  <h3>检查广告机时钟</h3>
                  <p>
                    以设备本地日期及时区为准。部署前请在设备页核对时钟，并通过目标
                    Garlic Player 确认实际播放效果。
                  </p>
                </div>
              </div>
            </>
          )}

          {page === "files" && (
            <>
              <section className="panel device-config">
                <div className="panel-heading">
                  <div>
                    <Monitor size={18} />
                    <b>广告机连接</b>
                    <span
                      className={`connection-badge ${deviceInfo ? "online" : ""}`}
                    >
                      <span className="status-dot" />
                      {deviceInfo ? "已连接" : "未连接"}
                    </span>
                  </div>
                  <Button
                    kind="small"
                    onClick={() =>
                      void run("保存设备设置", async () => {
                        await call("save_settings", { config: project.device });
                        log("设备设置已保存");
                      })
                    }
                  >
                    <Save size={14} />
                    保存设置
                  </Button>
                </div>
                <div className="device-fields">
                  <FieldRow label="ADB 设备地址 / 序列号">
                    <input
                      value={project.device.address}
                      placeholder="192.0.2.10:5555"
                      onChange={(e) => updateDevice("address", e.target.value)}
                    />
                  </FieldRow>
                  <FieldRow label="广告机存储根目录">
                    <input
                      value={project.device.root}
                      placeholder="/sdcard/garlic-player"
                      onChange={(e) => updateDevice("root", e.target.value)}
                    />
                  </FieldRow>
                  <FieldRow label="ADB 路径（留空使用随包工具）">
                    <div className="input-with-button">
                      <input
                        value={project.device.adbPath}
                        placeholder="便携目录 / tools / adb.exe"
                        onChange={(e) =>
                          updateDevice("adbPath", e.target.value)
                        }
                      />
                      <IconButton
                        title="选择 adb.exe"
                        onClick={() =>
                          void run("选择 ADB", async () => {
                            const paths = await chooseFiles(
                              [{ name: "ADB 程序", extensions: ["exe"] }],
                              false,
                            );
                            if (paths[0]) updateDevice("adbPath", paths[0]);
                          })
                        }
                      >
                        <FolderOpen size={16} />
                      </IconButton>
                    </div>
                  </FieldRow>
                  <FieldRow label="播放器包名">
                    <input
                      value={project.device.packageName}
                      onChange={(e) =>
                        updateDevice("packageName", e.target.value)
                      }
                    />
                  </FieldRow>
                </div>
                <div className="local-storage-info">
                  <strong>本机数据目录</strong>
                  <code>{localDataDir}</code>
                  <p>设置、解压资源和网页缓存保存在此目录；移动软件时保留 data 文件夹。</p>
                </div>
                {deviceInfo && (
                  <div className="device-info-strip">
                    <span>
                      <Monitor size={15} />
                      {deviceInfo.model || "Android 广告机"} · Android{" "}
                      {deviceInfo.androidVersion}
                    </span>
                    <span>Garlic {deviceInfo.playerVersion || "未知版本"}</span>
                    <span>设备时间：{deviceInfo.clock}</span>
                    <details>
                      <summary>存储空间</summary>
                      <pre>{deviceInfo.space}</pre>
                    </details>
                  </div>
                )}
              </section>
              <section className="panel file-browser">
                <div className="file-toolbar">
                  <IconButton
                    title="上一级目录"
                    disabled={
                      remotePath.replace(/\/$/, "") ===
                        project.device.root.replace(/\/$/, "") || !!busy
                    }
                    onClick={() => {
                      const parent =
                        remotePath
                          .replace(/\/$/, "")
                          .split("/")
                          .slice(0, -1)
                          .join("/") || "/";
                      void browse(parent);
                    }}
                  >
                    <ArrowUp size={17} />
                  </IconButton>
                  <div className="path-input">
                    <Folder size={17} />
                    <input
                      value={remotePath}
                      onChange={(e) => setRemotePath(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void browse();
                      }}
                    />
                  </div>
                  <IconButton
                    title="刷新目录"
                    disabled={!!busy}
                    onClick={() => void browse()}
                  >
                    <RefreshCw size={17} />
                  </IconButton>
                  <Button
                    kind="small"
                    onClick={() => void remoteNewFolder()}
                    disabled={!!busy}
                  >
                    <Plus size={15} />
                    新建目录
                  </Button>
                  <Button
                    kind="small"
                    onClick={() => void remoteUpload(true)}
                    disabled={!!busy}
                  >
                    <Folder size={15} />
                    上传文件夹
                  </Button>
                  <Button
                    kind="primary small"
                    onClick={() => void remoteUpload()}
                    disabled={!!busy}
                  >
                    <Upload size={15} />
                    上传文件
                  </Button>
                </div>
                <div className="file-subtoolbar">
                  <span>
                    {entries.length} 个项目 <i>·</i> 文件大小合计{" "}
                    {formatBytes(
                      entries.reduce(
                        (n, e) => n + (e.isDirectory ? 0 : e.size),
                        0,
                      ),
                    )}
                  </span>
                  <div className="search-input compact">
                    <Search size={15} />
                    <input
                      placeholder="过滤当前目录"
                      value={remoteFilter}
                      onChange={(e) => setRemoteFilter(e.target.value)}
                    />
                  </div>
                </div>
                {entries.length ? (
                  <div className="table-scroll">
                    <table className="file-table">
                      <thead>
                        <tr>
                          <th>名称</th>
                          <th>大小</th>
                          <th>修改时间</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries
                          .filter((e) =>
                            e.name
                              .toLowerCase()
                              .includes(remoteFilter.toLowerCase()),
                          )
                          .map((entry) => (
                            <tr key={entry.path}>
                              <td>
                                <button
                                  className="file-name"
                                  onClick={() => {
                                    if (entry.isDirectory)
                                      void browse(entry.path);
                                  }}
                                  title={entry.path}
                                >
                                  {entry.isDirectory ? (
                                    <Folder
                                      size={20}
                                      className="folder-color"
                                    />
                                  ) : (
                                    <File size={19} />
                                  )}
                                  <span>{entry.name}</span>
                                  {entry.isDirectory && (
                                    <ChevronRight size={14} />
                                  )}
                                </button>
                              </td>
                              <td>
                                {entry.isDirectory
                                  ? "文件夹"
                                  : formatBytes(entry.size)}
                              </td>
                              <td className="subtle">
                                {entry.modified || "—"}
                              </td>
                              <td>
                                <div className="row-actions">
                                  {entry.isDirectory && (
                                    <IconButton
                                      title="查看目录占用"
                                      onClick={() =>
                                        void run("查询目录占用", async () => {
                                          const result = await call<string>(
                                            "directory_usage",
                                            {
                                              config: project.device,
                                              path: entry.path,
                                            },
                                          );
                                          setUsage(entry.path + "\n" + result);
                                          log(result);
                                        })
                                      }
                                    >
                                      <Info size={15} />
                                    </IconButton>
                                  )}
                                  <IconButton
                                    title="下载到电脑"
                                    onClick={() => void remoteDownload(entry)}
                                  >
                                    <Download size={15} />
                                  </IconButton>
                                  <IconButton
                                    title="重命名或移动"
                                    onClick={() => void remoteRename(entry)}
                                  >
                                    <Pencil size={15} />
                                  </IconButton>
                                  <IconButton
                                    title="删除设备文件"
                                    danger
                                    onClick={() => void remoteDelete(entry)}
                                  >
                                    <Trash2 size={15} />
                                  </IconButton>
                                </div>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    icon={<HardDrive size={30} />}
                    title={
                      deviceInfo
                        ? "当前目录没有文件，或尚未读取"
                        : "连接广告机后浏览设备文件"
                    }
                    detail="管理指定存储目录中的现有文件，不需要迁移 Bridge 或修改当前播放方案。"
                    action={
                      <Button
                        kind="soft"
                        onClick={() => void (deviceInfo ? browse() : connect())}
                        disabled={!!busy}
                      >
                        <RefreshCw size={15} />
                        {deviceInfo ? "读取目录" : "连接并读取"}
                      </Button>
                    }
                  />
                )}
                <div className="file-browser-footer">
                  <span>
                    <Info size={14} />
                    删除操作仅影响设备文件，受所选根目录限制。
                  </span>
                  <button
                    className="text-btn"
                    onClick={() =>
                      void run("查询存储占用", async () =>
                        setUsage(
                          await call<string>("directory_usage", {
                            config: project.device,
                            path: remotePath,
                          }),
                        ),
                      )
                    }
                    disabled={!!busy}
                  >
                    查询当前目录占用 <ArrowRight size={13} />
                  </button>
                </div>
                {usage && <pre className="usage-output">{usage}</pre>}
              </section>
            </>
          )}

          {page === "publish" && (
            <div className="publish-grid">
              <section className="panel xml-panel">
                <div className="panel-heading">
                  <div>
                    <FileCode2 size={18} />
                    <b>{locked ? "原始 SMIL 文档" : "生成的 SMIL"}</b>
                    <span className="pill">XML</span>
                  </div>
                  <div className="row-actions">
                    <Button
                      kind="small"
                      onClick={() =>
                        void run("生成 SMIL", async () => {
                          await compile();
                          log("SMIL 已生成");
                        })
                      }
                      disabled={!!busy}
                    >
                      <RefreshCw size={14} />
                      {locked ? "读取文档" : "重新生成"}
                    </Button>
                    <IconButton
                      title="复制 XML"
                      disabled={!xml}
                      onClick={() =>
                        void run("复制 SMIL", async () => {
                          await navigator.clipboard.writeText(xml);
                          log("SMIL 已复制到剪贴板");
                        })
                      }
                    >
                      <Copy size={16} />
                    </IconButton>
                  </div>
                </div>
                {xml || locked ? (
                  <textarea
                    className="xml-editor"
                    spellCheck={false}
                    value={
                      locked
                        ? (project.rawSmil ?? project.importedXml ?? xml)
                        : xml
                    }
                    readOnly={!locked}
                    aria-label="SMIL XML 文档"
                    onChange={(e) => {
                      const value = e.target.value;
                      edit((p) => ({ ...p, rawSmil: value }));
                      setXml(value);
                    }}
                  />
                ) : (
                  <Empty
                    icon={<FileCode2 size={35} />}
                    title="检查即将投放的播放器文档"
                    detail="生成 SMIL，查看布局、媒体引用与时间规则。"
                    action={
                      <Button
                        kind="primary"
                        onClick={() => void run("生成 SMIL", compile)}
                      >
                        <FileCode2 size={16} />
                        生成 SMIL
                      </Button>
                    }
                  />
                )}
                <div className="xml-footer">
                  <span>
                    {locked
                      ? "原文编辑 · 未知节点与属性完整保留"
                      : "可视化工程生成 · 不在此处直接编辑"}
                  </span>
                  <Button
                    kind="small"
                    onClick={() =>
                      void run("验证 SMIL", async () => {
                        const current = locked
                          ? (project.rawSmil ?? project.importedXml ?? "")
                          : xml || (await compile()).xml;
                        await call("validate_smil", { xml: current });
                        log("XML 结构验证通过");
                      })
                    }
                    disabled={!!busy}
                  >
                    <CheckCircle2 size={14} />
                    验证 XML
                  </Button>
                </div>
              </section>
              <div className="publish-side">
                <section className="panel publish-settings">
                  <div className="panel-heading">
                    <div>
                      <Send size={18} />
                      <b>投放设置</b>
                    </div>
                    <span className="step-badge">01 — 03</span>
                  </div>
                  <div className="publish-settings-body">
                    <div className="deployment-target">
                      <Monitor size={21} />
                      <div>
                        <strong>{deviceInfo?.model || "目标广告机"}</strong>
                        <span>{project.device.address}</span>
                      </div>
                      <span
                        className={`status-dot ${deviceInfo ? "" : "muted"}`}
                      />
                    </div>
                    <FieldRow
                      label="设备 SMIL 路径"
                      hint="使用新的入口文件可保留当前 bridge.smil。"
                    >
                      <input
                        value={project.device.smilPath}
                        onChange={(e) =>
                          updateDevice("smilPath", e.target.value)
                        }
                      />
                    </FieldRow>
                    <FieldRow label="播放器 Activity（选填）">
                      <input
                        value={project.device.activity}
                        placeholder="留空自动启动播放器"
                        onChange={(e) =>
                          updateDevice("activity", e.target.value)
                        }
                      />
                    </FieldRow>
                    <div className="deploy-flow">
                      <div>
                        <span>1</span>
                        <p>
                          <b>检查与编译</b>
                          <small>验证布局、资源路径和时间设置</small>
                        </p>
                      </div>
                      <div>
                        <span>2</span>
                        <p>
                          <b>上传并校验资源</b>
                          <small>完整目录保留相对路径</small>
                        </p>
                      </div>
                      <div>
                        <span>3</span>
                        <p>
                          <b>提交 SMIL 入口</b>
                          <small>资源传输完成后才提交入口文件</small>
                        </p>
                      </div>
                    </div>
                    <label className="check-row deploy-checkbox">
                      <input
                        type="checkbox"
                        checked={applyAfterDeploy}
                        onChange={(e) => setApplyAfterDeploy(e.target.checked)}
                      />
                      <span>
                        <b>上传后立即应用到播放器</b>
                        <small>将切换入口并重新开始当前播放</small>
                      </span>
                    </label>
                    <Button
                      kind="primary"
                      className="full large"
                      disabled={!!busy}
                      onClick={() => void deploy()}
                    >
                      <Upload size={17} />
                      {applyAfterDeploy ? "上传并应用" : "上传资源与 SMIL"}
                      <ArrowRight size={16} />
                    </Button>
                    <Button
                      className="full"
                      disabled={!!busy}
                      onClick={() => void applyPlayer()}
                    >
                      <Power size={15} />
                      应用已上传的入口
                    </Button>
                    {lastDeploy && (
                      <div className="success-note">
                        <CheckCircle2 size={15} />
                        最近投放：{lastDeploy}
                      </div>
                    )}
                  </div>
                </section>
                {compiled?.warnings.length ? (
                  <section className="panel validation-panel">
                    <div className="panel-heading">
                      <div>
                        <AlertTriangle size={17} />
                        <b>发布前提示</b>
                        <span className="counter">
                          {compiled.warnings.length}
                        </span>
                      </div>
                    </div>
                    <ul>
                      {compiled.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </section>
                ) : (
                  <div className="publish-note">
                    <Info size={18} />
                    <p>
                      Windows
                      预览用于检查内容与布局。实际解码、网页及排期效果，以
                      Android Garlic Player 为准。
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
        <footer className="statusbar">
          <span>
            <span className={`status-dot ${busy ? "amber" : ""}`} />
            {busy || "本地就绪"}
            {busy && <LoaderCircle size={13} className="spin" />}
          </span>
          <span>
            {project.assets.length} 项资源 <i>·</i>{" "}
            {project.regions.reduce((n, r) => n + r.items.length, 0)} 个播放项
          </span>
          <button onClick={() => setShowLogs(!showLogs)}>
            <MoreHorizontal size={17} />
            任务日志 {logs.length > 0 && <small>{logs.length}</small>}
          </button>
        </footer>
      </div>
      {busy && (
        <div className="busy-indicator">
          <LoaderCircle size={17} className="spin" />
          <span>
            {cancelRequested ? "取消请求已发送，等待操作退出…" : busy + "…"}
          </span>
          {/设备|投放|上传|下载|应用|连接|查询|ADB/.test(busy) && (
            <button
              disabled={cancelRequested}
              onClick={() => {
                setCancelRequested(true);
                void call("cancel_task")
                  .then(() => log("取消请求已发送，等待当前设备操作退出。"))
                  .catch((e) => {
                    setCancelRequested(false);
                    log(String(e.message || e), true);
                  });
              }}
            >
              <X size={12} />
              取消任务
            </button>
          )}
        </div>
      )}
      {toast && (
        <div className={`toast ${toast.error ? "error" : ""}`} role="status">
          {toast.error ? (
            <AlertTriangle size={18} />
          ) : (
            <CheckCircle2 size={18} />
          )}
          <span>{toast.message}</span>
          <IconButton title="关闭通知" onClick={() => setToast(null)}>
            <X size={15} />
          </IconButton>
        </div>
      )}
      {dialog && (
        <FormDialog
          key={dialog.title}
          spec={dialog}
          close={() => setDialog(null)}
        />
      )}
      {preview && (
        <div className="modal-backdrop preview-backdrop">
          <section className="preview-modal">
            <div className="modal-title">
              <div>
                <span className="eyebrow">CONTENT PREVIEW</span>
                <h2>
                  {preview.simulation ? "播放编排预览" : preview.asset?.name}
                </h2>
              </div>
              <div className="row-actions">
                {preview.simulation && (
                  <Button onClick={() => setPlaying(!playing)}>
                    {playing ? <Pause size={16} /> : <Play size={16} />}{" "}
                    {playing ? "暂停轮播" : "继续轮播"}
                  </Button>
                )}
                {preview.asset?.kind === "web" && (
                  <Button
                    onClick={() =>
                      void run("打开独立预览", async () => {
                        let url = preview.asset!.source;
                        if (!/^https?:/.test(url))
                          url = await call<string>("preview_url", {
                            path: url,
                            entry: preview.asset!.isDirectory
                              ? preview.asset!.entry
                              : undefined,
                          });
                        await call("open_external", { url });
                        log("已在浏览器打开预览");
                      })
                    }
                  >
                    <ExternalLink size={16} />
                    独立打开
                  </Button>
                )}
                <IconButton title="关闭预览" onClick={() => setPreview(null)}>
                  <X size={22} />
                </IconButton>
              </div>
            </div>
            <div
              className={`preview-content ${preview.simulation ? "simulation" : ""}`}
              ref={previewHost}
            >
              {preview.simulation ? (
                <div
                  className="simulation-frame"
                  style={{
                    width: project.width * previewScale,
                    height: project.height * previewScale,
                  }}
                >
                  <div
                    className="simulation-stage"
                    style={{
                      width: project.width,
                      height: project.height,
                      transform: `scale(${previewScale})`,
                      background: project.background,
                    }}
                  >
                    {project.regions.map((r) => (
                      <SimulatedRegion
                        key={r.id}
                        region={r}
                        assets={project.assets}
                        playing={playing}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <PreviewMedia asset={preview.asset} />
              )}
            </div>
            <div className="preview-footer">
              <Info size={14} />
              {preview.simulation
                ? "模拟当前时间下的布局和轮播，复杂时序以设备实播为准。"
                : "网页与主编辑器隔离。站点可能限制嵌入；可使用“独立打开”。"}
              <span>
                {project.width} × {project.height}
              </span>
            </div>
          </section>
        </div>
      )}
      {showLogs && (
        <div className="log-drawer">
          <div className="panel-heading">
            <div>
              <Square size={15} />
              <b>任务日志</b>
              <span className="counter">{logs.length}</span>
            </div>
            <div className="row-actions">
              <button className="text-btn" onClick={() => setLogs([])}>
                清空
              </button>
              <IconButton title="关闭日志" onClick={() => setShowLogs(false)}>
                <X size={18} />
              </IconButton>
            </div>
          </div>
          <div className="log-list">
            {logs.length ? (
              logs.map((l, i) => (
                <div key={i} className={l.error ? "error" : ""}>
                  <time>{l.time}</time>
                  <span>{l.message}</span>
                </div>
              ))
            ) : (
              <p>操作与传输结果将显示在这里。</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ScheduleFields({
  value: s,
  onChange,
  disabled,
}: {
  value: Schedule;
  onChange: (s: Schedule) => void;
  disabled: boolean;
}) {
  return (
    <div className="schedule-fields">
      <div className="field-grid">
        <FieldRow label="开始日期">
          <input
            type="date"
            value={s.startDate}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, startDate: e.target.value })}
          />
        </FieldRow>
        <FieldRow label="结束日期">
          <input
            type="date"
            value={s.endDate}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, endDate: e.target.value })}
          />
        </FieldRow>
      </div>
      <span className="small-label">播放星期（全不选表示每天）</span>
      <div className="weekdays">
        {week.map((d, i) => (
          <button
            key={d}
            disabled={disabled}
            className={s.weekdays.includes(i + 1) ? "selected" : ""}
            onClick={() =>
              onChange({
                ...s,
                weekdays: s.weekdays.includes(i + 1)
                  ? s.weekdays.filter((n) => n !== i + 1)
                  : [...s.weekdays, i + 1].sort(),
              })
            }
          >
            {d}
          </button>
        ))}
      </div>
      <div className="field-grid">
        <FieldRow label="每日开始">
          <input
            type="time"
            value={s.startTime}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, startTime: e.target.value })}
          />
        </FieldRow>
        <FieldRow label="每日结束">
          <input
            type="time"
            value={s.endTime}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, endTime: e.target.value })}
          />
        </FieldRow>
      </div>
      {s.startTime > s.endTime && (
        <p className="field-hint amber-text">此时段跨午夜，结束于次日。</p>
      )}
      <FieldRow label="重叠时的优先级（高数值优先）">
        <Num
          disabled={disabled}
          value={s.priority}
          min={0}
          max={999}
          onChange={(priority) => onChange({ ...s, priority })}
        />
      </FieldRow>
    </div>
  );
}
