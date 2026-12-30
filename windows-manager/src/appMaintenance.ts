export type AndroidAppKind = "player" | "launcher";

export interface CatalogAsset {
  id: number;
  name: string;
  product: AndroidAppKind;
  abi: string;
  version: string;
  buildType: "debug" | "release";
  size: number;
  sha256: string | null;
  downloadable: boolean;
  unavailableReason: string | null;
}

export interface CatalogRelease {
  id: number;
  tag: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  assets: CatalogAsset[];
}

export interface DownloadedApk {
  path: string;
  name: string;
  product: AndroidAppKind;
  abi: string;
  version: string;
  releaseId: number;
  assetId: number;
  sha256: string;
  size: number;
}

export interface ApkInspection {
  path: string;
  appKind: AndroidAppKind;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number | null;
  testOnly: boolean;
  abis: string[];
  size: number;
  sha256: string;
  warnings: string[];
}

export interface InstalledApp {
  packageName: string;
  installed: boolean;
  testOnly: boolean;
  versionName: string | null;
  versionCode: number | null;
}

export interface DeviceAppStatus {
  androidApi: number;
  androidVersion: string;
  abis: string[];
  player: InstalledApp;
  launcher: InstalledApp;
  homeActivity: string | null;
  deviceOwner: {
    component: string | null;
    isLauncher: boolean;
    message: string;
  };
}

export interface InstallResult {
  installed: boolean;
  appKind: AndroidAppKind;
  packageName: string;
  versionName: string;
  versionCode: number;
  deviceOwnerAttempted: boolean;
  deviceOwnerSuccess: boolean;
  deviceOwnerMessage: string;
  log: string[];
}

export interface DeviceOwnerAttempt {
  success: boolean;
  message: string;
  log: string[];
}

export const androidAppLabels: Record<AndroidAppKind, string> = {
  player: "播放器 Player",
  launcher: "启动器 Launcher",
};

export const ownerWarning = (testOnly: boolean) =>
  testOnly
    ? "测试包仅供临时验证。测试后请撤销管理权限并核对默认桌面，再换回普通包。"
    : "设备所有者会长期管理本机。普通包无法用标准 ADB 命令撤权，临时签名可能导致后续换版需要恢复出厂。请确认会长期保管签名。";

// GitHub orders releases by commit date, which need not follow APK build numbers.
export function productReleases(
  releases: CatalogRelease[],
  product: AndroidAppKind,
  includePrerelease: boolean,
): CatalogRelease[] {
  const collator = new Intl.Collator("en", { numeric: true });
  const candidates = releases
    .filter((release) => includePrerelease || !release.prerelease)
    .map((release) => {
      const productAssets = release.assets.filter((a) => a.product === product);
      const usable = productAssets.filter((a) => !assetDownloadBlock(a));
      const versions = (usable.length ? usable : productAssets)
        .map((a) => a.version)
        .sort(collator.compare);
      return { release, version: versions.at(-1), usable: !!usable.length };
    })
    .filter(({ version }) => version);
  return candidates.sort((a, b) =>
    Number(b.usable) - Number(a.usable) ||
    collator.compare(b.version || "", a.version || "") ||
    b.release.publishedAt.localeCompare(a.release.publishedAt) ||
    b.release.id - a.release.id,
  ).map(({ release }) => release);
}

export function normalizeAndroidAbi(abi: string): string {
  const value = abi.trim().toLowerCase();
  if (["armv7", "armv7a", "arm", "armeabi-v7a"].includes(value))
    return "armeabi-v7a";
  if (["arm64", "aarch64", "arm64-v8a"].includes(value)) return "arm64-v8a";
  if (["all", "any", "universal", "noarch"].includes(value)) return "universal";
  if (["amd64", "x64", "x86_64"].includes(value)) return "x86_64";
  return value;
}

export function assetMatchesDevice(
  asset: CatalogAsset,
  abis: string[],
): boolean {
  const abi = normalizeAndroidAbi(asset.abi);
  return (
    abi === "universal" ||
    abis.some((entry) => normalizeAndroidAbi(entry) === abi)
  );
}

export function assetDownloadBlock(asset: CatalogAsset): string | null {
  if (
    !asset.sha256 ||
    !/^[a-f0-9]{64}$/i.test(asset.sha256.replace(/^sha256:/i, ""))
  )
    return (
      asset.unavailableReason ||
      "发布项缺少有效 SHA-256 摘要，无法校验下载文件。"
    );
  if (!asset.downloadable)
    return asset.unavailableReason || "此发布文件当前不可下载。";
  return null;
}

export function apkInstallBlock(
  apk: ApkInspection | null,
  status: DeviceAppStatus | null,
): string | null {
  if (!apk) return "先下载或选择一个 APK，并完成文件检查。";
  if (!/^[a-f0-9]{64}$/i.test(apk.sha256))
    return "APK 缺少有效检查摘要，请重新选择文件并检查。";
  if (!status) return "先检测目标设备，核对 Android 版本与 CPU 架构。";
  if (apk.minSdk > status.androidApi)
    return `此 APK 至少需要 Android API ${apk.minSdk}，目标设备为 API ${status.androidApi}。`;
  if (
    apk.abis.length &&
    !apk.abis.some(
      (abi) =>
        normalizeAndroidAbi(abi) === "universal" ||
        status.abis.some(
          (deviceAbi) =>
            normalizeAndroidAbi(deviceAbi) === normalizeAndroidAbi(abi),
        ),
    )
  )
    return `APK 架构 ${apk.abis.join(" / ")} 与设备 ${status.abis.join(" / ") || "未知"} 不兼容。`;
  const installed = status[apk.appKind];
  if (apk.appKind === "launcher" && installed.testOnly && !apk.testOnly && status.deviceOwner.isLauncher)
    return "请先撤销测试管理权限，再换用普通版 Launcher。";
  if (
    installed.installed &&
    installed.versionCode !== null &&
    apk.versionCode < installed.versionCode
  )
    return `已安装版本号 ${installed.versionCode} 高于所选 APK ${apk.versionCode}，请使用相同或更新的版本。`;
  return null;
}

export function shouldAttemptDeviceOwner(
  appKind: AndroidAppKind,
  requested: boolean,
): boolean {
  return appKind === "launcher" && requested;
}
