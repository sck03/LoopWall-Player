import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileCode2,
  Monitor,
  Power,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { Button, Empty, FieldRow, IconButton } from "../../components/ui";
import { call } from "../../api";
import { projectXml } from "../../project";
import type { DeployResult } from "../../types";
import type { DeviceSession } from "../devices/useDeviceSession";
import type { Workspace } from "../editor/useWorkspace";
import type { ProjectFiles } from "../editor/useProjectFiles";

type Props = { work: Workspace; files: ProjectFiles; device: DeviceSession };

export function Publish({ work, files, device }: Props) {
  const { run, project, log, locked, edit, confirm, current, revision, updateDevice, setPage } = work;
  const { compiled, compile } = files;
  const xml = projectXml(project, compiled?.xml);
  const config = project.device;
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState({ revision, apply: false, unused: false });
  const options = mode.revision === revision ? mode : { revision, apply: false, unused: false };
  const [receipt, setReceipt] = useState<{
    revision: number;
    path: string;
    status: string;
    failed?: boolean;
  }>();
  const last = receipt?.revision === revision ? receipt : undefined;
  const textarea = useRef<HTMLTextAreaElement>(null);
  function check() {
    device.check();
    if (current.current.revision !== revision) throw new Error("编排已更改，请重新检查后再投放");
  }
  function find() {
    const view = textarea.current;
    if (!view || !query) return;
    let start = xml.indexOf(query, view.selectionEnd);
    if (start < 0) start = xml.indexOf(query);
    if (start < 0) {
      setMessage("没有匹配文本");
      return;
    }
    view.focus();
    view.setSelectionRange(start, start + query.length);
    const line = xml.slice(0, start).split("\n").length;
    view.scrollTop = Math.max(0, (line - 3) * (parseFloat(getComputedStyle(view).lineHeight) || 22));
    setMessage("第 " + line + " 行");
  }
  const deploy = () =>
    run("投放工程", async () => {
      const result = await compile();
      const apply = options.apply;
      const description = [
        device.target,
        "目标入口 " + config.smilPath,
        options.unused ? "包含未引用的本机素材。" : "仅上传入口引用的本地素材，网页包保留全部相对依赖。",
        "文件校验后才会替换入口，同名旧文件保留备份。",
        apply ? "上传后将请求播放器切换入口。" : "仅上传，不请求播放器切换入口。",
        ...result.warnings,
      ].join("\n");
      if (!(await confirm("确认投放到广告机", description, false, apply ? "上传并应用" : "开始上传")))
        return;
      check();
      setReceipt(undefined);
      const output = await call<DeployResult>("deploy_project", {
        config,
        project,
        xml: result.xml,
        apply,
        includeUnused: options.unused,
      });
      check();
      const status = output.applicationError || output.log.at(-1) || "已上传";
      setReceipt({ revision, path: output.smilPath, status, failed: !!output.applicationError });
      output.log.slice(-200).forEach((line) => log(line));
      if (output.applicationError) log(status, true);
    });
  async function applyPlayer() {
    const path = last?.path || config.smilPath;
    if (
      !(await confirm(
        "应用播放入口",
        [
          device.target,
          path,
          last ? "播放器将重新加载该入口。" : "此操作应用设备上已有的文件，当前工程内容不会上传。",
        ].join("\n"),
        false,
        "应用并重载",
      ))
    )
      return;
    await run("应用播放入口", async () => {
      check();
      try {
        const status = await call<string>("apply_player", { config, smilPath: path });
        check();
        setReceipt({ revision, path, status });
        log(status);
      } catch (error) {
        check();
        setReceipt({ revision, path, status: "入口应用失败 · " + String(error), failed: true });
        throw error;
      }
    });
  }

  return (
    <div className="publish-grid">
      <section className="panel xml-panel">
        <div className="panel-heading">
          <div>
            <FileCode2 size={18} />
            <b>{locked ? "SMIL 原文" : "编译结果"}</b>
          </div>
          <div className="row-actions">
            <Button
              kind="small"
              onClick={() =>
                run("生成 SMIL", async () => {
                  await compile();
                  log("SMIL 已生成");
                })
              }
            >
              <RefreshCw size={14} />
              {locked ? "检查原文" : compiled ? "已生成" : "生成 SMIL"}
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
        <form
          className="xml-search"
          onSubmit={(e) => {
            e.preventDefault();
            find();
          }}
        >
          <Search size={15} />
          <input
            aria-label="查找 XML 内容"
            placeholder="查找标签、素材路径或属性"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMessage("");
            }}
          />
          <span>{message}</span>
          <Button type="submit" kind="small" disabled={!query || !xml}>
            下一个
          </Button>
        </form>
        {xml || locked ? (
          <textarea
            ref={textarea}
            className="xml-editor"
            spellCheck={false}
            wrap="off"
            value={xml}
            readOnly={!locked}
            aria-label="SMIL XML 文档"
            onChange={(e) => {
              const value = e.target.value;
              edit((p) => ({ ...p, rawSmil: value }));
            }}
          />
        ) : (
          <Empty
            icon={<FileCode2 size={34} />}
            title="尚未生成当前版本"
            detail="工程变更后请重新生成，查看布局、媒体路径与排期。"
            action={
              <Button kind="primary" onClick={() => run("生成 SMIL", compile)}>
                生成 SMIL
              </Button>
            }
          />
        )}
        <div className="xml-footer">
          <span>{locked ? "原文保留 · 可直接编辑" : "由当前工程生成"}</span>
          <Button
            kind="small"
            onClick={() =>
              run("验证 SMIL", async () => {
                await call("validate_smil", { xml: locked ? xml : (await compile()).xml });
                log("XML 结构验证通过");
              })
            }
          >
            <CheckCircle2 size={14} />
            验证 XML
          </Button>
        </div>
      </section>
      <section className="panel publish-settings">
        <div className="panel-heading">
          <div>
            <Monitor size={18} />
            <b>ADB 投放目标</b>
          </div>
          <button className="text-btn" onClick={() => setPage("files")}>
            连接设置
          </button>
        </div>
        <div className="publish-fields">
          <strong title={device.target}>
            {config.address || "尚未设置设备"} · {device.directory.info?.model || "未检测"}
          </strong>
          <FieldRow label="设备 SMIL 路径">
            <input value={config.smilPath} onChange={(e) => updateDevice("smilPath", e.target.value)} />
          </FieldRow>
          <details>
            <summary>播放器 Activity 与素材范围</summary>
            <FieldRow label="启动 Activity">
              <input
                value={config.activity}
                placeholder="留空自动启动播放器"
                onChange={(e) => updateDevice("activity", e.target.value)}
              />
            </FieldRow>
            <label className="check-row">
              <input
                type="checkbox"
                checked={options.unused}
                onChange={(e) => setMode({ ...options, unused: e.target.checked })}
              />
              包含未引用的本机素材
            </label>
          </details>
          {compiled?.warnings.length ? (
            <div className="publish-warnings">
              <b>
                <AlertTriangle size={15} /> 发布前提示 · {compiled.warnings.length}
              </b>
              <ul>
                {compiled.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p>校验内容和路径后先暂存素材，最后替换入口。上传时会跳过内容一致的文件。</p>
          )}
          {last && (
            <div role="status" className={last.failed ? "publish-warnings" : "success-note"}>
              {last.failed ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}{" "}
              <span>
                {last.status}
                <br />
                {last.path}
              </span>
            </div>
          )}
        </div>
        <div className="publish-buttons">
          <label className="check-row">
            <input
              type="checkbox"
              checked={options.apply}
              onChange={(e) => setMode({ ...options, apply: e.target.checked })}
            />
            上传后立即应用到播放器
          </label>
          <Button
            kind="primary"
            className="full"
            disabled={!config.address.trim() || !config.smilPath}
            onClick={deploy}
          >
            <Upload size={17} />
            {options.apply ? "上传并应用" : "上传资源与 SMIL"}
          </Button>
          <Button
            className="full"
            disabled={!config.address.trim() || !config.smilPath}
            onClick={applyPlayer}
          >
            <Power size={15} />
            应用已上传的入口
          </Button>
        </div>
      </section>
    </div>
  );
}
