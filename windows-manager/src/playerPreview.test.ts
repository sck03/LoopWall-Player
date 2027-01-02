import { describe, expect, it } from "vitest";
import {
  previewAge,
  previewDelay,
  previewSource,
  previewStale,
  previewState,
  videoTime,
  type PreviewFrame,
} from "./playerPreview";

describe("player preview freshness and retries", () => {
  const frame: PreviewFrame = {
    capturedAt: 1,
    receivedAt: 1_000_000,
    width: 1920,
    height: 1080,
    state: "showing",
    missingLayers: 0,
    dataUrl: "data:image/jpeg;base64,fixture",
  };

  it("uses local receipt time even when the device clock is years behind or ahead", () => {
    for (const capturedAt of [1, 9_999_999_999_999]) {
      const sample = { ...frame, capturedAt };
      expect(previewAge(sample, 1_005_000)).toBe(5000);
      expect(previewStale(sample, 1_014_999)).toBe(false);
      expect(previewStale(sample, 1_015_000)).toBe(true);
    }
    expect(previewAge(frame, 999_000)).toBe(0);
  });

  it("backs off after failures, caps retries and returns to five seconds after success", () => {
    expect([0, 1, 2, 3, 100].map((n) => previewDelay(n))).toEqual([5000, 10000, 20000, 30000, 30000]);
    expect(previewDelay(0)).toBe(5000);
    expect(previewDelay(1, 10000)).toBe(20000);
    expect(previewDelay(2, 30000)).toBe(30000);
  });

  it("presents reported playback states and progress without inferring health", () => {
    expect(previewState("loading")).toBe("正在加载内容");
    expect(previewState("blank")).toBe("播放器空白");
    expect(videoTime(125_900)).toBe("2:05");
    expect(videoTime(-200)).toBe("0:00");
    expect(videoTime(3_600_000)).toBe("60:00");
  });

  it("identifies the capture source and treats older replies as limited application images", () => {
    expect(previewSource(undefined)).toEqual(previewSource("application"));
    expect(previewSource("application")).toMatchObject({
      label: "应用画面 · 可能缺少网页或视频图层",
      timeLabel: "设备截图时间",
    });
    expect(previewSource(undefined).warning).toMatch(/同一设备已授权的 ADB/);
    expect(previewSource("screen")).toEqual({
      label: "设备屏幕 · 已授权 ADB",
      timeLabel: "电脑截图时间",
      warning: "",
    });
  });
});
