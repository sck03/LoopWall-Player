import { expect, it } from "vitest";
import { changeHistory, initialHistory } from "./history";
import { moveItem, projectXml, resizeProject } from "../../project";
import { newProject } from "../../types";
import { durationMs, nextPass, remainingMs } from "../../timing";

it("shares lists on geometric edits and never mutates previous playback order", () => {
  const project = newProject();
  const first = project.regions[0];
  first.items = ["a", "b"].map((id) => ({ id, assetId: id, duration: "1s", repeat: "1" }));
  const moved = moveItem(first, "a", 1);
  expect(first.items[0].id).toBe("a");
  expect(moved.items[0]).toBe(first.items[1]);
  expect(resizeProject(project, 1, 32768).regions[0].items).toBe(first.items);
  let state = initialHistory(project);
  for (let n = 0; n < 100; n++)
    state = changeHistory(state, { kind: "edit", transform: (p) => ({ ...p, name: String(n) }) });
  expect(state.past).toHaveLength(50);
  expect(state.past.every((p) => p.regions === project.regions)).toBe(true);
});

it("marks exactly the snapshot saved even when the user undoes before completion", () => {
  const start = initialHistory();
  const edited = changeHistory(start, { kind: "edit", transform: (p) => ({ ...p, name: "B" }) });
  const undone = changeHistory(edited, { kind: "undo" });
  const saved = changeHistory(undone, { kind: "saved", snapshot: edited.project });
  expect(saved.project).not.toBe(saved.saved);
  expect(changeHistory(saved, { kind: "redo" }).project).toBe(saved.saved);
  expect(projectXml({ ...start.project, importedXml: "old" })).toBe("");
  expect(projectXml({ ...start.project, smilMode: "preserve", importedXml: "old", rawSmil: "" })).toBe(
    "",
  );
});

it("invalidates device state on edits, undo and loading another project with the same address", () => {
  const state = initialHistory();
  const next = changeHistory(state, {
    kind: "edit",
    transform: (p) => ({ ...p, device: { ...p.device, address: "B" } }),
  });
  expect(next.deviceEpoch).toBe(1);
  expect(changeHistory(next, { kind: "undo" }).deviceEpoch).toBe(2);
  expect(changeHistory(next, { kind: "load", project: next.project, clean: true }).deviceEpoch).toBe(2);
});

it("uses SMIL clocks, per-pass repeats and remaining time after pause", () => {
  expect(["500ms", "1min", "00:00:10", "1:02.25", ".5h", "1.5", "1s"].map(durationMs)).toEqual([
    500, 60000, 10000, 62250, 1800000, 1500, 1000,
  ]);
  for (const value of ["", "indefinite", "media", "1:61", "0s", "-1min", "Infinity", "2xs"])
    expect(durationMs(value)).toBeUndefined();
  const item = { id: "a", assetId: "a", duration: "2s", repeat: "2" };
  expect(nextPass(item, 0, 0)).toEqual({ index: 0, pass: 1 });
  expect(nextPass(item, 0, 1)).toEqual({ index: 1, pass: 0 });
  expect(nextPass({ ...item, repeat: "indefinite" }, 0, 50)).toEqual({ index: 0, pass: 51 });
  expect(remainingMs(2000, 100, 750)).toBe(1350);
});
