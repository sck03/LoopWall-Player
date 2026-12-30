export const RUNTIME_CONSENT_KEY = "garlic-manager.webview2-fixed-license";
export const RUNTIME_LICENSE_VERSION =
  "sha256:fd11d813261fa500c8c6a504d07fb9598e6a858018f3f7b28662d19ddcc69930";

export type RuntimeConsent = { version: string; acceptedAt: string };

export function readRuntimeConsent(
  storage: Pick<Storage, "getItem">,
): RuntimeConsent | null {
  try {
    const value = JSON.parse(storage.getItem(RUNTIME_CONSENT_KEY) || "null");
    return value &&
      value.version === RUNTIME_LICENSE_VERSION &&
      typeof value.acceptedAt === "string" &&
      Number.isFinite(Date.parse(value.acceptedAt))
      ? value
      : null;
  } catch {
    return null;
  }
}

export function recordRuntimeConsent(
  storage: Pick<Storage, "setItem">,
  now = new Date(),
): RuntimeConsent {
  const consent = {
    version: RUNTIME_LICENSE_VERSION,
    acceptedAt: now.toISOString(),
  };
  storage.setItem(RUNTIME_CONSENT_KEY, JSON.stringify(consent));
  return consent;
}

export function requestRuntimeNotice() {
  window.dispatchEvent(new Event("garlic:runtime-notice"));
}
