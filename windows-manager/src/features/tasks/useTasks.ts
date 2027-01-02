import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { call, desktop, savePath } from "../../api";
import { watchActivity } from "./capabilities";

type RecordLine = { time: string; message: string; error?: boolean };
export type Run = <T>(label: string, fn: () => Promise<T>, retry?: () => void) => Promise<T | undefined>;
export type Host = {
  run: Run;
  log: (message: string, error?: boolean) => void;
  confirm: (title: string, description: string, danger?: boolean, submit?: string) => Promise<boolean>;
  ask: (
    title: string,
    description: string,
    fields?: import("../../components/FormDialog").Field[],
    danger?: boolean,
    submit?: string,
  ) => Promise<Record<string, string> | null>;
};

function record(message: string, error = false): RecordLine {
  return { time: new Date().toLocaleTimeString("zh-CN", { hour12: false }), message, error };
}

export function useTasks() {
  const [busy, setBusy] = useState("");
  const active = useRef(false);
  const [cancellable, setCancellable] = useState(false);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [progress, setProgress] = useState("");
  const [logs, setLogs] = useState<RecordLine[]>([]);
  const [toast, setToast] = useState<RecordLine | null>(null);
  const [retry, setRetry] = useState<() => void>();
  const [showLogs, setShowLogs] = useState(false);

  const log = useCallback((message: string, error = false) => {
    const line = record(message, error);
    setLogs((lines) => [...lines.slice(-199), line]);
    setToast(line);
  }, []);
  const report = useCallback((message: string) => {
    setProgress(message);
    setLogs((lines) => [...lines.slice(-199), record(message)]);
  }, []);
  const run: Run = useCallback(
    async <T>(label: string, fn: () => Promise<T>, retryAction?: () => void) => {
      if (active.current) return;
      active.current = true;
      setBusy(label);
      setProgress("");
      setRetry(undefined);
      setCancelRequested(false);
      try {
        return await fn();
      } catch (error) {
        log(`${label}失败 · ${error instanceof Error ? error.message : String(error)}`, true);
        if (retryAction) setRetry(() => retryAction);
      } finally {
        active.current = false;
        setBusy("");
        setProgress("");
        setCancelRequested(false);
      }
    },
    [log],
  );

  useEffect(() => watchActivity(setCancellable), []);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false,
      off: (() => void) | undefined;
    listen<{ message: string }>("task-progress", (event) => {
      if (!disposed) report(event.payload.message);
    })
      .then((stop) => {
        if (disposed) stop();
        else off = stop;
      })
      .catch((error) => log("无法订阅任务进度 · " + String(error), true));
    return () => {
      disposed = true;
      off?.();
    };
  }, [log, report]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 12000 : 4800);
    return () => clearTimeout(t);
  }, [toast]);
  const cancel = async () => {
    if (!cancellable || cancelRequested) return;
    setCancelRequested(true);
    try {
      await call("cancel_task");
    } catch (error) {
      setCancelRequested(false);
      log(String(error), true);
    }
  };
  const exportLog = () =>
    run("导出任务日志", async () => {
      const path = await savePath("LoopWall-任务日志.txt", "txt");
      if (!path) return;
      const content = logs
        .map((l) => [l.time, l.error ? "失败" : "记录", l.message].join("  "))
        .join("\r\n");
      await call("write_text", { path, content });
      log("已导出任务日志 · " + path);
    });
  return {
    busy,
    active,
    run,
    progress,
    cancellable,
    cancelRequested,
    cancel,
    logs,
    log,
    report,
    toast,
    setToast,
    showLogs,
    setShowLogs,
    exportLog,
    retry,
    clear: () => {
      setLogs([]);
      setRetry(undefined);
    },
  };
}
export type Tasks = ReturnType<typeof useTasks>;
