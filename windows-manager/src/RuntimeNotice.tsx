import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { call, desktop } from "./api";
import licenseText from "./legal/webview2-fixed.txt?raw";
import {
  RUNTIME_LICENSE_VERSION,
  readRuntimeConsent,
  recordRuntimeConsent,
} from "./runtimeConsent";
import "./RuntimeNotice.css";

const privacyUrl = "https://privacy.microsoft.com/privacystatement";
const smartScreenUrl =
  "https://learn.microsoft.com/deployedge/microsoft-edge-security-smartscreen";

function alreadyAccepted() {
  try {
    return !!readRuntimeConsent(window.localStorage);
  } catch {
    return false;
  }
}

export function RuntimeNotice({
  review = false,
  onContinue,
}: {
  review?: boolean;
  onContinue: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const container = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    return () => previous?.focus();
  }, []);

  async function openLink(url: string) {
    setError("");
    try {
      await call("open_external", { url });
    } catch (e) {
      setError(`无法打开链接：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function accept() {
    if (!checked) return;
    try {
      recordRuntimeConsent(window.localStorage);
      onContinue();
    } catch {
      setError("无法保存许可确认。请检查当前应用数据目录是否可写后重试。");
    }
  }

  async function decline() {
    try {
      if (desktop) await getCurrentWindow().close();
      else setError("已拒绝许可，编辑器保持关闭。可以关闭此预览窗口。");
    } catch (e) {
      setError(`无法关闭窗口：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div className="runtime-notice-backdrop">
      <section
        className="runtime-notice"
        role="dialog"
        aria-modal="true"
        aria-labelledby="runtime-notice-heading"
        aria-describedby="runtime-notice-description"
        data-license-version={RUNTIME_LICENSE_VERSION}
        ref={container}
        onKeyDown={(event) => {
          if (event.key === "Escape" && review) onContinue();
          if (event.key !== "Tab") return;
          const elements = container.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), [tabindex='0']",
          );
          if (!elements?.length) return;
          const first = elements[0];
          const last = elements[elements.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header>
          <div className="runtime-notice-mark"><ShieldCheck size={25} aria-hidden="true" /></div>
          <div>
            <span className="runtime-eyebrow">LoopWall Manager · Microsoft WebView2</span>
            <h1 id="runtime-notice-heading" ref={heading} tabIndex={-1}>
              运行组件许可与隐私说明
            </h1>
          </div>
        </header>
        <p id="runtime-notice-description" className="runtime-description">
          本程序使用 Microsoft WebView2，用于网页、视频和图片预览。
          完整版随附固定版运行时；精简版使用本机已有运行时，并适用其安装许可。
          {review ? "以下为当前运行组件的许可与隐私说明。" : "首次使用前，请阅读下列许可条款并明确同意后继续。"}
        </p>
        <div className="runtime-privacy">
          <strong>Microsoft Defender SmartScreen 通知</strong>
          <p>
            WebView2 默认包含 Microsoft Defender SmartScreen，可能按照微软隐私声明向微软发送信息。
            请阅读隐私声明及 SmartScreen 官方说明，了解其信息处理方式。
          </p>
          <div className="runtime-links">
            <button onClick={() => void openLink(privacyUrl)}>
              微软隐私声明 <ExternalLink size={13} />
            </button>
            <button onClick={() => void openLink(smartScreenUrl)}>
              SmartScreen 官方说明 <ExternalLink size={13} />
            </button>
          </div>
        </div>
        <div className="runtime-license-label">
          <strong>随附 Microsoft Edge WebView2 Runtime（Fixed Version）完整许可条款</strong>
          <span>微软英文原文</span>
        </div>
        <pre className="runtime-license-text" tabIndex={0} aria-label="WebView2 完整许可条款">
          {licenseText}
        </pre>
        <p className="runtime-version">条款版本：{RUNTIME_LICENSE_VERSION}</p>
        {!review && (
          <label className="runtime-consent-check">
            <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
            <span>我已阅读并同意上述 WebView2 许可条款，并已知悉 SmartScreen 隐私通知。</span>
          </label>
        )}
        {error && <p className="runtime-error" role="alert">{error}</p>}
        <footer>
          <span>{review ? "许可确认保存在应用数据目录的 webview 文件夹中。" : "未同意前，编辑器不会启动。"}</span>
          <div>
            {review ? (
              <button className="btn primary" onClick={onContinue}>返回编辑器</button>
            ) : (
              <>
                <button className="btn" onClick={() => void decline()}>拒绝并退出</button>
                <button className="btn primary" disabled={!checked} onClick={accept}>同意并继续</button>
              </>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}

export default function RuntimeGate({ children }: { children: ReactNode }) {
  const [accepted, setAccepted] = useState(alreadyAccepted);
  const [review, setReview] = useState(false);
  useEffect(() => {
    const show = () => setReview(true);
    window.addEventListener("garlic:runtime-notice", show);
    return () => window.removeEventListener("garlic:runtime-notice", show);
  }, []);
  return (
    <>
      {accepted && <div inert={review || undefined} aria-hidden={review || undefined}>{children}</div>}
      {(!accepted || review) && (
        <RuntimeNotice
          review={accepted}
          onContinue={() => {
            setAccepted(true);
            setReview(false);
          }}
        />
      )}
    </>
  );
}
