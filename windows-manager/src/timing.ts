import type { PlaylistItem } from "./types";

// Fixed SMIL clocks only. Natural media length and indefinite runs are event-driven.
export function durationMs(duration: string): number | undefined {
  const value = duration.trim();
  const number = /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  let ms: number;
  if (value.includes(":")) {
    const fields = value.split(":");
    if (
      fields.length < 2 ||
      fields.length > 3 ||
      fields.some((s, i) => !number.test(s) || (i > 0 && Number(s) >= 60))
    )
      return;
    ms = fields.reduce((sec, part) => sec * 60 + Number(part), 0) * 1000;
  } else {
    const unit = value.match(/(ms|min|h|s)$/)?.[0] ?? "";
    const amount = value.slice(0, value.length - unit.length);
    if (!number.test(amount)) return;
    ms = Number(amount) * (unit === "h" ? 3600000 : unit === "min" ? 60000 : unit === "ms" ? 1 : 1000);
  }
  return Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.round(ms)) : undefined;
}

export function nextPass(item: PlaylistItem, index: number, pass: number) {
  return item.repeat === "indefinite" || pass + 1 < Number(item.repeat)
    ? { index, pass: pass + 1 }
    : { index: index + 1, pass: 0 };
}

export function remainingMs(duration: number, start: number, now: number) {
  return Math.max(0, duration - Math.max(0, now - start));
}
