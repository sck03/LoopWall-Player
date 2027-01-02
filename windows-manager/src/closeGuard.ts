type CloseEvent = { preventDefault: () => void };
type DirtyState = { current: boolean };

/** Tauri awaits this handler, then destroys the window unless it was prevented. */
export function createCloseGuard(
  dirty: DirtyState,
  confirmDiscard: () => Promise<boolean>,
  reportError: (error: unknown) => void,
  blocked: () => boolean = () => false,
) {
  let confirming = false;
  return async (event: CloseEvent) => {
    if (confirming || blocked()) {
      event.preventDefault();
      return;
    }
    if (!dirty.current) return;
    confirming = true;
    try {
      if (await confirmDiscard()) {
        // Also release the beforeunload safeguard before Tauri destroys the window.
        dirty.current = false;
      } else {
        event.preventDefault();
      }
    } catch (error) {
      event.preventDefault();
      reportError(error);
    } finally {
      confirming = false;
    }
  };
}
