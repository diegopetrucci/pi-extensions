// Generated copy of shared/subagent-runtime/single-model.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type {
  AgentSession,
  AgentToolUpdateCallback,
  createAgentSession,
} from "@earendil-works/pi-coding-agent";
import { addSessionEventUsage, createEmptyUsage } from "./child-usage.ts";
import type { createFinalAssistantInspector } from "./subagent-answer.ts";
import { recordToolCall, type CheckoutRunDetails } from "./subagent-tool-calls.ts";
import {
  bindAttempt,
  classifyRunFailure,
  disposeSubagentSession,
  watchCaller,
} from "./subagent-runtime.ts";

type Attempt = Parameters<typeof bindAttempt>[0];

interface SingleModelRun<D extends CheckoutRunDetails> {
  guard: Attempt["guard"];
  signal: Attempt["signal"];
  details: D;
  onUpdate: AgentToolUpdateCallback<D> | undefined;
  progress: string;
  prepare: () => Promise<{
    turns: Attempt["turns"];
    create: () => ReturnType<typeof createAgentSession>;
  }>;
  prompt: () => string;
  inspectFinalAssistant: ReturnType<typeof createFinalAssistantInspector>;
  appendRunDetails: (report: string, details: D) => string;
  failureReport: (message: string) => string;
}

// The role chooses the model, tools and prompts. This run owns the one session it creates.
export async function runSingleModel<D extends CheckoutRunDetails>(options: SingleModelRun<D>) {
  const { guard, signal, details, onUpdate } = options;
  const usage = createEmptyUsage();
  let session: AgentSession | undefined;
  let unsubscribe: (() => void) | undefined;
  let preview = "";
  const result = (text: string) => ({ content: [{ type: "text" as const, text }], details });
  const emit = () => onUpdate?.(result(preview || options.progress));
  const caller = watchCaller(signal, details, () => {
    preview = "Aborted";
    emit();
    guard.stop(session);
  });

  function finish(text: string) {
    details.endedAt = Date.now();
    preview = options.appendRunDetails(text, details);
    emit();
    return { ...result(preview), usage };
  }

  try {
    emit();
    signal?.throwIfAborted();
    const { turns, create } = await options.prepare();
    signal?.throwIfAborted();
    const created = await guard.step(create, (late) => disposeSubagentSession(late.session));
    // Take ownership before binding so even a failed bind is cleaned up.
    session = created.session;
    signal?.throwIfAborted();
    unsubscribe = await bindAttempt({
      session,
      signal,
      guard,
      turns,
      details,
      emit,
      usage: (event) => addSessionEventUsage(usage, event),
      tool: (name, args) => recordToolCall(details, { name, args }),
      preview: (text) => {
        preview = text;
      },
    });

    if (!caller.aborted) {
      await guard.prompt(session, () =>
        created.session.prompt(options.prompt(), { expandPromptTemplates: false }),
      );
    }
    const outcome = options.inspectFinalAssistant(session.state.messages);
    if (caller.aborted) return finish("Aborted");
    if (!outcome.ok) throw new Error(turns.failure(outcome.reason));
    details.status = "done";
    return finish(outcome.answer);
  } catch (error) {
    if (caller.aborted) return { ...result("Aborted"), usage };
    const failure = classifyRunFailure(error, caller.aborted);
    details.status = failure.status;
    details.error = failure.error;
    return finish(options.failureReport(failure.message));
  } finally {
    caller.dispose();
    await guard.cleanup(async () => {
      unsubscribe?.();
      await disposeSubagentSession(session);
    });
  }
}
