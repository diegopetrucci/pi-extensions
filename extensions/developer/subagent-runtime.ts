// Generated copy of shared/subagent-runtime/subagent-runtime.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { AgentSession as Session, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { RunDetails } from "./subagent-tool-calls.ts";

export function registerSubagentErrors(pi: ExtensionAPI, toolName: string) {
  pi.on("tool_result", async (event) => {
    if (event.toolName !== toolName) return;
    const details = event.details as Partial<Pick<RunDetails, "status">> | undefined;
    if (details?.status === "error") return { isError: true };
  });
}

type Child = Pick<Session, "abort">;

function abortChild(session: Child | undefined): Promise<void> | undefined {
  // Never wait inside a session event. Pi's abort waits for that event to finish.
  try {
    return session?.abort().catch(() => {});
  } catch {
    // Cleanup must survive a session that already shut down.
  }
}

// A single deadline covers setup, every model attempt and foreground shutdown.
// If work cannot be interrupted, its owner must still retire any late resources.
export function createSubagentRun(label: string, limitMs: number) {
  const startedAt = Date.now();
  const deadline = performance.now() + limitMs;
  const remaining = () => Math.ceil(deadline - performance.now());
  const timeout = new Error(`${label} timed out after ${Math.round(limitMs / 1000)} seconds.`);
  const expiry = new AbortController();
  const cancelled = new Error("Aborted");
  let shortenWait: (() => void) | undefined;
  let stopped = false;
  let retried = false;
  let pending: Promise<void> | undefined;

  function stop(session: Child | undefined) {
    stopped = true;
    shortenWait?.();
    return abortChild(session);
  }

  function check() {
    if (expiry.signal.aborted || remaining() <= 0) {
      expiry.abort(timeout);
      throw timeout;
    }
    if (pending) throw new Error(`${label} is still shutting down the previous attempt.`);
  }

  async function step<T>(
    start: () => Promise<T>,
    retire?: (value: T) => Promise<void> | void,
    onTimeout?: () => void | Promise<void>,
    usageWaitMs = 0,
  ): Promise<T> {
    check();
    const work = Promise.resolve(start());
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          // Allow a short final usage flush on cancellation without waiting
          // for a stuck preflight to consume the entire run budget.
          shortenWait = () => {
            clearTimeout(timer);
            timer = setTimeout(() => reject(cancelled), Math.max(0, Math.min(1000, remaining())));
          };
          if (stopped) shortenWait();
          else {
            // Reserve time within this deadline for a final message_end during abort.
            // Even short runs keep at least half the remaining time for the prompt.
            const available = Math.max(0, remaining());
            const reserve = Math.min(usageWaitMs, Math.floor(available / 2));
            timer = setTimeout(() => reject(timeout), available - reserve);
          }
        }),
      ]);
      // A fulfilled promise can run before the timer callback in the same tick.
      check();
      return result;
    } catch (error) {
      if (error === cancelled || error === timeout || remaining() <= 0) {
        if (retire) pending = work.then(retire).catch(() => {});
        if (error === cancelled) throw error;
        shortenWait = undefined;
        clearTimeout(timer);
        expiry.abort(timeout);
        const abort = onTimeout?.();
        const waitMs = Math.min(usageWaitMs, remaining());
        if (waitMs > 0) {
          await Promise.race([
            Promise.allSettled([pending, abort]),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, waitMs);
            }),
          ]);
        }
        throw timeout;
      }
      throw error;
    } finally {
      shortenWait = undefined;
      clearTimeout(timer);
    }
  }

  // Late binding and prompts must settle before disposal clears listeners.
  // Keep the checkout lease until shutdown completes, even after returning.
  async function cleanup(finish: () => Promise<void>) {
    if (pending) {
      pending = pending.then(finish).catch(() => {});
      return;
    }
    const closing = finish();
    let timer: NodeJS.Timeout | undefined;
    try {
      const waitMs = Math.min(10_000, remaining());
      if (waitMs > 0 && !expiry.signal.aborted) {
        const finished = await Promise.race([
          closing.then(() => true),
          new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), waitMs);
          }),
        ]);
        if (finished) return;
      }
      pending = closing.catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    startedAt,
    // These lookups precede creation of the role's normal result details.
    async prepare<T>(
      signal: AbortSignal | undefined,
      start: () => Promise<T>,
      retire?: (value: T) => Promise<void>,
    ) {
      const onAbort = () => stop(undefined);
      signal?.addEventListener("abort", onAbort);
      try {
        signal?.throwIfAborted();
        const value = await step(start, retire);
        return { ok: true as const, value };
      } catch (error) {
        if (!signal?.aborted && error !== timeout) throw error;
        const message = signal?.aborted ? "Aborted" : timeout.message;
        return {
          ok: false as const,
          result: {
            content: [{ type: "text" as const, text: message }],
            details: signal?.aborted
              ? { status: "aborted" as const }
              : { status: "error" as const, error: message },
          },
        };
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    },
    check() {
      check();
      if (stopped) throw new Error("Aborted");
    },
    step,
    stop,
    cleanup,
    signal: expiry.signal,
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
    bind(session: Child & Partial<Pick<Session, "bindExtensions">>) {
      return step(
        () => session.bindExtensions?.({ mode: "json" }) ?? Promise.resolve(),
        () => {},
        () => stop(session),
      );
    },
    prompt(session: Child, start: () => Promise<void>, usageWaitMs = 0) {
      return step(
        start,
        () => {},
        () => stop(session),
        usageWaitMs,
      );
    },
  };
}

// One budget per invocation, including model fallback and Pi's own retries.
export function createSubagentTurnBudget(maxTurns: number) {
  let requested = 0;
  const exhausted = () => requested >= maxTurns;
  const reason = `Subagent exhausted its ${maxTurns}-turn budget without a final answer`;

  function bind(session: Session, check?: () => void) {
    const { agent } = session;
    if (!agent) return;

    function checkActive() {
      try {
        check?.();
      } catch (error) {
        // A timeout reported as an ordinary model error can trigger Pi's retry loop.
        abortChild(session);
        throw error;
      }
    }

    // A continuation may run before an expired timer gets a turn. Enforce
    // the same deadline on both sides of Pi's asynchronous hooks.
    const before = agent.beforeToolCall;
    agent.beforeToolCall = async (call, signal) => {
      checkActive();
      const result = await before?.call(agent, call, signal);
      checkActive();
      return result;
    };

    // A retry can start a fresh loop regardless of the previous turn decision.
    // Count once per request and refuse any such continuation after the limit.
    const transform = agent.transformContext;
    agent.transformContext = async (messages, signal) => {
      checkActive();
      if (exhausted()) throw new Error(reason);
      requested++;
      if (exhausted()) {
        // Post-run recovery can discard a final length/error response and issue
        // another request. These settings belong to the isolated child only.
        session.setAutoRetryEnabled?.(false);
        session.setAutoCompactionEnabled?.(false);
      }
      const result = transform ? await transform.call(agent, messages, signal) : messages;
      checkActive();
      return result;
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

type CreateAgentSessionOptions = NonNullable<
  Parameters<typeof import("@earendil-works/pi-coding-agent").createAgentSession>[0]
>;
export type SessionModel = NonNullable<CreateAgentSessionOptions["model"]>;

export function getModelRuntimeOption(ctx: {
  modelRegistry?: unknown;
}): Pick<CreateAgentSessionOptions, "modelRuntime"> {
  const modelRuntime = (
    ctx.modelRegistry as { runtime?: CreateAgentSessionOptions["modelRuntime"] } | undefined
  )?.runtime;
  return modelRuntime ? { modelRuntime } : {};
}

// Explicit factories and prompts are supplied by the role. Never load ambient resources.
export function isolatedLoaderOptions(
  cwd: string,
  agentDir: string,
  settingsManager: NonNullable<CreateAgentSessionOptions["settingsManager"]>,
) {
  return {
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  };
}

type DisposableSession = Pick<Session, "dispose"> & {
  extensionRunner?: Pick<Session["extensionRunner"], "hasHandlers" | "emit">;
};

// Let MCP close its child connections before disposing the session.
export async function disposeSubagentSession(
  session: DisposableSession | undefined,
): Promise<void> {
  if (!session) return;
  try {
    const runner = session.extensionRunner;
    if (runner?.hasHandlers("session_shutdown")) {
      await runner.emit({ type: "session_shutdown", reason: "quit" });
    }
  } catch {
    // Shutdown errors must not prevent dispose.
  }
  session.dispose();
}

export type TurnGuardOptions = { maxTurns: number; turnsUsed?: () => number };
export type CheckoutGuardOptions = TurnGuardOptions & { cwd: string };
export type SystemPromptOptions = { cwd: string; maxTurns: number; maxRunSeconds: number };

// Use the run budget across fallback sessions, while respecting the host turn index.
export function createTurnGuard(options: TurnGuardOptions) {
  let index = 0;
  return {
    start(turnIndex: number) {
      index = Math.max(turnIndex, options.turnsUsed?.() ?? 0);
    },
    isFinal: () => index >= options.maxTurns - 1,
    label: () => `${Math.min(index + 1, options.maxTurns)}/${options.maxTurns}`,
  };
}

export function classifyRunFailure(
  error: unknown,
  aborted: boolean,
): { status: "aborted" | "error"; message: string; error?: string } {
  const message = aborted ? "Aborted" : error instanceof Error ? error.message : String(error);
  return {
    status: aborted ? "aborted" : "error",
    message,
    error: aborted ? undefined : message,
  };
}

export function createSubagentAbortController(abortChild: () => void, onCallerAbort: () => void) {
  let callerAborted = false;
  return {
    get callerAborted() {
      return callerAborted;
    },
    abortForCleanup() {
      abortChild();
    },
    abortFromCaller() {
      callerAborted = true;
      onCallerAbort();
      abortChild();
    },
  };
}

type Run = ReturnType<typeof createSubagentRun>;
type Budget = ReturnType<typeof createSubagentTurnBudget>;

export function watchCaller(
  signal: AbortSignal | undefined,
  details: Pick<RunDetails, "status" | "endedAt">,
  onAbort: () => void,
  expired?: AbortSignal,
) {
  let aborted = Boolean(signal?.aborted);
  function abort() {
    if (details.status !== "running" || expired?.aborted) return;
    aborted = true;
    details.status = "aborted";
    details.endedAt = Date.now();
    onAbort();
  }
  if (aborted) abort();
  else signal?.addEventListener("abort", abort);
  return {
    get aborted() {
      return aborted;
    },
    dispose: () => signal?.removeEventListener("abort", abort),
  };
}

/** Bind each attempt to its run-wide budget before subscribing to Pi events. */
export async function bindAttempt(options: {
  session: Session;
  guard: Run;
  turns: Budget;
  signal: AbortSignal | undefined;
  details: Pick<RunDetails, "status" | "turns">;
  usage: (event: unknown) => void;
  emit: () => void;
  tool: (name: string, args: unknown, id: string) => void;
  finished?: (id: string, isError: boolean) => void;
  preview?: (text: string) => void;
  expired?: AbortSignal;
}) {
  const { session, guard, turns, signal, details, emit } = options;
  await guard.bind(session);
  signal?.throwIfAborted();
  turns.bind(session, guard.check);
  let preview = "";
  return session.subscribe((event) => {
    guard.onEvent(session, event.type);
    options.usage(event);
    if (details.status !== "running" || options.expired?.aborted) return;
    switch (event.type) {
      case "turn_end":
        details.turns = turns.used();
        emit();
        break;
      case "tool_execution_start":
        options.tool(event.toolName, event.args, event.toolCallId);
        emit();
        break;
      case "tool_execution_end":
        if (options.finished) {
          options.finished(event.toolCallId, event.isError);
          emit();
        }
        break;
      case "message_start":
        if (event.message?.role === "assistant") {
          preview = "";
          options.preview?.(preview);
        }
        break;
      case "message_update":
        if (options.preview && event.assistantMessageEvent?.type === "text_delta") {
          preview += event.assistantMessageEvent.delta ?? "";
          options.preview(preview);
          emit();
        }
        break;
    }
  });
}
