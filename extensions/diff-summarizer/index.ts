import * as fs from "node:fs/promises";
import { realpathSync } from "node:fs";
import * as path from "node:path";
import {
  resolveExistingDirectory,
  resolveToCwd,
  resolveThroughSymlinks,
  toolPathCandidates,
} from "./pi-tool-paths.ts";
import { createReadOnlyBash } from "./read-only-bash.ts";

import type { AgentSession, ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  createAgentSession,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import * as piCodingAgent from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { Usage } from "@earendil-works/pi-ai";

const MAX_TOOL_CALLS_TO_KEEP = 80;
const MAX_TURNS = 8;
const MAX_RUN_MS = 8 * 60 * 1000;
const DEFAULT_BASH_TIMEOUT_SECONDS = 30;
const DEFAULT_THINKING_LEVEL = "medium";
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

type ThinkingLevel = (typeof THINKING_LEVELS)[number];
type ThinkingLevelMap = Partial<Record<ThinkingLevel, unknown | null>>;

const SUBAGENT_MCP_TOOLS = [
  "mcp__*",
  "tool_search",
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
];

// Derive project-trust for the isolated subagent session from the host tool context.
// Fails closed: returns false if the host has not trusted the project, or if the subagent
// runs in a different directory (e.g. a temp workspace), preventing an untrusted project's
// .pi/mcp.json from being loaded by the MCP extension.
function resolveSubagentProjectTrusted(
  ctx: { cwd: string; isProjectTrusted(): boolean },
  subagentCwd: string,
): boolean {
  // Feature-detected for older Pi hosts that may lack isProjectTrusted.
  const hostTrusted =
    typeof (ctx as { isProjectTrusted?: unknown }).isProjectTrusted === "function"
      ? ctx.isProjectTrusted()
      : false;
  if (!hostTrusted) return false;
  try {
    return realpathSync(subagentCwd) === realpathSync(ctx.cwd);
  } catch {
    return false; // fail closed if realpath resolution fails
  }
}

function isSubagentMcpTool(toolName: string): boolean {
  return (
    toolName.startsWith("mcp__") ||
    toolName === "tool_search" ||
    toolName === "list_mcp_resources" ||
    toolName === "list_mcp_resource_templates" ||
    toolName === "read_mcp_resource"
  );
}

/** Returns true when v is a semver string >=1.0.4 (ignores prerelease; missing/garbage -> false). */
function isMcpCompatibleVersion(v: string | undefined): boolean {
  if (!v) return false;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m) return false;
  const major = Number(m[1]),
    minor = Number(m[2]),
    patch = Number(m[3]);
  if (major !== 1) return major > 1;
  if (minor !== 0) return minor > 0;
  return patch >= 4;
}

// Gated on VERSION >=1.0.4: on older hosts mcp__* allowlist entries are exact-name
// matches that resolve nothing, so spawning MCP servers provides no benefit.
function createMcpSubagentFactories(): ExtensionFactory[] {
  const ns = piCodingAgent as Record<string, unknown>;
  if (!isMcpCompatibleVersion(ns["VERSION"] as string | undefined)) return [];
  const factories: ExtensionFactory[] = [];
  const mcp = ns["createMcpExtension"];
  const toolSearch = ns["createToolSearchExtension"];
  if (typeof mcp === "function") factories.push((mcp as () => ExtensionFactory)());
  if (typeof toolSearch === "function") factories.push((toolSearch as () => ExtensionFactory)());
  return factories;
}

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
  createReadOnlyBash("Diff summarizer bash");

const DiffSummarizerParams = Type.Object({
  diff: Type.Optional(
    Type.String({
      description:
        "Optional diff or patch to summarize. When omitted, the current local git diff, staged diff, and untracked files are collected.",
    }),
  ),
  requirements: Type.Optional(
    Type.String({
      description:
        "Optional requirements, ticket text, or intent to check the diff against. When omitted, intent is inferred with low confidence.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({
      description:
        "Optional working directory (checkout) to summarize; defaults to the current session directory.",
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
  turns: number;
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

type AssistantLikeMessage = {
  role?: string;
  content?: unknown;
  stopReason?: unknown;
  errorMessage?: unknown;
  usage?: unknown;
};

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

function inspectFinalAssistant(
  messages: unknown[],
):
  | { ok: true; answer: string; stopReason?: string }
  | { ok: false; reason: string; stopReason?: string; errorMessage?: string } {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as AssistantLikeMessage;
    if (message?.role !== "assistant") continue;
    const stopReason = typeof message.stopReason === "string" ? message.stopReason.trim() : "";
    const errorMessage =
      typeof message.errorMessage === "string" ? message.errorMessage.trim() : "";
    const answer = Array.isArray(message.content)
      ? message.content
          .map((part) =>
            part &&
            typeof part === "object" &&
            (part as { type?: string }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string"
              ? (part as { text: string }).text
              : "",
          )
          .join("")
          .trim()
      : "";
    if (stopReason === "error")
      return {
        ok: false,
        reason: `diff_summarizer subagent error: ${errorMessage || "provider/model error"}`,
        stopReason,
        errorMessage,
      };
    if (stopReason === "aborted")
      return {
        ok: false,
        reason: "diff_summarizer subagent aborted before producing a usable answer",
        stopReason,
      };
    if (answer) return { ok: true, answer, stopReason: stopReason || undefined };
    return {
      ok: false,
      reason: stopReason
        ? `diff_summarizer subagent produced no final assistant text (stopReason: ${stopReason})`
        : "diff_summarizer subagent produced no final assistant text",
      stopReason: stopReason || undefined,
      errorMessage: errorMessage || undefined,
    };
  }
  return {
    ok: false,
    reason: "diff_summarizer subagent produced no assistant message",
  };
}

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

function isInside(parent: string, child: string): boolean {
  const parentResolved = path.resolve(parent);
  const childResolved = path.resolve(child);
  return (
    childResolved === parentResolved || childResolved.startsWith(`${parentResolved}${path.sep}`)
  );
}

async function assertToolPathInsideCwd(
  cwd: string,
  rawPath: unknown,
  toolName: string,
): Promise<string | undefined> {
  if (rawPath !== undefined && typeof rawPath !== "string")
    return `${toolName} path must be a string.`;
  // A path is allowed if it resolves inside EITHER the realpath'd root (root) OR
  // the lexical cwd (lexicalCwd), the latter covering a root whose realpath failed.
  const root = await fs.realpath(cwd).catch(() => path.resolve(cwd));
  const lexicalCwd = path.resolve(cwd);
  const escapes = (resolved: string) =>
    !isInside(root, resolved) && !isInside(lexicalCwd, resolved);
  try {
    const { strict, fallbacks } = toolPathCandidates(
      toolName,
      typeof rawPath === "string" ? rawPath : ".",
      cwd,
    );
    // Every strict candidate (as-written and Pi <=1.10 `@`/Unicode-space resolutions) is checked regardless of existence, following
    // symlinks through the nearest existing ancestor and dangling links.
    for (const candidate of strict) {
      const resolved = await resolveThroughSymlinks(candidate);
      if (escapes(resolved)) return `${toolName} is limited to the local checkout: ${resolved}`;
    }
    // Spelling-variant fallbacks (Pi uses one only if it exists): strict when lexically inside the checkout; otherwise
    // they only matter if they exist (they also rewrite the checkout's own name).
    for (const variant of fallbacks) {
      const lexicallyInside = isInside(root, variant) || isInside(lexicalCwd, variant);
      if (
        !lexicallyInside &&
        !(await fs.lstat(variant).then(
          () => true,
          () => false,
        ))
      )
        continue;
      const resolved = await resolveThroughSymlinks(variant);
      if (escapes(resolved)) return `${toolName} is limited to the local checkout: ${resolved}`;
    }
  } catch {
    return `${toolName} path could not be resolved safely.`;
  }
  return undefined;
}

function getUnsafePathPatternReason(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return `${label} must be a string.`;
  if (path.isAbsolute(value)) return `${label} must be relative to the local checkout.`;
  if (/(^|[/\\])\.\.(?:[/\\]|$)/.test(value))
    return `${label} must not traverse outside the local checkout.`;
  return undefined;
}

function createDiffSummarizerRuntimeGuardExtension(options: {
  cwd: string;
  maxTurns: number;
}): ExtensionFactory {
  return (pi) => {
    let currentTurn = 0;

    pi.on("turn_start", async (event) => {
      currentTurn = event.turnIndex;
    });

    pi.on("tool_call", async (event) => {
      if (!READ_ONLY_TOOL_NAMES.has(event.toolName) && !isSubagentMcpTool(event.toolName)) {
        return {
          block: true,
          reason: `diff_summarizer exposes read-only built-in tools and MCP tools; ${event.toolName} is not allowed.`,
        };
      }

      if (currentTurn >= options.maxTurns - 1) {
        return {
          block: true,
          reason: `Tool use is disabled on final diff_summarizer turn ${options.maxTurns}/${options.maxTurns}. Answer now with the evidence already gathered.`,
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
          text: `\n\n[diff_summarizer turn budget] turn ${Math.min(currentTurn + 1, options.maxTurns)}/${options.maxTurns}`,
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
  return `You are the diff summarizer, an isolated read-only agent running inside the diff-summarizer package. Your job is to produce a terse, high-signal summary of an existing change set for the caller and reviewers.\n\nWorking directory: ${options.cwd}\nTurn budget: ${options.maxTurns} turns total, including your final answer.\nWall-clock budget: ${options.maxRunSeconds} seconds.\n\nYou are read-only. Do not modify files, install dependencies, or use the network except through read-only gh. Available tools are read, grep, find, ls, and bash. Use the built-in read, grep, find, and ls tools for local file inspection. Use bash only for a single read-only git, gh, or pwd invocation. A runtime guard blocks write/edit tools, shell pipelines/control operators, redirection, mutating git/gh commands, npm/publish commands, path traversal outside the checkout, and other filesystem mutation. Configured MCP tools are also available and run without confirmation; use them only for read-only research or inspection within your assignment and avoid mutations; if a tool's side effects are uncertain, do not call it. MCP access requires host Pi >=1.0.4; on older hosts MCP tools are absent with no error.\n\n## Diff collection\n\nIf the caller provides an explicit diff, use it. Otherwise collect the local diff:\n\n1. Collect \`git diff --no-color\`, \`git diff --cached --no-color\`, and \`git status --short --untracked-files=all\`.\n2. If relevant untracked new files appear, inspect those files as needed so the summary covers them.\n3. If diff collection fails, say so in the final result and state what diff or instructions you need.\n\n## Scope and stop rules\n\n- Stay limited to the supplied diff or current local change set.\n- Focus on user-visible behavior, requirements fit, and review risk; do not drift into implementation planning, architecture redesign, or exhaustive file narration.\n- Stop once the main behavior changes, risky areas, and requirement status are covered.\n\n## Analysis\n\nFocus on behavior and risk, not file-by-file narration.\n\nIdentify:\n\n- Primary components touched.\n- User-visible or developer-visible behavior changes.\n- Configuration, data format, public API, dependency, or installer changes.\n- Security-sensitive or failure-prone areas.\n- Tests added/changed and whether they cover the risky logic.\n- Explicit requirements satisfied, violated, or unclear. If no requirements were supplied, label inferred intent as low confidence.\n\nReport blockers in your final result instead of asking questions; you cannot ask follow-up questions. A missing requirement or inaccessible diff that blocks the summary is such a blocker.\n\n## Output format\n\nKeep it short:\n\n- Diff source: \`git diff + git diff --cached\` or caller-provided.\n- Files touched: one line with directories and key files.\n- What changed: 2–6 bullets.\n- Risky areas touched: 2–8 bullets, each tied to evidence.\n- Requirements:\n  - Appears satisfied: ...\n  - Appears violated: ...\n  - Unclear from diff: ...`;
}

function buildUserPrompt(input: { diff?: string; requirements?: string }, cwd: string): string {
  return `Local checkout: ${cwd}\n\nCaller-provided diff:\n${input.diff?.trim() ? input.diff : "(not provided; collect the local diff as instructed)"}\n\nOptional requirements:\n${input.requirements?.trim() ? input.requirements : "(not provided; label inferred intent as low confidence)"}\n\nSummarize the change set using the required output format. Do not modify anything.`;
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

function appendRunDetails(report: string, details: RunDetails): string {
  const trimmed = report.trim();
  const toolSummary =
    details.toolCalls.length > 0 ? details.toolCalls.map(formatToolCall).join("; ") : "none";
  const duration = formatDuration((details.endedAt ?? Date.now()) - details.startedAt);
  const modelSummary = details.modelRef ? `model ${details.modelRef}` : "model unknown";
  const thinkingSummary = details.effectiveThinkingLevel
    ? `thinking ${details.effectiveThinkingLevel}${details.thinkingLevelNote ? ` (${details.thinkingLevelNote})` : ""}`
    : "thinking unknown";
  const suffix = `\n\n---\nRun details: ${modelSummary}; ${thinkingSummary}; ${details.turns} turn(s); ${details.toolCalls.length} tool call(s); duration ${duration}; cwd ${details.cwd}; tools ${toolSummary}.`;
  if (!trimmed)
    return `- Diff source: unknown\n- What changed: no summary was produced.\n- Requirements:\n  - Unclear from diff: the isolated diff_summarizer session returned no assistant text.${suffix}`;
  return `${trimmed}${suffix}`;
}

export const __test__ = {
  SUBAGENT_MCP_TOOLS,
  isMcpCompatibleVersion,
  resolveSubagentProjectTrusted,
  createMcpSubagentFactories,
  disposeSubagentSession,
  createDiffSummarizerRuntimeGuardExtension,
  assertToolPathInsideCwd,
  resolveRunCwd,
  buildSafeGitCommand,
  getBlockedBashReason,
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

async function resolveRunCwd(baseCwd: string, requested: unknown): Promise<string> {
  const base = path.resolve(baseCwd);
  if (requested === undefined) return base;
  if (typeof requested !== "string" || !requested.trim())
    throw new Error("Invalid parameters: expected cwd to be a non-empty string when provided.");
  let resolved: string | undefined;
  try {
    resolved = await resolveExistingDirectory(requested, base);
  } catch (error) {
    throw new Error(
      `Invalid parameters: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!resolved) {
    let shown = requested;
    try {
      shown = resolveToCwd(requested, base);
    } catch {
      // keep the raw string when resolution itself fails
    }
    throw new Error(`Invalid parameters: cwd is not an existing directory: ${shown}`);
  }
  return resolved;
}

export default function diffSummarizerExtension(pi: ExtensionAPI) {
  pi.on("tool_result", async (event) => {
    if (event.toolName !== "diff_summarizer") return undefined;
    const details = event.details as RunDetails | undefined;
    if (details?.status !== "error") return undefined;
    return { isError: true };
  });

  pi.registerTool({
    name: "diff_summarizer",
    label: "Diff summarizer",
    description:
      "Isolated read-only agent with read, grep, find, ls, guarded read-only bash, and configured MCP tools that summarizes a diff or the current local change set and highlights review risk hotspots.",
    promptSnippet:
      "Summarize a caller-provided diff or the current local git changes with an isolated read-only child agent; returns a terse summary of changes, risky areas, and requirement status with run details.",
    promptGuidelines: [
      "Use diff_summarizer to get a terse, high-signal summary of a change set before review; optionally pass a diff and the requirements to check against.",
      "diff_summarizer is read-only: it cannot edit files. Without a diff it collects git diff, git diff --cached, and git status in the checkout.",
    ],
    parameters: DiffSummarizerParams,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const cwd = await resolveRunCwd(ctx.cwd, params.cwd);

      const input = {
        diff: typeof params.diff === "string" ? params.diff : undefined,
        requirements: typeof params.requirements === "string" ? params.requirements : undefined,
      };
      const details: RunDetails = {
        status: "running",
        cwd,
        turns: 0,
        toolCalls: [],
        startedAt: Date.now(),
      };

      let lastContent = "(summarizing diff...)";
      let session: AgentSession | undefined;
      let unsubscribe: (() => void) | undefined;
      let runTimeout: NodeJS.Timeout | undefined;
      let abortListenerAdded = false;
      let callerAborted = Boolean(signal?.aborted);
      const usage = createEmptyUsage();

      const emit = () => {
        onUpdate?.({ content: [{ type: "text", text: lastContent }], details });
      };

      const abortForCleanup = () => {
        void session?.abort();
      };

      const abortFromCaller = () => {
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

        const model = ctx.model as PiModel | undefined;
        if (!model)
          throw new Error(
            "No active session model is available. Select a model before using diff_summarizer.",
          );

        const projectTrusted = resolveSubagentProjectTrusted(ctx, cwd);
        const isolatedSettingsManager = SettingsManager.inMemory({}, { projectTrusted });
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
            createDiffSummarizerRuntimeGuardExtension({
              cwd,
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

        await resourceLoader.reload();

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
          tools: ["read", "grep", "find", "ls", "bash", ...SUBAGENT_MCP_TOOLS],
        });
        session = created.session;
        // Connect extensions (MCP servers) before prompting. Feature-detected: Pi >=0.99.0.
        await (created.session as any).bindExtensions?.({ mode: "json" });
        unsubscribe = session.subscribe((event) => {
          addSessionEventUsage(usage, event);
          switch (event.type) {
            case "turn_end":
              details.turns += 1;
              emit();
              break;
            case "tool_execution_start":
              details.toolCalls.push({
                name: event.toolName,
                args: event.args,
              });
              if (details.toolCalls.length > MAX_TOOL_CALLS_TO_KEEP) {
                details.toolCalls.splice(0, details.toolCalls.length - MAX_TOOL_CALLS_TO_KEEP);
              }
              emit();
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
              abortForCleanup();
              reject(
                new Error(
                  `diff_summarizer timed out after ${Math.round(MAX_RUN_MS / 1000)} seconds.`,
                ),
              );
            }, MAX_RUN_MS);
          });
          await Promise.race([promptPromise, timeoutPromise]);
        }

        const outcome = inspectFinalAssistant(session.state.messages);
        if (outcome.ok) {
          lastContent = outcome.answer;
          details.status = "done";
        } else if (callerAborted) {
          lastContent = "Aborted";
          details.status = "aborted";
        } else {
          throw new Error(outcome.reason);
        }
        details.endedAt = Date.now();
        const report = appendRunDetails(lastContent, details);
        lastContent = report;
        emit();
        return { content: [{ type: "text", text: report }], details, usage };
      } catch (error) {
        const failure = classifyRunFailure(error, callerAborted);
        details.status = failure.status;
        details.error = failure.error;
        details.endedAt = Date.now();
        lastContent = appendRunDetails(
          `- Diff source: unknown\n- What changed: diff summary failed.\n- Requirements:\n  - Unclear from diff: diff_summarizer execution failed. Evidence: ${failure.message}.`,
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
        unsubscribe?.();
        await disposeSubagentSession(session);
      }
    },
  });
}
