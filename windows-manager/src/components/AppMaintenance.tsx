import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FolderOpen,
  Home,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Upload,
} from "lucide-react";
import { call, chooseFiles, desktop } from "../api";
import { type DeviceConfig, formatBytes } from "../types";
import {
  androidAppLabels,
  apkInstallBlock,
  assetDownloadBlock,
  assetMatchesDevice,
  launcherControlBlock,
  legacyAsset,
  ownerWarning,
  productReleases,
  releaseCertificate,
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
} from "../appMaintenance";
import { Button, FieldRow } from "./ui";
import "./AppMaintenance.css";

interface Props {
  config: DeviceConfig;
  busy: boolean;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  log: (message: string, error?: boolean) => void;
  confirm: (
    title: string,
    description: string,
    danger?: boolean,
    submit?: string,
  ) => Promise<boolean>;
  onDeviceSettings: () => void;
}

export function AppMaintenance({
  config,
  busy,
  run,
  log,
  confirm,
  onDeviceSettings,
}: Props) {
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
  const [ownerResult, setOwnerResult] = useState<DeviceOwnerAttempt | null>(
    null,
  );
  const [error, setError] = useState("");
  const active = useRef(false);
  const deviceKey = `${config.adbPath}\n${config.address}`;
  const deviceKeyRef = useRef(deviceKey);
  deviceKeyRef.current = deviceKey;

  useEffect(() => {
    setStatus(null);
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
      if (response.deviceOwnerAttempted)
        log(response.deviceOwnerMessage, !response.deviceOwnerSuccess);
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
        detail: "暂停自动播放并打开原厂系统桌面。默认桌面不变。若有多个桌面，请在设备上选择。维护结束后点“恢复播放”。",
        submit: "临时进入",
      },
      homeSettings: {
        title: "更改默认桌面",
        label: "选择默认桌面",
        detail: "暂停自动播放并打开 Android 设置。请在设备上选择原厂桌面。确认后下次开机将进入系统桌面。需要开机播放时可重新设为 LoopWall。",
        submit: "打开设备设置",
      },
      attempt_device_owner: {
        title: "尝试配置 Device Owner",
        label: "Device Owner",
        detail: "为已安装的 LoopWall Launcher 申请设备所有者权限。" + ownerWarning(status.launcher.testOnly),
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
        detail: "将用户 0 的默认桌面切换到 LoopWall Launcher。下次开机或返回桌面时可以自动播放，仍可在系统设置中更换桌面。",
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
        const control = command === "pause" || command === "resume" ||
          command === "systemHome" || command === "homeSettings";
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
  const release =
    visibleReleases.find((entry) => String(entry.id) === releaseId) ||
    visibleReleases[0];
  const productAssets = (release?.assets || [])
    .filter((asset) => asset.product === product)
    .sort((a, b) => Number(legacyAsset(a)) - Number(legacyAsset(b)));
  const availableAbis = [...new Set(productAssets.map((asset) => asset.abi))];
  const assets = productAssets.filter(
    (asset) =>
      abi === "all" ||
      (abi === "device"
        ? !!status && assetMatchesDevice(asset, status.abis)
        : asset.abi === abi),
  );
  const installBlock = apkInstallBlock(apk, status);

  return (
    <div className="maintenance-grid">
      {!desktop && (
        <div className="maintenance-message maintenance-wide" role="status">
          <Monitor size={20} />
          <div>
            <strong>请使用 Windows 桌面程序操作设备</strong>
            <p>
              此页面可查看操作流程；下载、APK 检查与安装均通过桌面程序执行。
            </p>
          </div>
        </div>
      )}
      {error && (
        <div
          className="maintenance-message maintenance-error maintenance-wide"
          role="alert"
        >
          <AlertTriangle size={20} />
          <div>
            <strong>操作未完成</strong>
            <p>{error}</p>
          </div>
        </div>
      )}
      <section className="panel maintenance-wide">
        <div className="panel-heading">
          <div>
            <Smartphone size={18} />
            <b>广告机应用状态</b>
          </div>
          <div className="maintenance-actions">
            <Button disabled={busy} onClick={onDeviceSettings}>
              连接设置
            </Button>
            <Button
              disabled={busy || !desktop}
              onClick={() =>
                void perform("检测广告机应用", async () => {
                  const value = await readStatus();
                  log(
                    `应用状态已读取：Android ${value.androidVersion} / API ${value.androidApi}`,
                  );
                })
              }
            >
              <RefreshCw size={16} />
              检测设备
            </Button>
          </div>
        </div>
        <div className="maintenance-body">
          <p className="maintenance-target">
            目标：
            <code>{config.address || "当前 ADB 设备（在连接设置中指定）"}</code>
            {status && (
              <span>
                Android {status.androidVersion} · API {status.androidApi} ·{" "}
                {status.abis.join(" / ") || "未知架构"}
              </span>
            )}
          </p>
          <div className="maintenance-apps">
            {(["player", "launcher"] as const).map((kind) => (
              <div className="maintenance-app" key={kind}>
                <span className="maintenance-icon">
                  {kind === "player" ? (
                    <Monitor size={22} />
                  ) : (
                    <ShieldCheck size={22} />
                  )}
                </span>
                <div>
                  <strong>{androidAppLabels[kind]}</strong>
                  <p>
                    {!status
                      ? "等待设备检测"
                      : status[kind].installed
                        ? `${status[kind].versionName || "未知版本"} (${status[kind].versionCode ?? "—"})${status[kind].testOnly ? " · 测试包" : ""}`
                        : "尚未安装"}
                  </p>
                  <code>
                    {kind === "player"
                      ? "com.sagiadinos.garlic.player"
                      : "com.sagiadinos.garlic.launcher"}
                  </code>
                </div>
              </div>
            ))}
          </div>
          <div className="maintenance-owner">
            <div>
              <strong>默认桌面 · 开机播放</strong>
              <p>{isHome ? "当前为 LoopWall Launcher" : "普通模式即可开机播放，无需设备所有者权限。"}</p>
              {status && <code>{status.homeActivity || "未能识别，请到 Android 系统设置确认"}</code>}
            </div>
            <Button
              disabled={busy || !desktop || !status?.launcher.installed || !!status.deviceOwner.component || !!isHome}
              onClick={() => void runPolicyAction("set_launcher_home")}
            >
              <Monitor size={16} />
              设为普通默认桌面
            </Button>
          </div>
          <div className="maintenance-owner maintenance-home">
            <div>
              <strong>播放与桌面维护</strong>
              <p>{controlBlock || "临时进入保留默认桌面。要恢复原厂开机桌面，请打开默认桌面设置，在设备上选择后重新检测。"}</p>
            </div>
            <div className="maintenance-actions">
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("pause")}>
                <Pause size={16} />暂停自动播放
              </Button>
              <Button disabled={controlsDisabled || !status?.player.installed} onClick={() => void runPolicyAction("resume")}>
                <Play size={16} />恢复播放
              </Button>
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("systemHome")}>
                <Home size={16} />临时进入系统桌面
              </Button>
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("homeSettings")}>
                <Settings size={16} />打开默认桌面设置
              </Button>
            </div>
          </div>
          <div className="maintenance-owner">
            <div>
              <strong>Device Owner（设备所有者）</strong>
              <p>
                {status
                  ? status.deviceOwner.message
                  : "检测设备后显示当前管理状态。"}
              </p>
              {status?.deviceOwner.component && (
                <code>{status.deviceOwner.component}</code>
              )}
            </div>
            {status?.deviceOwner.isLauncher && status.launcher.testOnly ? (
              <Button disabled={busy || !desktop} onClick={() => void runPolicyAction("remove_test_owner")}>
                <ShieldCheck size={16} />
                撤销测试管理权限
              </Button>
            ) : (
            <Button
              disabled={
                busy ||
                !desktop ||
                !status?.launcher.installed ||
                !!status.deviceOwner.component
              }
              onClick={() => void runPolicyAction("attempt_device_owner")}
            >
              <ShieldCheck size={16} />
              单独尝试配置
            </Button>
            )}
          </div>
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <Download size={18} />
            <b>获取 Android 应用</b>
          </div>
          <Button disabled={busy || !desktop} onClick={loadReleases}>
            <RefreshCw size={16} />
            检查更新
          </Button>
        </div>
        <div className="maintenance-body">
          <p className="maintenance-note">
            从 LoopWall-Player 的 GitHub Releases
            获取发布文件，下载时核对发布摘要。
          </p>
          <p className="maintenance-note">
            现场升级请选择长期签名的 Release 包。历史测试包可能使用临时证书。未公开发布的构建请从 Actions 下载后选择本地 APK。
          </p>
          <label className="maintenance-checkbox">
            <input
              type="checkbox"
              checked={includePrerelease}
              disabled={busy}
              onChange={(event) => {
                setIncludePrerelease(event.target.checked);
                setCatalogLoaded(false);
              }}
            />
            包含预发布版本
          </label>
          <div className="maintenance-filters">
            <FieldRow label="应用">
              <select
                aria-label="获取应用"
                disabled={busy}
                value={product}
                onChange={(event) => {
                  selectProduct(event.target.value as AndroidAppKind);
                }}
              >
                {Object.entries(androidAppLabels).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </FieldRow>
            <FieldRow label="CPU 架构">
              <select
                aria-label="CPU 架构"
                disabled={busy}
                value={abi}
                onChange={(event) => setAbi(event.target.value)}
              >
                <option value="all">全部架构</option>
                {status && <option value="device">匹配当前设备</option>}
                {availableAbis.map((entry) => (
                  <option value={entry} key={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </FieldRow>
          </div>
          <FieldRow label="发布版本">
            <select
              aria-label="发布版本"
              value={release ? String(release.id) : ""}
              disabled={busy || !visibleReleases.length}
              onChange={(event) => {
                setReleaseId(event.target.value);
                setAbi("all");
              }}
            >
              {!visibleReleases.length && (
                <option value="">尚未获取发布列表</option>
              )}
              {visibleReleases.map((entry) => (
                <option key={entry.id} value={String(entry.id)}>
                  {entry.tag}
                  {entry.prerelease ? " · 预发布" : ""} · {entry.name}
                </option>
              ))}
            </select>
          </FieldRow>
          {release && (
            <p className="maintenance-note">
              发布于{" "}
              {release.publishedAt.replace("T", " ").replace(/Z$/, " UTC")} ·{" "}
              {release.tag}
            </p>
          )}
          <div className="maintenance-downloads">
            {assets.map((asset) => {
              const blocked = assetDownloadBlock(asset);
              return (
                <div className="maintenance-download" key={asset.id}>
                  <div>
                    <strong>{asset.name}</strong>
                    <p>
                      {asset.abi} · {formatBytes(asset.size)} ·{" "}
                      {asset.buildType === "debug" ? "调试构建" : "Release 构建"}
                    </p>
                    {legacyAsset(asset) && (
                      <p className="maintenance-warning">历史或调试包，不建议用于现场升级。请核对签名后再安装。</p>
                    )}
                    {blocked && (
                      <p className="maintenance-warning">{blocked}</p>
                    )}
                    {status && !assetMatchesDevice(asset, status.abis) && (
                      <p className="maintenance-warning">
                        与当前设备架构不匹配，请选择适用版本。
                      </p>
                    )}
                  </div>
                  <Button
                    disabled={busy || !desktop || !!blocked}
                    onClick={() => download(release!, asset)}
                  >
                    <Download size={16} />
                    下载
                  </Button>
                </div>
              );
            })}
          </div>
          {!assets.length && (
            <div className="maintenance-empty">
              {!catalogLoaded
                ? "点击“检查更新”读取可用版本。网络不可用时，可在右侧选择已下载的本地 APK。"
                : !visibleReleases.length
                  ? "暂无可用 Android 发布版本，可选择本地 APK。"
                  : "当前版本下没有符合应用与架构条件的 APK，请更换筛选条件。"}
            </div>
          )}
          {downloaded && (
            <div className="maintenance-success" role="status">
              <CheckCircle2 size={18} />
              <div>
                <strong>下载及摘要校验完成</strong>
                <code>{downloaded.path}</code>
                <small>SHA-256：{downloaded.sha256}</small>
              </div>
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <Upload size={18} />
            <b>安装与更新</b>
          </div>
          <FileArchive size={17} />
        </div>
        <div className="maintenance-body">
          <p className="maintenance-note">
            请核对 PAIRING.txt 中的签名证书。下方为现场证书 SHA-256，与每个 APK 的文件摘要不同。
            <code className="maintenance-certificate">{releaseCertificate}</code>
          </p>
          <FieldRow label="本地 APK 对应应用">
            <select
              aria-label="本地 APK 对应应用"
              disabled={busy}
              value={product}
              onChange={(event) => {
                selectProduct(event.target.value as AndroidAppKind);
              }}
            >
              {Object.entries(androidAppLabels).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </FieldRow>
          <Button
            disabled={busy || !desktop}
            onClick={() =>
              void perform("选择并检查本地 APK", async () => {
                const paths = await chooseFiles(
                  [{ name: "Android 安装包", extensions: ["apk"] }],
                  false,
                );
                if (paths[0]) {
                  setDownloaded(null);
                  await inspect(paths[0], product);
                }
              })
            }
          >
            <FolderOpen size={17} />
            选择本地 APK
          </Button>
          {apk ? (
            <div className="maintenance-inspection">
              <h3>
                {androidAppLabels[apk.appKind]} {apk.versionName}
              </h3>
              <dl>
                <dt>包名</dt>
                <dd>{apk.packageName}</dd>
                <dt>版本号</dt>
                <dd>{apk.versionCode}</dd>
                <dt>安装模式</dt>
                <dd>{apk.testOnly ? "测试包（testOnly）" : "普通安装"}</dd>
                <dt>系统要求</dt>
                <dd>Android API ≥ {apk.minSdk}</dd>
                <dt>CPU 架构</dt>
                <dd>{apk.abis.join(" / ") || "不限制原生架构"}</dd>
                <dt>文件大小</dt>
                <dd>{formatBytes(apk.size)}</dd>
                <dt>本地文件</dt>
                <dd>{apk.path}</dd>
                <dt>SHA-256</dt>
                <dd>{apk.sha256}</dd>
              </dl>
              {apk.warnings.map((warning, index) => (
                <p key={index} className="maintenance-warning">
                  <AlertTriangle size={15} />
                  {warning}
                </p>
              ))}
            </div>
          ) : (
            <div className="maintenance-empty">
              下载或选择 APK 后，显示包名、版本、Android 要求和 CPU
              架构。检查通过后可安装。
            </div>
          )}
          {apk?.appKind === "launcher" && (
            <label className="maintenance-checkbox maintenance-provision">
              <input
                type="checkbox"
                disabled={busy}
                checked={attemptOwner}
                onChange={(event) => setAttemptOwner(event.target.checked)}
              />
              <span>
                Launcher 安装成功后，自动尝试配置 Device Owner
                <small>
                  {attemptOwner ? ownerWarning(apk.testOnly) : "默认只安装应用。普通桌面可单独设置。"}
                </small>
              </span>
            </label>
          )}
          {installBlock && (
            <p className="maintenance-note" role="status">
              {installBlock}
            </p>
          )}
          <Button
            kind="primary"
            disabled={busy || !desktop || !!installBlock}
            onClick={() => void install()}
          >
            <Upload size={17} />
            安装 / 更新到广告机
          </Button>
          <p className="maintenance-note">
            安装更新由 Android
            校验签名。更新可能重新启动应用，请在合适的维护时间执行。
          </p>
        </div>
      </section>
      {(result || ownerResult) && (
        <section className="panel maintenance-wide" aria-live="polite">
          <div className="panel-heading">
            <div>
              {result?.installed || ownerResult?.success ? (
                <CheckCircle2 size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
              <b>最近执行结果</b>
            </div>
          </div>
          <div className="maintenance-body">
            {result && (
              <>
                <h3>
                  {result.installed
                    ? `${androidAppLabels[result.appKind]}已安装：${result.versionName} (${result.versionCode})`
                    : "应用未完成安装"}
                </h3>
                {result.deviceOwnerAttempted && (
                  <p
                    className={
                      result.deviceOwnerSuccess ? "" : "maintenance-warning"
                    }
                  >
                    Device Owner：{result.deviceOwnerMessage}
                  </p>
                )}
                <details>
                  <summary>安装日志</summary>
                  <pre className="maintenance-log">{result.log.join("\n")}</pre>
                </details>
              </>
            )}
            {ownerResult && (
              <>
                <h3>
                  {actionTitle}{ownerResult.success ? "" : " · 暂未完成"}
                </h3>
                <p>{ownerResult.message}</p>
                <details>
                  <summary>操作日志</summary>
                  <pre className="maintenance-log">
                    {ownerResult.log.join("\n")}
                  </pre>
                </details>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
