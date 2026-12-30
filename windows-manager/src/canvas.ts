export type CanvasViewport = { width: number; height: number };

/** Reserve only a small, fixed screen-space gutter around the actual display. */
export function fitCanvasScale(viewport: CanvasViewport, width: number, height: number) {
  return Math.max(0.001, Math.min(
    Math.max(1, viewport.width - 40) / width,
    Math.max(1, viewport.height - 40) / height,
    2,
  ));
}

export function stepCanvasScale(current: number, direction: -1 | 1) {
  const steps = [0.1, 0.125, 1 / 6, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1, 1.25, 1.5, 2];
  if (direction > 0) return steps.find(step => step > current + 0.001) ?? 2;
  return [...steps].reverse().find(step => step < current - 0.001) ?? 0.1;
}
