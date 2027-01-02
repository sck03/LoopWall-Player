import { expect, it } from "vitest";
import { supportsCancel } from "./capabilities";

it("advertises cancellation by command capability regardless of translated labels", () => {
  for (const command of ["download_android_asset", "list_android_releases", "deploy_project"])
    expect(supportsCancel(command)).toBe(true);
  expect(supportsCancel("manage_programs", { action: { op: "upload" } })).toBe(true);
  for (const command of ["install_apk", "apply_player", "control_launcher", "delete_remote"])
    expect(supportsCancel(command)).toBe(false);
  for (const op of ["preview", "play", "purge"])
    expect(supportsCancel("manage_programs", { action: { op } })).toBe(false);
});
