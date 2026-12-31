import { useEffect, useRef, useState } from "react";
import { requestLibrary } from "../../api";
import { previewDelay, type PreviewFrame } from "../../playerPreview";

type Options = {
  visible: boolean;
  address: string;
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

export function usePlayerPreview({visible,address,currentIndex,supported,operationBusy,mutation}: Options) {
  const [documentVisible, setDocumentVisible] = useState(() => !document.hidden);
  const [paused, setPaused] = useState(false);
  const [storedFrame, setFrame] = useState<(PreviewFrame & {session:string})>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now);
  const refreshRequest = useRef<(() => void) | undefined>(undefined);
  const active = visible && documentVisible;
  const session = `${address}\n${currentIndex}`;
  const frame = active && supported && storedFrame?.session === session ? storedFrame : undefined;

  useEffect(() => {
    const change = () => setDocumentVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);

  useEffect(() => {
    setFrame(undefined);
    setError("");
  }, [address,currentIndex,visible,documentVisible,supported]);

  useEffect(() => {
    if (!visible || !documentVisible || !frame) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible,documentVisible,!!frame]);

  useEffect(() => {
    setLoading(false);
    if (!visible || !documentVisible || !supported || operationBusy) return;
    let disposed = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function capture(manual = false) {
      clearTimeout(timer);
      if (disposed || (!manual && paused)) return;
      // IPC cannot be cancelled. A replacement session waits for its outstanding
      // request, then ignores that old response rather than overlapping captures.
      if (captureInFlight) {
        timer = setTimeout(() => void capture(manual), 250);
        return;
      }
      captureInFlight = true;
      setLoading(true);
      try {
        const reply = await requestLibrary(address, {op:"preview"});
        if (disposed) return;
        if (!reply.preview) throw new Error("播放器未返回画面，请更新播放器后重试");
        // Keep the last usable frame if the browser cannot decode a new reply.
        // Header and size validation in the native transport does not decode JPEG.
        await verifyFrameImage(reply.preview.dataUrl);
        if (disposed) return;
        const receivedAt = Date.now();
        setFrame({...reply.preview,receivedAt,session});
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
          if (!paused) timer = setTimeout(() => void capture(), previewDelay(failures));
        }
      }
    }
    const refresh = () => void capture(true);
    refreshRequest.current = refresh;
    if (!paused) void capture();
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (refreshRequest.current === refresh) refreshRequest.current = undefined;
    };
  }, [visible,documentVisible,supported,operationBusy,address,currentIndex,paused,mutation]);

  return {frame,error,loading,now,paused,setPaused,
    active,
    refresh:() => refreshRequest.current?.()};
}
