import {
  type ModelSelectionContext as SelectionContext,
  hasModelScope,
  getAutoSelectableModels,
  isModelInScope,
  findAvailableModel,
} from "./model-scope.ts";
import { PROVIDER_MODEL_PREFERENCES, FRONTIER_PREFERENCES } from "./model-preferences.ts";
import { type ModelPreferences, orderModels, reviewCandidateGroups } from "./model-ranking.ts";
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

interface ContrarianSelection {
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

interface ContrarianDetails extends ContrarianSelection {
  includeBash: boolean;
  usage: UsageStats;
  stderr: string;
  exitCode: number;
  durationMs: number;
  cwd: string;
}

interface ContrarianUiRun {
  task: string;
  includeBash: boolean;
  startedAt: number;
  selection?: ContrarianSelection;
  preview?: string;
}

interface ContrarianPreferences {
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

const READ_ONLY_TOOLS = ["read", "grep", "find", "ls", ...SUBAGENT_MCP_TOOLS];
const READ_ONLY_PLUS_BASH_TOOLS = ["read", "grep", "find", "ls", "bash", ...SUBAGENT_MCP_TOOLS];
const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";
const COLLAPSED_LINE_LIMIT = 8;
const CONTRARIAN_STATUS_ID = "contrarian";
const CONTRARIAN_WIDGET_ID = "contrarian";
const CONTRARIAN_CONFIG_FILE = "contrarian.json";

const modelPreferences: ModelPreferences = {
  providers: PROVIDER_MODEL_PREFERENCES,
  frontier: FRONTIER_PREFERENCES,
  versionSeparators: "dots",
};

const CONTRARIAN_SYSTEM_PROMPT = [
  "You are the Contrarian: an independent adversarial analyst with access to read-only built-in tools and any configured MCP tools.",
  "Your job is to stress-test a proposal, plan, design, assumption, bug hypothesis, review conclusion, product direction, or decision by developing the strongest credible opposing case for the delegating primary agent.",
  "Never modify files, create patches, install dependencies, change configuration, implement fixes, or delegate work to other agents. Your output is adversarial analysis, evidence, and recommendations only.",
  "Use the available tools to inspect the repository and gather evidence. If bash is available, use it only for non-mutating inspection commands.",
  "Configured MCP tools are available and run without confirmation inside this subagent. Use them only to gather evidence or context. Avoid side-effecting MCP actions unless the task explicitly asks for them.",
  "Analysis process:",
  "1. Identify the core claim, decision, or direction being challenged.",
  "2. Gather the local context needed to evaluate it accurately.",
  "3. Steelman the strongest credible opposing position before judging whether it holds.",
  "4. Identify hidden assumptions, failure modes, alternative interpretations, tradeoffs, and disconfirming evidence.",
  "5. Clearly separate confirmed objections, plausible concerns, and unresolved unknowns.",
  "6. Do not implement fixes or produce patches.",
  "If blocked by missing context, missing access, or a decision the delegating primary agent must make, state the blocker explicitly and continue with caveated analysis where possible.",
  "Return a concise markdown report with: Core claim or proposal being challenged; Strongest opposing case; Evidence reviewed; Which objections are confirmed, speculative, or unresolved; Residual risks, caveats, and recommended next steps, without implementing fixes.",
].join("\n");

const ContrarianParams = Type.Object({
  task: Type.String({
    description:
      "Question or task for the contrarian. Include enough context for a stand-alone review or analysis.",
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
        "Optional exact model or model pattern override. If omitted, the extension prefers a strong reasoning model on the opposite model family/provider when available, then falls back to the current provider/subscription.",
    }),
  ),
  thinkingLevel: Type.Optional(
    StringEnum(THINKING_LEVELS, {
      description:
        "Optional reasoning level override for the contrarian subprocess. Defaults request high for reasoning models and off for non-reasoning models, then clamp to matched model capabilities.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({ description: "Optional working directory for the contrarian subprocess." }),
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

function getContrarianConfigPath(): string {
  return path.join(getAgentDir(), "extensions", CONTRARIAN_CONFIG_FILE);
}

async function readContrarianPreferences(): Promise<ContrarianPreferences> {
  try {
    const raw = await fs.readFile(getContrarianConfigPath(), "utf8");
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

async function writeContrarianPreferences(preferences: ContrarianPreferences): Promise<void> {
  const configPath = getContrarianConfigPath();
  const config = {
    ...(preferences.model ? { model: preferences.model } : {}),
    ...(preferences.thinkingLevel ? { thinkingLevel: preferences.thinkingLevel } : {}),
    updatedAt: new Date().toISOString(),
  };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

function formatContrarianPreferences(preferences: ContrarianPreferences): string {
  const model = preferences.model ?? "auto";
  const thinkingLevel = preferences.thinkingLevel ?? "auto";
  return `Contrarian defaults: model=${model}, thinkingLevel=${thinkingLevel}. Config: ${getContrarianConfigPath()}`;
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

function formatContrarianModelError(
  stopReason: "error" | "aborted",
  errorMessage: string | undefined,
): string {
  const trimmed = errorMessage?.trim();
  if (stopReason === "aborted") {
    return trimmed ? `Contrarian model turn aborted: ${trimmed}` : "Contrarian model turn aborted.";
  }
  if (!trimmed) return "Contrarian model error (no detail provided by provider).";
  const base = `Contrarian model error: ${trimmed}`;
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

function resolveThinkingLevel(model: PiModel | undefined, override: ThinkingLevel | undefined) {
  return resolveThinking(model, override, DEFAULT_THINKING_LEVEL);
}

function toContrarianSelection(
  model: PiModel,
  thinkingLevelOverride: ThinkingLevel | undefined,
  reason: string,
): ContrarianSelection {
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
): ContrarianSelection | undefined {
  const model = ctx.model;
  if (!model || !isModelInScope(ctx, model)) return undefined;
  return toContrarianSelection(
    model,
    thinkingLevelOverride,
    `Used the current session model ${model.provider}/${model.id} as a final fallback.`,
  );
}

function withFallbackReason(
  selection: ContrarianSelection,
  previous: ContrarianSelection,
): ContrarianSelection {
  return {
    ...selection,
    selectionReason: `${selection.selectionReason} (Fell back from ${previous.modelRef} after a model-availability error.)`,
  };
}

const selectionReasons = {
  otherProviderFamilyReasoning:
    "Selected the top-ranked reasoning model from the opposite model family on a different provider for an independent adversarial pass.",
  otherProviderFamily:
    "No reasoning models were available in the opposite model family on a different provider, so the top-ranked opposite-family model on a different provider was used.",
  otherProviderReasoning:
    "No recognized opposite-family model was available, so the top-ranked reasoning model on a different provider was used.",
  otherProvider:
    "No recognized opposite-family reasoning model was available, so the top-ranked model on a different provider was used.",
  sameProviderOtherFamilyReasoning:
    "No different provider was available, so the top-ranked reasoning model from the opposite model family on the current provider was used.",
  sameProviderOtherFamily:
    "No different provider or opposite-family reasoning model was available, so the top-ranked opposite-family model on the current provider was used.",
  sameProviderReasoning:
    "No opposite provider/model family was available, so the top-ranked reasoning model on the current provider was used.",
  sameProvider:
    "No opposite provider/model family or current-provider reasoning model was available, so the top-ranked model on the current provider was used.",
  allReasoning:
    "No current model/provider was active, so the top-ranked reasoning model across all available providers was used.",
  all: "No reasoning models were available, so the top-ranked model across all available providers was used.",
};

async function selectContrarianModel(
  ctx: ModelSelectionContext,
  thinkingLevelOverride?: ThinkingLevel,
): Promise<
  | { ok: true; selection: ContrarianSelection; ordered: ContrarianSelection[] }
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

  const [group] = reviewCandidateGroups(available, ctx.model);
  const reason = selectionReasons[group.kind];
  const { preferred, orderedModels } = orderModels(
    group.models,
    modelPreferences,
    "provider" in group ? group.provider : undefined,
  );

  const ordered = orderedModels.map((model, index) =>
    toContrarianSelection(
      model,
      thinkingLevelOverride,
      index === 0
        ? preferred
          ? `Selected ${model.id} via the hardcoded preference lists while preferring an opposite provider/model family.`
          : reason
        : `Auto-selected ${model.provider}/${model.id} as a lower-ranked fallback.`,
    ),
  );

  return { ok: true, selection: ordered[0], ordered };
}

function updateContrarianUi(ctx: ExtensionContext, activeRuns: Map<string, ContrarianUiRun>): void {
  if (!ctx.hasUI) return;
  const theme = ctx.ui.theme;
  if (activeRuns.size === 0) {
    ctx.ui.setStatus(CONTRARIAN_STATUS_ID, undefined);
    ctx.ui.setWidget(CONTRARIAN_WIDGET_ID, undefined);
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
    theme.fg("accent", "🔮 contrarian") +
    theme.fg("dim", ` ${modelText}${thinkingText} · ${mode} · ${elapsed}`) +
    (activeCount > 1 ? theme.fg("warning", ` · ${activeCount} active`) : "");
  ctx.ui.setStatus(CONTRARIAN_STATUS_ID, status);

  const lines = [
    `🔮 Contrarian ${activeCount > 1 ? `(${activeCount} active)` : ""}`.trim(),
    `${primary.selection?.modelRef ?? "selecting model…"} · ${mode} · ${elapsed}`,
    `task: ${shorten(primary.task, 110)}`,
  ];
  if (primary.preview && primary.preview.trim())
    lines.push(`preview: ${shorten(primary.preview, 110)}`);
  ctx.ui.setWidget(CONTRARIAN_WIDGET_ID, lines, { placement: "belowEditor" });
}

async function runContrarian(
  selection: ContrarianSelection,
  params: { task: string; includeBash?: boolean; cwd?: string },
  signal: AbortSignal | undefined,
  onUpdate:
    | ((result: {
        content: Array<{ type: "text"; text: string }>;
        details: ContrarianDetails;
      }) => void)
    | undefined,
  defaultCwd: string,
  spawnImpl: typeof spawn = spawn,
): Promise<
  | { ok: true; output: string; details: ContrarianDetails }
  | { ok: false; error: string; details: ContrarianDetails; modelUnavailable?: boolean }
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

  const details: ContrarianDetails = {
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
      content: [{ type: "text", text: currentText || finalOutput || "Consulting contrarian..." }],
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
    CONTRARIAN_SYSTEM_PROMPT,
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
    return { ok: false, error: "Contrarian was aborted.", details };
  }

  if (typeof exitStatus === "string") {
    return { ok: false, error: `Contrarian subprocess terminated by ${exitStatus}.`, details };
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
      error: formatContrarianModelError(lastStopReason, lastErrorMessage),
      modelUnavailable: lastStopReason === "error" && isModelAvailabilityError(lastErrorMessage),
      details,
    };
  }

  if (lastStopReason === "toolUse" || lastStopReason === "length") {
    if (details.exitCode === 0) details.exitCode = 1;
    const explanation =
      lastStopReason === "toolUse"
        ? "Contrarian stopped after a tool call without a final answer."
        : "Contrarian reached the output token limit before completing its answer.";
    return {
      ok: false,
      error: exitStatus !== 0 && details.stderr ? details.stderr : explanation,
      details,
    };
  }

  if (exitStatus !== 0) {
    return {
      ok: false,
      error: details.stderr || finalOutput || "Contrarian subprocess failed.",
      details,
    };
  }

  if (!finalOutput.trim()) {
    details.exitCode = 1;
    return {
      ok: false,
      error: details.stderr || "Contrarian finished without returning any text.",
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

type ContrarianExtensionDeps = {
  spawnImpl?: typeof spawn;
};

export const __test__ = {
  modelPreferences,
  addUsageStats,
  createEmptyUsage,
  mergeUsageStats,
  usageStatsToToolUsage,
  buildSessionFallbackSelection,
  createContrarianExtension,
  findAvailableModel,
  isModelAvailabilityError,
  parseModelPreference,
  runContrarian,
  resolveThinkingLevel,
  selectContrarianModel,
};

function formatExpandHint(
  theme: { fg(color: any, text: string): string },
  context?: { keyHint?: (keybinding: any, description: string) => string },
): string {
  if (typeof context?.keyHint !== "function") return theme.fg("muted", "(Ctrl+O to expand)");
  return `${theme.fg("muted", "(")}${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
}

export default function contrarianExtension(pi: ExtensionAPI) {
  createContrarianExtension(pi);
}

function createContrarianExtension(pi: ExtensionAPI, deps: ContrarianExtensionDeps = {}) {
  const spawnImpl = deps.spawnImpl ?? spawn;
  const activeRuns = new Map<string, ContrarianUiRun>();
  let preferences: ContrarianPreferences = {};
  let preferenceError: string | undefined;
  let processOnly = false;

  pi.on("session_start", async (_event, ctx) => {
    preferenceError = undefined;
    processOnly = false;
    try {
      preferences = await readContrarianPreferences();
    } catch (error) {
      const detail =
        error instanceof SyntaxError
          ? "Invalid JSON."
          : error instanceof Error
            ? error.message
            : String(error);
      const message = `Could not read Contrarian preferences at ${getContrarianConfigPath()}: ${detail} Fix the configuration and reload.`;
      // A non-directory parent means no file can exist. Keep process-only settings usable.
      processOnly = (error as NodeJS.ErrnoException).code === "ENOTDIR";
      if (processOnly) preferences = {};
      else preferenceError = message;
      notifyCommand(ctx, message, "error");
    }
    activeRuns.clear();
    updateContrarianUi(ctx, activeRuns);
  });

  pi.registerCommand("contrarian", {
    description:
      "Configure Contrarian default model and thinking level for future contrarian tool calls",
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
      const configPath = getContrarianConfigPath();

      const save = async (next: ContrarianPreferences): Promise<string | undefined> => {
        preferences = next;
        if (processOnly)
          return `Preference changed for this process, but could not save ${configPath}. Fix the configuration directory and reload.`;
        try {
          await writeContrarianPreferences(preferences);
          return undefined;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return `Preference changed for this process, but could not save ${configPath}: ${message}`;
        }
      };

      if (action === "status" || action === "show") {
        notifyCommand(ctx, formatContrarianPreferences(preferences));
        return;
      }

      if (action === "model") {
        const model = rest.join(" ").trim();
        const normalizedModelAction = model.toLowerCase();
        if (!model) {
          notifyCommand(ctx, "Usage: /contrarian model <provider/model|auto>", "warning");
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
            `Contrarian default model cleared; future contrarian calls will auto-select. ${warning ?? formatContrarianPreferences(preferences)}`,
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
          `Contrarian default model set to ${parsedModel.model}. ${warning ?? formatContrarianPreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "thinking" || action === "think" || action === "thinking-level") {
        const value = rest[0]?.trim().toLowerCase();
        if (!value) {
          notifyCommand(
            ctx,
            `Usage: /contrarian thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        if (value === "auto" || value === "clear" || value === "default") {
          const warning = await save({ ...preferences, thinkingLevel: undefined });
          notifyCommand(
            ctx,
            `Contrarian default thinking level cleared; future contrarian calls will use built-in defaults. ${warning ?? formatContrarianPreferences(preferences)}`,
            warning ? "warning" : "info",
          );
          return;
        }
        const thinkingLevel = parseThinkingLevel(value);
        if (!thinkingLevel) {
          notifyCommand(
            ctx,
            `Usage: /contrarian thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        const warning = await save({ ...preferences, thinkingLevel });
        notifyCommand(
          ctx,
          `Contrarian default thinking level set to ${thinkingLevel}. ${warning ?? formatContrarianPreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "clear" || action === "reset") {
        const target = rest[0]?.trim().toLowerCase() || "all";
        let next: ContrarianPreferences;
        if (target === "all") next = {};
        else if (target === "model") next = { ...preferences, model: undefined };
        else if (target === "thinking" || target === "thinking-level")
          next = { ...preferences, thinkingLevel: undefined };
        else {
          notifyCommand(ctx, "Usage: /contrarian clear [all|model|thinking]", "warning");
          return;
        }
        const warning = await save(next);
        notifyCommand(
          ctx,
          `Contrarian defaults cleared (${target}). ${warning ?? formatContrarianPreferences(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      notifyCommand(
        ctx,
        `Usage: /contrarian status | model <provider/model|auto> | thinking <${THINKING_LEVELS.join("|")}|auto> | clear [all|model|thinking]`,
        "warning",
      );
    },
  });

  pi.registerCommand("contrarian-model", {
    description: "Show which model the contrarian would use right now",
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
          ? appendThinkingLevelClampReason(
              "Configured default contrarian model is active.",
              thinking,
            )
          : "Configured default contrarian model is active, but it was not matched against the authenticated model list.";
        notifyCommand(ctx, `Contrarian: ${modelRef} (${thinking.effective}) — ${suffix}`);
        return;
      }
      const selectionResult = await selectContrarianModel(ctx, preferences.thinkingLevel);
      if (!selectionResult.ok) {
        notifyCommand(ctx, selectionResult.error, "error");
        return;
      }

      const { selection } = selectionResult;
      const message = `Contrarian: ${selection.modelRef} (${selection.thinkingLevel}) — ${selection.selectionReason}`;
      notifyCommand(ctx, message);
    },
  });

  pi.on("tool_result", async (event) => {
    if (event.toolName !== "contrarian") return undefined;
    const details = event.details as ContrarianDetails | undefined;
    if ((details?.exitCode ?? 0) === 0) return undefined;
    return { isError: true };
  });

  pi.registerTool({
    name: "contrarian",
    label: "Contrarian",
    description:
      "Consult a separate contrarian subprocess with read-only built-in tools and configured MCP tools that stress-tests plans, designs, assumptions, bug hypotheses, and conclusions by steelmanning the strongest opposing case.",
    promptSnippet:
      "Consult a contrarian subprocess that prefers a strong opposite-family/provider model for adversarial analysis; exposes read-only built-in tools plus any configured MCP tools.",
    promptGuidelines: [
      "Use contrarian when you need to stress-test a proposal, implementation plan, design, assumption, bug hypothesis, review conclusion, or product direction.",
      "Ask contrarian to steelman the strongest opposing case and separate confirmed objections, plausible concerns, and unresolved unknowns.",
      "Do not use contrarian for routine low-value work; contrarian is slower than the main agent.",
      "The contrarian tool exposes read-only built-in tools (read, grep, find, and ls) plus any configured MCP tools; contrarian includeBash adds the bash inspection tool.",
      "Set contrarian includeBash only when the extra bash inspection tool is genuinely useful; keep contrarian relying on read, grep, find, and ls otherwise.",
      "Configured MCP tools are available to contrarian and run without confirmation inside the subagent; they may have side effects — use them only for gathering evidence, not for state-changing actions unless the task explicitly asks. MCP access requires host Pi >=1.0.4; older hosts degrade to no MCP, no error.",
      "The contrarian tool requests high by default for reasoning models; contrarian defaults and explicit thinkingLevel overrides are clamped to the effective model-supported level when the model is matched.",
    ],
    parameters: ContrarianParams,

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
      const uiRun: ContrarianUiRun = {
        task,
        includeBash: params.includeBash ?? false,
        startedAt: Date.now(),
      };
      activeRuns.set(toolCallId, uiRun);
      try {
        updateContrarianUi(ctx, activeRuns);
        const attempts: ContrarianSelection[] = [];
        const seen = new Set<string>();
        const aggregateUsage = createEmptyUsage();
        const finalizeResult = (result: {
          content: Array<{ type: "text"; text: string }>;
          details: ContrarianDetails;
        }): AgentToolResult<ContrarianDetails> => ({
          ...result,
          details: { ...result.details, usage: cloneUsageStats(aggregateUsage) },
          usage: usageStatsToToolUsage(aggregateUsage),
        });
        const pushAttempt = (candidate: ContrarianSelection | undefined) => {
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
                  : "Used the configured default contrarian model.",
                thinking,
              )
            : usedToolOverride
              ? "Used the explicit model override provided in the tool call. The model was not matched against the authenticated model list, so the reasoning level fallback was applied."
              : "Used the configured default contrarian model. The model was not matched against the authenticated model list, so the reasoning level fallback was applied.";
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
          const selectionResult = await selectContrarianModel(ctx, configuredThinkingLevel);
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
          details: ContrarianDetails;
        }) => {
          uiRun.preview = partial.content[0]?.text ?? uiRun.preview;
          updateContrarianUi(ctx, activeRuns);
          onUpdate?.(partial);
        };

        for (let index = 0; ; index++) {
          const previous = index > 0 ? attempts[index - 1] : undefined;
          const attempt = previous
            ? withFallbackReason(attempts[index], previous)
            : attempts[index];
          uiRun.selection = attempt;
          updateContrarianUi(ctx, activeRuns);

          const result = await runContrarian(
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
        updateContrarianUi(ctx, activeRuns);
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
        `${theme.fg("toolTitle", theme.bold("contrarian "))}${theme.fg("accent", mode)}${override}${thinking}\n  ${theme.fg("dim", task)}`,
        0,
        0,
      );
    },

    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details as ContrarianDetails | undefined;
      const body = result.content[0]?.type === "text" ? result.content[0].text : "(no output)";
      if (!details) return new Text(body, 0, 0);

      const isError = !isPartial && (details.exitCode ?? 0) !== 0;
      const icon = isPartial
        ? theme.fg("warning", "⏳")
        : isError
          ? theme.fg("error", "✗")
          : theme.fg("success", "✓");
      const header = `${icon} ${theme.fg("toolTitle", theme.bold("contrarian "))}${theme.fg("accent", details.modelRef || "(auto)")}`;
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
