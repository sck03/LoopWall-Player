import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Layers3, LoaderCircle } from "lucide-react";
import { call } from "../api";
import { scheduleActive } from "../project";
import type { Asset, Region } from "../types";

export function PreviewMedia({
  asset,
  playing = true,
  fit = "meet",
  onEnded,
}: {
  asset?: Asset;
  playing?: boolean;
  fit?: string;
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
  const objectFit =
    fit === "slice" ? "cover" : fit === "fill" ? "fill" : "contain";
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
      autoPlay={playing}
      playsInline
      onEnded={onEnded}
      style={{ objectFit }}
      onError={() =>
        setError("视频无法播放。请检查源文件及 WebView2 的编码支持。")
      }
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
  assets: Asset[];
  playing: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [videoPass, setVideoPass] = useState(0);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [playing]);
  const scheduled = region.items
    .filter((i) => i.schedule && scheduleActive(i.schedule, now))
    .sort((a, b) => (b.schedule?.priority || 0) - (a.schedule?.priority || 0));
  const pool = scheduled.length
    ? [scheduled[0]]
    : region.items.filter((i) => !i.schedule);
  const signature = pool.map((i) => i.id).join(",");
  const finished =
    region.repeat !== "indefinite" &&
    !scheduled.length &&
    index >= pool.length * (Number(region.repeat) || 1);
  const item = finished ? undefined : pool[index % Math.max(1, pool.length)];
  useEffect(() => {
    setIndex(0);
    setVideoPass(0);
  }, [signature]);
  useEffect(() => {
    if (
      !playing ||
      !item ||
      item.duration === "indefinite" ||
      item.repeat === "indefinite" ||
      item.duration === "media" ||
      !item.duration
    )
      return;
    const n = parseFloat(item.duration);
    if (!Number.isFinite(n) || n <= 0) return;
    const repeats = Number(item.repeat) || 1;
    const timer = setTimeout(
      () => setIndex((v) => v + 1),
      Math.min(n * repeats * 1000, 2147483647),
    );
    return () => clearTimeout(timer);
  }, [playing, index, item?.id, item?.duration, item?.repeat, signature]);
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
        key={`${item?.id || "empty"}-${index}-${videoPass}`}
        asset={assets.find((a) => a.id === item?.assetId)}
        playing={playing}
        fit={region.fit}
        onEnded={() => {
          if (item?.duration === "media" || !item?.duration) {
            if (
              item?.repeat === "indefinite" ||
              videoPass + 1 < (Number(item?.repeat) || 1)
            )
              setVideoPass((v) => v + 1);
            else {
              setVideoPass(0);
              setIndex((v) => v + 1);
            }
          }
        }}
      />
    </div>
  );
}
