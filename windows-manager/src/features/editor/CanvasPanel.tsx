import { useEffect, useRef, useState } from "react";
import {
  Monitor,
  Minimize2,
  Maximize2,
  Settings2,
  Play,
  ZoomIn,
  ZoomOut,
  Layers3,
  Plus,
} from "lucide-react";
import { Button, Empty, IconButton } from "../../components/ui";
import { colors, assetIcon } from "../../components/mediaLabels";
import { SimulatedRegion } from "../../components/PreviewMedia";
import { resizeProject, validDimensions } from "../../project";
import { fitCanvasScale, stepCanvasScale } from "../../canvas";
import { useRegionDrag } from "./useRegionDrag";
import type { Workspace } from "./useWorkspace";

export function CanvasPanel({ work }: { work: Workspace }) {
  const {
    project,
    canvasFocused,
    setCanvasFocused,
    region,
    ask,
    log,
    edit,
    locked,
    changeCanvas,
    addRegion,
    assetMap,
  } = work;
  const [canvasViewport, setCanvasViewport] = useState({ width: 600, height: 600 });
  const [canvasZoom, setCanvasZoom] = useState<number | null>(null);
  const canvasFitScale = fitCanvasScale(canvasViewport, project.width, project.height);
  const canvasScale = canvasZoom ?? canvasFitScale;
  const canvasHost = useRef<HTMLDivElement>(null);
  const [livePreview, setLivePreview] = useState(false);
  useEffect(() => {
    const host = canvasHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCanvasViewport({ width, height });
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setCanvasZoom(null), [project.width, project.height]);
  const { startDrag, moveDrag, endDrag, cancelDrag } = useRegionDrag(
    work,
    canvasScale,
    locked || livePreview,
  );
  return (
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
                  if (!validDimensions(w, h)) {
                    log("画布尺寸应为 1–32768 之间的整数像素", true);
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
          className={project.width === 1080 && project.height === 1920 ? "selected" : ""}
          disabled={locked}
          onClick={() => changeCanvas(1080, 1920)}
        >
          <Monitor size={12} className="portrait-icon" />
          竖屏 <small>1080 × 1920</small>
        </button>
        <button
          className={project.width === 1920 && project.height === 1080 ? "selected" : ""}
          disabled={locked}
          onClick={() => changeCanvas(1920, 1080)}
        >
          <Monitor size={12} />
          横屏 <small>1920 × 1080</small>
        </button>
        <div className="canvas-zoom-controls" role="group" aria-label="画布缩放">
          <IconButton
            title="缩小画布"
            onClick={() => setCanvasZoom(stepCanvasScale(canvasScale, -1))}
            disabled={canvasScale <= 0.1}
          >
            <ZoomOut size={17} />
          </IconButton>
          <select
            aria-label="画布缩放比例"
            value={canvasZoom === null ? "fit" : String(canvasZoom)}
            onChange={(event) =>
              setCanvasZoom(event.target.value === "fit" ? null : Number(event.target.value))
            }
          >
            <option value="fit">自适应 · {Math.round(canvasFitScale * 100)}%</option>
            {[
              ...new Set([
                0.1,
                0.25,
                0.5,
                0.75,
                1,
                1.25,
                1.5,
                2,
                ...(canvasZoom === null ? [] : [canvasZoom]),
              ]),
            ]
              .sort((a, b) => a - b)
              .map((scale) => (
                <option key={scale} value={scale}>
                  {Math.round(scale * 100)}%
                </option>
              ))}
          </select>
          <IconButton
            title="放大画布"
            onClick={() => setCanvasZoom(stepCanvasScale(canvasScale, 1))}
            disabled={canvasScale >= 2}
          >
            <ZoomIn size={17} />
          </IconButton>
          <button className="canvas-fit-button" onClick={() => setCanvasZoom(null)} title="完整显示画布">
            自适应
          </button>
        </div>
      </div>
      <div ref={canvasHost} className={`canvas-workspace ${livePreview ? "is-live" : ""}`}>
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
                const first = assetMap.get(r.items[0]?.assetId);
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
                    onPointerCancel={cancelDrag}
                    onLostPointerCapture={cancelDrag}
                  >
                    {livePreview ? (
                      <SimulatedRegion region={{ ...r, x: 0, y: 0 }} assets={assetMap} playing />
                    ) : (
                      <div className="region-content" style={{ fontSize: 16 / canvasScale }}>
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
                        <span>{r.items.length ? `${r.items.length} 项内容` : "添加素材开始编排"}</span>
                      </div>
                    )}
                    {!livePreview && (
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
                    )}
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
            : canvasFocused
              ? "拖动分区调整位置 · 退出专注可编辑精确尺寸"
              : "拖动分区调整位置 · 右侧设置精确尺寸"}
        </span>
        <span>
          {project.height > project.width ? "竖屏" : "横屏"} <Maximize2 size={13} />
        </span>
      </div>
    </section>
  );
}
