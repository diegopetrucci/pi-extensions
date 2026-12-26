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

// One budget per invocation, including model fallback and Pi's own retries.
export function createSubagentTurnBudget(maxTurns: number) {
  let requested = 0;
  const exhausted = () => requested >= maxTurns;
  const reason = `Subagent exhausted its ${maxTurns}-turn budget without a final answer`;

  function bind(session: import("@earendil-works/pi-coding-agent").AgentSession) {
    const { agent } = session;
    if (!agent) return;

    // A retry can start a fresh loop regardless of the previous turn decision.
    // Count once per request and refuse any such continuation after the limit.
    const transform = agent.transformContext;
    agent.transformContext = async (messages, signal) => {
      if (exhausted()) throw new Error(reason);
      requested++;
      if (exhausted()) {
        // Post-run recovery can discard a final length/error response and issue
        // another request. These settings belong to the isolated child only.
        session.setAutoRetryEnabled?.(false);
        session.setAutoCompactionEnabled?.(false);
      }
      return transform ? transform.call(agent, messages, signal) : messages;
    };

    if ("finishTurn" in agent) {
      const finish = agent.finishTurn;
      agent.finishTurn = async (turn, signal) => {
        const decision = await finish?.call(agent, turn, signal);
        if (!exhausted() || decision?.action === "end") return decision ?? undefined;
        return { action: "end" };
      };
    } else {
      // Pi < 0.87 uses a boolean stop predicate instead of finishTurn.
      const legacy = agent as {
        shouldStopAfterTurn?: (...args: unknown[]) => boolean | Promise<boolean>;
      };
      const stop = legacy.shouldStopAfterTurn;
      legacy.shouldStopAfterTurn = (...args) => {
        const previous = stop?.apply(legacy, args);
        return previous instanceof Promise
          ? previous.then((done) => done || exhausted())
          : previous || exhausted();
      };
    }
  }

  return {
    bind,
    exhausted,
    // The guard sees turn_start before transformContext, even on a new model.
    used: () => requested,
    failure: (detail: string) =>
      exhausted() && !detail.includes(reason) ? `${reason}. ${detail}` : detail,
  };
}
