import { useState } from "react";
import {
  Archive,
  ArrowLeft,
  CalendarClock,
  Download,
  FileCode2,
  FolderOpen,
  HardDrive,
  ListVideo,
  Play,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { savePath } from "../../api";
import { basename, formatBytes, type Project } from "../../types";
import {
  dateInput,
  deliveryCopy,
  deviceClock,
  displayTime,
  programTitle,
  protection,
  temporaryBlock,
  visiblePrograms,
  type Library,
  type Program,
  type ProgramFile,
} from "../../programs";
import { Button, IconButton } from "../ui";
import { VirtualList } from "../VirtualList";
import type { LibraryHost, ProgramSession } from "./useProgramSession";

type Props = LibraryHost & {
  visible: boolean;
  project: Project;
  library: Library;
  session: Pick<ProgramSession, "address" | "receivedAt" | "perform">;
};

export function ProgramList({ visible, project, library, session, ask, confirm, log, run }: Props) {
  const { address, receivedAt, perform } = session;
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState(false);
  const [files, setFiles] = useState<{ program: Program; files: ProgramFile[] }>();
  if (!visible) return null;
  const current = library.programs.find((p) => p.current);
  const target = library.programs.find((p) => p.returnTarget);
  const players = visiblePrograms(library, hidden, search);

  async function play(p: Program, temporary = false, uploaded = false) {
    let until = 0;
    if (temporary) {
      const original = target || current;
      if (!original || temporaryBlock(p, library)) return;
      const input = await ask(
        "临时播放",
        `将播放“${p.name}”，到期自动切回“${programTitle(original)}”。电脑可以关闭，请保持播放器运行。`,
        [
          {
            key: "until",
            label: "切回时间（本机时区）",
            type: "datetime-local",
            value: dateInput(Date.now() + 86400_000),
            hint: "时间按管理电脑所在时区填写，请核对广告机时钟。",
          },
        ],
        false,
        "开始临时播放",
      );
      if (!input) return;
      until = new Date(input.until).getTime();
      const now = Date.now();
      if (
        !Number.isFinite(until) ||
        until <= now ||
        until <= deviceClock(library, receivedAt, now).estimated
      )
        return log("请填写未来的切回时间，并确认两端时钟", true);
    } else if (
      !uploaded &&
      !(await confirm(
        "立即播放",
        `将 ${address} 切换到“${programTitle(p)}”。${library.returnAt ? "当前定时切回将取消。" : "原节目保留在设备上。"}`,
        false,
        "立即播放",
      ))
    )
      return;
    await perform(
      "切换节目",
      { op: "play", id: p.id, until },
      until ? `已切换，将于 ${displayTime(until)} 自动恢复` : "播放器已确认切换入口",
    );
  }

  async function upload() {
    const values = await ask(
      "投送当前工程",
      `目标为 ${address}。每次都会保存独立副本，同名节目也会保留。网页目录将完整上传，在线链接仍需联网。`,
      [
        { key: "name", label: "节目名称", value: project.name },
        {
          key: "after",
          label: "投送完成后",
          value: "store",
          options: [
            { value: "store", label: "仅入库，继续当前播放" },
            { value: "play", label: "立即播放，取消原定时切回" },
          ],
        },
      ],
      false,
      "检查节目",
    );
    if (!values) return;
    const copy = deliveryCopy(project, values.name.trim());
    const plan = await perform("检查节目", { op: "check", project: copy, directory: library.root });
    if (!plan?.count || plan.bytes == null) return;
    const warnings = plan.warnings || [];
    const summary = [
      `向 ${address} 投送「${copy.name}」 · ${plan.count} 个文件 · ${formatBytes(plan.bytes)}`,
      values.after === "play"
        ? "入库后立即切换，并取消原有定时切回。"
        : "仅保存到节目库，当前播放保持不变。",
      ...warnings.slice(0, 8).map((message) => "• " + message),
      ...(warnings.length > 8 ? [`共有 ${warnings.length} 条提示，完整记录见任务日志。`] : []),
    ].join("\n");
    if (!(await confirm("确认投送", summary, false, "开始投送"))) return;
    const reply = await perform("投送节目", { op: "upload", project: copy });
    if (!reply?.uploaded) return;
    if (reply.warnings?.length) log(`投送包含 ${reply.warnings.length} 条编排提示，请查看任务日志`);
    setHidden(false);
    setSearch("");
    setFiles(undefined);
    const p = reply.library?.programs.find((item) => item.id === reply.uploaded);
    if (p && values.after === "play") await play(p, false, true);
    else log("节目已入库，当前播放未改变");
  }

  async function remove(p: Program) {
    if (protection(p)) return;
    const result = await ask(
      "移除节目",
      `${programTitle(p)}\n${p.managed ? "仅从列表移除后，仍能在“已移除”中恢复。" : "旧节目可能共用素材，仅允许从列表移除。"}`,
      p.managed
        ? [
            {
              key: "mode",
              label: "处理方式",
              value: "hide",
              options: [
                { value: "hide", label: "保留 SMIL 和素材，仅从列表移除" },
                { value: "purge", label: "永久删除此份 SMIL 及全部专属素材" },
              ],
            },
          ]
        : [],
      false,
      "继续",
    );
    if (result) await removeConfirmed(p, result.mode === "purge");
  }

  async function removeConfirmed(p: Program, purge: boolean) {
    if (protection(p) || (purge && !p.managed)) return;
    if (
      purge &&
      !(await confirm(
        "永久删除节目及素材",
        `将从 ${address} 删除“${programTitle(p)}”的 ${p.count} 个文件（${formatBytes(p.bytes)}）。此操作无法撤销。`,
        true,
        "永久删除",
      ))
    )
      return;
    if (
      await perform(
        "移除节目",
        { op: "remove", id: p.id, purge },
        purge ? "已删除本节目及专属文件" : "已从列表移除，文件保留",
      )
    )
      setFiles(undefined);
  }

  async function download(item: ProgramFile) {
    if (!files) return;
    const name = basename(item.path).replace(/[<>:"|?*\x00-\x1f]/g, "_");
    const destination = await run("选择保存位置", () => savePath(name, name.split(".").pop() || "bin"));
    if (destination)
      await perform(
        "下载节目文件",
        { op: "download", id: files.program.id, item, destination },
        "下载完成，文件校验一致",
      );
  }

  if (files)
    return (
      <section className="panel pl-box pl-list">
        <div className="pl-head">
          <h2>
            <FolderOpen size={18} />
            {programTitle(files.program)}
          </h2>
          <Button onClick={() => setFiles(undefined)}>
            <ArrowLeft size={15} />
            返回节目库
          </Button>
        </div>
        <p>{files.program.index}</p>
        {!files.program.managed && <p>旧节目素材可能由多份 SMIL 共用，专用端口只提供入口文件。</p>}
        <VirtualList
          className="program-rows"
          items={files.files}
          height={76}
          getKey={(f) => f.path}
          label="节目文件"
        >
          {(f) => (
            <div className="pl-row">
              <div className="pl-summary">
                <strong title={f.path}>{f.path}</strong>
                <small title={f.sha256}>
                  {formatBytes(f.size)} · SHA-256　{f.sha256}
                </small>
              </div>
              <Button onClick={() => void download(f)}>
                <Download size={15} />
                下载
              </Button>
            </div>
          )}
        </VirtualList>
      </section>
    );

  return (
    <section className="panel pl-box pl-list">
      <div className="pl-head">
        <h2>
          <ListVideo size={19} />
          广告机上的节目 <span className="pl-pill">{library.programs.length}</span>
        </h2>
        <Button kind="primary" onClick={() => void upload()} disabled={project.smilMode !== "generated"}>
          <Upload size={16} />
          投送当前工程
        </Button>
      </div>
      <p>投送后默认仅入库。选择“立即播放”可切换当前节目。</p>
      {project.smilMode !== "generated" && (
        <p>原文保留模式请使用 ADB 投放，或先创建可视化副本并补齐本机素材。</p>
      )}
      <div className="pl-head pl-filters">
        <div className="pl-tabs" role="group" aria-label="节目筛选">
          <button aria-pressed={!hidden} onClick={() => setHidden(false)}>
            播放列表
          </button>
          <button aria-pressed={hidden} onClick={() => setHidden(true)}>
            已移除 · {library.programs.filter((p) => p.hidden).length}
          </button>
        </div>
        <label>
          <Search size={16} />
          <input
            value={search}
            aria-label="查找节目"
            placeholder="搜索名称或编号"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      {!!players.length && (
        <VirtualList
          className="program-rows"
          items={players}
          height={102}
          label="节目列表"
          getKey={(p) => p.id}
        >
          {(p) => (
            <div className={p.current ? "pl-row pl-active" : "pl-row"}>
              <div className="pl-summary">
                <div>
                  <strong title={p.index}>{p.name}</strong>
                  {p.current && <span className="pl-pill">当前入口</span>}
                  {p.returnTarget && <span className="pl-pill">定时切回</span>}
                  {!p.managed && <span className="pl-tag">旧节目</span>}
                  {!p.available && <span className="pl-tag">入口不可用</span>}
                </div>
                <small>
                  {displayTime(p.createdAt)}　
                  {p.managed
                    ? `${p.count} 个文件 · ${formatBytes(p.bytes)} · ${p.id.slice(0, 8)}`
                    : "共享目录 · 仅显示 SMIL"}
                </small>
              </div>
              <div className="pl-actions">
                <Button
                  kind="small"
                  onClick={async () => {
                    const reply = await perform("读取文件清单", { op: "files", id: p.id });
                    if (reply?.files) setFiles({ program: p, files: reply.files });
                  }}
                >
                  <FileCode2 size={15} />
                  文件
                </Button>
                {hidden ? (
                  <>
                    <Button
                      kind="small"
                      onClick={() =>
                        void perform("恢复节目", { op: "restore", id: p.id }, "已恢复到播放列表")
                      }
                    >
                      <RotateCcw size={15} />
                      恢复
                    </Button>
                    {p.managed && (
                      <Button
                        kind="danger small"
                        disabled={!!protection(p)}
                        onClick={() => void removeConfirmed(p, true)}
                      >
                        <Trash2 size={15} />
                        永久删除
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <Button
                      kind="small"
                      onClick={() => void play(p)}
                      disabled={!p.available || p.current}
                    >
                      <Play size={14} />
                      立即播放
                    </Button>
                    <Button
                      kind="small"
                      title={temporaryBlock(p, library)}
                      disabled={!!temporaryBlock(p, library)}
                      onClick={() => void play(p, true)}
                    >
                      <CalendarClock size={15} />
                      临时播放
                    </Button>
                    <IconButton
                      title={protection(p) || "移除节目"}
                      disabled={!!protection(p)}
                      onClick={() => void remove(p)}
                    >
                      <Archive size={17} />
                    </IconButton>
                  </>
                )}
              </div>
            </div>
          )}
        </VirtualList>
      )}
      {!players.length && (
        <div className="pl-empty" role="status">
          <HardDrive size={26} />
          {search ? "未找到匹配的节目" : hidden ? "没有已移除的节目" : "节目库为空，可投送当前工程"}
        </div>
      )}
      <small>临时播放到期后由广告机自动切回，电脑可以关闭。</small>
    </section>
  );
}
