import { describe, expect, it } from "vitest";
import { visibleRange } from "./VirtualList";

describe("固定高度列表", () => {
  it("only mounts the viewport and overscan for playlists and file listings", () => {
    for (const count of [1000, 4096])
      for (const top of [0, 15, 4321, count * 62 - 360]) {
        const [start, end] = visibleRange(count, top, 360, 62);
        expect(start).toBeLessThanOrEqual(Math.floor(top / 62));
        expect(end).toBeGreaterThanOrEqual(Math.ceil((top + 360) / 62));
        expect(end - start).toBeLessThanOrEqual(15);
        expect(end).toBeLessThanOrEqual(count);
      }
  });
  it("clamps both ends when filtering a scrolled list", () => {
    expect(visibleRange(0, 820, 300, 62)).toEqual([0, 0]);
    expect(visibleRange(2, 820, 300, 62)).toEqual([0, 2]);
  });
});
