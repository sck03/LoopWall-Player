import { version as appVersion } from "../package.json";
import { useCallback, useState, type ReactNode } from "react";
import {
  LayoutDashboard,
  ListVideo,
  FolderOpen,
  CalendarDays,
  Monitor,
  FileCode2,
  Plus,
  ArrowRight,
  Download,
  Pencil,
  Copy,
  Save,
  Undo2,
  Redo2,
  Play,
  Folder,
  Link2,
  Settings2,
  HardDrive,
  Wifi,
  ChevronRight,
  LoaderCircle,
  Info,
  Send,
  MoreHorizontal,
  AlertTriangle,
} from "lucide-react";
import { desktop } from "./api";
import { Button, IconButton } from "./components/ui";
import { FormDialog, type DialogSpec, type Field } from "./components/FormDialog";
import { AppMaintenance } from "./components/AppMaintenance";
import { ProgramLibrary } from "./components/ProgramLibrary";
import { requestRuntimeNotice } from "./runtimeConsent";
import { useTasks } from "./features/tasks/useTasks";
import { TaskPanel } from "./features/tasks/TaskPanel";
import { useWorkspace, type Page } from "./features/editor/useWorkspace";
import { useProjectFiles } from "./features/editor/useProjectFiles";
import { useDeviceSession } from "./features/devices/useDeviceSession";
import { differentTargets } from "./features/devices/deviceState";
import { assetImporter } from "./features/assets/importAssets";
import { Editor } from "./features/editor/Editor";
import { ContentPreview } from "./features/editor/ContentPreview";
import { AssetLibrary } from "./features/assets/AssetLibrary";
import { SchedulePage } from "./features/schedule/SchedulePage";
import { DeviceFiles } from "./features/files/DeviceFiles";
import { Publish } from "./features/deployment/Publish";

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
    id: "programs",
    label: "设备节目库",
    sub: "PROGRAMS",
    icon: <ListVideo size={19} />,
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
  {
    id: "maintenance",
    label: "应用维护",
    sub: "ANDROID APPS",
    icon: <Settings2 size={19} />,
  },
];

export default function App() {
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const ask = useCallback(
    (title: string, description: string, fields: Field[] = [], danger = false, submit?: string) =>
      new Promise<Record<string, string> | null>((resolve) =>
        setDialog({ title, description, fields, danger, submit, resolve }),
      ),
    [],
  );
  const confirm = useCallback(
    async (title: string, description: string, danger = false, submit?: string) =>
      !!(await ask(title, description, [], danger, submit)),
    [ask],
  );
  const tasks = useTasks();
  const { busy, run, log, showLogs, setShowLogs, logs } = tasks;
  const work = useWorkspace({ run, log, ask, confirm });
  const {
    project,
    page,
    setPage,
    region,
    locked,
    canvasFocused,
    projectPath,
    dirty,
    past,
    future,
    undo,
    redo,
    setPlaying,
    setPreview,
    setSelectedItem,
    convertImported,
  } = work;
  const files = useProjectFiles(work, !!busy || !!dialog || showLogs);
  const { openProject, saveProject, createProject, compile, exportSmil } = files;
  const importAssets = assetImporter(work);
  const device = useDeviceSession(work, tasks.report);
  const {
    directory: { info: deviceInfo },
    connect,
  } = device;
  const [playerAddress, setPlayerAddress] = useState("");
  const mismatch = differentTargets(project.device.address, playerAddress);

  return (
    <div className={`app-shell ${canvasFocused && page === "editor" ? "canvas-focused" : ""}`}>
      <aside className="sidebar" inert={!!busy}>
        <div className="brand">
          <img className="brand-mark" src="/loopwall-mark.svg" alt="" />
          <div>
            <b>
              LoopWall<span> Manager</span>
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
              aria-current={page === p.id ? "page" : undefined}
              onClick={() => {
                work.setCanvasFocused(false);
                setPage(p.id);
              }}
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
            {project.width} × {project.height} <span>·</span> {project.regions.length} 个分区
          </div>
          <p>
            <span className={`status-dot ${dirty ? "amber" : ""}`} />
            {dirty ? "尚未保存更改" : projectPath ? "已保存到本地" : "新建本地工程"}
          </p>
        </div>
        <div className="sidebar-bottom">
          <div className="device-indicator">
            <Monitor size={19} />
            <div>
              <b>{deviceInfo ? deviceInfo.model || "广告机已连接" : "广告机未连接"}</b>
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
            <span>v{appVersion}</span>
          </div>
        </div>
      </aside>
      <div className="main-shell" inert={!!busy}>
        <header className="topbar">
          <div className="breadcrumbs">
            <span>本地工作区</span>
            <ChevronRight size={14} />
            <strong>{project.name}</strong>
            {dirty && <span className="dirty-dot" />}
          </div>
          <div className={`target-switch ${mismatch ? "different-targets" : ""}`}>
            <button title={device.target} onClick={() => setPage("files")}>
              ADB · {project.device.address || "未设置"}
            </button>
            <button title={playerAddress || "连接播放器节目库"} onClick={() => setPage("programs")}>
              节目库 · {playerAddress || "未连接"}
            </button>
            {mismatch && (
              <span title="ADB 与节目库地址不同，操作前请核对目标">
                <AlertTriangle size={14} />
                目标不同
              </span>
            )}
          </div>
          <div className="header-actions">
            <IconButton title="撤销 Ctrl+Z" onClick={undo} disabled={!past.length || !!busy}>
              <Undo2 size={17} />
            </IconButton>
            <IconButton title="重做 Ctrl+Y" onClick={redo} disabled={!future.length || !!busy}>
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
              <b>原文保留模式</b> · 已导入的 SMIL 可能包含高级语法，画布仅供查看。可在“SMIL
              与投放”编辑原文。
            </span>
            <button onClick={() => void convertImported()}>
              创建可视化副本 <ArrowRight size={14} />
            </button>
          </div>
        )}
        <main className={`page page-${page}`}>
          <div className="page-heading">
            <div>
              <h1>{pages.find((p) => p.id === page)?.label}</h1>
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
                  <Button disabled={locked} onClick={() => void importAssets("url")}>
                    <Link2 size={16} />
                    在线网页
                  </Button>
                  <Button disabled={locked} onClick={() => void importAssets("folder")}>
                    <Folder size={16} />
                    网页目录
                  </Button>
                  <Button kind="primary" disabled={locked} onClick={() => void importAssets("files")}>
                    <Plus size={17} />
                    导入素材
                  </Button>
                </>
              ) : page === "programs" ? (
                <Button onClick={() => setPage("editor")}>
                  <Pencil size={16} />
                  编辑当前工程
                </Button>
              ) : page === "files" ? (
                <Button kind="primary" onClick={() => void connect()} disabled={!!busy}>
                  <Wifi size={16} />
                  {deviceInfo ? "重新检测" : "连接设备"}
                </Button>
              ) : page === "maintenance" ? (
                <Button onClick={() => setPage("files")} disabled={!!busy}>
                  <Wifi size={16} />
                  广告机连接设置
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
          {page === "editor" && <Editor work={work} />}
          {page === "assets" && <AssetLibrary work={work} />}
          {page === "calendar" && <SchedulePage work={work} />}
          {page === "files" && (
            <DeviceFiles work={work} device={device} localDataDir={files.localDataDir} />
          )}
          {page === "publish" && <Publish work={work} files={files} device={device} />}
          <div hidden={page !== "programs"}>
            <ProgramLibrary
              visible={page === "programs"}
              project={project}
              onTarget={setPlayerAddress}
              run={run}
              log={log}
              confirm={confirm}
              ask={ask}
              onDeviceSettings={() => setPage("files")}
            />
          </div>
          <div hidden={page !== "maintenance"}>
            <AppMaintenance
              visible={page === "maintenance"}
              config={project.device}
              busy={!!busy}
              run={run}
              log={log}
              confirm={confirm}
              onDeviceSettings={() => setPage("files")}
            />
          </div>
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
      <TaskPanel tasks={tasks} />
      {dialog && <FormDialog key={dialog.title} spec={dialog} close={() => setDialog(null)} />}
      {work.preview && <ContentPreview work={work} />}
    </div>
  );
}
