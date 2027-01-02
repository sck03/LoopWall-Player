import { AlertTriangle, Monitor, CheckCircle2 } from "lucide-react";
import { androidAppLabels } from "../appMaintenance";
import { useMaintenance, type Props } from "../features/maintenance/useMaintenance";
import { DeviceStatus } from "../features/maintenance/DeviceStatus";
import { ReleaseCatalog } from "../features/maintenance/ReleaseCatalog";
import { ApkInstall } from "../features/maintenance/ApkInstall";
import "./AppMaintenance.css";

export function AppMaintenance(props: Props) {
  const model = useMaintenance(props);
  const { desktop, error, result, ownerResult, actionTitle } = model;
  if (!props.visible) return null;
  return (
    <div className="maintenance-grid">
      {!desktop && (
        <div className="maintenance-message maintenance-wide" role="status">
          <Monitor size={20} />
          <div>
            <strong>请使用 Windows 桌面程序操作设备</strong>
            <p>此页面可查看操作流程；下载、APK 检查与安装均通过桌面程序执行。</p>
          </div>
        </div>
      )}
      {error && (
        <div className="maintenance-message maintenance-error maintenance-wide" role="alert">
          <AlertTriangle size={20} />
          <div>
            <strong>操作未完成</strong>
            <p>{error}</p>
          </div>
        </div>
      )}
      <DeviceStatus {...model.DeviceStatus} />
      <ReleaseCatalog {...model.ReleaseCatalog} />
      <ApkInstall {...model.ApkInstall} />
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
                  <p className={result.deviceOwnerSuccess ? "" : "maintenance-warning"}>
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
                  {actionTitle}
                  {ownerResult.success ? "" : " · 暂未完成"}
                </h3>
                <p>{ownerResult.message}</p>
                <details>
                  <summary>操作日志</summary>
                  <pre className="maintenance-log">{ownerResult.log.join("\n")}</pre>
                </details>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
