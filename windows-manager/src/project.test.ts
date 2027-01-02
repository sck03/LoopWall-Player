import { describe, expect, it } from "vitest";
import { newProject, type Schedule } from "./types";
import { resizeProject, scheduleActive } from "./project";

describe("canvas orientation", () => {
  it("scales all coordinates and preserves playlist/resource mappings", () => {
    const project = newProject();
    project.regions.push({
      ...project.regions[0],
      id: "second",
      x: 108,
      y: 192,
      width: 540,
      height: 960,
      z: 2,
      items: [{ id: "item", assetId: "asset", duration: "10s", repeat: "1" }],
    });
    const landscape = resizeProject(project, 1920, 1080);
    expect(landscape.regions[0]).toMatchObject({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
    expect(landscape.regions[1]).toMatchObject({
      x: 192,
      y: 108,
      width: 960,
      height: 540,
      z: 2,
    });
    expect(landscape.regions[1].items).toEqual(project.regions[1].items);
    expect(project.width).toBe(1080);
    expect(project.device).toEqual(landscape.device);
  });
  it("rejects invalid dimensions", () => {
    for (const [w, h] of [
      [0, 1080],
      [1920, NaN],
      [1920, 17.2],
      [32769, 1080],
    ])
      expect(() => resizeProject(newProject(), w, h)).toThrow();
  });
});

describe("schedule preview", () => {
  const base: Schedule = {
    startDate: "2026-12-28",
    endDate: "2026-12-28",
    weekdays: [1],
    startTime: "22:00",
    endTime: "02:00",
    priority: 1,
  };
  it("anchors a 24-hour slot at its actual start", () => {
    const slot = {
      ...base,
      startDate: "2027-01-04",
      endDate: "2027-01-04",
      startTime: "08:00",
      endTime: "08:00",
    };
    expect(scheduleActive(slot, new Date(2027, 0, 4, 7))).toBe(false);
    expect(scheduleActive(slot, new Date(2027, 0, 4, 8))).toBe(true);
    expect(scheduleActive(slot, new Date(2027, 0, 5, 7))).toBe(true);
    expect(scheduleActive(slot, new Date(2027, 0, 5, 8))).toBe(false);
  });
  it("uses previous day for the after-midnight portion", () => {
    expect(scheduleActive(base, new Date(2026, 11, 28, 23, 30))).toBe(true);
    expect(scheduleActive(base, new Date(2026, 11, 29, 1, 30))).toBe(true);
    expect(scheduleActive(base, new Date(2026, 11, 29, 2, 0))).toBe(false);
    expect(scheduleActive(base, new Date(2026, 11, 29, 23, 30))).toBe(false);
  });
  it("respects weekday and date boundaries for ordinary slots", () => {
    const normal = { ...base, startTime: "08:00", endTime: "18:00" };
    expect(scheduleActive(normal, new Date(2026, 11, 28, 8))).toBe(true);
    expect(scheduleActive(normal, new Date(2026, 11, 28, 18))).toBe(false);
    expect(scheduleActive(normal, new Date(2026, 11, 29, 9))).toBe(false);
  });
});
