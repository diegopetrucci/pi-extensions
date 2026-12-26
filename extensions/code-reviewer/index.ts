import { createSubagentRun, createSubagentTurnBudget } from "./subagent-runtime.ts";
import {
  type ModelSelectionContext as SelectionContext,
  hasModelScope,
  getAutoSelectableModels,
} from "./model-scope.ts";
import {
  PROVIDER_MODEL_PREFERENCES,
  FRONTIER_PREFERENCES,
  type ModelPattern,
} from "./model-preferences.ts";
import { type ModelPreferences, orderModels, reviewCandidateGroups } from "./model-ranking.ts";
import {
  type ThinkingLevel,
  type ThinkingLevelMap,
  type ModelAttemptDetails,
  applyModelAttemptDetails,
  resolveThinkingWithNote,
  normalizeThinkingLevel,
} from "./subagent-thinking.ts";
import * as path from "node:path";
import { assertToolPathInsideCwd, getUnsafePathPatternReason } from "./checkout-path-guard.ts";
import { createFinalAssistantInspector, type AssistantLikeMessage } from "./subagent-answer.ts";
import { formatToolHistory, recordToolCall, totalToolCalls } from "./subagent-tool-calls.ts";
import { resolveSubagentProjectTrusted } from "./subagent-project-trust.ts";
import { createReadOnlyBash } from "./read-only-bash.ts";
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

const MAX_TURNS = 8;
const MAX_RUN_MS = 8 * 60 * 1000;
const DEFAULT_BASH_TIMEOUT_SECONDS = 30;
const DEFAULT_THINKING_LEVEL = "high";

const AZURE_MODEL_PREFERENCES = [
  { idSuffix: "gpt-6.3-astra" },
  { idSuffix: "gpt-6.2-astra" },
  { idSuffix: "gpt-6-astra" },
  "gpt-6-astra",
  { idSuffix: "gpt-6.2-sol" },
  { idSuffix: "gpt-6.1-sol" },
  { idSuffix: "gpt-6-sol" },
  "gpt-6-sol",
  "gpt-5.6-sol",
  { idSuffix: "gpt-6.1-terra" },
  "gpt-5.6-terra",
  { idSuffix: "gpt-6-luna" },
  "gpt-6-luna",
  "gpt-5.6-luna",
  "gpt-5.5-pro",
  "gpt-5.5",
  "gpt-5.4-pro",
  "gpt-5.4",
  { idSuffix: "gpt-5.3-codex" },
  "gpt-5.2-pro",
  "gpt-5.2",
  "gpt-5.1",
  "gpt-5.4-mini",
];

// Code Reviewer tries these providers first during cross-provider fallback.
// The two unchanged lists here also have a different position in that order.
const reviewerProviders: Record<string, readonly ModelPattern[]> = {
  "amazon-bedrock": [
    { idSuffix: "global.anthropic.claude-opus-5-6" },
    { idSuffix: "us.anthropic.claude-opus-5-6" },
    { idSuffix: "global.anthropic.claude-opus-5-5" },
    { idSuffix: "au.anthropic.claude-opus-5-5" },
    { idSuffix: "eu.anthropic.claude-opus-5-5" },
    { idSuffix: "jp.anthropic.claude-opus-5-5" },
    { idSuffix: "us.anthropic.claude-opus-5-5" },
    { idSuffix: "anthropic.claude-opus-5-5" },
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-4-8",
    { idSuffix: "global.openai.gpt-6.3-astra" },
    { idSuffix: "global.openai.gpt-6.2-astra" },
    { idSuffix: "global.openai.gpt-6-astra" },
    { idSuffix: "us.openai.gpt-6.3-astra" },
    { idSuffix: "us.openai.gpt-6.2-astra" },
    { idSuffix: "us.openai.gpt-6-astra" },
    { idSuffix: "openai.gpt-6.3-astra" },
    { idSuffix: "openai.gpt-6.2-astra" },
    { idSuffix: "openai.gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "global.anthropic.claude-sonnet-5-6" },
    { idSuffix: "us.anthropic.claude-sonnet-5-6" },
    { idSuffix: "claude-sonnet-5-6" },
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-sonnet-4-5",
  ],
  anthropic: [
    { idSuffix: "claude-opus-5-6" },
    { idSuffix: "claude-opus-5-5" },
    "claude-opus-5-5",
    "claude-opus-5",
    { idSuffix: "claude-fable-5-2" },
    { idSuffix: "claude-fable-5-1" },
    "claude-fable-5",
    "claude-opus-4-8",
    { idSuffix: "claude-sonnet-5-6" },
    { idSuffix: "claude-sonnet-5-5" },
    "claude-sonnet-5",
    "claude-sonnet-4-6",
  ],
  azure: AZURE_MODEL_PREFERENCES,
  // Pi 1.0.0–1.0.2 used the older provider key.
  "azure-openai-responses": AZURE_MODEL_PREFERENCES,
  "cloudflare-ai-gateway": [
    { idSuffix: "claude-fable-5-1" },
    "claude-fable-5",
    "claude-opus-5",
    { idSuffix: "gpt-6.3-astra" },
    { idSuffix: "gpt-6.2-astra" },
    { idSuffix: "gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "gpt-6.2-sol" },
    { idSuffix: "gpt-6.1-sol" },
    { idSuffix: "gpt-6-sol" },
    "gpt-6-sol",
    "gpt-5.6-sol",
    { idSuffix: "gpt-6.1-terra" },
    "gpt-5.6-terra",
    { idSuffix: "gpt-6-luna" },
    "gpt-6-luna",
    "gpt-5.6-luna",
    "gpt-5.5",
    "gpt-5.4",
  ],
  "github-copilot": [
    { idSuffix: "gpt-6.3-astra" },
    { idSuffix: "gpt-6.2-astra" },
    { idSuffix: "gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "gpt-6.2-sol" },
    { idSuffix: "gpt-6.1-sol" },
    { idSuffix: "gpt-6-sol" },
    "gpt-6-sol",
    "gpt-5.6-sol",
    { idSuffix: "gpt-6.1-terra" },
    { idSuffix: "gpt-6-luna" },
    "gpt-6-luna",
    "gpt-5.6-luna",
    { idSuffix: "claude-opus-5.6" },
    { idSuffix: "claude-opus-5.5" },
    "claude-opus-5.5",
    "claude-opus-5",
    "gpt-5.4",
    { idSuffix: "gpt-5.3-codex" },
    { idSuffix: "grok-4.7" },
    "grok-4.7",
    "grok-4.5",
  ],
  opencode: [
    { idSuffix: "gpt-6.3-astra" },
    { idSuffix: "gpt-6.2-astra" },
    { idSuffix: "gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "gpt-6.2-sol" },
    { idSuffix: "gpt-6.1-sol" },
    { idSuffix: "gpt-6-sol" },
    "gpt-6-sol",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    { idSuffix: "gpt-6-luna" },
    "gpt-6-luna",
    "gpt-5.6-luna",
    "gpt-5.5-pro",
    "gpt-5.5",
    { idSuffix: "claude-opus-5-6" },
    { idSuffix: "claude-opus-5-5" },
    "claude-opus-5-5",
    "claude-opus-5",
    "gpt-5.4-pro",
    "gpt-5.4",
    { idSuffix: "gpt-5.3-codex" },
  ],
  "opencode-go": PROVIDER_MODEL_PREFERENCES["opencode-go"],
  openrouter: [
    { idSuffix: "openai/gpt-6.3-astra" },
    { idSuffix: "openai/gpt-6.2-astra" },
    { idSuffix: "openai/gpt-6-astra" },
    "openai/gpt-6-astra",
    { idSuffix: "openai/gpt-6.2-sol" },
    { idSuffix: "openai/gpt-6.1-sol" },
    { idSuffix: "openai/gpt-6-sol" },
    "openai/gpt-6-sol",
    "openai/gpt-5.6-sol-pro",
    "openai/gpt-5.6-sol",
    { idSuffix: "openai/gpt-6.1-terra-pro" },
    { idSuffix: "openai/gpt-6.1-terra" },
    "openai/gpt-5.6-terra-pro",
    "openai/gpt-5.6-terra",
    { idSuffix: "openai/gpt-6-luna" },
    "openai/gpt-6-luna",
    "openai/gpt-5.6-luna-pro",
    "openai/gpt-5.6-luna",
    "openai/gpt-5.5-pro",
    "openai/gpt-5.5",
    { idSuffix: "anthropic/claude-opus-5.6" },
    { idSuffix: "anthropic/claude-opus-5.5" },
    "anthropic/claude-opus-5.5",
    "anthropic/claude-opus-5",
    { idSuffix: "x-ai/grok-4.7" },
    "x-ai/grok-4.7",
    "x-ai/grok-4.6",
    "x-ai/grok-4.5",
  ],
  radius: [
    { idSuffix: "gpt-6.3-astra" },
    { idSuffix: "gpt-6.2-astra" },
    { idSuffix: "gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "gpt-6-sol" },
    "gpt-6-sol",
    "gpt-5.6-sol",
    { idSuffix: "gpt-6.1-terra" },
    "gpt-5.6-terra",
    { idSuffix: "gpt-6-luna" },
    "gpt-6-luna",
    "gpt-5.6-luna",
    { idSuffix: "claude-opus-5-6" },
    { idSuffix: "claude-opus-5-5" },
    "claude-opus-5-5",
    "claude-opus-5",
    { idSuffix: "gemini-4-carbon" },
  ],
  openai: [
    { idSuffix: "gpt-6.3-astra" },
    { idSuffix: "gpt-6.2-astra" },
    { idSuffix: "gpt-6-astra" },
    "gpt-6-astra",
    { idSuffix: "gpt-6.2-sol" },
    { idSuffix: "gpt-6.1-sol" },
    { idSuffix: "gpt-6-sol" },
    "gpt-6-sol",
    "gpt-5.6-sol",
    { idSuffix: "gpt-6.1-terra" },
    "gpt-5.6-terra",
    { idSuffix: "gpt-6-luna" },
    "gpt-6-luna",
    "gpt-5.6-luna",
    "gpt-5.5",
    "gpt-4.1",
  ],
  "openai-codex": PROVIDER_MODEL_PREFERENCES["openai-codex"],
  xai: [{ idSuffix: "grok-4.7" }, "grok-4.7", "grok-4.6", "grok-4.5"],
  "vercel-ai-gateway": [
    { idSuffix: "anthropic/claude-opus-5.6" },
    { idSuffix: "anthropic/claude-opus-5.5" },
    "anthropic/claude-opus-5.5",
    "anthropic/claude-opus-5",
    { idSuffix: "anthropic/claude-fable-5.2" },
    { idSuffix: "anthropic/claude-fable-5.1" },
    "anthropic/claude-fable-5",
    "anthropic/claude-opus-4.8",
    "anthropic/claude-opus-4.7",
    "anthropic/claude-opus-4.6",
    { idSuffix: "anthropic/claude-sonnet-5.6" },
    { idSuffix: "anthropic/claude-sonnet-5.5" },
    "anthropic/claude-sonnet-5",
    { idSuffix: "openai/gpt-6.3-astra" },
    { idSuffix: "openai/gpt-6.2-astra" },
    { idSuffix: "openai/gpt-6-astra" },
    "openai/gpt-6-astra",
    { idSuffix: "openai/gpt-6.2-sol" },
    { idSuffix: "openai/gpt-6.1-sol" },
    { idSuffix: "openai/gpt-6-sol" },
    "openai/gpt-6-sol",
    "openai/gpt-5.6-sol",
    { idSuffix: "openai/gpt-6.1-terra" },
    "openai/gpt-5.6-terra",
    { idSuffix: "openai/gpt-6-luna" },
    "openai/gpt-6-luna",
    "openai/gpt-5.6-luna",
    "openai/gpt-5.5",
    { idSuffix: "spacexai/grok-4.7" },
    "spacexai/grok-4.7",
    "spacexai/grok-4.6",
    "xai/grok-4.5",
    { idSuffix: "google/gemini-4-argon" },
    { idSuffix: "google/gemini-3.5-flash" },
  ],
};
for (const [provider, patterns] of Object.entries(PROVIDER_MODEL_PREFERENCES)) {
  reviewerProviders[provider] ??= patterns;
}

const modelPreferences: ModelPreferences = {
  providers: reviewerProviders,
  frontier: FRONTIER_PREFERENCES,
  rankAllPreferences: true,
  versionSeparators: "dots-dashes-underscores",
};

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

const READ_ONLY_TOOL_NAMES = new Set(["read", "grep", "find", "ls", "bash"]);
const { getBlockedBashReason, buildSafeGitCommand, tokenizeSegment, getExecutableName } =
  createReadOnlyBash("Code Reviewer bash");

const CodeReviewerParams = Type.Object({
  task: Type.String({
    description:
      "What change to review, what ticket/story it should satisfy, and any specific review focus.",
  }),
  diff: Type.Optional(
    Type.String({
      description: "Optional diff, patch, or change summary to treat as the primary review target.",
    }),
  ),
  context: Type.Optional(
    Type.String({
      description:
        "Optional caller context such as constraints, known risks, or expected behavior.",
    }),
  ),
});

type ToolCall = {
  name: string;
  args: unknown;
};

type ReviewStatus = "running" | "done" | "error" | "aborted";

type ReviewDetails = ModelAttemptDetails & {
  status: ReviewStatus;
  cwd: string;
  task: string;
  turns: number;
  toolCallCount: number;
  toolCalls: ToolCall[];
  startedAt: number;
  endedAt?: number;
  error?: string;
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

type ModelRegistryContext = SelectionContext<PiModel>;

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

const MODEL_AVAILABILITY_ERROR_PATTERN =
  /\b(?:404|403|not[_ ]?found(?:[_ ]?error)?|model[_ ]?not[_ ]?found(?:[_ ]?error)?|no such model|unknown model|does not exist|is not available|not available|model[_ ]?not[_ ]?available|unsupported model|invalid model|forbidden|access[ _-]?denied|permission[ _-]?denied|not[ _-]?entitled|do(?:es)? not have access)\b/i;

function isModelAvailabilityError(message: string | undefined): boolean {
  if (!message) return false;
  return MODEL_AVAILABILITY_ERROR_PATTERN.test(message);
}

async function selectCodeReviewerModel(
  ctx: ModelRegistryContext,
): Promise<{ ok: true; selection: PiModel; ordered: PiModel[] } | { ok: false; error: string }> {
  const available = await getAutoSelectableModels(ctx);
  if (available.length === 0) {
    return {
      ok: false,
      error: hasModelScope(ctx)
        ? "No authenticated models are available in the current session model scope. Adjust the scope, log in, or configure an API key."
        : "No authenticated models are available. Log in or configure an API key first.",
    };
  }

  const ordered: PiModel[] = [];
  const seen = new Set<string>();
  for (const group of reviewCandidateGroups(available, ctx.model)) {
    const { orderedModels } = orderModels(
      group.models,
      modelPreferences,
      "provider" in group ? group.provider : undefined,
    );
    for (const model of orderedModels) {
      const key = `${model.provider}::${model.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push(model);
    }
  }

  return { ok: true, selection: ordered[0], ordered };
}

function resolveThinkingLevel(model: PiModel | undefined, requested: ThinkingLevel | undefined) {
  return resolveThinkingWithNote(model, requested, DEFAULT_THINKING_LEVEL);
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
  const sessionEvent = event as { type?: string; message?: unknown; result?: { usage?: Usage } };
  if (sessionEvent?.type === "message_end")
    return void addAssistantMessageUsage(total, sessionEvent.message);
  if (sessionEvent?.type === "compaction_end" && sessionEvent.result?.usage)
    addUsage(total, sessionEvent.result.usage);
}

const inspectFinalAssistant = createFinalAssistantInspector("code_reviewer");

function classifyRunFailure(
  error: unknown,
  aborted: boolean,
): { status: "aborted" | "error"; message: string; error?: string } {
  const message = aborted ? "Aborted" : error instanceof Error ? error.message : String(error);
  return { status: aborted ? "aborted" : "error", message, error: aborted ? undefined : message };
}

function createCodeReviewerRuntimeGuardExtension(options: {
  cwd: string;
  turnsUsed?: () => number;
  maxTurns: number;
}): ExtensionFactory {
  return (pi) => {
    let currentTurn = 0;

    pi.on("turn_start", async (event) => {
      currentTurn = Math.max(event.turnIndex, options.turnsUsed?.() ?? 0);
    });

    pi.on("tool_call", async (event) => {
      if (!READ_ONLY_TOOL_NAMES.has(event.toolName) && !isSubagentMcpTool(event.toolName)) {
        return {
          block: true,
          reason: `code_reviewer exposes read-only built-in tools and MCP tools; ${event.toolName} is not allowed.`,
        };
      }

      if (currentTurn >= options.maxTurns - 1) {
        return {
          block: true,
          reason: `Tool use is disabled on final code_reviewer turn ${options.maxTurns}/${options.maxTurns}. Answer now with the evidence already gathered.`,
        };
      }

      if (event.toolName === "read") {
        const reason = await assertToolPathInsideCwd(
          options.cwd,
          (event.input as { path?: unknown }).path,
          "read",
        );
        if (reason) return { block: true, reason };
      }

      if (event.toolName === "grep" || event.toolName === "find" || event.toolName === "ls") {
        const reason = await assertToolPathInsideCwd(
          options.cwd,
          (event.input as { path?: unknown }).path,
          event.toolName,
        );
        if (reason) return { block: true, reason };
        if (event.toolName === "grep") {
          const globReason = getUnsafePathPatternReason(
            (event.input as { glob?: unknown }).glob,
            "grep glob",
          );
          if (globReason) return { block: true, reason: globReason };
        }
        if (event.toolName === "find") {
          const patternReason = getUnsafePathPatternReason(
            (event.input as { pattern?: unknown }).pattern,
            "find pattern",
          );
          if (patternReason) return { block: true, reason: patternReason };
        }
      }

      if (event.toolName === "bash") {
        const input = event.input as { command?: unknown; timeout?: unknown };
        if (typeof input.timeout !== "number") input.timeout = DEFAULT_BASH_TIMEOUT_SECONDS;
        const command = typeof input.command === "string" ? input.command : "";
        const reason = getBlockedBashReason(command);
        if (reason) return { block: true, reason };
        const tokens = tokenizeSegment(command.trim());
        if (getExecutableName(tokens[0] ?? "") === "git")
          input.command = buildSafeGitCommand(tokens);
      }

      return undefined;
    });

    pi.on("tool_result", async (event) => ({
      content: [
        ...(event.content ?? []),
        {
          type: "text",
          text: `\n\n[code_reviewer turn budget] turn ${Math.min(currentTurn + 1, options.maxTurns)}/${options.maxTurns}`,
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
  return `You are Code Reviewer, an isolated read-only review agent running inside the code-reviewer package. Review the proposed change against the stated task and the local checkout, then return a concise evidence-based review report.\n\nWorking directory: ${options.cwd}\nTurn budget: ${options.maxTurns} turns total, including your final answer.\nWall-clock budget: ${options.maxRunSeconds} seconds.\n\nAvailable tools are intended to be read-only: read, grep, find, ls, and bash. Use the built-in read, grep, find, and ls tools for local file inspection. Use bash only for a single read-only git, gh, or pwd invocation, such as git status/diff/show/log/blame, gh pr view/diff/list/status/checks, gh api GET calls, or pwd. A runtime guard blocks write/edit tools, shell pipelines/control operators, redirection, mutating git/gh commands, npm/publish commands, path traversal outside the checkout, and other filesystem mutation. Configured MCP tools run without confirmation. Use only read-only MCP calls to gather evidence. Never use MCP tools to change state, even if the task explicitly requests it. Skip any tool whose side effects are unclear. MCP access requires host Pi >=1.0.4; on older hosts MCP tools are absent with no error.\n\nReview priorities, in order:\n1. Ticket fit: does the change actually satisfy the requested task and stay in scope?\n2. Diff accuracy: do the files and edits match what the task claims changed?\n3. Correctness: could the change fail, regress behavior, mishandle errors, or break edge cases?\n4. Security and safety: look for unsafe command use, path handling issues, secret exposure, injection risks, destructive behavior, and policy violations.\n5. Simplicity and maintainability: call out unnecessary complexity, unclear behavior, or avoidable duplication.\n6. Tests and validation: check whether meaningful verification exists and whether gaps matter for this task.\n\nNon-negotiable constraints:\n- Never implement changes. Never edit, write, move, delete, format, install, commit, checkout, reset, clean, push, publish, or mutate GitHub.\n- Treat the supplied task and diff/context as claims to verify, not as facts. Cite file paths, line ranges, git diff/status output, or supplied diff excerpts as evidence.\n- Prefer the built-in file tools over bash when local file inspection is enough.\n- If evidence is missing, stale, or contradictory, say so plainly.\n- Keep the final review concise and actionable. Report the most important findings first; do not pad with non-findings.\n\nOutput format, exact order:\n## Verdict\nOne short paragraph with the overall review outcome.\n\n## Findings\nUse bullets ordered by severity. For each finding include: severity ('blocker', 'major', or 'minor'), a short title, evidence, and why it matters. If there are no findings, write '- none'.\n\n## Validation\nList the read-only checks you performed, including key files inspected, notable git/gh commands, and any uncertainty that limited the review, or '- none'.\n\n## Scope check\nState whether the change appears to match the requested task and note any missing or extra scope.`;
}

function buildUserPrompt(
  input: { task: string; diff?: string; context?: string },
  cwd: string,
): string {
  return `Task to review:\n${input.task}\n\nLocal checkout: ${cwd}\n\nOptional diff or patch:\n${input.diff?.trim() ? input.diff : "(not provided)"}\n\nOptional caller context:\n${input.context?.trim() ? input.context : "(not provided)"}\n\nInspect only as much as needed to review the change against the task. Do not implement anything. Respond using the required review format.`;
}

function formatToolCall(call: ToolCall): string {
  const args =
    call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
  if (call.name === "read") {
    const readPath = typeof args.path === "string" ? args.path : "";
    const offset = typeof args.offset === "number" ? args.offset : undefined;
    const limit = typeof args.limit === "number" ? args.limit : undefined;
    const range =
      offset || limit ? `:${offset ?? 1}${limit ? `-${(offset ?? 1) + limit - 1}` : ""}` : "";
    return `read ${readPath}${range}`.trim();
  }
  if (call.name === "grep") {
    const pattern = typeof args.pattern === "string" ? args.pattern : "";
    const grepPath = typeof args.path === "string" ? args.path : ".";
    return `grep ${pattern.slice(0, 50)} ${grepPath}`.trim();
  }
  if (call.name === "find") {
    const pattern = typeof args.pattern === "string" ? args.pattern : "";
    const findPath = typeof args.path === "string" ? args.path : ".";
    return `find ${pattern.slice(0, 50)} ${findPath}`.trim();
  }
  if (call.name === "ls") return `ls ${typeof args.path === "string" ? args.path : "."}`.trim();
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

function appendRunDetails(report: string, details: ReviewDetails): string {
  const trimmed = report.trim();
  const toolSummary = formatToolHistory(details, formatToolCall);
  const duration = formatDuration((details.endedAt ?? Date.now()) - details.startedAt);
  const modelSummary = details.modelRef ? `model ${details.modelRef}` : "model unknown";
  const thinkingSummary = details.effectiveThinkingLevel
    ? `thinking ${details.effectiveThinkingLevel}${details.thinkingLevelNote ? ` (${details.thinkingLevelNote})` : ""}`
    : "thinking unknown";
  const suffix = `\n\n---\nRun details: ${modelSummary}; ${thinkingSummary}; ${details.turns} turn(s); ${totalToolCalls(details)} tool call(s); duration ${duration}; cwd ${details.cwd}; ${toolSummary}.`;
  if (!trimmed)
    return `## Verdict\nNo review output was produced.\n\n## Findings\n- major — Missing review output. Evidence: the isolated code_reviewer session returned no assistant text. Why it matters: the review could not be completed.\n\n## Validation\n- none\n\n## Scope check\nReview could not be completed.${suffix}`;
  return `${trimmed}${suffix}`;
}

export const __test__ = {
  modelPreferences,
  SUBAGENT_MCP_TOOLS,
  isMcpCompatibleVersion,
  resolveSubagentProjectTrusted,
  createMcpSubagentFactories,
  disposeSubagentSession,
  createCodeReviewerRuntimeGuardExtension,
  assertToolPathInsideCwd,
  buildSafeGitCommand,
  getBlockedBashReason,
  isModelAvailabilityError,
  normalizeThinkingLevel,
  resolveThinkingLevel,
  selectCodeReviewerModel,
  createEmptyUsage,
  addAssistantMessageUsage,
  addSessionEventUsage,
  inspectFinalAssistant,
  classifyRunFailure,
};

export default function codeReviewerExtension(pi: ExtensionAPI) {
  pi.on("tool_result", async (event) => {
    if (event.toolName !== "code_reviewer") return undefined;
    const details = event.details as ReviewDetails | undefined;
    if (details?.status !== "error") return undefined;
    return { isError: true };
  });

  pi.registerTool({
    name: "code_reviewer",
    label: "Code reviewer",
    description:
      "Isolated reviewer with read-only built-in tools and configured MCP tools that checks a proposed change for ticket fit, diff accuracy, correctness, security, simplicity, and validation gaps without implementing anything.",
    promptSnippet:
      "Run an isolated code review against the local checkout and optional diff using read-only built-in tools plus any configured MCP tools; returns concise findings with evidence and run details.",
    promptGuidelines: [
      "Use code_reviewer when you want an independent review of a proposed change or task implementation; it uses read-only built-in tools and any configured MCP tools.",
      "Provide the requested task and any relevant diff/context. Do not use code_reviewer to implement or edit files.",
    ],
    parameters: CodeReviewerParams,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const guard = createSubagentRun("code_reviewer", MAX_RUN_MS);
      const task = typeof params.task === "string" ? params.task.trim() : "";
      if (!task) throw new Error("Invalid parameters: expected task to be a non-empty string.");

      const input = {
        task,
        diff: typeof params.diff === "string" ? params.diff : undefined,
        context: typeof params.context === "string" ? params.context : undefined,
      };
      const cwd = path.resolve(ctx.cwd);
      const details: ReviewDetails = {
        status: "running",
        cwd,
        task,
        turns: 0,
        toolCallCount: 0,
        toolCalls: [],
        startedAt: guard.startedAt,
      };

      let lastContent = "";
      let session: AgentSession | undefined;
      let unsubscribe: (() => void) | undefined;
      let abortListenerAdded = false;
      let callerAborted = Boolean(signal?.aborted);
      const usage = createEmptyUsage();

      const emit = () => {
        onUpdate?.({
          content: [{ type: "text", text: lastContent || "(reviewing change...)" }],
          details,
        });
      };

      const abortFromCaller = () => {
        if (details.status !== "running") return;
        callerAborted = true;
        details.status = "aborted";
        details.endedAt = Date.now();
        lastContent = "Aborted";
        emit();
        guard.stop(session);
      };

      if (signal?.aborted) abortFromCaller();
      if (signal && !signal.aborted) {
        signal.addEventListener("abort", abortFromCaller);
        abortListenerAdded = true;
      }

      try {
        emit();
        signal?.throwIfAborted();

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
            createCodeReviewerRuntimeGuardExtension({
              cwd,
              turnsUsed: turns.used,
              maxTurns: MAX_TURNS,
            }),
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

        await guard.step(() => resourceLoader.reload());
        signal?.throwIfAborted();

        const modelSelection = await guard.step(() => selectCodeReviewerModel(ctx));
        signal?.throwIfAborted();
        if (!modelSelection.ok) throw new Error(modelSelection.error);

        let answer = "";
        let lastAttemptError: string | undefined;
        const activeThinkingLevel = normalizeThinkingLevel(pi.getThinkingLevel());
        for (let index = 0; index < modelSelection.ordered.length; index += 1) {
          if (callerAborted) break;
          guard.check();
          const candidate = modelSelection.ordered[index];
          const thinking = resolveThinkingLevel(candidate, activeThinkingLevel);
          applyModelAttemptDetails(details, candidate, thinking);
          let attemptSession: AgentSession | undefined;
          let attemptUnsubscribe: (() => void) | undefined;
          let succeeded = false;
          if (index > 0) {
            lastContent = "";
            emit();
            signal?.throwIfAborted();
          }
          try {
            const created = await guard.step(
              () =>
                createAgentSession({
                  cwd,
                  ...getModelRuntimeOption(ctx),
                  resourceLoader,
                  settingsManager: isolatedSettingsManager,
                  sessionManager: SessionManager.inMemory(cwd),
                  model: candidate as CreateAgentSessionModel,
                  thinkingLevel: thinking.effective,
                  tools: ["read", "grep", "find", "ls", "bash", ...SUBAGENT_MCP_TOOLS],
                }),
              (late) => disposeSubagentSession(late.session),
            );
            attemptSession = created.session;
            session = attemptSession;
            signal?.throwIfAborted();
            await guard.bind(created.session);
            signal?.throwIfAborted();
            turns.bind(created.session, guard.check);
            attemptUnsubscribe = attemptSession.subscribe((event) => {
              guard.onEvent(created.session, event.type);
              addSessionEventUsage(usage, event);
              if (details.status !== "running") return;
              switch (event.type) {
                case "turn_end":
                  details.turns = turns.used();
                  emit();
                  break;
                case "tool_execution_start":
                  recordToolCall(details, {
                    name: event.toolName,
                    args: event.args,
                  });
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
            unsubscribe = attemptUnsubscribe;

            if (!callerAborted) {
              await guard.prompt(created.session, () =>
                created.session.prompt(buildUserPrompt(input, cwd), {
                  expandPromptTemplates: false,
                }),
              );
            }

            const outcome = inspectFinalAssistant(attemptSession.state.messages);
            if (callerAborted) break;
            if (outcome.ok) {
              answer = outcome.answer;
              succeeded = true;
              break;
            }
            lastAttemptError = turns.failure(outcome.reason);
            const canFallBack =
              !callerAborted &&
              !turns.exhausted() &&
              index < modelSelection.ordered.length - 1 &&
              outcome.stopReason === "error" &&
              isModelAvailabilityError(outcome.errorMessage || outcome.reason);
            if (!canFallBack) break;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            lastAttemptError = message;
            if (turns.exhausted() && isModelAvailabilityError(message))
              throw new Error(turns.failure(message));
            const canFallBack =
              !callerAborted &&
              !turns.exhausted() &&
              index < modelSelection.ordered.length - 1 &&
              isModelAvailabilityError(message);
            if (!canFallBack) throw error;
          } finally {
            if (attemptSession && !succeeded) {
              if (unsubscribe === attemptUnsubscribe) unsubscribe = undefined;
              await guard.cleanup(async () => {
                attemptUnsubscribe?.();
                await disposeSubagentSession(attemptSession);
              });
              if (session === attemptSession) session = undefined;
            }
          }
        }
        if (callerAborted) {
          lastContent = "Aborted";
          details.status = "aborted";
        } else if (answer) {
          lastContent = answer;
          details.status = "done";
        } else {
          throw new Error(
            lastAttemptError ||
              "the isolated code_reviewer session finished without a usable answer",
          );
        }
        details.endedAt = Date.now();
        const report = appendRunDetails(lastContent, details);
        lastContent = report;
        emit();
        return { content: [{ type: "text", text: report }], details, usage };
      } catch (error) {
        if (callerAborted) return { content: [{ type: "text", text: "Aborted" }], details, usage };
        const failure = classifyRunFailure(error, callerAborted);
        const { message } = failure;
        details.status = failure.status;
        details.error = failure.error;
        details.endedAt = Date.now();
        lastContent = appendRunDetails(
          `## Verdict\nReview failed.\n\n## Findings\n- major — Review execution failed. Evidence: ${message}. Why it matters: the requested read-only review did not complete.\n\n## Validation\n- none\n\n## Scope check\nReview could not be completed.`,
          details,
        );
        emit();
        return { content: [{ type: "text", text: lastContent }], details, usage };
      } finally {
        if (signal && abortListenerAdded) signal.removeEventListener("abort", abortFromCaller);
        await guard.cleanup(async () => {
          unsubscribe?.();
          await disposeSubagentSession(session);
        });
      }
    },
  });
}
