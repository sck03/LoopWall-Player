import { useEffect, useRef, useState } from "react";
import { requestLibrary } from "../../api";
import { previewDelay, type PreviewFrame } from "../../playerPreview";
import type { DeviceConfig } from "../../types";

type Options = {
  visible: boolean;
  address: string;
  config?: DeviceConfig;
  currentIndex: string;
  supported: boolean;
  operationBusy: boolean;
  mutation: number;
};

// The connected panel can unmount during disconnect while native IPC is still
// running. Keep one capture slot across mounts as well as across effect restarts.
let captureInFlight = false;

async function verifyFrameImage(dataUrl: string) {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    throw new Error("播放器返回的画面无法显示，请刷新或升级播放器后重试");
  }
}

export function usePlayerPreview({
  visible,
  address,
  config,
  currentIndex,
  supported,
  operationBusy,
  mutation,
}: Options) {
  const [documentVisible, setDocumentVisible] = useState(() => !document.hidden);
  const [interval, setIntervalMs] = useState(5000);
  const [quality, setQuality] = useState("auto");
  const [paused, setPaused] = useState(false);
  const manualOnly = interval === 0;
  const automatic = !paused && !manualOnly;
  const [storedFrame, setFrame] = useState<PreviewFrame & { session: string }>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now);
  const refreshRequest = useRef<(() => void) | undefined>(undefined);
  const active = visible && documentVisible;
  // Depend on values rather than the project's object identity. Editing any device
  // setting starts a new session, so an outstanding reply cannot restore its frame.
  const configKey = config
    ? JSON.stringify([
        config.adbPath,
        config.address,
        config.root,
        config.smilPath,
        config.packageName,
        config.activity,
      ])
    : "";
  const session = JSON.stringify([address, currentIndex, configKey, quality]);
  const frame = active && supported && storedFrame?.session === session ? storedFrame : undefined;

  useEffect(() => {
    const change = () => setDocumentVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);

  useEffect(() => {
    setFrame(undefined);
    setError("");
  }, [session, visible, documentVisible, supported]);

  useEffect(() => {
    if (!visible || !documentVisible || !frame) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible, documentVisible, !!frame]);

  useEffect(() => {
    setLoading(false);
    if (!visible || !documentVisible || !supported || operationBusy) return;
    let disposed = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function capture(manual = false) {
      clearTimeout(timer);
      if (disposed || (!manual && !automatic)) return;
      // IPC cannot be cancelled. A replacement session waits for its outstanding
      // request, then ignores that old response rather than overlapping captures.
      if (captureInFlight) {
        timer = setTimeout(() => void capture(manual), 250);
        return;
      }
      captureInFlight = true;
      setLoading(true);
      try {
        const reply = await requestLibrary(address, {
          op: "preview",
          config: quality === "auto" ? config : undefined,
          thumbnail: quality === "thumbnail",
        });
        if (disposed) return;
        if (!reply.preview) throw new Error("播放器未返回画面，请更新播放器后重试");
        // Keep the last usable frame if the browser cannot decode a new reply.
        // Native header and size validation does not decode the JPEG or PNG image.
        await verifyFrameImage(reply.preview.dataUrl);
        if (disposed) return;
        const receivedAt = Date.now();
        setFrame({ ...reply.preview, receivedAt, session });
        setNow(receivedAt);
        setError("");
        failures = 0;
      } catch (e) {
        if (disposed) return;
        failures++;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        captureInFlight = false;
        if (!disposed) {
          setLoading(false);
          if (automatic) timer = setTimeout(() => void capture(), previewDelay(failures, interval));
        }
      }
    }
    const refresh = () => void capture(true);
    refreshRequest.current = refresh;
    if (automatic) void capture();
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (refreshRequest.current === refresh) refreshRequest.current = undefined;
    };
  }, [
    visible,
    documentVisible,
    supported,
    operationBusy,
    address,
    session,
    configKey,
    automatic,
    mutation,
    interval,
    quality,
  ]);

  return {
    frame,
    error,
    loading,
    now,
    paused,
    setPaused,
    interval,
    setIntervalMs,
    quality,
    setQuality,
    manualOnly,
    automatic,
    active,
    refresh: () => refreshRequest.current?.(),
  };
}
