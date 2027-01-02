import { useEffect, useRef, useState } from "react";
import { Maximize2, MonitorPlay, Pause, Play, RefreshCw, X } from "lucide-react";
import { displayTime } from "../../programs";
import { previewAge, previewSource, previewStale, previewState, videoTime } from "../../playerPreview";
import { Button } from "../ui";
import { usePlayerPreview } from "./usePlayerPreview";
import "./PlayerPreview.css";

type Props = Parameters<typeof usePlayerPreview>[0];

export function PlayerPreview(props: Props) {
  const preview = usePlayerPreview(props);
  const { frame, error, loading, now, paused, setPaused, refresh, active } = preview;
  const [enlarged, setEnlarged] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const stale = !!frame && previewStale(frame, now);

  useEffect(() => {
    if (!active || !frame) setEnlarged(false);
  }, [active, !!frame]);

  useEffect(() => {
    const element = dialog.current;
    if (!element || !enlarged) return;
    element.showModal();
    return () => {
      element.close();
      opener.current?.focus();
    };
  }, [enlarged]);

  if (!props.visible) return null;
  const status = !active
    ? "已离开预览页面"
    : props.operationBusy
      ? "正在操作设备，预览暂缓刷新"
      : error
        ? "更新失败"
        : preview.manualOnly
          ? stale
            ? "手动画面已过期"
            : "手动刷新"
          : paused
            ? `已暂停自动刷新${stale ? " · 画面已过期" : ""}`
            : stale
              ? "画面已过期"
              : frame
                ? "定时截图"
                : loading
                  ? "正在获取画面"
                  : "等待获取画面";
  const age = frame ? Math.floor(previewAge(frame, now) / 1000) : 0;
  const image = frame && (
    <img src={frame.dataUrl} alt="播放器最近一次获取的画面" width={frame.width} height={frame.height} />
  );
  const source = frame && previewSource(frame.source);
  const sourceDetails = source && (
    <div className="pl-preview-source">
      <strong>{source.label}</strong>
      {source.warning && (
        <span className="pl-preview-warning">
          {source.warning}
          {frame?.screenError && <> {frame.screenError}</>}
        </span>
      )}
    </div>
  );

  return (
    <section className="panel pl-box pl-preview" aria-label="播放器画面">
      <div className="pl-head">
        <div>
          <h2>
            <MonitorPlay size={19} />
            播放器画面
          </h2>
          <small>截图用于核对画面，声音需现场确认。</small>
        </div>
        {props.supported && (
          <div className="pl-actions">
            <Button onClick={refresh} disabled={loading || props.operationBusy || !active}>
              <RefreshCw size={15} className={loading ? "pl-preview-spin" : ""} />
              刷新画面
            </Button>
            <select
              aria-label="预览刷新间隔"
              value={preview.interval}
              onChange={(e) => {
                preview.setIntervalMs(Number(e.target.value));
                setPaused(false);
              }}
            >
              <option value="0">仅手动</option>
              {[5, 10, 30].map((n) => (
                <option key={n} value={n * 1000}>
                  每 {n} 秒
                </option>
              ))}
            </select>
            <select
              aria-label="画面质量"
              value={preview.quality}
              onChange={(e) => preview.setQuality(e.target.value)}
            >
              <option value="auto">屏幕优先</option>
              <option value="application">应用画面</option>
              <option value="thumbnail">应用缩略图</option>
            </select>
            {!preview.manualOnly && (
              <button
                className="btn"
                aria-pressed={paused}
                disabled={!active}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <Play size={15} /> : <Pause size={15} />}{" "}
                {paused ? "恢复自动刷新" : "暂停自动刷新"}
              </button>
            )}
            <Button
              disabled={!frame}
              onClick={() => {
                opener.current = document.activeElement as HTMLElement;
                setEnlarged(true);
              }}
            >
              <Maximize2 size={15} />
              放大预览
            </Button>
          </div>
        )}
      </div>
      {!props.supported ? (
        <div className="pl-preview-empty" role="status">
          <MonitorPlay size={28} />
          <strong>这台播放器暂不支持画面预览</strong>
          <span>请使用同签名新版 LoopWall Player 升级，保留现有节目和授权，再刷新节目库。</span>
        </div>
      ) : (
        <>
          <div className={`pl-preview-stage${stale || error ? " pl-preview-stale" : ""}`}>
            {image || (
              <div className="pl-preview-empty">
                <MonitorPlay size={30} />
                <span>{loading ? "正在获取播放器画面…" : "尚未取得画面，请刷新或检查播放器连接。"}</span>
              </div>
            )}
          </div>
          <div className="pl-preview-meta">
            <div role="status">
              <strong>{status}</strong>
              {frame && (
                <span>
                  {" "}
                  · {age} 秒前收到{stale || error ? "，以下为上次画面" : ""}
                </span>
              )}
            </div>
            {frame && (
              <span>
                {source?.timeLabel} {displayTime(frame.capturedAt)} · {frame.width} × {frame.height}
              </span>
            )}
          </div>
          {sourceDetails}
          {frame && (
            <div className="pl-preview-details">
              <span>播放器报告：{previewState(frame.state)}</span>
              {frame.playbackCapturedAt && (
                <span>设备进度采样 {displayTime(frame.playbackCapturedAt)}</span>
              )}
              {frame.video && (
                <span>
                  视频进度 {videoTime(frame.video.positionMs)} / {videoTime(frame.video.durationMs)} ·{" "}
                  {frame.video.playing ? "报告为播放状态" : "报告为暂停或缓冲"}
                </span>
              )}
              {frame.source !== "screen" && frame.missingLayers > 0 && (
                <span className="pl-preview-warning">
                  有 {frame.missingLayers} 个图层未取得，请在现场核对完整画面。
                </span>
              )}
            </div>
          )}
          {error && (
            <div className="pl-preview-error" role="alert">
              {error}。请检查设备网络和播放器状态，可点击“刷新画面”重试。
              {preview.automatic && "自动重试最长间隔 30 秒。"}
            </div>
          )}
        </>
      )}
      <dialog
        ref={dialog}
        className="pl-preview-dialog"
        aria-labelledby="player-preview-title"
        onCancel={() => setEnlarged(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setEnlarged(false);
        }}
      >
        <div className="pl-preview-dialog-content">
          <div className="pl-head">
            <h2 id="player-preview-title">播放器画面</h2>
            <button className="btn" autoFocus onClick={() => setEnlarged(false)}>
              <X size={16} />
              关闭预览
            </button>
          </div>
          <div className="pl-preview-full">{image}</div>
          {sourceDetails}
          <p>
            {status} · {age} 秒前收到。{source?.timeLabel} {frame ? displayTime(frame.capturedAt) : "—"}
          </p>
        </div>
      </dialog>
    </section>
  );
}
