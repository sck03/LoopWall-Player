import { useState } from "react";
import { Archive, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "../../components/ui";
import { VirtualList } from "../../components/VirtualList";
import { call } from "../../api";
import { formatBytes } from "../../types";
import type { Workspace } from "../editor/useWorkspace";
import type { DeviceSession } from "../devices/useDeviceSession";
import { eligibleBackups, type Backup } from "../devices/deviceState";

export function BackupPanel({ work, device }: { work: Workspace; device: DeviceSession }) {
  const {
    project: { device: config },
    run,
    log,
    confirm,
  } = work;
  const [backups, setBackups] = useState<Backup[]>();
  const [keep, setKeep] = useState(2);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const available = eligibleBackups(backups ?? [], keep);
  const allowed = new Set(available.map((b) => b.path));
  const selected = available.filter((b) => checked.has(b.path));
  const total = (items: Backup[]) => formatBytes(items.reduce((n, b) => n + b.bytes, 0));
  const scan = () =>
    run("统计管理器备份", async () => {
      device.check();
      const result = await call<Backup[]>("list_backups", { config });
      device.check();
      setBackups(result);
      setChecked(new Set());
    });
  async function remove() {
    const paths = selected.map((b) => b.path);
    if (
      !paths.length ||
      !(await confirm(
        "清理选中的旧备份",
        [
          device.target,
          `共 ${paths.length} 项 · ${total(selected)}，每个原路径至少保留 ${keep} 份。删除后无法撤销。`,
          ...paths,
        ].join("\n"),
        true,
        "永久清理",
      ))
    )
      return;
    const ok = await run("清理管理器备份", async () => {
      device.check();
      const count = await call<number>("remove_backups", { config, paths, keep });
      setChecked(new Set());
      setBackups(undefined);
      log(`已清理 ${count} 份旧备份`);
      return true;
    });
    if (ok) await device.browse();
  }
  return (
    <details className="panel backups">
      <summary>
        <Archive size={16} />
        管理器备份 {backups && ` · ${backups.length} 份 · ${total(backups)}`}
      </summary>
      <div className="backup-body">
        <p>仅识别本管理目录下的管理器备份。原文件缺失时保留备份，旧版按文件修改时间排序。</p>
        <div className="row-actions">
          <Button kind="small" onClick={scan}>
            <RefreshCw size={14} />
            统计备份
          </Button>
          <label>
            每个路径保留{" "}
            <select
              value={keep}
              onChange={(e) => {
                setKeep(Number(e.target.value));
                setChecked(new Set());
              }}
            >
              {[1, 2, 3, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n} 份
                </option>
              ))}
            </select>
          </label>
          <Button kind="small" onClick={() => setChecked(new Set(allowed))} disabled={!available.length}>
            选择可清理项
          </Button>
          <Button kind="danger small" disabled={!selected.length} onClick={remove}>
            <Trash2 size={14} />
            清理 {selected.length} 项 · {total(selected)}
          </Button>
        </div>
        {backups &&
          (backups.length ? (
            <VirtualList
              className="backup-list"
              items={backups}
              getKey={(b) => b.path}
              height={48}
              label="备份列表"
            >
              {(b) => (
                <label className="backup-row" title={b.path}>
                  <input
                    type="checkbox"
                    checked={checked.has(b.path)}
                    disabled={!allowed.has(b.path)}
                    onChange={(e) => {
                      const next = new Set(checked);
                      if (e.target.checked) next.add(b.path);
                      else next.delete(b.path);
                      setChecked(next);
                    }}
                  />
                  <span>
                    {b.original}
                    <small>
                      {b.legacy ? "旧版 · " : ""}
                      {new Date(b.createdAt).toLocaleString("zh-CN")}
                    </small>
                  </span>
                  <small>{b.protected ? "原件受保护" : allowed.has(b.path) ? "可选" : "保留"}</small>
                  <b>{formatBytes(b.bytes)}</b>
                </label>
              )}
            </VirtualList>
          ) : (
            <p>没有可识别的备份。</p>
          ))}
      </div>
    </details>
  );
}
