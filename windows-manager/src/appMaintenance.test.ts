import { describe, expect, it } from "vitest";
import {
  apkInstallBlock,
  assetDownloadBlock,
  assetMatchesDevice,
  shouldAttemptDeviceOwner,
  type ApkInspection,
  type CatalogAsset,
  type DeviceAppStatus,
} from "./appMaintenance";

const apk: ApkInspection = {
  path: "E:/下载/LoopWall.apk",
  appKind: "player",
  packageName: "com.sagiadinos.garlic.player",
  versionName: "v2.0.0",
  versionCode: 20,
  minSdk: 25,
  targetSdk: 29,
  abis: ["armeabi-v7a"],
  size: 100,
  sha256: "a".repeat(64),
  warnings: [],
};
const status: DeviceAppStatus = {
  androidApi: 25,
  androidVersion: "7.1.2",
  abis: ["armeabi-v7a", "armeabi"],
  player: {
    packageName: apk.packageName,
    installed: true,
    versionName: "old",
    versionCode: 19,
  },
  launcher: {
    packageName: "com.sagiadinos.garlic.launcher",
    installed: false,
    versionName: null,
    versionCode: null,
  },
  deviceOwner: { component: null, isLauncher: false, message: "尚未配置" },
};
const asset: CatalogAsset = {
  id: 1,
  name: "LoopWall-Player-Android-armv7.apk",
  product: "player",
  abi: "armeabi-v7a",
  version: "v2.0.0",
  buildType: "release",
  size: 100,
  sha256: "a".repeat(64),
  downloadable: true,
  unavailableReason: null,
};

describe("Android maintenance compatibility and install intent", () => {
  it("blocks missing or malformed release digests even when downloadable is true", () => {
    expect(assetDownloadBlock({ ...asset, sha256: null })).toContain("摘要");
    expect(assetDownloadBlock({ ...asset, sha256: "a".repeat(63) })).toContain(
      "摘要",
    );
    expect(
      assetDownloadBlock({ ...asset, sha256: `sha256:${"A".repeat(64)}` }),
    ).toBeNull();
    expect(
      assetDownloadBlock({
        ...asset,
        downloadable: false,
        unavailableReason: "文件被撤回",
      }),
    ).toBe("文件被撤回");
  });

  it("matches supported device ABIs without treating an arm64-only APK as armv7-compatible", () => {
    expect(assetMatchesDevice(asset, status.abis)).toBe(true);
    expect(
      assetMatchesDevice({ ...asset, abi: "arm64-v8a" }, status.abis),
    ).toBe(false);
    expect(
      assetMatchesDevice(
        { ...asset, abi: "universal", product: "launcher" },
        status.abis,
      ),
    ).toBe(true);
    expect(assetMatchesDevice({ ...asset, abi: "armv7" }, status.abis)).toBe(
      true,
    );
  });

  it("requires APK inspection and actual device status before enabling installation", () => {
    expect(apkInstallBlock(null, status)).toBeTruthy();
    expect(apkInstallBlock(apk, null)).toBeTruthy();
    expect(apkInstallBlock(apk, status)).toBeNull();
    expect(apkInstallBlock({ ...apk, sha256: "" }, status)).toContain("摘要");
  });

  it("rejects newer Android requirements, wrong CPU architecture and version downgrades", () => {
    expect(apkInstallBlock({ ...apk, minSdk: 26 }, status)).toContain("API 26");
    expect(apkInstallBlock({ ...apk, abis: ["arm64-v8a"] }, status)).toContain(
      "不兼容",
    );
    expect(apkInstallBlock({ ...apk, versionCode: 18 }, status)).toContain(
      "高于",
    );
    expect(apkInstallBlock({ ...apk, versionCode: 19 }, status)).toBeNull();
  });

  it("allows a native-code-free Launcher on an API-compatible device", () => {
    expect(
      apkInstallBlock(
        { ...apk, appKind: "launcher", abis: [], versionCode: 1 },
        status,
      ),
    ).toBeNull();
  });

  it("attaches Device Owner provisioning only to an explicitly selected Launcher install", () => {
    expect(shouldAttemptDeviceOwner("launcher", true)).toBe(true);
    expect(shouldAttemptDeviceOwner("launcher", false)).toBe(false);
    expect(shouldAttemptDeviceOwner("player", true)).toBe(false);
    expect(shouldAttemptDeviceOwner("player", false)).toBe(false);
  });
});
