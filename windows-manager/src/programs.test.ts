import { describe, expect, it } from "vitest";
import { newProject } from "./types";
import {
  dateInput,
  defaultAddress,
  deliveryCopy,
  deviceClock,
  programTitle,
  protection,
  temporaryBlock,
  visiblePrograms,
  prettyPin,
  returnRefreshDelay,
  type Library,
  type Program,
} from "./programs";

const item = (id: string, options: Partial<Program> = {}): Program => ({
  id,
  name: "大厅",
  index: `/programs/${id}/index.smil`,
  createdAt: 200,
  bytes: 100,
  count: 2,
  managed: true,
  current: false,
  hidden: false,
  available: true,
  returnTarget: false,
  ...options,
});
const original = item("original", { managed: false, returnTarget: true });
const temporary = item("temporary", { current: true });
const other = item("visitor1", { createdAt: 900 });
const hidden = item("visitor2", { hidden: true });
const library: Library = {
  programs: [other, original, temporary, hidden],
  deviceTime: 1000000,
  returnAt: 1100000,
  root: "/shared",
  currentIndex: temporary.index,
  freeBytes: 9000,
  primary: true,
  passwordEnabled: false,
};

describe("device program library", () => {
  it("displays every group of the device fingerprint", () => {
    expect(prettyPin("012345ab".repeat(8))).toEqual(Array(8).fill("012345AB").join("  "));
    expect(prettyPin("")).toBe("—");
  });

  it("refreshes by device time without polling expired snapshots or overflowing timers", () => {
    const received = 8_000_000;
    expect(returnRefreshDelay(library, received, received)).toBe(103500);
    expect(returnRefreshDelay(library, received, received + 120000)).toBe(0);
    expect(returnRefreshDelay({ ...library, returnAt: 0 }, received, received)).toBeUndefined();
    expect(
      returnRefreshDelay({ ...library, returnAt: library.deviceTime }, received, received),
    ).toBeUndefined();
    expect(returnRefreshDelay({ ...library, returnAt: 4_000_000_000 }, received, received)).toBe(
      2_000_000_000,
    );
  });

  it("suggests the management port only for usable LAN addresses", () => {
    expect(defaultAddress(" 192.0.2.7:5555 ")).toBe("192.0.2.7:19876");
    expect(defaultAddress("10.1.0.8")).toBe("10.1.0.8:19876");
    for (const value of ["", "emulator-5554", "usb-8", "0.0.0.0", "256.0.0.1", "010.2.1.1"]) {
      expect(defaultAddress(value)).toBe("");
    }
  });

  it("keeps same-name copies distinct, sorts protected entries and separates hidden programs", () => {
    expect(visiblePrograms(library, false, "大厅")).toEqual([temporary, original, other]);
    expect(visiblePrograms(library, true, " VISITOR ")).toEqual([hidden]);
    expect(visiblePrograms(library, false, "visitor1/index")).toEqual([other]);
    expect(programTitle(original)).toBe("大厅");
    expect(programTitle(other)).not.toBe(programTitle(hidden));
    expect(library.programs[0]).toBe(other);
  });

  it("keeps the current and scheduled fallback programs protected", () => {
    for (const program of [original, temporary]) {
      expect(protection(program)).toBeTruthy();
      expect(temporaryBlock(program, library)).toBeTruthy();
    }
    expect(temporaryBlock(other, library)).toBe("");
    expect(temporaryBlock(hidden, library)).toBeTruthy();
    expect(temporaryBlock(other, { ...library, programs: [other] })).toBeTruthy();
    expect(temporaryBlock(item("gone", { available: false }), library)).toBeTruthy();
  });

  it("does not report clock skew just because a snapshot has been open for hours", () => {
    const later = 1000000 + 6 * 3600000;
    expect(deviceClock(library, 1000000, later)).toEqual({ estimated: later, skewed: false });
    expect(deviceClock(library, 850000, later)).toEqual({ estimated: later + 150000, skewed: true });
    const local = new Date(2026, 6, 1, 15, 30);
    expect(new Date(dateInput(local.getTime()))).toEqual(local);
  });

  it("leaves the local project alone and removes ADB settings and original XML", () => {
    const project = newProject();
    project.rawSmil = "raw";
    project.importedXml = "xml";
    Object.assign(project.device, { address: "10.0.0.5", adbPath: "adb.exe", activity: "unused" });
    project.assets.push({
      id: "unused",
      name: "本机",
      source: "private.png",
      kind: "image",
      devicePath: "",
      entry: "",
      isDirectory: false,
    });
    const copy = deliveryCopy(project, "节日");
    expect(copy.assets).toEqual([]);
    expect(project.assets).toHaveLength(1);
    expect(copy.name).toBe("节日");
    expect(copy.device).toMatchObject({ address: "", adbPath: "", activity: "" });
    expect(copy.rawSmil).toBeUndefined();
    expect(copy.importedXml).toBeUndefined();
    expect(project.device.address).toBe("10.0.0.5");
    expect(project.rawSmil).toBe("raw");
  });
});
