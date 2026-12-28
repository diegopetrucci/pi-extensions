// Generated copy of shared/window-result/window-result.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
function closeWindow(window: { close(): void }): void {
  try {
    window.close();
  } catch {
    // The native process can already have exited.
  }
}

/** One native window per command. Shutdown also retires work awaiting an async open. */
export function createWindowLifecycle<T extends { close(): void }>(dispose?: () => void) {
  let active: T | undefined;
  let opening = false;
  let generation = 0;
  return {
    get busy() {
      return opening || active !== undefined;
    },
    get active() {
      return active;
    },
    begin() {
      opening = true;
      return ++generation;
    },
    finishOpening(attempt: number) {
      if (attempt === generation) opening = false;
    },
    isCurrent(attempt: number) {
      return attempt === generation;
    },
    attach(attempt: number, window: T) {
      if (attempt !== generation) {
        closeWindow(window);
        return false;
      }
      active = window;
      return true;
    },
    // Normal settlement must leave the result deliverable until superseded.
    release(window: T) {
      if (active !== window) return false;
      active = undefined;
      return true;
    },
    close() {
      generation++;
      opening = false;
      const window = active;
      active = undefined;
      try {
        dispose?.();
      } finally {
        if (window) closeWindow(window);
      }
    },
  };
}

/** Allow a final message briefly after native close. Only the first outcome owns cleanup. */
export function createWindowResult<T>(
  window: { close(): void },
  resolve: (value: T | null) => void,
  reject: (error: Error) => void,
  cleanup: () => void,
) {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function finish(value: T | null, error?: Error) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (error) closeWindow(window);
    cleanup();
    if (error) reject(error);
    else resolve(value);
    if (value !== null) closeWindow(window);
  }
  return {
    settle: (value: T) => finish(value),
    onClosed: () => {
      if (!settled && timer === undefined) timer = setTimeout(() => finish(null), 250);
    },
    onError: (error: Error) => finish(null, error),
  };
}
