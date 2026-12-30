import { describe, expect, it } from "vitest";
import licenseText from "./legal/webview2-fixed.txt?raw";
import {
  RUNTIME_CONSENT_KEY,
  RUNTIME_LICENSE_VERSION,
  readRuntimeConsent,
  recordRuntimeConsent,
} from "./runtimeConsent";

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial) data.set(RUNTIME_CONSENT_KEY, initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe("Fixed WebView2 runtime consent", () => {
  it("requires confirmation when consent is absent, malformed, or refers to older terms", () => {
    expect(readRuntimeConsent(memoryStorage())).toBeNull();
    expect(readRuntimeConsent(memoryStorage("{broken"))).toBeNull();
    expect(readRuntimeConsent(memoryStorage(JSON.stringify({ version: "old", acceptedAt: "2026-12-30T00:00:00.000Z" })))).toBeNull();
    expect(readRuntimeConsent(memoryStorage(JSON.stringify({ version: RUNTIME_LICENSE_VERSION, acceptedAt: "invalid" })))).toBeNull();
  });

  it("persists the exact current terms and confirmation time", () => {
    const storage = memoryStorage();
    const timestamp = new Date("2026-12-30T10:20:00.000Z");
    recordRuntimeConsent(storage, timestamp);
    expect(readRuntimeConsent(storage)).toEqual({ version: RUNTIME_LICENSE_VERSION, acceptedAt: timestamp.toISOString() });
  });

  it("does not claim success when local persistence is unavailable", () => {
    expect(readRuntimeConsent({ getItem() { throw new Error("storage denied"); } })).toBeNull();
    expect(() => recordRuntimeConsent({ setItem() { throw new Error("storage denied"); } })).toThrow("storage denied");
  });

  it("uses the full displayed license text as the consent version", async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(licenseText));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    expect(RUNTIME_LICENSE_VERSION).toBe("sha256:" + hash);
    expect(licenseText).toContain("MICROSOFT EDGE WEBVIEW2 RUNTIME (FIXED VERSION)");
    expect(licenseText).toContain("SmartScreen");
    expect(licenseText.length).toBeGreaterThan(16000);
    expect(licenseText).not.toContain("\uFFFD");
  });
});
