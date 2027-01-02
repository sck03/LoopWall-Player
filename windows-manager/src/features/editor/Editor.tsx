import { useState } from "react";
import { CanvasPanel } from "./CanvasPanel";
import { RegionPanel } from "./RegionPanel";
import { PlaylistPanel } from "./PlaylistPanel";
import type { Workspace } from "./useWorkspace";

export function Editor({ work }: { work: Workspace }) {
  const [width, setWidth] = useState(360);
  const adjust = (value: number) => setWidth(Math.max(310, Math.min(540, value)));
  return (
    <div className="editor-grid" style={{ "--properties-width": width + "px" } as React.CSSProperties}>
      <CanvasPanel work={work} />
      {!work.canvasFocused && (
        <>
          <div
            className="panel-resizer"
            tabIndex={0}
            role="separator"
            aria-label="调整属性栏宽度"
            aria-orientation="vertical"
            aria-valuemin={310}
            aria-valuemax={540}
            aria-valuenow={width}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                adjust(width + (e.key === "ArrowLeft" ? 16 : -16));
              }
            }}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                adjust(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX);
            }}
          />
          <div className="editor-properties">
            <RegionPanel work={work} />
            <PlaylistPanel work={work} />
          </div>
        </>
      )}
    </div>
  );
}
