export type PlayerPreview = {
  capturedAt: number;
  width: number;
  height: number;
  state: "showing" | "paused" | "loading" | "blank" | "idle";
  missingLayers: number;
  video?: { positionMs: number; durationMs: number; playing: boolean };
  dataUrl: string;
};

export type PreviewFrame = PlayerPreview & { receivedAt: number };
export const PREVIEW_INTERVAL = 5_000;
export const PREVIEW_STALE_AFTER = 15_000;

export function previewDelay(failures: number) {
  return Math.min(30_000, PREVIEW_INTERVAL * 2 ** Math.min(3, Math.max(0, failures)));
}

// Freshness follows the receiving computer's clock. Device clocks can be wrong.
export function previewAge(frame: PreviewFrame, now: number) {
  return Math.max(0, now - frame.receivedAt);
}

export function previewStale(frame: PreviewFrame, now: number) {
  return previewAge(frame, now) >= PREVIEW_STALE_AFTER;
}

export function previewState(state: PlayerPreview["state"]) {
  return {showing:"显示内容",paused:"播放器已暂停",loading:"正在加载内容",blank:"播放器空白",idle:"暂无播放内容"}[state];
}

export function videoTime(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2,"0")}`;
}
