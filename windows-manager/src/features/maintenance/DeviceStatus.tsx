import { Smartphone, RefreshCw, Monitor, ShieldCheck, Pause, Play, Home, Settings } from "lucide-react";
import { androidAppLabels } from "../../appMaintenance";
import { Button } from "../../components/ui";
import type { Maintenance } from "./useMaintenance";

export function DeviceStatus({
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
}: Maintenance["DeviceStatus"]) {
  return (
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
          <Button disabled={busy || !desktop} onClick={detect}>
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
                {kind === "player" ? <Monitor size={22} /> : <ShieldCheck size={22} />}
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
                  {kind === "player" ? "com.sagiadinos.garlic.player" : "com.sagiadinos.garlic.launcher"}
                </code>
              </div>
            </div>
          ))}
        </div>
        <details className="maintenance-group">
          <summary>默认桌面与播放控制</summary>
          <div className="maintenance-owner">
            <div>
              <strong>默认桌面 · 开机播放</strong>
              <p>{isHome ? "当前为 LoopWall Launcher" : "普通模式即可开机播放，无需设备所有者权限。"}</p>
              {status && <code>{status.homeActivity || "未能识别，请到 Android 系统设置确认"}</code>}
            </div>
            <Button
              disabled={
                busy ||
                !desktop ||
                !status?.launcher.installed ||
                !!status.deviceOwner.component ||
                !!isHome
              }
              onClick={() => void runPolicyAction("set_launcher_home")}
            >
              <Monitor size={16} />
              设为普通默认桌面
            </Button>
          </div>
          <div className="maintenance-owner maintenance-home">
            <div>
              <strong>播放与桌面维护</strong>
              <p>
                {controlBlock ||
                  "临时进入保留默认桌面。要恢复原厂开机桌面，请打开默认桌面设置，在设备上选择后重新检测。"}
              </p>
            </div>
            <div className="maintenance-actions">
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("pause")}>
                <Pause size={16} />
                暂停自动播放
              </Button>
              <Button
                disabled={controlsDisabled || !status?.player.installed}
                onClick={() => void runPolicyAction("resume")}
              >
                <Play size={16} />
                恢复播放
              </Button>
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("systemHome")}>
                <Home size={16} />
                临时进入系统桌面
              </Button>
              <Button disabled={controlsDisabled} onClick={() => void runPolicyAction("homeSettings")}>
                <Settings size={16} />
                打开默认桌面设置
              </Button>
            </div>
          </div>
        </details>
        <details className="maintenance-group advanced-controls">
          <summary>高级管理权限 · 设备所有者</summary>
          <div className="maintenance-owner">
            <div>
              <strong>Device Owner（设备所有者）</strong>
              <p>{status ? status.deviceOwner.message : "检测设备后显示当前管理状态。"}</p>
              {status?.deviceOwner.component && <code>{status.deviceOwner.component}</code>}
            </div>
            {status?.deviceOwner.isLauncher && status.launcher.testOnly ? (
              <Button
                disabled={busy || !desktop}
                onClick={() => void runPolicyAction("remove_test_owner")}
              >
                <ShieldCheck size={16} />
                撤销测试管理权限
              </Button>
            ) : (
              <Button
                disabled={
                  busy || !desktop || !status?.launcher.installed || !!status.deviceOwner.component
                }
                onClick={() => void runPolicyAction("attempt_device_owner")}
              >
                <ShieldCheck size={16} />
                单独尝试配置
              </Button>
            )}
          </div>
        </details>
      </div>
    </section>
  );
}
