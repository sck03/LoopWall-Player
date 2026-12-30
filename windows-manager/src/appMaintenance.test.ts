import { describe, expect, it } from "vitest";
import {
  apkInstallBlock,
  assetDownloadBlock,
  assetMatchesDevice,
  launcherControlBlock,
  legacyAsset,
  productReleases,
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
  testOnly: false,
  abis: ["armeabi-v7a"],
  size: 100,
  sha256: "a".repeat(64),
  warnings: [],
};
const status: DeviceAppStatus = {
  androidApi: 25,
  androidVersion: "7.1.2",
  homeActivity: null,
  abis: ["armeabi-v7a", "armeabi"],
  player: {
    packageName: apk.packageName,
    installed: true,
    testOnly: false,
    versionName: "old",
    versionCode: 19,
  },
  launcher: {
    packageName: "com.sagiadinos.garlic.launcher",
    installed: false,
    testOnly: false,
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
  it("requires the maintenance entry point and ordinary mode for remote controls", () => {
    expect(launcherControlBlock(null)).toContain("检测设备");
    const launcher = { ...status.launcher, installed: true, versionCode: 1003 };
    expect(launcherControlBlock({ ...status, launcher })).toContain("1004");
    const ready = { ...status, launcher: { ...launcher, versionCode: 1004 } };
    expect(launcherControlBlock(ready)).toBeNull();
    expect(launcherControlBlock({
      ...ready, deviceOwner: { ...status.deviceOwner, component: "other/.Admin" },
    })).toContain("受管");
  });

  it("prefers current releases over test builds and sorts by Android build number", () => {
    const release = (id: number, version: string, buildType: "release" | "debug" = "release") => ({
      id, name: "", tag: "", publishedAt: "", htmlUrl: "", prerelease: false,
      assets: [{ ...asset, version, buildType }],
    });
    const entries = [
      release(1, "9.0.0-loopwall.1084"),
      release(2, "2.0.0-loopwall.1090"),
      release(3, "9.0.0-loopwall.2084", "debug"),
      release(4, "9.0.0-loopwall.1083"),
    ];
    expect(productReleases(entries, "player", true).map((r) => r.id)).toEqual([2, 1, 3, 4]);
    expect(legacyAsset(entries[0].assets[0])).toBe(false);
    expect(legacyAsset(entries[2].assets[0])).toBe(true);
    expect(legacyAsset(entries[3].assets[0])).toBe(true);
    expect(legacyAsset({ ...asset, product: "launcher", version: "1.0.0-loopwall.1004" })).toBe(false);
  });

  it("chooses the latest usable build per product, retaining explicit preview filtering", () => {
    const release = { id: 1, name: "older", tag: "a", publishedAt: "2026-12-29", htmlUrl: "", prerelease: false, assets: [{ ...asset, version: "2.0.0-loopwall.99" }] };
    const pair = { ...release, id: 2, prerelease: true, assets: [
      { ...asset, version: "2.0.0-loopwall.100" },
      { ...asset, product: "launcher" as const, version: "1.0.0-loopwall.8" },
    ] };
    const invalid = { ...release, id: 3, assets: [{ ...asset, version: "2.0.0-loopwall.101", sha256: null }] };
    const entries = [release, invalid, pair];
    expect(productReleases(entries, "player", true).map((r) => r.id)).toEqual([2, 1, 3]);
    expect(productReleases(entries, "player", false).map((r) => r.id)).toEqual([1, 3]);
    expect(productReleases(entries, "launcher", true)).toEqual([pair]);
    expect(productReleases(entries, "launcher", false)).toEqual([]);
  });

  it("protects the test owner from a non-test replacement", () => {
    expect(apkInstallBlock({ ...apk, appKind: "launcher" }, {
      ...status,
      launcher: { ...status.launcher, installed: true, testOnly: true },
      deviceOwner: { ...status.deviceOwner, isLauncher: true },
    })).toContain("撤销");
  });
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
