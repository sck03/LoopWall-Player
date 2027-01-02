import { CheckCircle2, Download, RefreshCw } from "lucide-react";
import {
  androidAppLabels,
  type AndroidAppKind,
  assetDownloadBlock,
  assetMatchesDevice,
  legacyAsset,
} from "../../appMaintenance";
import { Button, FieldRow } from "../../components/ui";
import type { Maintenance } from "./useMaintenance";
import { formatBytes } from "../../types";
export function ReleaseCatalog({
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
}: Maintenance["ReleaseCatalog"]) {
  return (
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
          从 LoopWall-Player 的 GitHub Releases 获取发布文件，下载时核对发布摘要。
        </p>
        <p className="maintenance-note">
          现场升级请选择长期签名的 Release 包。历史测试包可能使用临时证书。未公开发布的构建请从 Actions
          下载后选择本地 APK。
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
            {!visibleReleases.length && <option value="">尚未获取发布列表</option>}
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
            发布于 {release.publishedAt.replace("T", " ").replace(/Z$/, " UTC")} · {release.tag}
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
                    <p className="maintenance-warning">
                      历史或调试包，不建议用于现场升级。请核对签名后再安装。
                    </p>
                  )}
                  {blocked && <p className="maintenance-warning">{blocked}</p>}
                  {status && !assetMatchesDevice(asset, status.abis) && (
                    <p className="maintenance-warning">与当前设备架构不匹配，请选择适用版本。</p>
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
  );
}
