// Generated copy of shared/window-result/window-result.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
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
    if (error) close();
    cleanup();
    if (error) reject(error);
    else resolve(value);
    if (value !== null) close();
  }
  function close() {
    try {
      window.close();
    } catch {
      /* The native process can already have exited. */
    }
  }
  return {
    settle: (value: T) => finish(value),
    onClosed: () => {
      if (!settled && timer === undefined) timer = setTimeout(() => finish(null), 250);
    },
    onError: (error: Error) => finish(null, error),
  };
}
