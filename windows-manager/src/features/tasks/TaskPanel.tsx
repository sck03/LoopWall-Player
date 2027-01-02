import { AlertTriangle, CheckCircle2, Download, LoaderCircle, Square, X } from "lucide-react";
import { IconButton } from "../../components/ui";
import type { Tasks } from "./useTasks";

export function TaskPanel({ tasks }: { tasks: Tasks }) {
  const {
    busy,
    cancelRequested,
    cancellable,
    cancel,
    progress,
    logs,
    toast,
    setToast,
    showLogs,
    setShowLogs,
    retry,
  } = tasks;
  const percent = progress.match(/\b(\d{1,3})%/)?.[1];
  return (
    <>
      {busy && (
        <div className="busy-indicator" role="status">
          <LoaderCircle size={17} className="spin" />
          <span title={progress || busy}>
            {cancelRequested ? "取消请求已发送，正在等待任务退出…" : progress || busy + "…"}
          </span>
          {percent && <progress value={Number(percent)} max="100" aria-label="传输进度" />}
          {cancellable && (
            <button disabled={cancelRequested} onClick={cancel}>
              <X size={12} />
              取消任务
            </button>
          )}
        </div>
      )}
      {toast && !busy && (
        <div className={`toast ${toast.error ? "error" : ""}`} role="status">
          {toast.error ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.message}</span>
          {toast.error && (
            <button
              className="text-btn"
              onClick={() => {
                setShowLogs(true);
                setToast(null);
              }}
            >
              详情
            </button>
          )}
          <IconButton title="关闭通知" onClick={() => setToast(null)}>
            <X size={15} />
          </IconButton>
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
              {retry && (
                <button className="text-btn" onClick={retry} disabled={!!busy}>
                  重试读取
                </button>
              )}
              <IconButton title="导出日志" onClick={tasks.exportLog} disabled={!!busy || !logs.length}>
                <Download size={16} />
              </IconButton>
              <button className="text-btn" onClick={tasks.clear}>
                清空
              </button>
              <IconButton title="关闭日志" onClick={() => setShowLogs(false)}>
                <X size={18} />
              </IconButton>
            </div>
          </div>
          <div className="log-list">
            {logs.length ? (
              logs
                .slice()
                .reverse()
                .map((l, i) => (
                  <div key={logs.length - i} className={l.error ? "error" : ""}>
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
    </>
  );
}
