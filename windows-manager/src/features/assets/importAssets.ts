import { call, chooseFiles, chooseFolder } from "../../api";
import { id, basename, joinRemote, type Asset, type AssetInfo } from "../../types";
import type { Workspace } from "../editor/useWorkspace";

export function assetImporter(work: Workspace) {
  const { ask, locked, log, run, project, edit, setSelectedAsset } = work;
  return async function importAssets(kind: "files" | "folder" | "zip" | "url") {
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
        let info = await call<AssetInfo>(kind === "zip" ? "extract_zip" : "inspect_asset", { path });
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
                value: joinRemote(project.device.root, basename(path).replace(/\.zip$/i, "")),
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
  };
}
