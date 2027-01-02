import { useEffect, useEffectEvent, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { call, chooseFiles, desktop, savePath } from "../../api";
import { createCloseGuard } from "../../closeGuard";
import { validDimensions } from "../../project";
import { newProject, type CompileResult, type DeviceConfig, type Project } from "../../types";
import type { Workspace } from "./useWorkspace";

export function useProjectFiles(work: Workspace, blocked: boolean) {
  const {
    current,
    dirty,
    dirtyRef,
    project,
    projectRef,
    projectPath,
    setProjectPath,
    load,
    undo,
    redo,
    run,
    log,
    markSaved,
    setPreview,
    preview,
    setPage,
    ask,
    confirm,
    revision,
    canvasFocused,
    setCanvasFocused,
  } = work;
  const [localDataDir, setLocalDataDir] = useState(desktop ? "正在读取本机数据目录…" : "程序目录/data");
  const [result, setResult] = useState<{ revision: number; data: CompileResult }>();
  const compiled = result?.revision === revision ? result.data : undefined;
  useEffect(() => {
    if (result && result.revision !== revision) setResult(undefined);
  }, [result, revision]);
  useEffect(() => {
    document.title = `${dirty ? "● " : ""}${project.name} — LoopWall Manager`;
  }, [project.name, dirty]);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    call<DeviceConfig>("get_settings")
      .then((device) => {
        if (!disposed && current.current.revision === 0) load({ ...current.current.project, device });
      })
      .catch((error) => {
        if (!disposed) log("设备设置读取失败 · " + String(error), true);
      });
    call<{ dataDir: string }>("get_storage_info")
      .then((info) => {
        if (!disposed) setLocalDataDir(info.dataDir);
      })
      .catch(() => setLocalDataDir("无法读取，请检查程序目录写入权限"));
    return () => {
      disposed = true;
    };
  }, [current, load, log]);
  const cannotClose = useEffectEvent(
    () => blocked || !!preview || !!document.querySelector("dialog[open]"),
  );
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || cannotClose()) {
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
            () =>
              confirm(
                "关闭前有未保存更改",
                "关闭后将丢失本次未保存的编排。可先取消并保存工程。",
                true,
                "放弃并关闭",
              ),
            (error) => log(`无法关闭窗口：${String(error)}`, true),
            cannotClose,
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
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const key = e.key.toLowerCase();
    const shortcut = (e.ctrlKey || e.metaKey) && ["s", "z", "y"].includes(key);
    const field =
      e.target instanceof HTMLElement &&
      (e.target.isContentEditable || !!e.target.closest("input,textarea,select"));
    if (blocked || document.querySelector('[aria-modal="true"], dialog[open]')) {
      if (shortcut && (key === "s" || !field)) e.preventDefault();
      return;
    }
    if (key === "escape") {
      if (preview) setPreview(null);
      else if (canvasFocused) setCanvasFocused(false);
      return;
    }
    if (!shortcut || (field && key !== "s")) return;
    e.preventDefault();
    if (preview) return;
    if (key === "s") void saveProject(e.shiftKey);
    else if (key === "y" || e.shiftKey) redo();
    else undo();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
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
        as || !projectPath ? await savePath(`${project.name}.garlic.json`, "json") : projectPath;
      if (!path) return;
      const snapshot = projectRef.current;
      await call("save_project", { path, project: snapshot });
      setProjectPath(path);
      markSaved(snapshot);
      log("工程已保存：" + path);
    });
  }
  async function openProject() {
    if (!(await mayReplace())) return;
    await run("打开工程", async () => {
      const paths = await chooseFiles(
        [
          {
            name: "LoopWall 工程 / SMIL",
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
            : "已从 SMIL 恢复可视化编排。素材使用设备路径或网址，重新上传本地素材请打开 .garlic.json 工程。",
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
    if (!validDimensions(width, height)) {
      log("画布尺寸应为 1–32768 之间的整数像素", true);
      return;
    }
    const p = newProject(project.device);
    p.name = values.name.trim() || "新的播放方案";
    p.width = width;
    p.height = height;
    p.regions[0].width = width;
    p.regions[0].height = height;
    load(p, "", false);
    setPage("editor");
  }
  async function compile() {
    if (compiled) return compiled;
    const snapshot = current.current;
    const data = await call<CompileResult>("compile_smil", { project: snapshot.project });
    if (current.current.revision !== snapshot.revision) throw new Error("工程已修改，请重新生成 SMIL");
    setResult({ revision: snapshot.revision, data });
    return data;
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
  return { localDataDir, compiled, compile, openProject, saveProject, createProject, exportSmil };
}
export type ProjectFiles = ReturnType<typeof useProjectFiles>;
