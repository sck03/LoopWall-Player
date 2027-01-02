import { useEffect, useMemo, useRef, useState } from "react";
import { durationMs, nextPass, remainingMs } from "../timing";
import { AlertTriangle, Layers3, LoaderCircle } from "lucide-react";
import { call } from "../api";
import { scheduleActive } from "../project";
import type { Asset, Region } from "../types";

export function PreviewMedia({
  asset,
  playing = true,
  fit = "meet",
  onEnded,
  loop = false,
}: {
  asset?: Asset;
  playing?: boolean;
  fit?: string;
  loop?: boolean;
  onEnded?: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let current = true;
    setUrl("");
    setError("");
    if (!asset) return;
    if (!asset.source) {
      setError("此素材仅有设备路径。关联本机源文件后可预览。");
      return;
    }
    if (/^https?:\/\//i.test(asset.source)) {
      setUrl(asset.source);
      return;
    }
    call<string>("preview_url", {
      path: asset.source,
      entry: asset.isDirectory ? asset.entry : undefined,
    })
      .then((u) => {
        if (current) setUrl(u);
      })
      .catch((e) => {
        if (current) setError(String(e.message || e));
      });
    return () => {
      current = false;
    };
  }, [asset?.source, asset?.entry, asset?.isDirectory]);
  useEffect(() => {
    if (video.current) {
      if (playing) video.current.play().catch(() => {});
      else video.current.pause();
    }
  }, [playing, url]);
  if (!asset)
    return (
      <div className="preview-placeholder">
        <Layers3 size={28} />
        <span>空分区</span>
      </div>
    );
  if (error)
    return (
      <div className="preview-placeholder error">
        <AlertTriangle size={24} />
        <span>{error}</span>
      </div>
    );
  if (!url)
    return (
      <div className="preview-placeholder">
        <LoaderCircle className="spin" size={24} />
        <span>正在加载资源…</span>
      </div>
    );
  const objectFit = fit === "slice" ? "cover" : fit === "fill" ? "fill" : "contain";
  return asset.kind === "image" ? (
    <img
      src={url}
      alt={asset.name}
      style={{ objectFit }}
      onError={() => setError("图片无法解码，请检查素材格式")}
    />
  ) : asset.kind === "video" ? (
    <video
      ref={video}
      src={url}
      controls
      loop={loop}
      autoPlay={playing}
      playsInline
      onEnded={onEnded}
      style={{ objectFit }}
      onError={() => setError("视频无法播放。请检查源文件及 WebView2 的编码支持。")}
    />
  ) : (
    <iframe
      title={asset.name}
      src={url}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      referrerPolicy="no-referrer"
    />
  );
}

export function SimulatedRegion({
  region,
  assets,
  playing,
}: {
  region: Region;
  assets: ReadonlyMap<string, Asset>;
  playing: boolean;
}) {
  const [{ index, pass }, advance] = useState({ index: 0, pass: 0 });
  const [now, setNow] = useState(() => new Date());
  const timed = useMemo(() => region.items.some((i) => i.schedule), [region.items]);
  useEffect(() => {
    if (!playing || !timed) return;
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [playing, timed]);
  const minute = Math.floor(now.getTime() / 60000);
  const scheduled = useMemo(() => {
    const date = new Date(minute * 60000);
    let best: Region["items"][number] | undefined;
    for (const item of region.items) {
      if (
        item.schedule &&
        scheduleActive(item.schedule, date) &&
        (!best || item.schedule.priority > best.schedule!.priority)
      )
        best = item;
    }
    return best;
  }, [region.items, minute]);
  const pool = useMemo(
    () => (scheduled ? [scheduled] : region.items.filter((i) => !i.schedule)),
    [scheduled, region.items],
  );
  const finished =
    region.repeat !== "indefinite" && !scheduled && index >= pool.length * (Number(region.repeat) || 1);
  const item = finished ? undefined : pool[index % Math.max(1, pool.length)];
  useEffect(() => {
    advance({ index: 0, pass: 0 });
  }, [pool]);
  const remaining = useRef({ key: "", ms: 0 });
  const key = `${item?.id}-${index}-${pass}-${item?.duration}`;
  useEffect(() => {
    const duration = item && durationMs(item.duration);
    if (!item || !duration || !playing) return;
    const delay = remaining.current.key === key ? remaining.current.ms : duration;
    const start = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const left = remainingMs(delay, start, performance.now());
      if (left <= 0) advance(nextPass(item, index, pass));
      else timer = setTimeout(schedule, Math.min(2147483647, Math.ceil(left)));
    };
    timer = setTimeout(schedule, Math.min(2147483647, Math.ceil(delay)));
    return () => {
      clearTimeout(timer);
      remaining.current = { key, ms: remainingMs(delay, start, performance.now()) };
    };
  }, [playing, item, index, pass, key]);
  return (
    <div
      className="sim-region"
      style={{
        left: region.x,
        top: region.y,
        width: region.width,
        height: region.height,
        zIndex: region.z,
      }}
    >
      <PreviewMedia
        key={key}
        asset={item && assets.get(item.assetId)}
        playing={playing}
        fit={region.fit}
        loop={item?.duration === "indefinite" || (!!item?.duration && item.duration !== "media")}
        onEnded={() => {
          if (item && playing && (item.duration === "media" || !item.duration))
            advance(nextPass(item, index, pass));
        }}
      />
    </div>
  );
}
