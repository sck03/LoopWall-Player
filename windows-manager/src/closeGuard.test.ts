import { describe, expect, it, vi } from "vitest";
import { createCloseGuard } from "./closeGuard";

describe("native window close guard", () => {
  it("allows Tauri to destroy a clean window without asking or recursively requesting close", async () => {
    const confirm = vi.fn(async () => false);
    const event = { preventDefault: vi.fn() };
    await createCloseGuard({ current: false }, confirm, vi.fn())(event);
    expect(confirm).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("keeps jobs and active dialogs intact even when the project has been saved", async () => {
    const confirm = vi.fn(async () => true);
    const event = { preventDefault: vi.fn() };
    let busy = true;
    const guard = createCloseGuard({ current: false }, confirm, vi.fn(), () => busy);
    await guard(event);
    busy = false;
    await guard(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("cancels a dirty close and keeps unsaved state", async () => {
    const dirty = { current: true };
    const event = { preventDefault: vi.fn() };
    await createCloseGuard(dirty, async () => false, vi.fn())(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(dirty.current).toBe(true);
  });

  it("discards dirty state and lets Tauri's original request destroy the window", async () => {
    const dirty = { current: true };
    const event = { preventDefault: vi.fn() };
    await createCloseGuard(dirty, async () => true, vi.fn())(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(dirty.current).toBe(false);
  });

  it("prevents overlapping close requests from opening duplicate confirmations", async () => {
    let resolve!: (value: boolean) => void;
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((done) => {
          resolve = done;
        }),
    );
    const guard = createCloseGuard({ current: true }, confirm, vi.fn());
    const first = { preventDefault: vi.fn() };
    const repeated = { preventDefault: vi.fn() };
    const pending = guard(first);
    await guard(repeated);
    expect(repeated.preventDefault).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
    resolve(true);
    await pending;
    expect(first.preventDefault).not.toHaveBeenCalled();
  });

  it("keeps the window and unsaved work when confirmation fails", async () => {
    const dirty = { current: true };
    const event = { preventDefault: vi.fn() };
    const error = new Error("confirmation failed");
    const report = vi.fn();
    await createCloseGuard(
      dirty,
      async () => {
        throw error;
      },
      report,
    )(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(dirty.current).toBe(true);
    expect(report).toHaveBeenCalledWith(error);
  });
});
