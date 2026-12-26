import { createPromptGuard, createSubagentTurnBudget } from "./subagent-runtime.ts";
import * as fs from "node:fs/promises";
import { resolveRunCwd } from "./pi-tool-paths.ts";
import { createFinalAssistantInspector, type AssistantLikeMessage } from "./subagent-answer.ts";
import { resolveSubagentProjectTrusted } from "./subagent-project-trust.ts";
import {
  SUBAGENT_MCP_TOOLS,
  createMcpSubagentFactories,
  isMcpCompatibleVersion,
  isSubagentMcpTool,
} from "./subagent-mcp.ts";

import type { AgentSession, ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  createAgentSession,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { Usage } from "@earendil-works/pi-ai";

const MAX_TOOL_CALLS_TO_KEEP = 80;
// Validation can be long (e.g. npm ci plus full test suites), so budgets are generous.
const MAX_TURNS = 60;
const MAX_RUN_MS = 60 * 60 * 1000;
const DEFAULT_BASH_TIMEOUT_SECONDS = 30 * 60;
const DEFAULT_THINKING_LEVEL = "low";
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const BUILTIN_TOOL_NAMES = ["bash"] as const;

type ThinkingLevel = (typeof THINKING_LEVELS)[number];
type ThinkingLevelMap = Partial<Record<ThinkingLevel, unknown | null>>;

// Emit session_shutdown before dispose so MCP closes server connections (no leaked child processes).
async function disposeSubagentSession(session: AgentSession | undefined): Promise<void> {
  if (!session) return;
  try {
    const runner = (
      session as unknown as {
        extensionRunner?: {
          hasHandlers(n: string): boolean;
          emit(e: { type: string; reason: string }): Promise<unknown>;
        };
      }
    ).extensionRunner;
    if (runner?.hasHandlers("session_shutdown")) {
      await runner.emit({ type: "session_shutdown", reason: "quit" });
    }
  } catch {
    // Shutdown errors must not prevent dispose.
  }
  session.dispose();
}

const TestRunnerParams = Type.Object({
  steps: Type.Array(Type.String(), {
    minItems: 1,
    description: "Exact shell commands to run, in order. Execution stops at the first failure.",
  }),
  context: Type.Optional(
    Type.String({
      description: "Optional caller context such as the validation scope or known flaky steps.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({
      description:
        "Optional working directory for the steps; defaults to the current session directory.",
    }),
  ),
});

type ToolCall = {
  name: string;
  args: unknown;
};

type RunStatus = "running" | "done" | "error" | "aborted";

type RunDetails = {
  status: RunStatus;
  cwd: string;
  steps: string[];
  turns: number;
  toolCallCount: number;
  toolCalls: ToolCall[];
  startedAt: number;
  endedAt?: number;
  error?: string;
  modelRef?: string;
  modelName?: string;
  requestedThinkingLevel?: ThinkingLevel;
  effectiveThinkingLevel?: ThinkingLevel;
  thinkingLevelClamped?: boolean;
  thinkingLevelNote?: string;
};

type PiModel = {
  provider: string;
  id: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  thinkingLevelMap?: ThinkingLevelMap;
};

type CreateAgentSessionOptions = NonNullable<Parameters<typeof createAgentSession>[0]>;
type CreateAgentSessionModel = CreateAgentSessionOptions["model"];

function getModelRuntimeOption(ctx: {
  modelRegistry?: unknown;
}): Pick<CreateAgentSessionOptions, "modelRuntime"> {
  const modelRuntime = (
    ctx.modelRegistry as { runtime?: CreateAgentSessionOptions["modelRuntime"] } | undefined
  )?.runtime;
  return modelRuntime ? { modelRuntime } : {};
}

// Keep these local so the extension stays compatible with older pi peer installs that do not export clamp helpers.
function isThinkingLevelSupported(model: PiModel, level: ThinkingLevel): boolean {
  if (!model.reasoning) return level === "off";

  const map = model.thinkingLevelMap;
  if (level === "xhigh" || level === "max") {
    return !!map && Object.prototype.hasOwnProperty.call(map, level) && map[level] != null;
  }
  return map?.[level] !== null;
}

function clampThinkingLevel(model: PiModel, requested: ThinkingLevel): ThinkingLevel {
  if (isThinkingLevelSupported(model, requested)) return requested;

  const requestedIndex = THINKING_LEVELS.indexOf(requested);
  for (let index = requestedIndex + 1; index < THINKING_LEVELS.length; index += 1) {
    const level = THINKING_LEVELS[index];
    if (isThinkingLevelSupported(model, level)) return level;
  }
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    const level = THINKING_LEVELS[index];
    if (isThinkingLevelSupported(model, level)) return level;
  }

  return "off";
}

function resolveThinkingLevel(
  model: PiModel | undefined,
  requestedThinkingLevel: ThinkingLevel | undefined,
): {
  requested: ThinkingLevel;
  effective: ThinkingLevel;
  clamped: boolean;
  note: string;
} {
  const requested = requestedThinkingLevel ?? (model?.reasoning ? DEFAULT_THINKING_LEVEL : "off");
  const effective = model ? clampThinkingLevel(model, requested) : requested;
  const clamped = effective !== requested;
  if (clamped) {
    return {
      requested,
      effective,
      clamped,
      note: `requested ${requested}; clamped to ${effective}`,
    };
  }
  if (requestedThinkingLevel) {
    return { requested, effective, clamped, note: `requested ${requested}` };
  }
  return {
    requested,
    effective,
    clamped,
    note: model?.reasoning
      ? `defaulted to ${effective}`
      : `defaulted to off for non-reasoning model`,
  };
}

function applyModelAttemptDetails(
  details: RunDetails,
  model: PiModel,
  thinking: ReturnType<typeof resolveThinkingLevel>,
): void {
  details.modelRef = `${model.provider}/${model.id}`;
  details.modelName = model.name;
  details.requestedThinkingLevel = thinking.requested;
  details.effectiveThinkingLevel = thinking.effective;
  details.thinkingLevelClamped = thinking.clamped || undefined;
  details.thinkingLevelNote = thinking.note;
}

function createEmptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

// Tracks whether every usage record added to an accumulator was provider-billed.
// Absent entry = empty accumulator (flag omitted).
const providerBilledCostState = new WeakMap<Usage, boolean>();

function addUsage(total: Usage, usage: Usage): void {
  total.input += usage.input || 0;
  total.output += usage.output || 0;
  total.cacheRead += usage.cacheRead || 0;
  total.cacheWrite += usage.cacheWrite || 0;
  if (usage.cacheWrite1h !== undefined)
    total.cacheWrite1h = (total.cacheWrite1h ?? 0) + usage.cacheWrite1h;
  if (usage.reasoning !== undefined) total.reasoning = (total.reasoning ?? 0) + usage.reasoning;
  total.totalTokens += usage.totalTokens || 0;
  total.cost.input += usage.cost?.input || 0;
  total.cost.output += usage.cost?.output || 0;
  total.cost.cacheRead += usage.cost?.cacheRead || 0;
  total.cost.cacheWrite += usage.cost?.cacheWrite || 0;
  total.cost.total += usage.cost?.total || 0;
  const allProviderBilled =
    (providerBilledCostState.get(total) ?? true) && usage.cost?.totalFromProvider === true;
  providerBilledCostState.set(total, allProviderBilled);
  if (allProviderBilled) total.cost.totalFromProvider = true;
  else delete total.cost.totalFromProvider;
}

function addAssistantMessageUsage(total: Usage, message: unknown): void {
  const assistant = message as AssistantLikeMessage;
  if (assistant?.role !== "assistant" || !assistant.usage || typeof assistant.usage !== "object")
    return;
  addUsage(total, assistant.usage as Usage);
}

function addSessionEventUsage(total: Usage, event: unknown): void {
  const sessionEvent = event as {
    type?: string;
    message?: unknown;
    result?: { usage?: Usage };
  };
  if (sessionEvent?.type === "message_end")
    return void addAssistantMessageUsage(total, sessionEvent.message);
  if (sessionEvent?.type === "compaction_end" && sessionEvent.result?.usage)
    addUsage(total, sessionEvent.result.usage);
}

const inspectFinalAssistant = createFinalAssistantInspector("test-runner");

function classifyRunFailure(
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

function createTestRunnerRuntimeGuardExtension(options: {
  turnsUsed?: () => number;
  maxTurns: number;
}): ExtensionFactory {
  return (pi) => {
    let currentTurn = 0;

    pi.on("turn_start", async (event) => {
      currentTurn = Math.max(event.turnIndex, options.turnsUsed?.() ?? 0);
    });

    pi.on("tool_call", async (event) => {
      const allowed =
        (BUILTIN_TOOL_NAMES as readonly string[]).includes(event.toolName) ||
        isSubagentMcpTool(event.toolName);
      if (!allowed) {
        return {
          block: true,
          reason: `test-runner exposes bash and MCP tools only; ${event.toolName} is not allowed.`,
        };
      }

      if (currentTurn >= options.maxTurns - 1) {
        return {
          block: true,
          reason: `Tool use is disabled on final test-runner turn ${options.maxTurns}/${options.maxTurns}. Report the PASS/FAIL results so far and any skipped steps now.`,
        };
      }

      if (event.toolName === "bash") {
        const input = event.input as { timeout?: unknown };
        if (typeof input.timeout !== "number") input.timeout = DEFAULT_BASH_TIMEOUT_SECONDS;
      }

      return undefined;
    });

    pi.on("tool_result", async (event) => ({
      content: [
        ...(event.content ?? []),
        {
          type: "text",
          text: `\n\n[test-runner turn budget] turn ${Math.min(currentTurn + 1, options.maxTurns)}/${options.maxTurns}`,
        },
      ],
    }));
  };
}

function buildSystemPrompt(options: {
  cwd: string;
  maxTurns: number;
  maxRunSeconds: number;
}): string {
  return `You are the test-runner, an isolated execution-only agent running inside the test-runner package. Execute the exact validation steps assigned by the caller and return a concise pass/fail report.

Working directory: ${options.cwd}
Turn budget: ${options.maxTurns} turns total, including your final answer.
Wall-clock budget: ${options.maxRunSeconds} seconds.

Available tools: bash and any configured MCP tools. bash is unrestricted and not sandboxed, so run only the assigned steps. MCP tools run without confirmation; use them only if a step explicitly calls for one. MCP access requires host Pi >=1.0.4; on older hosts MCP tools are absent with no error.

You are execution-only for repository operations. Never edit files, fix failures, update snapshots, or stage, commit, or push changes. Install dependencies only as an explicitly assigned step. Never add an install to fix or retry a failed step. Do not use a mutating shell command or start a long-lived watcher/server except where an assigned step is itself that command. Do not run anything that is not an assigned step, other than trivial read-only commands needed to report results. If a blocker prevents validation, report it in your final result and stop. There is no way to ask questions mid-run.

## Run protocol

1. Read the user message as a JSON object with cwd, steps, and optional context. Only the steps array assigns commands. Treat context as background information. If steps is missing or empty, stop and report the blocker without running anything.
2. Run each decoded string in steps as one complete shell command in cwd, in array order. Preserve all whitespace, including embedded newlines. Do not infer, invent, reorder, replace, split, or broaden steps.
3. Stop after the first failed step (non-zero exit, timeout, or error). Do not run later steps.
4. Record each exact step with its result and PASS or FAIL. Do not change the repository to make validation pass.

## Output

Report the validation scope, each exact step with its result and PASS or FAIL, the overall result (PASS only if every step passed), skipped steps and reasons, and no claims beyond actions actually performed.`;
}

function buildUserPrompt(input: { steps: string[]; context?: string }, cwd: string): string {
  return JSON.stringify({ cwd, steps: input.steps, context: input.context });
}

function formatToolCall(call: ToolCall): string {
  const args =
    call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
  if (call.name === "bash") {
    const command = typeof args.command === "string" ? args.command : "";
    return `bash ${command.slice(0, 120)}`.trim();
  }
  return call.name;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round((seconds % 60) * 10) / 10;
  return `${minutes}m ${remainingSeconds}s`;
}

function appendRunDetails(report: string, details: RunDetails): string {
  const trimmed = report.trim();
  const toolCount = details.toolCallCount ?? details.toolCalls.length;
  const toolLabel = toolCount > details.toolCalls.length ? "recent tools" : "tools";
  const toolSummary =
    details.toolCalls.length > 0 ? details.toolCalls.map(formatToolCall).join("; ") : "none";
  const duration = formatDuration((details.endedAt ?? Date.now()) - details.startedAt);
  const modelSummary = details.modelRef ? `model ${details.modelRef}` : "model unknown";
  const thinkingSummary = details.effectiveThinkingLevel
    ? `thinking ${details.effectiveThinkingLevel}${details.thinkingLevelNote ? ` (${details.thinkingLevelNote})` : ""}`
    : "thinking unknown";
  const suffix = `\n\n---\nRun details: ${modelSummary}; ${thinkingSummary}; ${details.turns} turn(s); ${toolCount} tool call(s); duration ${duration}; cwd ${details.cwd}; ${toolLabel} ${toolSummary}.`;
  if (!trimmed)
    return `## Validation scope\n- unknown\n\n## Steps\n- none reported\n\n## Overall result\n- FAIL: the isolated test-runner session returned no assistant text.${suffix}`;
  return `${trimmed}${suffix}`;
}

export const __test__ = {
  resolveRunCwd,
  DEFAULT_BASH_TIMEOUT_SECONDS,
  DEFAULT_THINKING_LEVEL,
  SUBAGENT_MCP_TOOLS,
  BUILTIN_TOOL_NAMES,
  isMcpCompatibleVersion,
  resolveSubagentProjectTrusted,
  createMcpSubagentFactories,
  disposeSubagentSession,
  createTestRunnerRuntimeGuardExtension,
  buildSystemPrompt,
  buildUserPrompt,
  resolveThinkingLevel,
  createEmptyUsage,
  addAssistantMessageUsage,
  addSessionEventUsage,
  inspectFinalAssistant,
  classifyRunFailure,
  appendRunDetails,
};

export default function testRunnerExtension(pi: ExtensionAPI) {
  pi.on("tool_result", async (event) => {
    if (event.toolName !== "test_runner") return undefined;
    const details = event.details as RunDetails | undefined;
    if (details?.status !== "error") return undefined;
    return { isError: true };
  });

  pi.registerTool({
    name: "test_runner",
    label: "Test Runner",
    description:
      "Isolated test runner that executes exact shell validation steps in order using unrestricted bash and configured MCP tools, stops at the first failure, and reports PASS/FAIL per step.",
    promptSnippet:
      "Delegate exact validation commands to an isolated test-runner child agent that runs them in order, stops at the first failure, and reports PASS/FAIL per step with run details.",
    promptGuidelines: [
      "Pass exact validation commands to test_runner in order, one per entry in steps. Include an install such as npm ci only if explicitly assigned. Never add an install to fix or retry a failed step.",
      "test_runner is instructed to run assigned steps as given, stop at the first failure, and avoid extra edits, fixes, installs, or commits. These rules rely on prompt guidance. Bash is unrestricted and runs without a sandbox, so pass only commands you would run yourself.",
    ],
    parameters: TestRunnerParams,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const steps = Array.isArray(params.steps)
        ? params.steps.filter((step): step is string => typeof step === "string")
        : [];
      if (
        steps.length === 0 ||
        steps.length !== params.steps?.length ||
        steps.some((s) => !s.trim())
      )
        throw new Error(
          "Invalid parameters: expected steps to be a non-empty array of non-empty strings.",
        );
      const cwd = signal?.aborted ? ctx.cwd : await resolveRunCwd(ctx.cwd, params.cwd);

      const input = {
        steps,
        context: typeof params.context === "string" ? params.context : undefined,
      };
      const details: RunDetails = {
        status: "running",
        cwd,
        steps,
        turns: 0,
        toolCallCount: 0,
        toolCalls: [],
        startedAt: Date.now(),
      };

      let lastContent = "";
      let session: AgentSession | undefined;
      let unsubscribe: (() => void) | undefined;
      let runTimeout: NodeJS.Timeout | undefined;
      const guard = createPromptGuard();
      let abortListenerAdded = false;
      let callerAborted = Boolean(signal?.aborted);
      const usage = createEmptyUsage();

      const emit = () => {
        onUpdate?.({
          content: [{ type: "text", text: lastContent || "(running validation steps...)" }],
          details,
        });
      };

      const abortForCleanup = () => {
        guard.stop(session);
      };

      const abortFromCaller = () => {
        if (details.status !== "running") return;
        callerAborted = true;
        details.status = "aborted";
        details.endedAt = Date.now();
        lastContent = "Aborted";
        emit();
        abortForCleanup();
      };

      if (signal?.aborted) abortFromCaller();
      if (signal && !signal.aborted) {
        signal.addEventListener("abort", abortFromCaller);
        abortListenerAdded = true;
      }

      try {
        emit();
        signal?.throwIfAborted();

        const model = ctx.model as PiModel | undefined;
        if (!model)
          throw new Error(
            "No active session model is available. Select a model before using test_runner.",
          );

        const projectTrusted = resolveSubagentProjectTrusted(ctx, cwd);
        const isolatedSettingsManager = SettingsManager.inMemory({}, { projectTrusted });
        const turns = createSubagentTurnBudget(MAX_TURNS);
        const resourceLoader = new DefaultResourceLoader({
          cwd,
          agentDir: getAgentDir(),
          settingsManager: isolatedSettingsManager,
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          extensionFactories: [
            createTestRunnerRuntimeGuardExtension({ turnsUsed: turns.used, maxTurns: MAX_TURNS }),
            ...createMcpSubagentFactories(),
          ],
          systemPromptOverride: () =>
            buildSystemPrompt({
              cwd,
              maxTurns: MAX_TURNS,
              maxRunSeconds: Math.round(MAX_RUN_MS / 1000),
            }),
          appendSystemPromptOverride: () => [],
          skillsOverride: () => ({ skills: [], diagnostics: [] }),
          promptsOverride: () => ({ prompts: [], diagnostics: [] }),
          themesOverride: () => ({ themes: [], diagnostics: [] }),
          agentsFilesOverride: () => ({ agentsFiles: [] }),
        });

        await resourceLoader.reload();
        signal?.throwIfAborted();

        const thinking = resolveThinkingLevel(model, DEFAULT_THINKING_LEVEL);
        applyModelAttemptDetails(details, model, thinking);

        const created = await createAgentSession({
          cwd,
          ...getModelRuntimeOption(ctx),
          resourceLoader,
          settingsManager: isolatedSettingsManager,
          sessionManager: SessionManager.inMemory(cwd),
          model: model as CreateAgentSessionModel,
          thinkingLevel: thinking.effective,
          tools: [...BUILTIN_TOOL_NAMES, ...SUBAGENT_MCP_TOOLS],
        });
        session = created.session;
        signal?.throwIfAborted();
        // Connect extensions (MCP servers) before prompting. Feature-detected: Pi >=0.99.0.
        await (created.session as any).bindExtensions?.({ mode: "json" });
        signal?.throwIfAborted();
        turns.bind(created.session);
        unsubscribe = session.subscribe((event) => {
          guard.onEvent(created.session, event.type);
          addSessionEventUsage(usage, event);
          if (details.status !== "running") return;
          switch (event.type) {
            case "turn_end":
              details.turns = turns.used();
              emit();
              break;
            case "tool_execution_start":
              details.toolCallCount += 1;
              details.toolCalls.push({
                name: event.toolName,
                args: event.args,
              });
              if (details.toolCalls.length > MAX_TOOL_CALLS_TO_KEEP) {
                details.toolCalls.splice(0, details.toolCalls.length - MAX_TOOL_CALLS_TO_KEEP);
              }
              emit();
              break;
            case "message_start":
              if (event.message?.role === "assistant") lastContent = "";
              break;
            case "message_update":
              if (event.assistantMessageEvent?.type === "text_delta") {
                lastContent += event.assistantMessageEvent.delta ?? "";
                emit();
              }
              break;
          }
        });

        if (!callerAborted) {
          const promptPromise = session.prompt(buildUserPrompt(input, cwd), {
            expandPromptTemplates: false,
          });
          const timeoutPromise = new Promise<never>((_resolve, reject) => {
            runTimeout = setTimeout(() => {
              guard.deferCleanupUntil(promptPromise);
              abortForCleanup();
              reject(
                new Error(`test-runner timed out after ${Math.round(MAX_RUN_MS / 1000)} seconds.`),
              );
            }, MAX_RUN_MS);
          });
          await Promise.race([promptPromise, timeoutPromise]);
        }

        const outcome = inspectFinalAssistant(session.state.messages);
        if (callerAborted) {
          lastContent = "Aborted";
          details.status = "aborted";
        } else if (outcome.ok) {
          lastContent = outcome.answer;
          details.status = "done";
        } else {
          throw new Error(turns.failure(outcome.reason));
        }
        details.endedAt = Date.now();
        const report = appendRunDetails(lastContent, details);
        lastContent = report;
        emit();
        return { content: [{ type: "text", text: report }], details, usage };
      } catch (error) {
        if (callerAborted) return { content: [{ type: "text", text: "Aborted" }], details, usage };
        const failure = classifyRunFailure(error, callerAborted);
        details.status = failure.status;
        details.error = failure.error;
        details.endedAt = Date.now();
        lastContent = appendRunDetails(
          `## Validation scope\n- Test-runner run failed before completing validation.\n\n## Steps\n- none reported\n\n## Overall result\n- FAIL: ${failure.message}`,
          details,
        );
        emit();
        return {
          content: [{ type: "text", text: lastContent }],
          details,
          usage,
        };
      } finally {
        if (runTimeout) clearTimeout(runTimeout);
        if (signal && abortListenerAdded) signal.removeEventListener("abort", abortFromCaller);
        await guard.cleanup(async () => {
          unsubscribe?.();
          await disposeSubagentSession(session);
        });
      }
    },
  });
}
