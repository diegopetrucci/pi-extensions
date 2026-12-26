import {
  type ModelSelectionContext as SelectionContext,
  hasModelScope,
  getAutoSelectableModels,
  isModelInScope,
  findAvailableModel,
} from "./model-scope.ts";
import { PROVIDER_MODEL_PREFERENCES } from "./model-preferences.ts";
import { type ModelPreferences, orderModels } from "./model-ranking.ts";
import {
  type ThinkingLevel,
  type ThinkingLevelMap,
  THINKING_LEVELS,
  parseThinkingLevel,
  parseModelPreference,
  withThinking,
  resolveThinking,
  selectionThinking,
  appendThinkingLevelClampReason,
} from "./subagent-thinking.ts";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { Usage } from "@earendil-works/pi-ai";
import {
  getAgentDir,
  getPackageDir,
  getMarkdownTheme,
  type AgentToolResult,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { Type, type TUnsafe } from "typebox";
import { SUBAGENT_MCP_TOOLS } from "./subagent-mcp.ts";

// Local helper: pi-ai 1.5 StringEnum no longer returns a TypeBox schema, which breaks Static inference.
function StringEnum<const T extends readonly string[]>(
  values: T,
  options: { description?: string; default?: T[number] } = {},
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: [...values],
    ...(options.description !== undefined && { description: options.description }),
    ...(options.default !== undefined && { default: options.default }),
  });
}

type PiModel = {
  provider: string;
  id: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  thinkingLevelMap?: ThinkingLevelMap;
};

type ModelSelectionContext = SelectionContext<PiModel>;

interface UsageStats {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h?: number;
  reasoning?: number;
  totalTokens: number;
  cost: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  /** Undefined = no usage recorded; true only if every record was provider-billed. */
  costFromProvider?: boolean;
  turns: number;
  contextTokens: number;
}

interface OracleSelection {
  modelRef: string;
  provider: string;
  modelId: string;
  modelName?: string;
  thinkingLevel: ThinkingLevel;
  requestedThinkingLevel?: ThinkingLevel;
  thinkingLevelClamped?: boolean;
  autoSelected: boolean;
  selectionReason: string;
}

interface OracleDetails extends OracleSelection {
  includeBash: boolean;
  usage: UsageStats;
  stderr: string;
  exitCode: number;
  durationMs: number;
  cwd: string;
}

interface OracleUiRun {
  task: string;
  includeBash: boolean;
  startedAt: number;
  selection?: OracleSelection;
  preview?: string;
}

interface OraclePreferences {
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

const READ_ONLY_TOOLS = ["read", "grep", "find", "ls", ...SUBAGENT_MCP_TOOLS];
const READ_ONLY_PLUS_BASH_TOOLS = ["read", "grep", "find", "ls", "bash", ...SUBAGENT_MCP_TOOLS];
const DEFAULT_THINKING_LEVEL: ThinkingLevel = "xhigh";
const COLLAPSED_LINE_LIMIT = 8;
const ORACLE_STATUS_ID = "oracle";
const ORACLE_WIDGET_ID = "oracle";
const ORACLE_CONFIG_FILE = "oracle.json";

const modelPreferences: ModelPreferences = {
  providers: PROVIDER_MODEL_PREFERENCES,
  versionSeparators: "dots",
};

const ORACLE_SYSTEM_PROMPT = [
  "You are Oracle, a high-reasoning coding assistant with access to read-only built-in tools and any configured MCP tools.",
  "Your job is analysis, debugging, planning, review, and second opinions.",
  "Use the available tools to inspect the repository and gather evidence.",
  "Never claim to have changed files or run mutating actions.",
  "If bash is available, use it only for non-mutating inspection commands.",
  "Configured MCP tools are available and run without confirmation inside this subagent. Use them only to gather evidence or context. Avoid side-effecting MCP actions unless the task explicitly asks for them.",
  "Be concrete. Reference file paths, symbols, commands, and risks when helpful.",
  "Prefer short sections and finish with a concise 'Bottom line' summary.",
].join("\n");

const OracleParams = Type.Object({
  task: Type.String({
    description:
      "Question or task for the oracle. Include enough context for a stand-alone review or analysis.",
  }),
  includeBash: Type.Optional(
    Type.Boolean({
      description:
        "Allow non-mutating bash inspection in addition to read/grep/find/ls. Default: false.",
      default: false,
    }),
  ),
  model: Type.Optional(
    Type.String({
      description:
        "Optional exact model or model pattern override. If omitted, the extension picks the strongest reasoning model on the current provider/subscription.",
    }),
  ),
  thinkingLevel: Type.Optional(
    StringEnum(THINKING_LEVELS, {
      description:
        "Optional reasoning level override for the oracle subprocess. Defaults request xhigh for reasoning models (base GPT-5.6/6/6.1 Sol models request high instead) and off for non-reasoning models, then clamp to matched model capabilities.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({ description: "Optional working directory for the oracle subprocess." }),
  ),
});

function createEmptyUsage(): UsageStats {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    costInput: 0,
    costOutput: 0,
    costCacheRead: 0,
    costCacheWrite: 0,
    turns: 0,
    contextTokens: 0,
  };
}

function cloneUsageStats(stats: UsageStats): UsageStats {
  return { ...stats };
}

function mergeUsageStats(target: UsageStats, source: UsageStats | undefined): UsageStats {
  if (!source) return target;
  target.input += source.input;
  target.output += source.output;
  target.cacheRead += source.cacheRead;
  target.cacheWrite += source.cacheWrite;
  if (source.cacheWrite1h !== undefined) {
    target.cacheWrite1h = (target.cacheWrite1h ?? 0) + source.cacheWrite1h;
  }
  if (source.reasoning !== undefined) {
    target.reasoning = (target.reasoning ?? 0) + source.reasoning;
  }
  target.totalTokens += source.totalTokens;
  target.cost += source.cost;
  target.costInput += source.costInput;
  target.costOutput += source.costOutput;
  target.costCacheRead += source.costCacheRead;
  target.costCacheWrite += source.costCacheWrite;
  if (source.costFromProvider !== undefined) {
    target.costFromProvider = (target.costFromProvider ?? true) && source.costFromProvider;
  }
  target.turns += source.turns;
  target.contextTokens = source.contextTokens || target.contextTokens;
  return target;
}

function usageStatsToToolUsage(stats: UsageStats): Usage {
  return {
    input: stats.input,
    output: stats.output,
    cacheRead: stats.cacheRead,
    cacheWrite: stats.cacheWrite,
    ...(stats.cacheWrite1h !== undefined ? { cacheWrite1h: stats.cacheWrite1h } : {}),
    ...(stats.reasoning !== undefined ? { reasoning: stats.reasoning } : {}),
    totalTokens: stats.totalTokens,
    cost: {
      input: stats.costInput,
      output: stats.costOutput,
      cacheRead: stats.costCacheRead,
      cacheWrite: stats.costCacheWrite,
      total: stats.cost,
      ...(stats.costFromProvider === true ? { totalFromProvider: true } : {}),
    },
  };
}

function addUsageStats(
  target: UsageStats,
  source: Usage | undefined,
  options: { countTurn?: boolean; updateContextTokens?: boolean } = {},
): void {
  if (!source) return;
  if (options.countTurn) target.turns += 1;
  target.input += source.input || 0;
  target.output += source.output || 0;
  target.cacheRead += source.cacheRead || 0;
  target.cacheWrite += source.cacheWrite || 0;
  if (source.cacheWrite1h !== undefined) {
    target.cacheWrite1h = (target.cacheWrite1h ?? 0) + source.cacheWrite1h;
  }
  if (source.reasoning !== undefined) {
    target.reasoning = (target.reasoning ?? 0) + source.reasoning;
  }
  target.totalTokens += source.totalTokens || 0;
  target.cost += source.cost?.total || 0;
  target.costInput += source.cost?.input || 0;
  target.costOutput += source.cost?.output || 0;
  target.costCacheRead += source.cost?.cacheRead || 0;
  target.costCacheWrite += source.cost?.cacheWrite || 0;
  target.costFromProvider =
    (target.costFromProvider ?? true) && source.cost?.totalFromProvider === true;
  if (options.updateContextTokens) {
    target.contextTokens = source.totalTokens || target.contextTokens;
  }
}

function getOracleConfigPath(): string {
  return path.join(getAgentDir(), "extensions", ORACLE_CONFIG_FILE);
}

async function readOraclePreferences(): Promise<OraclePreferences> {
  try {
    const raw = await fs.readFile(getOracleConfigPath(), "utf8");
    const parsed = JSON.parse(raw) as {
      model?: unknown;
      defaultModel?: unknown;
      thinkingLevel?: unknown;
      defaultThinkingLevel?: unknown;
    };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object.");
    }
    for (const key of ["model", "defaultModel"] as const) {
      if (parsed[key] !== undefined && !parseModelPreference(parsed[key]).model)
        throw new Error(`Invalid ${key}.`);
    }
    for (const key of ["thinkingLevel", "defaultThinkingLevel"] as const) {
      if (parsed[key] !== undefined && !parseThinkingLevel(parsed[key]))
        throw new Error(`Invalid ${key}.`);
    }
    return {
      model:
        parseModelPreference(parsed.model).model ?? parseModelPreference(parsed.defaultModel).model,
      thinkingLevel:
        parseThinkingLevel(parsed.thinkingLevel) ??
        parseThinkingLevel(parsed.defaultThinkingLevel) ??
        parseModelPreference(parsed.model).thinkingLevel ??
        parseModelPreference(parsed.defaultModel).thinkingLevel,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

async function writeOraclePreferences(preferences: OraclePreferences): Promise<void> {
  const configPath = getOracleConfigPath();
  const config = {
    ...(preferences.model ? { model: preferences.model } : {}),
    ...(preferences.thinkingLevel ? { thinkingLevel: preferences.thinkingLevel } : {}),
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

function formatOraclePreferences(preferences: OraclePreferences): string {
  const model = preferences.model ?? "auto";
  const thinkingLevel = preferences.thinkingLevel ?? "auto";
  return `Oracle defaults: model=${model}, thinkingLevel=${thinkingLevel}. Config: ${getOracleConfigPath()}`;
}

function notifyCommand(ctx: any, message: string, kind = "info"): void {
  if (ctx.hasUI && ctx.ui) ctx.ui.notify(message, kind);
  else if (kind === "error") console.error(message);
  else console.log(message);
}

function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1000000).toFixed(1)}M`;
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
  return `${(durationMs / 60_000).toFixed(1)}m`;
}

function formatUsage(stats: UsageStats): string {
  const parts: string[] = [];
  if (stats.turns) parts.push(`${stats.turns} turn${stats.turns === 1 ? "" : "s"}`);
  if (stats.input) parts.push(`↑${formatTokens(stats.input)}`);
  if (stats.output) parts.push(`↓${formatTokens(stats.output)}`);
  if (stats.cacheRead) parts.push(`R${formatTokens(stats.cacheRead)}`);
  if (stats.cacheWrite) parts.push(`W${formatTokens(stats.cacheWrite)}`);
  if (stats.reasoning) parts.push(`T${formatTokens(stats.reasoning)}`);
  if (stats.cost) parts.push(`$${stats.cost.toFixed(4)}`);
  if (stats.contextTokens) parts.push(`ctx:${formatTokens(stats.contextTokens)}`);
  return parts.join(" ");
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (part && typeof part === "object" && (part as { type?: string }).type === "text") {
      const text = (part as { text?: string }).text;
      if (typeof text === "string" && text.trim()) parts.push(text);
    }
  }
  return parts.join("\n\n").trim();
}

// Errors that typically resolve on retry: provider overload, rate limiting,
// transient 5xx, gateway/network failures, and request timeouts. Keep this list
// pattern-based so we recognize variants across providers without enumerating them.
const TRANSIENT_ERROR_PATTERN =
  /\b(overload(?:ed)?|rate[ _-]?limit(?:ed)?|too many requests|429|500|502|503|504|bad gateway|service unavailable|gateway timeout|temporarily unavailable|timed?[ _-]?out|timeout|econnreset|econnrefused|etimedout|enetunreach|socket hang up|fetch failed)\b/i;

function isTransientErrorMessage(message: string): boolean {
  return TRANSIENT_ERROR_PATTERN.test(message);
}

// A model the catalog advertises but the active provider/subscription cannot
// serve surfaces as a not-found/404-style error (legacy snapshots or
// access-gated tiers). These are NOT transient: the same model keeps failing,
// so callers should fall back to a different model instead of retrying it.
const MODEL_AVAILABILITY_ERROR_PATTERN =
  /\b(?:404|403|(?:model_)?not_found(?:_error)?|model_not_available|no such model|unknown model|unsupported model|invalid model)\b/i;
const MODEL_ACCESS_PATTERN =
  /\b(?:not found|does not exist|not available|unavailable|forbidden|access[ _-]?denied|permission[ _-]?denied|not[ _-]?entitled|do(?:es)? not have access)\b/i;

function isModelAvailabilityError(message: string | undefined): boolean {
  if (!message) return false;
  if (isTransientErrorMessage(message)) return false;
  return (
    MODEL_AVAILABILITY_ERROR_PATTERN.test(message) ||
    (/\bmodel\b/i.test(message) && MODEL_ACCESS_PATTERN.test(message))
  );
}

function formatOracleModelError(
  stopReason: "error" | "aborted",
  errorMessage: string | undefined,
): string {
  const trimmed = errorMessage?.trim();
  if (stopReason === "aborted") {
    return trimmed ? `Oracle model turn aborted: ${trimmed}` : "Oracle model turn aborted.";
  }
  if (!trimmed) return "Oracle model error (no detail provided by provider).";
  const base = `Oracle model error: ${trimmed}`;
  return isTransientErrorMessage(trimmed) ? `${base} (transient; retry may succeed)` : base;
}

function shorten(text: string, max: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= max) return singleLine;
  return `${singleLine.slice(0, Math.max(1, max - 3))}...`;
}

function getPiInvocation(args: string[]): { command: string; args: string[] } {
  const execName = path.basename(process.execPath).toLowerCase();
  if (/^pi(\.exe)?$/.test(execName) || process.argv[1]?.startsWith("/$bunfs/root/")) {
    return { command: process.execPath, args };
  }

  // In an SDK host argv[1] belongs to the embedding app. Use Pi's installed entry point.
  if (/^(node(?:js)?|bun)(\.exe)?$/.test(execName)) {
    const packageDir = getPackageDir();
    for (const entry of ["dist/bundle/cli.js", "dist/cli.js"]) {
      const cli = path.join(packageDir, entry);
      if (existsSync(cli)) return { command: process.execPath, args: [cli, ...args] };
    }
  }

  return { command: "pi", args };
}

function isGptSolModel(model: PiModel | undefined): boolean {
  if (!model) return false;
  return /\bgpt-(?:5\.6|6|6\.1)-sol(?:[:-]batch)?(?:\s|$)/i.test(`${model.id} ${model.name ?? ""}`);
}

function resolveThinkingLevel(model: PiModel | undefined, override: ThinkingLevel | undefined) {
  return resolveThinking(model, override, isGptSolModel(model) ? "high" : DEFAULT_THINKING_LEVEL);
}

function toOracleSelection(
  model: PiModel,
  thinkingLevelOverride: ThinkingLevel | undefined,
  reason: string,
): OracleSelection {
  const thinking = resolveThinkingLevel(model, thinkingLevelOverride);
  return {
    modelRef: `${model.provider}/${model.id}`,
    provider: model.provider,
    modelId: model.id,
    modelName: model.name,
    ...selectionThinking(thinking),
    autoSelected: true,
    selectionReason: appendThinkingLevelClampReason(reason, thinking),
  };
}

function buildSessionFallbackSelection(
  ctx: ModelSelectionContext,
  thinkingLevelOverride: ThinkingLevel | undefined,
): OracleSelection | undefined {
  const model = ctx.model;
  if (!model || !isModelInScope(ctx, model)) return undefined;
  return toOracleSelection(
    model,
    thinkingLevelOverride,
    `Used the current session model ${model.provider}/${model.id} as a final fallback.`,
  );
}

function withFallbackReason(
  selection: OracleSelection,
  previous: OracleSelection,
): OracleSelection {
  return {
    ...selection,
    selectionReason: `${selection.selectionReason} (Fell back from ${previous.modelRef} after a model-availability error.)`,
  };
}

async function selectOracleModel(
  ctx: ModelSelectionContext,
  thinkingLevelOverride?: ThinkingLevel,
): Promise<
  | { ok: true; selection: OracleSelection; ordered: OracleSelection[] }
  | { ok: false; error: string }
> {
  const available = await getAutoSelectableModels(ctx);
  if (available.length === 0) {
    return {
      ok: false,
      error: hasModelScope(ctx)
        ? "No authenticated models are available in the current session model scope. Adjust the scope, log in, or configure an API key."
        : "No authenticated models are available. Log in or configure an API key first.",
    };
  }

  const currentProvider = ctx.model?.provider;
  const sameProvider = currentProvider
    ? available.filter((model) => model.provider === currentProvider)
    : [];
  const sameProviderReasoning = sameProvider.filter((model) => model.reasoning);
  const allReasoning = available.filter((model) => model.reasoning);

  let candidates = sameProviderReasoning;
  let reason = "Selected the top-ranked reasoning model on the current provider.";
  let providerForPreferences = currentProvider;

  if (candidates.length === 0 && sameProvider.length > 0) {
    candidates = sameProvider;
    reason =
      "The current provider has no reasoning models available, so the top-ranked model on that provider was used.";
  } else if (candidates.length === 0 && allReasoning.length > 0) {
    candidates = allReasoning;
    providerForPreferences = undefined;
    const explanation = currentProvider
      ? `The current provider ${currentProvider} had no eligible models${hasModelScope(ctx) ? " in the session scope" : ""}`
      : "No current model/provider was active";
    reason = `${explanation}, so the top-ranked reasoning model across all available providers was used.`;
  } else if (candidates.length === 0) {
    candidates = available;
    providerForPreferences = undefined;
    reason =
      "No reasoning models were available, so the top-ranked model across all available providers was used.";
  }

  const { preferred, orderedModels } = orderModels(
    candidates,
    modelPreferences,
    providerForPreferences,
  );

  const ordered = orderedModels.map((model, index) =>
    toOracleSelection(
      model,
      thinkingLevelOverride,
      index === 0
        ? preferred
          ? `Selected ${model.id} via the hardcoded preference list for ${model.provider}.`
          : reason
        : `Auto-selected ${model.provider}/${model.id} as a lower-ranked fallback.`,
    ),
  );

  return { ok: true, selection: ordered[0], ordered };
}

function updateOracleUi(ctx: ExtensionContext, activeRuns: Map<string, OracleUiRun>): void {
  if (!ctx.hasUI) return;
  const theme = ctx.ui.theme;
  if (activeRuns.size === 0) {
    ctx.ui.setStatus(ORACLE_STATUS_ID, undefined);
    ctx.ui.setWidget(ORACLE_WIDGET_ID, undefined);
    return;
  }

  const runs = [...activeRuns.values()].sort((a, b) => b.startedAt - a.startedAt);
  const primary = runs[0];
  const activeCount = runs.length;
  const modelText = primary.selection?.modelId ?? "selecting…";
  const thinkingText =
    primary.selection?.thinkingLevel && primary.selection.thinkingLevel !== "off"
      ? ` ${primary.selection.thinkingLevel}`
      : "";
  const elapsed = formatDuration(Date.now() - primary.startedAt);
  const mode = primary.includeBash ? "read-only+bash" : "read-only";
  const status =
    theme.fg("accent", "🔮 oracle") +
    theme.fg("dim", ` ${modelText}${thinkingText} · ${mode} · ${elapsed}`) +
    (activeCount > 1 ? theme.fg("warning", ` · ${activeCount} active`) : "");
  ctx.ui.setStatus(ORACLE_STATUS_ID, status);

  const lines = [
    `🔮 Oracle ${activeCount > 1 ? `(${activeCount} active)` : ""}`.trim(),
    `${primary.selection?.modelRef ?? "selecting model…"} · ${mode} · ${elapsed}`,
    `task: ${shorten(primary.task, 110)}`,
  ];
  if (primary.preview && primary.preview.trim())
    lines.push(`preview: ${shorten(primary.preview, 110)}`);
  ctx.ui.setWidget(ORACLE_WIDGET_ID, lines, { placement: "belowEditor" });
}

async function runOracle(
  selection: OracleSelection,
  params: { task: string; includeBash?: boolean; cwd?: string },
  signal: AbortSignal | undefined,
  onUpdate:
    | ((result: { content: Array<{ type: "text"; text: string }>; details: OracleDetails }) => void)
    | undefined,
  defaultCwd: string,
  spawnImpl: typeof spawn = spawn,
): Promise<
  | { ok: true; output: string; details: OracleDetails }
  | { ok: false; error: string; details: OracleDetails; modelUnavailable?: boolean }
> {
  const cwd = params.cwd ?? defaultCwd;
  const includeBash = params.includeBash ?? false;
  const tools = includeBash ? READ_ONLY_PLUS_BASH_TOOLS : READ_ONLY_TOOLS;
  const startedAt = Date.now();
  const usage = createEmptyUsage();
  let currentText = "";
  let finalOutput = "";
  let stderr = "";

  let lastStopReason: string | undefined;
  let lastErrorMessage: string | undefined;

  const details: OracleDetails = {
    ...selection,
    includeBash,
    usage,
    stderr,
    exitCode: 0,
    durationMs: 0,
    cwd,
  };

  const emit = () => {
    details.stderr = stderr;
    details.durationMs = Date.now() - startedAt;
    onUpdate?.({
      content: [{ type: "text", text: currentText || finalOutput || "Consulting oracle..." }],
      details,
    });
  };

  const modelArg = withThinking(selection.modelRef, selection.thinkingLevel);
  const args = [
    "--mode",
    "json",
    "-p",
    "--no-session",
    "--model",
    modelArg,
    "--tools",
    tools.join(","),
    "--append-system-prompt",
    ORACLE_SYSTEM_PROMPT,
    params.task,
  ];

  const invocation = getPiInvocation(args);
  let wasAborted = false;

  const exitStatus = await new Promise<number | NodeJS.Signals>((resolve) => {
    const proc = spawnImpl(invocation.command, invocation.args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "";
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");

    const processLine = (line: string) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      if (!event || typeof event !== "object" || Array.isArray(event)) return;

      if (event.type === "message_start" && event.message?.role === "assistant") {
        // A later assistant turn supersedes any earlier tool/intermediate answer.
        // Keep only the current message so a tool-only final turn cannot return stale text.
        currentText = "";
        finalOutput = "";
        lastStopReason = undefined;
        lastErrorMessage = undefined;
        emit();
        return;
      }

      if (event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") {
        currentText += event.assistantMessageEvent.delta ?? "";
        emit();
        return;
      }

      if (event.type === "message_end" && event.message?.role === "assistant") {
        finalOutput = extractTextFromContent(event.message.content) || currentText;
        currentText = "";

        const stopReason = event.message.stopReason;
        lastStopReason = typeof stopReason === "string" ? stopReason : undefined;
        const errorMessageField = event.message.errorMessage;
        lastErrorMessage = typeof errorMessageField === "string" ? errorMessageField : undefined;

        addUsageStats(usage, event.message.usage as Usage | undefined, {
          countTurn: true,
          updateContextTokens: true,
        });
        emit();
        return;
      }

      if (event.type === "compaction_end") {
        addUsageStats(usage, event.result?.usage as Usage | undefined);
      }
    };

    proc.stdout.on("data", (data) => {
      buffer += stdoutDecoder.write(data);
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) processLine(line);
    });

    proc.stderr.on("data", (data) => {
      stderr += stderrDecoder.write(data);
      emit();
    });

    let closed = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let abortListener: (() => void) | undefined;

    const childHasExited = () => proc.exitCode !== null || proc.signalCode !== null;
    const clearEscalation = () => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };
    const cleanup = () => {
      clearEscalation();
      if (signal && abortListener) {
        signal.removeEventListener("abort", abortListener);
        abortListener = undefined;
      }
    };

    proc.on("exit", () => {
      clearEscalation();
    });

    proc.on("close", (code, exitSignal) => {
      closed = true;
      cleanup();
      buffer += stdoutDecoder.end();
      stderr += stderrDecoder.end();
      if (buffer.trim()) processLine(buffer);
      resolve(exitSignal ?? code ?? 1);
    });

    proc.on("error", (error) => {
      cleanup();
      stderr += `${error instanceof Error ? error.message : String(error)}\n`;
      resolve(1);
    });

    if (signal) {
      abortListener = () => {
        wasAborted = true;
        proc.kill("SIGTERM");
        if (closed || childHasExited()) return;
        killTimer = setTimeout(() => {
          if (!closed && !childHasExited()) proc.kill("SIGKILL");
        }, 5000);
      };
      if (signal.aborted) abortListener();
      else signal.addEventListener("abort", abortListener, { once: true });
    }
  });

  details.stderr = stderr.trim();
  details.exitCode = typeof exitStatus === "number" ? exitStatus : 1;
  details.durationMs = Date.now() - startedAt;

  if (wasAborted) {
    if (details.exitCode === 0) details.exitCode = 1;
    return { ok: false, error: "Oracle was aborted.", details };
  }

  if (typeof exitStatus === "string") {
    return { ok: false, error: `Oracle subprocess terminated by ${exitStatus}.`, details };
  }

  // The pi subprocess in `--mode json` does not promote an errored assistant
  // turn to a non-zero exit code or stderr; the error is only carried on the
  // streamed assistant message via stopReason/errorMessage. Surface that here
  // so callers can distinguish transient provider errors from a genuinely
  // empty response.
  if (lastStopReason === "error" || lastStopReason === "aborted") {
    if (details.exitCode === 0) details.exitCode = 1;
    return {
      ok: false,
      error: formatOracleModelError(lastStopReason, lastErrorMessage),
      modelUnavailable: lastStopReason === "error" && isModelAvailabilityError(lastErrorMessage),
      details,
    };
  }

  if (lastStopReason === "toolUse" || lastStopReason === "length") {
    if (details.exitCode === 0) details.exitCode = 1;
    const explanation =
      lastStopReason === "toolUse"
        ? "Oracle stopped after a tool call without a final answer."
        : "Oracle reached the output token limit before completing its answer.";
    return {
      ok: false,
      error: exitStatus !== 0 && details.stderr ? details.stderr : explanation,
      details,
    };
  }

  if (exitStatus !== 0) {
    return {
      ok: false,
      error: details.stderr || finalOutput || "Oracle subprocess failed.",
      details,
    };
  }

  if (!finalOutput.trim()) {
    details.exitCode = 1;
    return {
      ok: false,
      error: details.stderr || "Oracle finished without returning any text.",
      details,
    };
  }

  return {
    ok: true,
    output: finalOutput.trim(),
    details,
  };
}

function renderCollapsedText(text: string, lineLimit = COLLAPSED_LINE_LIMIT): string {
  const lines = text.trim().split("\n");
  if (lines.length <= lineLimit) return lines.join("\n");
  return [...lines.slice(0, lineLimit), `... (${lines.length - lineLimit} more lines)`].join("\n");
}

type OracleExtensionDeps = {
  spawnImpl?: typeof spawn;
};

export const __test__ = {
  modelPreferences,
  addUsageStats,
  createEmptyUsage,
  mergeUsageStats,
  usageStatsToToolUsage,
  buildSessionFallbackSelection,
  createOracleExtension,
  findAvailableModel,
  isModelAvailabilityError,
  parseModelPreference,
  runOracle,
  resolveThinkingLevel,
  selectOracleModel,
};

function formatExpandHint(
  theme: { fg(color: any, text: string): string },
  context?: { keyHint?: (keybinding: any, description: string) => string },
): string {
  if (typeof context?.keyHint !== "function") return theme.fg("muted", "(Ctrl+O to expand)");
  return `${theme.fg("muted", "(")}${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
}

export default function oracleExtension(pi: ExtensionAPI) {
  createOracleExtension(pi);
}

function createOracleExtension(pi: ExtensionAPI, deps: OracleExtensionDeps = {}) {
  const spawnImpl = deps.spawnImpl ?? spawn;
  const activeRuns = new Map<string, OracleUiRun>();
  let preferences: OraclePreferences = {};
  let preferenceError: string | undefined;
  let processOnly = false;

  pi.on("session_start", async (_event, ctx) => {
    preferenceError = undefined;
    processOnly = false;
    try {
      preferences = await readOraclePreferences();
    } catch (error) {
      const detail =
        error instanceof SyntaxError
          ? "Invalid JSON."
          : error instanceof Error
            ? error.message
            : String(error);
      const message = `Could not read Oracle preferences at ${getOracleConfigPath()}: ${detail} Fix the configuration and reload.`;
      // A non-directory parent means no file can exist. Keep process-only settings usable.
      processOnly = (error as NodeJS.ErrnoException).code === "ENOTDIR";
      if (processOnly) preferences = {};
      else preferenceError = message;
      notifyCommand(ctx, message, "error");
    }
    activeRuns.clear();
    updateOracleUi(ctx, activeRuns);
  });

  pi.registerCommand("oracle", {
    description: "Configure Oracle default model and thinking level for future oracle tool calls",
    getArgumentCompletions: (prefix) => {
      // Pi replaces the entire argument prefix, including the action and trailing space.
      const [action, query, extra] = prefix.trimStart().toLowerCase().split(/\s+/);
      if (extra !== undefined) return null;
      let values: readonly string[];
      if (query === undefined) values = ["status", "model", "thinking", "clear"];
      else if (action === "thinking") values = ["auto", ...THINKING_LEVELS];
      else if (action === "clear") values = ["all", "model", "thinking"];
      else if (action === "model") values = ["auto"];
      else return null;

      const matches = values.filter((value) => value.startsWith(query ?? action));
      return matches.length > 0
        ? matches.map((label) => ({
            label,
            value: query === undefined ? label : `${action} ${label}`,
          }))
        : null;
    },
    handler: async (args, ctx) => {
      if (preferenceError) return notifyCommand(ctx, preferenceError, "error");
      const raw = args.trim();
      const tokens = raw ? raw.split(/\s+/) : [];
      const [command = "status", ...rest] = tokens;
      const action = command.toLowerCase();
      const configPath = getOracleConfigPath();

      const save = async (next: OraclePreferences): Promise<string | undefined> => {
        preferences = next;
        if (processOnly)
          return `Preference changed for this process, but could not save ${configPath}. Fix the configuration directory and reload.`;
        try {
          await writeOraclePreferences(preferences);
          return undefined;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return `Preference changed for this process, but could not save ${configPath}: ${message}`;
        }
      };

      if (action === "status" || action === "show") {
        notifyCommand(ctx, formatOraclePreferences(preferences));
        return;
      }

      if (action === "model") {
        const model = rest.join(" ").trim();
        const normalizedModelAction = model.toLowerCase();
        if (!model) {
          notifyCommand(ctx, "Usage: /oracle model <provider/model|auto>", "warning");
          return;
        }
        if (
          normalizedModelAction === "auto" ||
          normalizedModelAction === "clear" ||
          normalizedModelAction === "default"
        ) {
          const warning = await save({ ...preferences, model: undefined });
          notifyCommand(
            ctx,
            `Oracle default model cleared; future oracle calls will auto-select. ${warning ?? formatOraclePreferences(preferences)}`,
            warning ? "warning" : "info",
          );
          return;
        }
        const parsedModel = parseModelPreference(model);
        const next = {
          ...preferences,
          model: parsedModel.model,
          thinkingLevel: parsedModel.thinkingLevel ?? preferences.thinkingLevel,
        };
        const warning = await save(next);
        notifyCommand(
          ctx,
          `Oracle default model set to ${parsedModel.model}. ${warning ?? formatOraclePreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "thinking" || action === "think" || action === "thinking-level") {
        const value = rest[0]?.trim().toLowerCase();
        if (!value) {
          notifyCommand(
            ctx,
            `Usage: /oracle thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        if (value === "auto" || value === "clear" || value === "default") {
          const warning = await save({ ...preferences, thinkingLevel: undefined });
          notifyCommand(
            ctx,
            `Oracle default thinking level cleared; future oracle calls will use built-in defaults. ${warning ?? formatOraclePreferences(preferences)}`,
            warning ? "warning" : "info",
          );
          return;
        }
        const thinkingLevel = parseThinkingLevel(value);
        if (!thinkingLevel) {
          notifyCommand(
            ctx,
            `Usage: /oracle thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        const warning = await save({ ...preferences, thinkingLevel });
        notifyCommand(
          ctx,
          `Oracle default thinking level set to ${thinkingLevel}. ${warning ?? formatOraclePreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "clear" || action === "reset") {
        const target = rest[0]?.trim().toLowerCase() || "all";
        let next: OraclePreferences;
        if (target === "all") next = {};
        else if (target === "model") next = { ...preferences, model: undefined };
        else if (target === "thinking" || target === "thinking-level")
          next = { ...preferences, thinkingLevel: undefined };
        else {
          notifyCommand(ctx, "Usage: /oracle clear [all|model|thinking]", "warning");
          return;
        }
        const warning = await save(next);
        notifyCommand(
          ctx,
          `Oracle defaults cleared (${target}). ${warning ?? formatOraclePreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      notifyCommand(
        ctx,
        `Usage: /oracle status | model <provider/model|auto> | thinking <${THINKING_LEVELS.join("|")}|auto> | clear [all|model|thinking]`,
        "warning",
      );
    },
  });

  pi.registerCommand("oracle-model", {
    description: "Show which model the oracle would use right now",
    handler: async (_args, ctx) => {
      if (preferenceError) return notifyCommand(ctx, preferenceError, "error");
      const defaultModel = parseModelPreference(preferences.model);
      if (defaultModel.model) {
        const matched = await findAvailableModel(ctx, defaultModel.model);
        const thinking = resolveThinkingLevel(
          matched,
          preferences.thinkingLevel ?? defaultModel.thinkingLevel,
        );
        const modelRef = matched ? `${matched.provider}/${matched.id}` : defaultModel.model;
        const suffix = matched
          ? appendThinkingLevelClampReason("Configured default oracle model is active.", thinking)
          : "Configured default oracle model is active, but it was not matched against the authenticated model list.";
        notifyCommand(ctx, `Oracle: ${modelRef} (${thinking.effective}) — ${suffix}`);
        return;
      }
      const selectionResult = await selectOracleModel(ctx, preferences.thinkingLevel);
      if (!selectionResult.ok) {
        notifyCommand(ctx, selectionResult.error, "error");
        return;
      }

      const { selection } = selectionResult;
      const message = `Oracle: ${selection.modelRef} (${selection.thinkingLevel}) — ${selection.selectionReason}`;
      notifyCommand(ctx, message);
    },
  });

  pi.on("tool_result", async (event) => {
    if (event.toolName !== "oracle") return undefined;
    const details = event.details as OracleDetails | undefined;
    if ((details?.exitCode ?? 0) === 0) return undefined;
    return { isError: true };
  });

  pi.registerTool({
    name: "oracle",
    label: "Oracle",
    description:
      "Consult a separate oracle subprocess with read-only built-in tools and configured MCP tools for deep analysis, code review, debugging, planning, and second opinions.",
    promptSnippet:
      "Consult an oracle subprocess that auto-selects the strongest reasoning model on the current provider/subscription; exposes read-only built-in tools plus any configured MCP tools.",
    promptGuidelines: [
      "Use oracle sparingly when you want a second opinion, deeper analysis, code review, debugging help, or a higher-reasoning pass.",
      "Do not use oracle for routine low-value work; oracle is slower than the main agent.",
      "The oracle tool exposes read-only built-in tools (read, grep, find, and ls) plus any configured MCP tools; oracle includeBash adds the bash inspection tool.",
      "Set oracle includeBash only when the extra bash inspection tool is genuinely useful; keep oracle relying on read, grep, find, and ls otherwise.",
      "Configured MCP tools are available to oracle and run without confirmation inside the subagent; they may have side effects — use them only for gathering evidence, not for state-changing actions unless the task explicitly asks. MCP access requires host Pi >=1.0.4; older hosts degrade to no MCP, no error.",
      "The oracle tool requests xhigh by default for reasoning models (base GPT-5.6/6/6.1 Sol models request high instead); oracle defaults and explicit thinkingLevel overrides are clamped to the effective model-supported level when the model is matched.",
    ],
    parameters: OracleParams,

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const rawTask = (params as { task?: unknown }).task;
      const task = typeof rawTask === "string" ? rawTask.trim() : "";
      if (!task) throw new Error("Invalid parameters: expected task to be a non-empty string.");

      if (preferenceError) throw new Error(preferenceError);
      const explicitModel = parseModelPreference(params.model);
      const defaultModel = parseModelPreference(preferences.model);
      const configuredModel = explicitModel.model ?? defaultModel.model;
      const configuredThinkingLevel =
        params.thinkingLevel ??
        explicitModel.thinkingLevel ??
        preferences.thinkingLevel ??
        defaultModel.thinkingLevel;
      const uiRun: OracleUiRun = {
        task,
        includeBash: params.includeBash ?? false,
        startedAt: Date.now(),
      };
      activeRuns.set(toolCallId, uiRun);
      try {
        updateOracleUi(ctx, activeRuns);
        const attempts: OracleSelection[] = [];
        const seen = new Set<string>();
        const aggregateUsage = createEmptyUsage();
        const finalizeResult = (result: {
          content: Array<{ type: "text"; text: string }>;
          details: OracleDetails;
        }): AgentToolResult<OracleDetails> => ({
          ...result,
          details: { ...result.details, usage: cloneUsageStats(aggregateUsage) },
          usage: usageStatsToToolUsage(aggregateUsage),
        });
        const pushAttempt = (candidate: OracleSelection | undefined) => {
          if (!candidate) return;
          const key = `${candidate.provider}/${candidate.modelId}`.toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          attempts.push(candidate);
        };

        if (configuredModel) {
          const modelRef = configuredModel;
          const matched = await findAvailableModel(ctx, modelRef);
          const provider =
            matched?.provider ??
            (modelRef.includes("/") ? modelRef.split("/")[0] : (ctx.model?.provider ?? "unknown"));
          const modelId =
            matched?.id ??
            (modelRef.includes("/") ? modelRef.split("/").slice(1).join("/") : modelRef);
          const thinking = resolveThinkingLevel(matched, configuredThinkingLevel);
          const usedToolOverride = !!explicitModel.model;
          const selectionReason = matched
            ? appendThinkingLevelClampReason(
                usedToolOverride
                  ? "Used the explicit model override provided in the tool call."
                  : "Used the configured default oracle model.",
                thinking,
              )
            : usedToolOverride
              ? "Used the explicit model override provided in the tool call. The model was not matched against the authenticated model list, so the reasoning level fallback was applied."
              : "Used the configured default oracle model. The model was not matched against the authenticated model list, so the reasoning level fallback was applied.";
          pushAttempt({
            modelRef: matched ? `${matched.provider}/${matched.id}` : modelRef,
            provider,
            modelId,
            modelName: matched?.name,
            ...selectionThinking(thinking),
            autoSelected: false,
            selectionReason,
          });
        } else {
          const selectionResult = await selectOracleModel(ctx, configuredThinkingLevel);
          if (!selectionResult.ok) {
            return finalizeResult({
              content: [{ type: "text", text: selectionResult.error }],
              details: {
                modelRef: "",
                provider: ctx.model?.provider ?? "unknown",
                modelId: "",
                modelName: undefined,
                thinkingLevel: configuredThinkingLevel ?? DEFAULT_THINKING_LEVEL,
                autoSelected: true,
                selectionReason: selectionResult.error,
                includeBash: params.includeBash ?? false,
                usage: createEmptyUsage(),
                stderr: "",
                exitCode: 1,
                durationMs: 0,
                cwd: params.cwd ?? ctx.cwd,
              },
            });
          }
          for (const candidate of selectionResult.ordered) pushAttempt(candidate);
        }

        pushAttempt(buildSessionFallbackSelection(ctx, configuredThinkingLevel));

        const handleUpdate = (partial: {
          content: Array<{ type: "text"; text: string }>;
          details: OracleDetails;
        }) => {
          uiRun.preview = partial.content[0]?.text ?? uiRun.preview;
          updateOracleUi(ctx, activeRuns);
          onUpdate?.(partial);
        };

        for (let index = 0; ; index++) {
          const previous = index > 0 ? attempts[index - 1] : undefined;
          const attempt = previous
            ? withFallbackReason(attempts[index], previous)
            : attempts[index];
          uiRun.selection = attempt;
          updateOracleUi(ctx, activeRuns);

          const result = await runOracle(
            attempt,
            { ...params, task },
            signal,
            handleUpdate,
            ctx.cwd,
            spawnImpl,
          );
          mergeUsageStats(aggregateUsage, result.details.usage);
          if (result.ok) {
            return finalizeResult({
              content: [{ type: "text", text: result.output }],
              details: result.details,
            });
          }

          const canFallBack =
            index < attempts.length - 1 && result.modelUnavailable && !signal?.aborted;
          if (!canFallBack) {
            return finalizeResult({
              content: [{ type: "text", text: result.error }],
              details: result.details,
            });
          }
        }
      } finally {
        activeRuns.delete(toolCallId);
        updateOracleUi(ctx, activeRuns);
      }
    },

    renderCall(args, theme) {
      const rawTask = typeof args.task === "string" && args.task ? args.task : "Waiting for task…";
      const task = rawTask.length > 90 ? `${rawTask.slice(0, 90)}...` : rawTask;
      const mode = args.includeBash ? "read-only+bash" : "read-only";
      const override = args.model ? ` ${theme.fg("muted", `[${args.model}]`)}` : "";
      const thinking = args.thinkingLevel
        ? ` ${theme.fg("warning", `(${args.thinkingLevel})`)}`
        : "";
      return new Text(
        `${theme.fg("toolTitle", theme.bold("oracle "))}${theme.fg("accent", mode)}${override}${thinking}\n  ${theme.fg("dim", task)}`,
        0,
        0,
      );
    },

    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details as OracleDetails | undefined;
      const body = result.content[0]?.type === "text" ? result.content[0].text : "(no output)";
      if (!details) return new Text(body, 0, 0);

      const isError = !isPartial && (details.exitCode ?? 0) !== 0;
      const icon = isPartial
        ? theme.fg("warning", "⏳")
        : isError
          ? theme.fg("error", "✗")
          : theme.fg("success", "✓");
      const header = `${icon} ${theme.fg("toolTitle", theme.bold("oracle "))}${theme.fg("accent", details.modelRef || "(auto)")}`;
      const subheader = [
        details.thinkingLevel !== "off" ? details.thinkingLevel : undefined,
        details.includeBash ? "read-only+bash" : "read-only",
        formatDuration(details.durationMs),
      ]
        .filter(Boolean)
        .join(" · ");
      const usage = formatUsage(details.usage);

      if (!expanded) {
        let text = header;
        if (subheader) text += `\n${theme.fg("dim", subheader)}`;
        text += `\n\n${theme.fg("toolOutput", renderCollapsedText(body))}`;
        if (usage) text += `\n\n${theme.fg("dim", usage)}`;
        if (isError && details.stderr)
          text += `\n${theme.fg("error", renderCollapsedText(details.stderr, 4))}`;
        text += `\n${formatExpandHint(theme, context)}`;
        return new Text(text, 0, 0);
      }

      const container = new Container();
      container.addChild(new Text(header, 0, 0));
      if (subheader) container.addChild(new Text(theme.fg("dim", subheader), 0, 0));
      container.addChild(new Spacer(1));
      container.addChild(new Text(theme.fg("muted", "Selection"), 0, 0));
      container.addChild(new Text(theme.fg("dim", details.selectionReason), 0, 0));
      container.addChild(new Spacer(1));
      container.addChild(new Text(theme.fg("muted", "Output"), 0, 0));
      container.addChild(new Markdown(body.trim(), 0, 0, getMarkdownTheme()));
      if (usage) {
        container.addChild(new Spacer(1));
        container.addChild(new Text(theme.fg("muted", "Usage"), 0, 0));
        container.addChild(new Text(theme.fg("dim", usage), 0, 0));
      }
      if (details.stderr) {
        container.addChild(new Spacer(1));
        container.addChild(new Text(theme.fg("muted", "stderr"), 0, 0));
        container.addChild(
          new Text(
            isError ? theme.fg("error", details.stderr) : theme.fg("dim", details.stderr),
            0,
            0,
          ),
        );
      }
      return container;
    },
  });
}
