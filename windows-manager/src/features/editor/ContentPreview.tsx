import { useEffect, useRef, useState } from "react";
import { Pause, Play, ExternalLink, X, Info } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Button, IconButton } from "../../components/ui";
import { PreviewMedia, SimulatedRegion } from "../../components/PreviewMedia";
import { call } from "../../api";
import type { Workspace } from "./useWorkspace";

export function ContentPreview({ work }: { work: Workspace }) {
  const { project, preview, playing, setPlaying, setPreview, run, log, assetMap } = work;
  const [previewScale, setPreviewScale] = useState(0.25);
  const previewHost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = previewHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPreviewScale(
        Math.max(0.03, Math.min((width - 48) / project.width, (height - 48) / project.height, 1)),
      );
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [preview, project.width, project.height]);
  if (!preview) return null;
  return (
    <Modal title="内容预览" preview dismiss={() => setPreview(null)}>
      <section className="preview-modal">
        <div className="modal-title">
          <div>
            <span className="eyebrow">CONTENT PREVIEW</span>
            <h2>{preview.simulation ? "播放编排预览" : preview.asset?.name}</h2>
          </div>
          <div className="row-actions">
            {preview.simulation && (
              <Button onClick={() => setPlaying(!playing)}>
                {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? "暂停轮播" : "继续轮播"}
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
                        entry: preview.asset!.isDirectory ? preview.asset!.entry : undefined,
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
        <div className={`preview-content ${preview.simulation ? "simulation" : ""}`} ref={previewHost}>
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
                  <SimulatedRegion key={r.id} region={r} assets={assetMap} playing={playing} />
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
    </Modal>
  );
}
