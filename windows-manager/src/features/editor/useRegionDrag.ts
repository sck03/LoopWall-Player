import { useEffect, useRef, type PointerEvent } from "react";
import type { Region, Project } from "../../types";
import type { Workspace } from "./useWorkspace";

type Drag = {
  target: HTMLElement;
  id: number;
  scale: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  region: Region;
  snapshot: Project;
  frame?: number;
};

export function useRegionDrag(work: Workspace, scale: number, disabled: boolean) {
  const drag = useRef<Drag | null>(null);
  const { edit, projectRef, setSelectedRegion, setSelectedItem } = work;
  function clear() {
    const active = drag.current;
    drag.current = null;
    if (active) {
      if (active.frame !== undefined) cancelAnimationFrame(active.frame);
      active.target.style.removeProperty("translate");
      if (active.target.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id);
    }
    return active;
  }
  useEffect(
    () => () => {
      clear();
    },
    [scale, disabled, work.revision],
  );
  function startDrag(e: PointerEvent<HTMLElement>, region: Region) {
    if (!e.isPrimary || e.button !== 0) return;
    setSelectedRegion(region.id);
    setSelectedItem("");
    if (disabled) return;
    e.preventDefault();
    clear();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      target: e.currentTarget,
      id: e.pointerId,
      scale,
      region,
      x: e.clientX,
      y: e.clientY,
      snapshot: projectRef.current,
      dx: 0,
      dy: 0,
    };
  }
  function moveDrag(e: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== e.pointerId) return;
    const { snapshot, region } = active;
    const offset = (value: number, start: number, base: number, max: number) =>
      value === start
        ? 0
        : Math.round(Math.max(0, Math.min(max - 1, base + (value - start) / active.scale))) - base;
    active.dx = offset(e.clientX, active.x, region.x, snapshot.width);
    active.dy = offset(e.clientY, active.y, region.y, snapshot.height);
    if (active.frame !== undefined) return;
    active.frame = requestAnimationFrame(() => {
      active.frame = undefined;
      active.target.style.translate = `${active.dx}px ${active.dy}px`;
    });
  }
  function endDrag(e: PointerEvent<HTMLElement>) {
    if (drag.current?.id !== e.pointerId) return;
    moveDrag(e);
    const active = clear();
    if (!active || (!active.dx && !active.dy) || projectRef.current !== active.snapshot) return;
    edit((p) => ({
      ...p,
      regions: p.regions.map((r) =>
        r.id === active.region.id ? { ...r, x: r.x + active.dx, y: r.y + active.dy } : r,
      ),
    }));
  }
  return {
    startDrag,
    moveDrag,
    endDrag,
    cancelDrag: () => {
      clear();
    },
  };
}
