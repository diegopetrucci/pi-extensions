// Generated copy of shared/subagent-runtime/subagent-runtime.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
type Child = { abort(): Promise<void> };

function abortChild(session: Child | undefined): void {
  // Never wait inside a session event. Pi's abort waits for that event to finish.
  try {
    void session?.abort().catch(() => {});
  } catch {
    // Cleanup must survive a session that already shut down.
  }
}

export function createPromptGuard() {
  let stopped = false;
  let retried = false;
  let pending: Promise<void> | undefined;
  return {
    stop(session: Child | undefined) {
      stopped = true;
      abortChild(session);
    },
    // Pi ignores abort during prompt validation, before there is an active run.
    onEvent(session: Child, type: string) {
      if (
        stopped &&
        !retried &&
        (type === "agent_start" || type === "turn_start" || type === "message_start")
      ) {
        retried = true;
        abortChild(session);
      }
    },
    deferCleanupUntil(prompt: Promise<void>) {
      pending = prompt.catch(() => {});
    },
    // Disposal clears listeners. Keep the guard, usage subscription and any
    // checkout lease alive until a prompt that lost the timeout race settles.
    async cleanup(finish: () => Promise<void>) {
      if (!pending) return finish();
      pending = pending.then(finish).catch(() => {});
    },
  };
}
