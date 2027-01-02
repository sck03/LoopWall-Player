import { expect, it } from "vitest";
import { defaultDevice } from "../../types";
import {
  breadcrumbs,
  directoryFor,
  differentTargets,
  eligibleBackups,
  emptyDirectory,
} from "./deviceState";

it("cannot re-use listings, disk stats or model from another target or an earlier connection", () => {
  const before = {
    ...emptyDirectory(1, defaultDevice),
    usage: "12 MB",
    loaded: true,
    entries: [{ name: "old", size: 1, path: "/old", modified: "", isDirectory: false }],
  };
  expect(directoryFor(before, 2, { ...defaultDevice, address: "B", root: "/new" })).toEqual({
    path: "/new",
    epoch: 2,
    entries: [],
    loaded: false,
  });
  expect(directoryFor(before, 3, defaultDevice).entries).toEqual([]);
  expect(breadcrumbs("/a", "/a/b/c").map((c) => c.path)).toEqual(["/a", "/a/b", "/a/b/c"]);
});
it("marks different ADB and TLS targets and keeps the most recent backup for each original", () => {
  expect(differentTargets("10.0.0.1:5555", "10.0.0.1:19876")).toBe(false);
  expect(differentTargets("10.0.0.2:5555", "10.0.0.1:19876")).toBe(true);
  const row = { path: "a", original: "file", protected: false, legacy: false, bytes: 1, createdAt: 1 };
  const old = { ...row, path: "old" };
  expect(
    eligibleBackups([row, { ...row, original: "another" }, old, { ...row, protected: true }], 1),
  ).toEqual([old]);
});
