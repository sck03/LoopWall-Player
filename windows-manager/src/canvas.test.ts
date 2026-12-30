import { describe, expect, it } from "vitest";
import { fitCanvasScale, stepCanvasScale } from "./canvas";

describe("canvas view scaling", () => {
  it("uses nearly the full available height for a portrait display", () => {
    const scale = fitCanvasScale({ width: 760, height: 650 }, 1080, 1920);
    expect(scale * 1920).toBe(610);
    expect(scale * 1080).toBeLessThanOrEqual(720);
  });
  it("fits landscape by the limiting width without changing project coordinates", () => {
    const scale = fitCanvasScale({ width: 760, height: 650 }, 1920, 1080);
    expect(scale * 1920).toBe(720);
    expect(scale * 1080).toBeLessThanOrEqual(610);
  });
  it("fits a maximum custom size in a small viewport and safely bounds initial measurement", () => {
    expect(fitCanvasScale({ width: 360, height: 420 }, 16384, 16384) * 16384).toBe(320);
    expect(fitCanvasScale({ width: 0, height: 0 }, 1080, 1920)).toBeGreaterThan(0);
  });
  it("supports step zoom through exact 100% with predictable bounds", () => {
    expect(stepCanvasScale(0.76, 1)).toBe(1);
    expect(stepCanvasScale(1, -1)).toBe(0.75);
    expect(stepCanvasScale(2, 1)).toBe(2);
    expect(stepCanvasScale(0.1, -1)).toBe(0.1);
  });
});
