import { useEffect, useRef, useState } from "react";
import { call, chooseFiles, desktop } from "../../api";
import type { DeviceConfig } from "../../types";
import {
  androidAppLabels,
  apkInstallBlock,
  assetDownloadBlock,
  assetMatchesDevice,
  launcherControlBlock,
  legacyAsset,
  ownerWarning,
  productReleases,
  shouldAttemptDeviceOwner,
  type AndroidAppKind,
  type ApkInspection,
  type CatalogAsset,
  type CatalogRelease,
  type DeviceAppStatus,
  type DeviceOwnerAttempt,
  type DownloadedApk,
  type InstallResult,
  type LauncherAction,
} from "../../appMaintenance";
export interface Props {
  visible: boolean;
  config: DeviceConfig;
  busy: boolean;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  log: (message: string, error?: boolean) => void;
  confirm: (title: string, description: string, danger?: boolean, submit?: string) => Promise<boolean>;
  onDeviceSettings: () => void;
}
export function useMaintenance({ config, busy, run, log, confirm, onDeviceSettings }: Props) {
  const [status, setStatus] = useState<DeviceAppStatus | null>(null);
  const [releases, setReleases] = useState<CatalogRelease[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [includePrerelease, setIncludePrerelease] = useState(false);
  const [releaseId, setReleaseId] = useState("");
  const [product, setProduct] = useState<AndroidAppKind>("player");
  const [abi, setAbi] = useState("all");
  const [apk, setApk] = useState<ApkInspection | null>(null);
  const [downloaded, setDownloaded] = useState<DownloadedApk | null>(null);
  const [attemptOwner, setAttemptOwner] = useState(false);
  const [actionTitle, setActionTitle] = useState("Device Owner");
  const [result, setResult] = useState<InstallResult | null>(null);
  const [ownerResult, setOwnerResult] = useState<DeviceOwnerAttempt | null>(null);
  const [error, setError] = useState("");
  const active = useRef(false);
  const deviceKey = `${config.adbPath}\n${config.address}`;
  const deviceKeyRef = useRef(deviceKey);
  deviceKeyRef.current = deviceKey;

  useEffect(() => {
    setStatus(null);
    setError("");
    setAttemptOwner(false);
    setResult(null);
    setOwnerResult(null);
    setAbi("all");
  }, [deviceKey]);

  async function perform(label: string, fn: () => Promise<void>) {
    if (busy || active.current) return;
    active.current = true;
    setError("");
    try {
      await run(label, async () => {
        try {
          await fn();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
          throw cause;
        }
      });
    } finally {
      active.current = false;
    }
  }

  async function readStatus() {
    const key = deviceKey;
    setStatus(null);
    const response = await call<DeviceAppStatus>("get_app_status", { config });
    if (deviceKeyRef.current === key) setStatus(response);
    return response;
  }

  async function refreshAfterInstall() {
    try {
      await readStatus();
    } catch (cause) {
      log(
        `安装后版本检测失败，请重新检测：${cause instanceof Error ? cause.message : String(cause)}`,
        true,
      );
    }
  }

  async function inspect(path: string, appKind: AndroidAppKind) {
    setApk(null);
    setAttemptOwner(false);
    setResult(null);
    const response = await call<ApkInspection>("inspect_apk", {
      path,
      appKind,
    });
    setApk(response);
    log(
      `APK 已检查：${androidAppLabels[response.appKind]} ${response.versionName} (${response.versionCode})`,
    );
  }

  function loadReleases() {
    void perform("检查 Android 应用更新", async () => {
      const response = await call<CatalogRelease[]>("list_android_releases", {
        includePrerelease,
      });
      setReleases(response);
      setCatalogLoaded(true);
      setReleaseId("");
      setAbi("all");
      log(`已读取 ${response.length} 个 Android 发布版本`);
    });
  }

  function download(release: CatalogRelease, asset: CatalogAsset) {
    if (assetDownloadBlock(asset)) return;
    void perform("下载并校验 APK", async () => {
      setDownloaded(null);
      setApk(null);
      const response = await call<DownloadedApk>("download_android_asset", {
        releaseId: release.id,
        assetId: asset.id,
      });
      setDownloaded(response);
      log(`下载和 SHA-256 校验完成：${response.name}`);
      await inspect(response.path, response.product);
    });
  }

  async function install() {
    if (!apk || apkInstallBlock(apk, status) || busy) return;
    const selected = apk;
    const target = { ...config };
    const key = deviceKey;
    const provision = shouldAttemptDeviceOwner(selected.appKind, attemptOwner);
    const approved = await confirm(
      "安装或更新 Android 应用",
      `目标设备：${target.address || "当前 ADB 设备"}\n应用：${androidAppLabels[selected.appKind]}\n版本：${selected.versionName} (${selected.versionCode})\n文件：${selected.path}\n\n将保留数据安装更新。签名不一致时会停止。\n${selected.testOnly ? "已识别 testOnly，将添加 -t 参数。\n" : ""}${provision ? "安装成功后将尝试配置 Device Owner。" + ownerWarning(selected.testOnly) : "此次安装不会申请设备所有者权限。"}`,
      provision,
      "开始安装",
    );
    if (!approved || deviceKeyRef.current !== key) return;
    void perform("安装 Android 应用", async () => {
      setAttemptOwner(false);
      setResult(null);
      setOwnerResult(null);
      const response = await call<InstallResult>("install_apk", {
        config: target,
        path: selected.path,
        appKind: selected.appKind,
        expectedSha256: selected.sha256,
        attemptDeviceOwner: provision,
      });
      if (deviceKeyRef.current === key) setResult(response);
      for (const line of response.log) log(line);
      log(
        response.installed
          ? `${androidAppLabels[selected.appKind]}安装完成：${response.versionName}`
          : "应用安装未完成",
        !response.installed,
      );
      if (response.deviceOwnerAttempted) log(response.deviceOwnerMessage, !response.deviceOwnerSuccess);
      await refreshAfterInstall();
    });
  }

  function selectProduct(next: AndroidAppKind) {
    setProduct(next);
    setReleaseId("");
    setAbi("all");
    setApk(null);
    setDownloaded(null);
    setAttemptOwner(false);
  }

  async function runPolicyAction(
    command: "attempt_device_owner" | "remove_test_owner" | "set_launcher_home" | LauncherAction,
  ) {
    if (!status?.launcher.installed || busy) return;
    const key = deviceKey;
    const target = { ...config };
    const actions = {
      pause: {
        title: "暂停自动播放",
        label: "暂停自动播放",
        detail: "将 LoopWall 维护页面切到前台，暂停本次自动播放。下次重启仍按默认桌面启动。",
        submit: "暂停自动播放",
      },
      resume: {
        title: "恢复播放",
        label: "恢复播放",
        detail: "立即请求 Launcher 启动播放器，当前屏幕会切回播放页面。默认桌面不变。",
        submit: "恢复播放",
      },
      systemHome: {
        title: "临时进入系统桌面",
        label: "临时进入系统桌面",
        detail:
          "暂停自动播放并打开原厂系统桌面。默认桌面不变。若有多个桌面，请在设备上选择。维护结束后点“恢复播放”。",
        submit: "临时进入",
      },
      homeSettings: {
        title: "更改默认桌面",
        label: "选择默认桌面",
        detail:
          "暂停自动播放并打开 Android 设置。请在设备上选择原厂桌面。确认后下次开机将进入系统桌面。需要开机播放时可重新设为 LoopWall。",
        submit: "打开设备设置",
      },
      attempt_device_owner: {
        title: "尝试配置 Device Owner",
        label: "Device Owner",
        detail:
          "为已安装的 LoopWall Launcher 申请设备所有者权限。" + ownerWarning(status.launcher.testOnly),
        submit: "尝试配置",
      },
      remove_test_owner: {
        title: "撤销测试管理权限",
        label: "撤销测试管理权限",
        detail: "仅撤销 LoopWall 测试版的设备所有者和管理员权限。不会卸载应用、清除节目或改选桌面。",
        submit: "确认撤销",
      },
      set_launcher_home: {
        title: "设置普通默认桌面",
        label: "默认桌面",
        detail:
          "将用户 0 的默认桌面切换到 LoopWall Launcher。下次开机或返回桌面时可以自动播放，仍可在系统设置中更换桌面。",
        submit: "设为默认桌面",
      },
    };
    const action = actions[command];
    if (
      !(await confirm(
        action.title,
        `目标设备：${target.address || "当前 ADB 设备"}\n\n${action.detail}`,
        command === "attempt_device_owner" || command === "remove_test_owner",
        action.submit,
      ))
    )
      return;
    if (deviceKeyRef.current !== key) return;
    void perform(action.title, async () => {
      setActionTitle(action.label);
      setOwnerResult(null);
      setResult(null);
      try {
        const control =
          command === "pause" ||
          command === "resume" ||
          command === "systemHome" ||
          command === "homeSettings";
        const response = control
          ? await call<DeviceOwnerAttempt>("control_launcher", { config: target, action: command })
          : await call<DeviceOwnerAttempt>(command, { config: target });
        if (deviceKeyRef.current === key) setOwnerResult(response);
        for (const line of response.log) log(line);
        log(response.message, !response.success);
      } finally {
        await refreshAfterInstall();
      }
    });
  }

  const visibleReleases = productReleases(releases, product, includePrerelease);
  const isHome = status?.homeActivity?.startsWith("com.sagiadinos.garlic.launcher/");
  const controlBlock = launcherControlBlock(status);
  const controlsDisabled = busy || !desktop || !!controlBlock;
  const release = visibleReleases.find((entry) => String(entry.id) === releaseId) || visibleReleases[0];
  const productAssets = (release?.assets || [])
    .filter((asset) => asset.product === product)
    .sort((a, b) => Number(legacyAsset(a)) - Number(legacyAsset(b)));
  const availableAbis = [...new Set(productAssets.map((asset) => asset.abi))];
  const assets = productAssets.filter(
    (asset) =>
      abi === "all" ||
      (abi === "device" ? !!status && assetMatchesDevice(asset, status.abis) : asset.abi === abi),
  );
  const installBlock = apkInstallBlock(apk, status);
  const detect = () =>
    void perform("检测广告机应用", async () => {
      const value = await readStatus();
      log(`应用状态已读取：Android ${value.androidVersion} / API ${value.androidApi}`);
    });
  const chooseApk = () =>
    void perform("选择并检查本地 APK", async () => {
      const paths = await chooseFiles([{ name: "Android 安装包", extensions: ["apk"] }], false);
      if (paths[0]) {
        setDownloaded(null);
        await inspect(paths[0], product);
      }
    });
  return {
    desktop,
    error,
    result,
    ownerResult,
    actionTitle,
    DeviceStatus: {
      busy,
      desktop,
      onDeviceSettings,
      detect,
      config,
      status,
      isHome,
      runPolicyAction,
      controlBlock,
      controlsDisabled,
    },
    ReleaseCatalog: {
      busy,
      desktop,
      loadReleases,
      includePrerelease,
      setIncludePrerelease,
      setCatalogLoaded,
      product,
      selectProduct,
      abi,
      setAbi,
      status,
      availableAbis,
      release,
      visibleReleases,
      setReleaseId,
      assets,
      download,
      catalogLoaded,
      downloaded,
    },
    ApkInstall: {
      busy,
      desktop,
      product,
      selectProduct,
      chooseApk,
      apk,
      attemptOwner,
      setAttemptOwner,
      installBlock,
      install,
    },
  };
}
export type Maintenance = ReturnType<typeof useMaintenance>;
