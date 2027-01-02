import { AlertTriangle, Upload, FileArchive, FolderOpen } from "lucide-react";
import {
  releaseCertificate,
  androidAppLabels,
  type AndroidAppKind,
  ownerWarning,
} from "../../appMaintenance";
import { Button, FieldRow } from "../../components/ui";
import type { Maintenance } from "./useMaintenance";
import { formatBytes } from "../../types";
export function ApkInstall({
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
}: Maintenance["ApkInstall"]) {
  return (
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
        <Button disabled={busy || !desktop} onClick={chooseApk}>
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
            下载或选择 APK 后，显示包名、版本、Android 要求和 CPU 架构。检查通过后可安装。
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
          安装更新由 Android 校验签名。更新可能重新启动应用，请在合适的维护时间执行。
        </p>
      </div>
    </section>
  );
}
