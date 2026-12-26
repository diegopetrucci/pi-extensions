import * as fs from "node:fs/promises";
import * as path from "node:path";

import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Structural stand-ins so pure helpers stay testable without the full pi-ai type graph.

export interface MinimalTextContent {
  type: "text";
  text: string;
}

export interface MinimalImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export interface MinimalToolCallContent {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  [key: string]: unknown;
}

export type MinimalAssistantContentBlock =
  | MinimalTextContent
  | { type: "thinking"; thinking: string; [key: string]: unknown }
  | MinimalToolCallContent;

export interface MinimalUserMessage {
  role: "user";
  content: string | (MinimalTextContent | MinimalImageContent)[];
  timestamp?: number;
  [key: string]: unknown;
}

export interface MinimalAssistantMessage {
  role: "assistant";
  content: MinimalAssistantContentBlock[];
  timestamp?: number;
  [key: string]: unknown;
}

export interface MinimalToolResultMessage {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: (MinimalTextContent | MinimalImageContent)[];
  /** Bounded nested-call metadata; child calls have no transcript results to prune. */
  nestedCalls?: unknown;
  isError: boolean;
  timestamp?: number;
  [key: string]: unknown;
}

export interface MinimalOtherMessage {
  role: Exclude<string, "user" | "assistant" | "toolResult">;
  timestamp?: number;
  [key: string]: unknown;
}

export type MinimalMessage =
  | MinimalUserMessage
  | MinimalAssistantMessage
  | MinimalToolResultMessage
  | MinimalOtherMessage;

export interface MinimalSessionEntry {
  type: string;
  id: string;
  parentId: string | null;
  timestamp: string;
  message?: MinimalMessage;
  customType?: string;
  data?: unknown;
  [key: string]: unknown;
}

export interface MinimalProjectedSessionEntry {
  sourceEntry: MinimalSessionEntry;
  messages: MinimalMessage[];
}

export interface MinimalSessionProjection {
  entries: MinimalProjectedSessionEntry[];
  messages?: MinimalMessage[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMinimalMessage(value: unknown): value is MinimalMessage {
  return isRecord(value) && typeof value.role === "string" && value.role.length > 0;
}

function isResultBlock(value: unknown): value is MinimalTextContent | MinimalImageContent {
  if (!isRecord(value)) return false;
  return (
    (value.type === "text" && typeof value.text === "string") ||
    (value.type === "image" && typeof value.data === "string" && typeof value.mimeType === "string")
  );
}

function isToolCall(value: unknown): value is MinimalToolCallContent {
  return (
    isRecord(value) &&
    value.type === "toolCall" &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    isRecord(value.arguments) &&
    !Array.isArray(value.arguments)
  );
}

// JSON.parse accepts deeper trees than the recursive canonicalizer and
// some JSON.stringify implementations. Never compare truncated arguments.
function withinArgumentDepth(value: unknown, remaining = 128): boolean {
  if (!isRecord(value)) return true;
  return (
    remaining > 0 &&
    Object.values(value).every((child) => withinArgumentDepth(child, remaining - 1))
  );
}

function tryStringify(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

function isUsableResult(value: unknown): value is MinimalToolResultMessage {
  return (
    isRecord(value) &&
    value.role === "toolResult" &&
    typeof value.toolName === "string" &&
    typeof value.isError === "boolean" &&
    Array.isArray(value.content) &&
    value.content.length > 0 &&
    value.content.every(isResultBlock)
  );
}

function isProjectionSourceEntry(value: unknown): value is MinimalSessionEntry {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    value.type.length > 0 &&
    typeof value.id === "string" &&
    value.id.length > 0
  );
}

export function normalizeSessionProjection(value: unknown): MinimalSessionProjection | undefined {
  if (!isRecord(value) || !Array.isArray(value.entries)) return undefined;

  const entries: MinimalProjectedSessionEntry[] = [];
  for (const candidate of value.entries) {
    if (
      !isRecord(candidate) ||
      !isProjectionSourceEntry(candidate.sourceEntry) ||
      !Array.isArray(candidate.messages)
    )
      return undefined;
    if (!candidate.messages.every(isMinimalMessage)) return undefined;
    entries.push({
      sourceEntry: candidate.sourceEntry,
      messages: candidate.messages,
    });
  }

  // Entries carry the provenance that Pi uses to apply omissions and
  // replacements. Validate the optional flattened field for compatibility, but
  // derive the messages used by pruning from entries so stale/invented records
  // cannot bypass canonical context edits.
  if (
    "messages" in value &&
    (!Array.isArray(value.messages) || !value.messages.every(isMinimalMessage))
  )
    return undefined;
  return { entries, messages: entries.flatMap((entry) => entry.messages) };
}

const EXTENSION_ID = "dynamic-context-pruning";
const CONFIG_FILE_NAME = "dynamic-context-pruning.json";
const DECISION_ENTRY_TYPE = "dynamic-context-pruning:decision";
const STATS_ENTRY_TYPE = "dynamic-context-pruning:stats";
/**
 * Restore/undo entries: a lightweight tombstone that records "the decision
 * with this idempotencyKey should be treated as reverted". See
 * `resolvePruneTombstoneState` for the chronological last-event-wins rule.
 */
const RESTORE_ENTRY_TYPE = "dynamic-context-pruning:restore";
/** strategyId used for user-initiated prunes from the /prune picker. Always source:"manual". */
const MANUAL_STRATEGY_ID = "manual";

const DEFAULT_RECENT_TURNS = 4;

/** Cache cost model default: fraction of full (non-cached) price still paid for cached tokens. */
const DEFAULT_CACHED_PRICE_RATIO = 0.1;

/** Default idle net-benefit gate threshold; see README.md and docs/v2-design.md §4. */
const DEFAULT_BREAK_EVEN_THRESHOLD = 22;

/** Default mid_loop threshold; see README.md for the runtime-aligned benchmark rationale. */
const DEFAULT_MID_LOOP_BREAK_EVEN_THRESHOLD = 1;

/** Tool names never pruned by default: orchestration/subagent-style tools and todo-like state. */
const DEFAULT_PROTECTED_TOOL_NAMES = [
  "todo",
  "task",
  "subagent",
  "agent",
  "skill",
  "oracle",
  "librarian",
  "contrarian",
  "code_reviewer",
  "gnosis",
  "triage_comments",
  "developer",
  "diff_summarizer",
  "repo_scout",
  "test_runner",
  "web_scout",
];

/** File globs never pruned by default: secrets/credential-shaped paths. */
const DEFAULT_PROTECTED_PATH_GLOBS = [
  "**/.env",
  "**/.env.*",
  "**/*.pem",
  "**/*.key",
  "**/id_rsa*",
  "**/id_ed25519*",
  "**/secrets/**",
  "**/*.p12",
  "**/*.pfx",
];

const DEFAULT_MIN_CHARS_SAVED = 200;

/** Default "older than N turns" threshold for the error-input purge strategy. */
const DEFAULT_ERROR_PURGE_MIN_TURNS_OLD = 4;

const DEDUPE_STRATEGY_ID = "dedupe";
const ERROR_PURGE_STRATEGY_ID = "error-purge";

export interface PruneProtections {
  /** Tool names (case-insensitive) whose calls are never pruned. */
  toolNames: string[];
  /** Glob patterns matched against string arguments; matches are never pruned. */
  pathGlobs: string[];
  /** Number of most recent conversational turns left untouched. */
  recentTurns: number;
}

export interface PruneThresholds {
  /** Minimum automatic-prune text saving; see README.md Configuration for bypass rules. */
  minCharsSaved: number;
}

/** Per-strategy toggles/config. Each strategy can be disabled independently. */
export interface StrategiesConfig {
  dedupe: { enabled: boolean };
  errorPurge: {
    enabled: boolean;
    /** A tool call's input is only eligible for purging once it is older than this many turns. */
    minTurnsOld: number;
  };
  /** Superseded file-ops strategy: stale read/write/edit outputs replaced by a placeholder. */
  supersededFileOps: { enabled: boolean };
}

export type GateMode = "on" | "off" | "always-apply";

/**
 * Whether the agent is waiting on the user (`idle`) or already iterating
 * (`mid_loop`). The `context` handler classifies this via
 * `classifyAgentStateFromMessages`. Gate defaults are idle 22 and mid_loop 1.
 */
export type AgentState = "idle" | "mid_loop";

export interface PruneGateConfig {
  /** "on": gate rejects new prunes above threshold. "off": gate is bypassed
   * entirely (no cost modelling, everything applies). "always-apply": cost
   * is still modelled (for stats/observability) but nothing is ever rejected. */
  mode: GateMode;
  /** Fraction of full price still paid for cached ( r ). Default 0.1. */
  cachedPriceRatio: number;
  /**
   * @deprecated Legacy global fallback retained for direct callers that pass
   * an unnormalized gate object to resolveBreakEvenThreshold. normalizeConfig
   * always supplies per-state values, so loaded config does not use this field
   * to fill missing or invalid state values. Recalibrated from the
   * representative-corpus benchmark; see DEFAULT_BREAK_EVEN_THRESHOLD for the
   * full rationale and ratio-sensitivity caveats.
   */
  breakEvenThreshold: number;
  /** Per-state overrides. normalizeConfig defaults to idle 22 and mid_loop 1. */
  breakEvenThresholdByState: { idle: number; mid_loop: number };
}

export interface DynamicContextPruningConfig {
  enabled: boolean;
  protections: PruneProtections;
  thresholds: PruneThresholds;
  gate: PruneGateConfig;
  strategies: StrategiesConfig;
}

export function defaultConfig(): DynamicContextPruningConfig {
  return {
    enabled: true,
    protections: {
      toolNames: [...DEFAULT_PROTECTED_TOOL_NAMES],
      pathGlobs: [...DEFAULT_PROTECTED_PATH_GLOBS],
      recentTurns: DEFAULT_RECENT_TURNS,
    },
    thresholds: {
      minCharsSaved: DEFAULT_MIN_CHARS_SAVED,
    },
    strategies: {
      dedupe: { enabled: true },
      errorPurge: { enabled: true, minTurnsOld: DEFAULT_ERROR_PURGE_MIN_TURNS_OLD },
      supersededFileOps: { enabled: true },
    },
    gate: {
      mode: "on",
      cachedPriceRatio: DEFAULT_CACHED_PRICE_RATIO,
      breakEvenThreshold: DEFAULT_BREAK_EVEN_THRESHOLD,
      breakEvenThresholdByState: {
        idle: DEFAULT_BREAK_EVEN_THRESHOLD,
        mid_loop: DEFAULT_MID_LOOP_BREAK_EVEN_THRESHOLD,
      },
    },
  };
}

function asStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const out = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return out.length > 0 ? out : fallback;
}

function asNonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

function asNonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function asRatio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
    return fallback;
  return value;
}

function asGateMode(value: unknown, fallback: GateMode): GateMode {
  return value === "on" || value === "off" || value === "always-apply" ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Merge a partially-shaped parsed config (e.g. from disk) onto defaults. Never throws. */
export function normalizeConfig(parsed: unknown): DynamicContextPruningConfig {
  const defaults = defaultConfig();
  if (!parsed || typeof parsed !== "object") return defaults;
  const raw = parsed as Record<string, unknown>;
  const rawProtections = (
    raw.protections && typeof raw.protections === "object" ? raw.protections : {}
  ) as Record<string, unknown>;
  const rawThresholds = (
    raw.thresholds && typeof raw.thresholds === "object" ? raw.thresholds : {}
  ) as Record<string, unknown>;
  const rawGate = (raw.gate && typeof raw.gate === "object" ? raw.gate : {}) as Record<
    string,
    unknown
  >;
  const rawGateByState = (
    rawGate.breakEvenThresholdByState && typeof rawGate.breakEvenThresholdByState === "object"
      ? rawGate.breakEvenThresholdByState
      : {}
  ) as Record<string, unknown>;
  const rawStrategies = (
    raw.strategies && typeof raw.strategies === "object" ? raw.strategies : {}
  ) as Record<string, unknown>;
  const rawDedupe = (
    rawStrategies.dedupe && typeof rawStrategies.dedupe === "object" ? rawStrategies.dedupe : {}
  ) as Record<string, unknown>;
  const rawErrorPurge = (
    rawStrategies.errorPurge && typeof rawStrategies.errorPurge === "object"
      ? rawStrategies.errorPurge
      : {}
  ) as Record<string, unknown>;
  const rawSupersededFileOps = (
    rawStrategies.supersededFileOps && typeof rawStrategies.supersededFileOps === "object"
      ? rawStrategies.supersededFileOps
      : {}
  ) as Record<string, unknown>;

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaults.enabled,
    protections: {
      toolNames: asStringArray(rawProtections.toolNames, defaults.protections.toolNames),
      pathGlobs: asStringArray(rawProtections.pathGlobs, defaults.protections.pathGlobs),
      recentTurns: asNonNegativeInt(rawProtections.recentTurns, defaults.protections.recentTurns),
    },
    thresholds: {
      minCharsSaved: asNonNegativeInt(
        rawThresholds.minCharsSaved,
        defaults.thresholds.minCharsSaved,
      ),
    },
    strategies: {
      dedupe: { enabled: asBoolean(rawDedupe.enabled, defaults.strategies.dedupe.enabled) },
      errorPurge: {
        enabled: asBoolean(rawErrorPurge.enabled, defaults.strategies.errorPurge.enabled),
        minTurnsOld: asNonNegativeInt(
          rawErrorPurge.minTurnsOld,
          defaults.strategies.errorPurge.minTurnsOld,
        ),
      },
      supersededFileOps: {
        enabled: asBoolean(
          rawSupersededFileOps.enabled,
          defaults.strategies.supersededFileOps.enabled,
        ),
      },
    },
    gate: {
      mode: asGateMode(rawGate.mode, defaults.gate.mode),
      cachedPriceRatio: asRatio(rawGate.cachedPriceRatio, defaults.gate.cachedPriceRatio),
      breakEvenThreshold: asNonNegativeNumber(
        rawGate.breakEvenThreshold,
        defaults.gate.breakEvenThreshold,
      ),
      breakEvenThresholdByState: {
        idle: asNonNegativeNumber(
          rawGateByState.idle,
          defaults.gate.breakEvenThresholdByState.idle,
        ),
        mid_loop: asNonNegativeNumber(
          rawGateByState.mid_loop,
          defaults.gate.breakEvenThresholdByState.mid_loop,
        ),
      },
    },
  };
}

function getConfigPath(): string {
  return path.join(getAgentDir(), "extensions", CONFIG_FILE_NAME);
}

async function readConfig(): Promise<DynamicContextPruningConfig> {
  try {
    const raw = await fs.readFile(getConfigPath(), "utf8");
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return defaultConfig();
  }
}

async function writeConfig(config: DynamicContextPruningConfig): Promise<void> {
  const configPath = getConfigPath();
  const payload = { ...config, updatedAt: new Date().toISOString() };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function estimateTokensForText(text: string): number {
  if (!text) return 0;
  return Math.max(0, Math.ceil(text.length / 4));
}

export function estimateTokensForContent(
  content: string | (MinimalTextContent | MinimalImageContent)[],
  estimateTokens: TokenEstimator = estimateTokensForText,
): number {
  if (typeof content === "string") return estimateTokens(content);
  if (!Array.isArray(content)) return 0;
  let total = 0;
  for (const block of content) {
    if (!isResultBlock(block)) continue;
    if (block.type === "text") total += estimateTokens(block.text);
    else if (block.type === "image") total += 1200; // rough fixed estimate, mirrors context-inspector's convention
  }
  return total;
}

export type TokenEstimator = (text: string) => number;

/**
 * Shared runtime/benchmark state classifier; see README.md Configuration and
 * docs/v2-design.md §4 for the turn-start definition and retired turn-end analysis.
 */
export function classifyAgentStateFromMessages(messages: MinimalMessage[]): AgentState {
  for (let i = messages.length - 1; i >= 0; i--) {
    const role = messages[i].role;
    if (role === "user") return "idle";
    if (role === "assistant" || role === "toolResult") return "mid_loop";
    // Any other role (e.g. "system") is skipped: keep walking further back.
  }
  return "idle";
}

/** Direct callers can supply legacy gates without a complete per-state map. */
export function resolveBreakEvenThreshold(
  gateConfig: Omit<PruneGateConfig, "breakEvenThresholdByState"> & {
    breakEvenThresholdByState?: Partial<PruneGateConfig["breakEvenThresholdByState"]> | null;
  },
  agentState: AgentState,
): number {
  const override = gateConfig.breakEvenThresholdByState?.[agentState];
  return typeof override === "number" && Number.isFinite(override)
    ? override
    : gateConfig.breakEvenThreshold;
}

/** Estimate the token cost of a single message (all content kinds), for tail/context-size accounting. */
function estimateMessageTokens(message: MinimalMessage, estimateTokens: TokenEstimator): number {
  if (message.role === "user" || message.role === "toolResult") {
    const content = (message as MinimalUserMessage | MinimalToolResultMessage).content;
    return estimateTokensForContent(content, estimateTokens);
  }
  if (message.role === "assistant") {
    let total = 0;
    const content = (message as MinimalAssistantMessage).content;
    if (!Array.isArray(content)) return 0;
    for (const block of content) {
      if (block?.type === "text" && typeof block.text === "string")
        total += estimateTokens(block.text);
      else if (block?.type === "thinking" && typeof block.thinking === "string")
        total += estimateTokens(block.thinking);
      else if (isToolCall(block)) {
        const args = tryStringify(block.arguments);
        if (args !== undefined) total += estimateTokens(args);
      }
    }
    return total;
  }
  return 0;
}

/**
 * Sum estimated tokens for messages from `fromIndex` to the end of the array.
 * Used both for cache-bust tail sizing and for raw/
 * effective context-size snapshots. Clamped to valid indices; an out-of-range
 * `fromIndex` (e.g. the very last message, or beyond) degrades gracefully.
 */
export function estimateTailTokens(
  messages: MinimalMessage[],
  fromIndex: number,
  estimateTokens: TokenEstimator = estimateTokensForText,
): number {
  let total = 0;
  const start = Math.max(0, fromIndex);
  for (let i = start; i < messages.length; i++) {
    total += estimateMessageTokens(messages[i], estimateTokens);
  }
  return total;
}

function globToRegExp(glob: string): RegExp {
  let pattern = "^";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          pattern += "(?:.*/)?";
          i++;
        } else {
          pattern += ".*";
        }
      } else {
        pattern += "[^/]*";
      }
    } else if (char === "?") {
      pattern += "[^/]";
    } else if ("\\^$.|?*+()[]{}".includes(char)) {
      pattern += `\\${char}`;
    } else {
      pattern += char;
    }
  }
  pattern += "$";
  return new RegExp(pattern);
}

export function isProtectedToolName(
  toolName: string | undefined,
  protections: PruneProtections,
): boolean {
  if (typeof toolName !== "string" || !toolName) return false;
  const normalized = toolName.trim().toLowerCase();
  return protections.toolNames.some((name) => name.trim().toLowerCase() === normalized);
}

export function isProtectedPath(value: string, protections: PruneProtections): boolean {
  if (!value) return false;
  const normalized = value.trim();
  if (!normalized) return false;
  return protections.pathGlobs.some((glob) => globToRegExp(glob).test(normalized));
}

/** Collect nested argument strings in traversal order. Only explicit depth limits truncate the search. */
export function collectArgStringValues(
  args: Record<string, unknown> | undefined,
  depth = Infinity,
): string[] {
  if (!isRecord(args)) return [];
  if (!Number.isFinite(depth) && depth !== -Infinity) depth = Infinity;
  const out: string[] = [];
  const seen = new Map<object, number>();
  const stack: { value: unknown; remaining: number }[] = [{ value: args, remaining: depth }];
  while (stack.length) {
    const { value, remaining } = stack.pop()!;
    if (typeof value === "string") {
      out.push(value);
      continue;
    }
    if (!isRecord(value) || remaining <= 0) continue;
    // Ignore cycles, but allow a shorter path to a shared object when depth is limited.
    if ((seen.get(value) ?? -1) >= remaining) continue;
    seen.set(value, remaining);
    const children = Object.values(value);
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ value: children[i], remaining: remaining - 1 });
    }
  }
  return out;
}

/**
 * Index of the first message index considered part of the "recent" protected
 * window. Messages at or after this index must never be pruned.
 *
 * A "turn" starts at each user message. Protects the last `recentTurns` turns.
 */
export function computeRecencyBoundaryIndex(
  messages: MinimalMessage[],
  recentTurns: number,
): number {
  if (recentTurns <= 0) return messages.length;
  const turnStarts: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "user") turnStarts.push(index);
  });
  if (turnStarts.length === 0) return 0;
  const startIdx = Math.max(0, turnStarts.length - recentTurns);
  return turnStarts[startIdx] ?? 0;
}

export function isWithinRecencyWindow(index: number, boundaryIndex: number): boolean {
  return index >= boundaryIndex;
}

/**
 * Number of user-started turns that have elapsed strictly after `index`.
 * Used by the error-input purge strategy's "older than N turns" rule; a
 * message at the very end of the conversation has 0 turns elapsed.
 */
function computeTurnsElapsedSince(messages: MinimalMessage[], index: number): number {
  let count = 0;
  for (let i = index + 1; i < messages.length; i++) {
    if (messages[i].role === "user") count++;
  }
  return count;
}

export interface ToolCallPairIndices {
  assistantIndex?: number;
  toolCallBlockIndex?: number;
  resultIndex?: number;
}

function sameToolName(call: unknown, result: unknown): boolean {
  return (
    typeof call === "string" &&
    typeof result === "string" &&
    call.trim().length > 0 &&
    call.trim().toLowerCase() === result.trim().toLowerCase()
  );
}

/**
 * Build a toolCallId -> pair-indices index for every tool call/result found
 * in `messages`, in a single O(n) pass. Callers that need to resolve many
 * toolCallIds against the same `messages` array (e.g. the pipeline's
 * per-decision protection/savings/apply passes) should build this once and
 * pass it to `findToolCallPairIndices` and friends to avoid an O(n) rescan
 * per decision.
 */
export function buildToolCallPairIndex(
  messages: MinimalMessage[],
  ambiguousIds = new Set<string>(),
): Map<string, ToolCallPairIndices> {
  const index = new Map<string, ToolCallPairIndices>();
  // A decision identifies only the call ID. When either half repeats, none
  // of those occurrences can be addressed safely, even during an in-flight call.
  const add = (
    id: string,
    side: "assistantIndex" | "resultIndex",
    position: number,
    blockIndex?: number,
  ) => {
    if (ambiguousIds.has(id)) return;
    const existing = index.get(id);
    // The only valid second occurrence is a result for the preceding
    // call of the same name. Otherwise one side could bypass protections.
    if (
      existing &&
      (side !== "resultIndex" ||
        existing.resultIndex !== undefined ||
        !sameToolName(resolveToolNameForPair(existing, messages), messages[position].toolName))
    ) {
      index.delete(id);
      ambiguousIds.add(id);
      return;
    }
    const pair = existing ?? {};
    pair[side] = position;
    if (blockIndex !== undefined) pair.toolCallBlockIndex = blockIndex;
    index.set(id, pair);
  };
  messages.forEach((message, messageIndex) => {
    if (message.role === "assistant") {
      const content = (message as MinimalAssistantMessage).content;
      if (!Array.isArray(content)) return;
      content.forEach((block, blockIndex) => {
        if (block?.type === "toolCall") add(block.id, "assistantIndex", messageIndex, blockIndex);
      });
    } else if (message.role === "toolResult") {
      add((message as MinimalToolResultMessage).toolCallId, "resultIndex", messageIndex);
    }
  });
  return index;
}

/** Resolve an unambiguous (possibly partial) pair. Use a precomputed index for O(1) lookup. */
export function findToolCallPairIndices(
  messages: MinimalMessage[],
  toolCallId: string,
  pairIndex = buildToolCallPairIndex(messages),
): ToolCallPairIndices {
  return pairIndex.get(toolCallId) ?? {};
}

export type PruneTargetKind = "tool_result_content" | "tool_call_input";

/**
 * Where a decision came from. Manual decisions from the `/prune` picker
 * always bypass the net-benefit gate: user intent wins.
 * Absent/unspecified defaults to "auto".
 */
export type PruneDecisionSource = "auto" | "manual";

/** What a strategy proposes. The pipeline decides whether/how to apply it. */
export interface ProposedPrune {
  strategyId: string;
  toolCallId: string;
  kind: PruneTargetKind;
  reason: string;
  placeholder?: string;
  /** Defaults to "auto"; set to "manual" for user-initiated prunes that must bypass the gate. */
  source?: PruneDecisionSource;
}

/** What actually gets persisted once the pipeline applies a proposal. */
export interface PruneDecisionRecord {
  idempotencyKey: string;
  strategyId: string;
  correlation: { type: "toolCallId"; toolCallId: string };
  kind: PruneTargetKind;
  reason: string;
  placeholder?: string;
  createdAt: string;
  source: PruneDecisionSource;
}

function buildTargetKey(kind: PruneTargetKind, toolCallId: string): string {
  return `${kind}:${toolCallId}`;
}

export function buildIdempotencyKey(
  proposal: Pick<ProposedPrune, "strategyId" | "kind" | "toolCallId">,
): string {
  return `${proposal.strategyId}:${buildTargetKey(proposal.kind, proposal.toolCallId)}`;
}

function buildDecisionTargetKey(decision: PruneDecisionRecord): string {
  return buildTargetKey(decision.kind, decision.correlation.toolCallId);
}

export function proposalToDecisionRecord(
  proposal: ProposedPrune,
  createdAt: string = new Date().toISOString(),
): PruneDecisionRecord {
  return {
    idempotencyKey: buildIdempotencyKey(proposal),
    strategyId: proposal.strategyId,
    correlation: { type: "toolCallId", toolCallId: proposal.toolCallId },
    kind: proposal.kind,
    reason: proposal.reason,
    placeholder: proposal.placeholder,
    createdAt,
    source: proposal.source ?? "auto",
  };
}

/** Parse a persisted CustomEntry payload back into a decision record. Returns undefined if malformed. */
export function parseDecisionRecord(data: unknown): PruneDecisionRecord | undefined {
  if (!data || typeof data !== "object") return undefined;
  const raw = data as Record<string, unknown>;
  if (typeof raw.idempotencyKey !== "string" || !raw.idempotencyKey) return undefined;
  if (typeof raw.strategyId !== "string") return undefined;
  if (raw.kind !== "tool_result_content" && raw.kind !== "tool_call_input") return undefined;
  if (typeof raw.reason !== "string") return undefined;
  if (typeof raw.createdAt !== "string") return undefined;
  const source: PruneDecisionSource = raw.source === "manual" ? "manual" : "auto";

  const rawCorrelation = raw.correlation as Record<string, unknown> | undefined;
  let correlation: PruneDecisionRecord["correlation"] | undefined;
  if (rawCorrelation?.type === "toolCallId" && typeof rawCorrelation.toolCallId === "string") {
    correlation = { type: "toolCallId", toolCallId: rawCorrelation.toolCallId };
  }
  if (!correlation) return undefined;

  // Restore entries refer to the original key. Never silently retarget a saved decision.
  const key = buildIdempotencyKey({
    strategyId: raw.strategyId,
    kind: raw.kind,
    toolCallId: correlation.toolCallId,
  });
  if (raw.idempotencyKey !== key) return undefined;

  return {
    idempotencyKey: raw.idempotencyKey,
    strategyId: raw.strategyId,
    correlation,
    kind: raw.kind,
    reason: raw.reason,
    placeholder: typeof raw.placeholder === "string" ? raw.placeholder : undefined,
    createdAt: raw.createdAt,
    source,
  };
}

/**
 * A restore record is a tombstone: it records that the decision identified by
 * `idempotencyKey` should stop being applied, WITHOUT deleting or mutating
 * the original decision entry (the branch's persisted-entry log is
 * append-only, same as decisions/stats). Restoring never "forgets" that a
 * prune happened; it just flips it inactive.
 *
 * Restores are resolved chronologically against decision entries for the
 * SAME idempotencyKey (see `resolvePruneTombstoneState`): whichever entry
 * (decision or restore) for a given key is LATEST wins. This makes
 * prune -> restore -> re-prune -> restore ... sequences behave correctly and
 * idempotently no matter how many times they replay, without needing to
 * mutate or delete anything.
 */
export interface RestoreRecord {
  idempotencyKey: string;
  createdAt: string;
}

export function buildRestoreRecord(
  idempotencyKey: string,
  createdAt: string = new Date().toISOString(),
): RestoreRecord {
  return { idempotencyKey, createdAt };
}

/** Parse a persisted CustomEntry payload back into a restore record. Returns undefined if malformed. */
export function parseRestoreRecord(data: unknown): RestoreRecord | undefined {
  if (!data || typeof data !== "object") return undefined;
  const raw = data as Record<string, unknown>;
  if (typeof raw.idempotencyKey !== "string" || !raw.idempotencyKey) return undefined;
  if (typeof raw.createdAt !== "string") return undefined;
  return { idempotencyKey: raw.idempotencyKey, createdAt: raw.createdAt };
}

/** Build the manual-prune proposal a /prune picker "prune" action emits. Always source: "manual" (gate bypass). */
export function buildManualPruneProposal(
  toolCallId: string,
  reason: string = "manual prune via /prune",
): ProposedPrune {
  return {
    strategyId: MANUAL_STRATEGY_ID,
    toolCallId,
    kind: "tool_result_content",
    reason,
    source: "manual",
  };
}

export interface PruneTombstoneState {
  /** Decisions whose most recent event (decision vs restore) for their idempotencyKey is a decision. */
  activeDecisions: PruneDecisionRecord[];
  /** idempotencyKeys of `activeDecisions`, for pipeline seen/known-key checks. */
  activeIdempotencyKeys: Set<string>;
  /** idempotencyKeys whose most recent event is a restore: currently tombstoned/inactive. */
  restoredKeys: Set<string>;
  /** Most-recently-seen decision record per key, regardless of current tombstone state (for /prune history display). */
  lastDecisionByKey: Map<string, PruneDecisionRecord>;
}

/**
 * Chronologically resolve decision + restore CustomEntry records on a branch
 * into "currently active" vs "currently restored (tombstoned)" state, per
 * idempotencyKey. For each key, whichever entry (decision or restore)
 * appears LAST in `entries` wins. This is the single source of truth
 * consumed both by the pipeline (to stop automatic strategies from silently
 * re-persisting a just-restored decision) and by the /prune picker (to show
 * accurate status and support prune/restore/re-prune).
 *
 * Idempotent: replaying the same entries any number of times yields identical results.
 */
export function resolvePruneTombstoneState(entries: MinimalSessionEntry[]): PruneTombstoneState {
  const lastDecisionByKey = new Map<string, PruneDecisionRecord>();
  const lastEventKindByKey = new Map<string, "decision" | "restore">();

  for (const entry of entries) {
    if (entry.type !== "custom") continue;
    if (entry.customType === DECISION_ENTRY_TYPE) {
      const record = parseDecisionRecord(entry.data);
      if (!record) continue;
      lastDecisionByKey.set(record.idempotencyKey, record);
      lastEventKindByKey.set(record.idempotencyKey, "decision");
    } else if (entry.customType === RESTORE_ENTRY_TYPE) {
      const record = parseRestoreRecord(entry.data);
      if (!record) continue;
      lastEventKindByKey.set(record.idempotencyKey, "restore");
    }
  }

  const activeDecisions: PruneDecisionRecord[] = [];
  const activeIdempotencyKeys = new Set<string>();
  const restoredKeys = new Set<string>();
  for (const [key, kind] of lastEventKindByKey) {
    if (kind === "decision") {
      const record = lastDecisionByKey.get(key);
      if (record) {
        activeDecisions.push(record);
        activeIdempotencyKeys.add(key);
      }
    } else {
      restoredKeys.add(key);
    }
  }

  return { activeDecisions, activeIdempotencyKeys, restoredKeys, lastDecisionByKey };
}

function buildPlaceholderText(reason: string, charsRemoved: number): string {
  return `[pruned by ${EXTENSION_ID}: ${reason} (${charsRemoved} chars removed)]`;
}

function contentTextLength(content: (MinimalTextContent | MinimalImageContent)[]): number {
  return content.reduce((sum, block) => (block.type === "text" ? sum + block.text.length : sum), 0);
}

/** Return true when a decision targets a tool result containing one or more images. */
function isImageBearingToolResultTarget(
  messages: MinimalMessage[],
  decision: PruneDecisionRecord,
  pairIndex?: Map<string, ToolCallPairIndices>,
): boolean {
  if (decision.kind !== "tool_result_content") return false;
  const pair = findToolCallPairIndices(messages, decision.correlation.toolCallId, pairIndex);
  if (pair.resultIndex === undefined) return false;
  const target = messages[pair.resultIndex];
  if (!isUsableResult(target)) return false;
  return target.content.some((block) => block.type === "image");
}

export interface ApplyResult {
  applied: boolean;
  charsRemoved: number;
}

/**
 * Apply a single decision to a mutable messages array (mutates in place).
 * Never removes messages or content blocks; only replaces tool result content
 * or (for errored calls only) tool call input arguments with a placeholder.
 * Gracefully no-ops when the target is absent (e.g. after compaction).
 */
export function applyPruneDecision(
  messages: MinimalMessage[],
  decision: PruneDecisionRecord,
  pairIndex?: Map<string, ToolCallPairIndices>,
): ApplyResult {
  const pair = findToolCallPairIndices(messages, decision.correlation.toolCallId, pairIndex);

  if (
    pair.assistantIndex === undefined ||
    pair.toolCallBlockIndex === undefined ||
    pair.resultIndex === undefined
  )
    return { applied: false, charsRemoved: 0 };
  const resultMessage = messages[pair.resultIndex];
  const assistantMessage = messages[pair.assistantIndex] as MinimalAssistantMessage;
  const block = assistantMessage.content[pair.toolCallBlockIndex];
  if (!isToolCall(block) || !withinArgumentDepth(block.arguments) || !isUsableResult(resultMessage))
    return { applied: false, charsRemoved: 0 };

  if (decision.kind === "tool_result_content") {
    const charsRemoved = contentTextLength(resultMessage.content);
    const placeholder = decision.placeholder ?? buildPlaceholderText(decision.reason, charsRemoved);
    messages[pair.resultIndex] = {
      ...resultMessage,
      content: [{ type: "text", text: placeholder }],
    };
    return { applied: true, charsRemoved };
  }

  if (decision.kind === "tool_call_input") {
    // Only errored-call inputs may ever be redacted.
    if (!resultMessage.isError) return { applied: false, charsRemoved: 0 };
    const charsRemoved = JSON.stringify(block.arguments ?? {}).length;
    const newContent = assistantMessage.content.slice();
    newContent[pair.toolCallBlockIndex] = {
      ...block,
      arguments: { pruned: true, reason: decision.reason },
    };
    messages[pair.assistantIndex] = { ...assistantMessage, content: newContent };
    return { applied: true, charsRemoved };
  }

  return { applied: false, charsRemoved: 0 };
}

function resolveToolNameForPair(
  pair: ToolCallPairIndices,
  messages: MinimalMessage[],
): string | undefined {
  if (pair.resultIndex !== undefined) {
    return (messages[pair.resultIndex] as MinimalToolResultMessage).toolName;
  }
  if (pair.assistantIndex !== undefined && pair.toolCallBlockIndex !== undefined) {
    const assistantMessage = messages[pair.assistantIndex] as MinimalAssistantMessage;
    const block = assistantMessage.content[pair.toolCallBlockIndex] as
      | MinimalToolCallContent
      | undefined;
    return block?.name;
  }
  return undefined;
}

function resolveArgStringsForPair(pair: ToolCallPairIndices, messages: MinimalMessage[]): string[] {
  if (pair.assistantIndex === undefined || pair.toolCallBlockIndex === undefined) return [];
  const assistantMessage = messages[pair.assistantIndex] as MinimalAssistantMessage;
  const block = assistantMessage.content[pair.toolCallBlockIndex] as
    | MinimalToolCallContent
    | undefined;
  return collectArgStringValues(block?.arguments);
}

function protectionReason(
  pair: ToolCallPairIndices,
  messages: MinimalMessage[],
  protections: PruneProtections,
  recencyBoundaryIndex: number,
): string | undefined {
  if (isProtectedToolName(resolveToolNameForPair(pair, messages), protections))
    return "protected tool";
  if (resolveArgStringsForPair(pair, messages).some((value) => isProtectedPath(value, protections)))
    return "protected path";
  if (
    (pair.resultIndex !== undefined &&
      isWithinRecencyWindow(pair.resultIndex, recencyBoundaryIndex)) ||
    (pair.assistantIndex !== undefined &&
      isWithinRecencyWindow(pair.assistantIndex, recencyBoundaryIndex))
  )
    return "within recent turns";
  return undefined;
}

export function isDecisionProtected(
  decision: PruneDecisionRecord,
  messages: MinimalMessage[],
  protections: PruneProtections,
  recencyBoundaryIndex: number,
  pairIndex?: Map<string, ToolCallPairIndices>,
): boolean {
  const pair = findToolCallPairIndices(messages, decision.correlation.toolCallId, pairIndex);
  return protectionReason(pair, messages, protections, recencyBoundaryIndex) !== undefined;
}

export interface DecisionSavingsEstimate {
  /** Earliest message index this decision changes; used for cache-bust tail sizing. */
  position: number;
  /** Estimated tokens removed by this decision, via the shared estimator. */
  tokensRemoved: number;
}

type DecisionApplyPreview =
  | {
      kind: "tool_result_content";
      position: number;
      before: (MinimalTextContent | MinimalImageContent)[];
      after: (MinimalTextContent | MinimalImageContent)[];
    }
  | {
      kind: "tool_call_input";
      position: number;
      beforeArgs: Record<string, unknown>;
      afterArgs: Record<string, unknown>;
    };

/**
 * Non-mutating before/after for one decision. A shallow array copy keeps the
 * caller's messages intact; pair-index positions stay valid because slice()
 * preserves length and order. Undefined when the target is absent or apply
 * would no-op.
 */
function previewDecisionApply(
  messages: MinimalMessage[],
  decision: PruneDecisionRecord,
  pairIndex?: Map<string, ToolCallPairIndices>,
): DecisionApplyPreview | undefined {
  const pair = findToolCallPairIndices(messages, decision.correlation.toolCallId, pairIndex);
  const preview = messages.slice();
  const result = applyPruneDecision(preview, decision, pairIndex);
  if (!result.applied) return undefined;

  if (decision.kind === "tool_result_content") {
    if (pair.resultIndex === undefined) return undefined;
    return {
      kind: "tool_result_content",
      position: pair.resultIndex,
      before: (messages[pair.resultIndex] as MinimalToolResultMessage).content,
      after: (preview[pair.resultIndex] as MinimalToolResultMessage).content,
    };
  }

  if (decision.kind === "tool_call_input") {
    if (pair.assistantIndex === undefined || pair.toolCallBlockIndex === undefined)
      return undefined;
    const beforeBlock = (messages[pair.assistantIndex] as MinimalAssistantMessage).content[
      pair.toolCallBlockIndex
    ] as MinimalToolCallContent;
    const afterBlock = (preview[pair.assistantIndex] as MinimalAssistantMessage).content[
      pair.toolCallBlockIndex
    ] as MinimalToolCallContent;
    return {
      kind: "tool_call_input",
      position: pair.assistantIndex,
      beforeArgs: beforeBlock.arguments ?? {},
      afterArgs: afterBlock.arguments ?? {},
    };
  }

  return undefined;
}

/**
 * Estimate the token savings and affected position of a single decision
 * without mutating the caller's `messages`. Returns undefined when the
 * decision's target is absent or the decision would not actually apply
 * (mirrors `applyPruneDecision`'s no-op conditions).
 */
export function estimateDecisionSavings(
  messages: MinimalMessage[],
  decision: PruneDecisionRecord,
  estimateTokens: TokenEstimator = estimateTokensForText,
  pairIndex?: Map<string, ToolCallPairIndices>,
): DecisionSavingsEstimate | undefined {
  const preview = previewDecisionApply(messages, decision, pairIndex);
  if (!preview) return undefined;
  if (preview.kind === "tool_result_content") {
    const tokensRemoved =
      estimateTokensForContent(preview.before, estimateTokens) -
      estimateTokensForContent(preview.after, estimateTokens);
    return { position: preview.position, tokensRemoved: Math.max(0, tokensRemoved) };
  }
  const tokensRemoved =
    estimateTokens(JSON.stringify(preview.beforeArgs)) -
    estimateTokens(JSON.stringify(preview.afterArgs));
  return { position: preview.position, tokensRemoved: Math.max(0, tokensRemoved) };
}

/**
 * Character savings for one decision: original text or argument JSON minus
 * the placeholder. Same no-op conditions as `estimateDecisionSavings`.
 * Clamped at 0 so a longer placeholder is reported as no savings. The
 * pipeline uses this as the minimum-size floor before the net-benefit gate.
 */
export function estimateDecisionCharsSaved(
  messages: MinimalMessage[],
  decision: PruneDecisionRecord,
  pairIndex?: Map<string, ToolCallPairIndices>,
): number | undefined {
  const preview = previewDecisionApply(messages, decision, pairIndex);
  if (!preview) return undefined;
  if (preview.kind === "tool_result_content") {
    return Math.max(0, contentTextLength(preview.before) - contentTextLength(preview.after));
  }
  return Math.max(
    0,
    JSON.stringify(preview.beforeArgs).length - JSON.stringify(preview.afterArgs).length,
  );
}

/**
 * Cache-aware cost model: prompt caches are prefix-based, so pruning at
 * message position p invalidates ('busts') the cached tail from p onward
 * exactly once:
 *
 *   penalty          ~= (1 - r) * tailTokensAfterEarliestChange
 *   recurringSaving  ~= r * tokensRemoved
 *   breakEvenCalls   =  penalty / recurringSaving
 *
 * where r is `cachedPriceRatio` (fraction of full price still paid for
 * cached tokens; default 0.1). `breakEvenCalls` is the number of subsequent
 * calls needed to amortize the one-time cache bust via the recurring saving.
 */
export interface CacheCostModelInput {
  tailTokensAfterEarliestChange: number;
  tokensRemoved: number;
  cachedPriceRatio: number;
}

export interface CacheCostModelResult {
  penalty: number;
  recurringSaving: number;
  /** Infinity when there is a penalty but no recurring saving to amortize it. */
  breakEvenCalls: number;
}

export function computeCacheCostModel(input: CacheCostModelInput): CacheCostModelResult {
  const r = Number.isFinite(input.cachedPriceRatio)
    ? Math.min(1, Math.max(0, input.cachedPriceRatio))
    : DEFAULT_CACHED_PRICE_RATIO;
  const tailTokens = Math.max(0, input.tailTokensAfterEarliestChange);
  const tokensRemoved = Math.max(0, input.tokensRemoved);
  const penalty = (1 - r) * tailTokens;
  const recurringSaving = r * tokensRemoved;
  const breakEvenCalls =
    recurringSaving > 0 ? penalty / recurringSaving : penalty > 0 ? Infinity : 0;
  return { penalty, recurringSaving, breakEvenCalls };
}

/** A fresh, automatic (non-manual, non-persisted) decision pending the net-benefit gate. */
export interface GateCandidate {
  decision: PruneDecisionRecord;
  position: number;
  tokensRemoved: number;
}

export interface NetBenefitGateResult {
  accepted: PruneDecisionRecord[];
  rejected: PruneDecisionRecord[];
  mode: GateMode;
  threshold: number;
  earliestPosition: number | undefined;
  tailTokensAfterEarliestChange: number;
  totalTokensRemoved: number;
  cost: CacheCostModelResult | undefined;
}

/**
 * Net-benefit gate: decides whether fresh, automatic prune
 * proposals are worth the one-time cache bust they cause. Batch-aware: since
 * prompt caches are a single linear prefix, every candidate in one pipeline
 * pass is "behind" the earliest changed position and shares that one cache
 * bust, so the whole batch is evaluated (and accepted/rejected) jointly.
 *
 * Already-applied/persisted decisions and manual decisions never reach this
 * gate (the pipeline routes them around it entirely; see
 * `runDynamicContextPruningPipeline`).
 */
export function evaluateNetBenefitGate(
  candidates: GateCandidate[],
  messages: MinimalMessage[],
  gateConfig: PruneGateConfig,
  agentState: AgentState = "idle",
  estimateTokens: TokenEstimator = estimateTokensForText,
): NetBenefitGateResult {
  const threshold = resolveBreakEvenThreshold(gateConfig, agentState);

  if (candidates.length === 0) {
    return {
      accepted: [],
      rejected: [],
      mode: gateConfig.mode,
      threshold,
      earliestPosition: undefined,
      tailTokensAfterEarliestChange: 0,
      totalTokensRemoved: 0,
      cost: undefined,
    };
  }

  if (gateConfig.mode === "off") {
    // Gate fully bypassed: no cost modelling performed at all.
    return {
      accepted: candidates.map((c) => c.decision),
      rejected: [],
      mode: "off",
      threshold,
      earliestPosition: undefined,
      tailTokensAfterEarliestChange: 0,
      totalTokensRemoved: candidates.reduce((sum, c) => sum + c.tokensRemoved, 0),
      cost: undefined,
    };
  }

  const earliestPosition = Math.min(...candidates.map((c) => c.position));
  const tailTokensAfterEarliestChange = estimateTailTokens(
    messages,
    earliestPosition,
    estimateTokens,
  );
  const totalTokensRemoved = candidates.reduce((sum, c) => sum + c.tokensRemoved, 0);
  const cost = computeCacheCostModel({
    tailTokensAfterEarliestChange,
    tokensRemoved: totalTokensRemoved,
    cachedPriceRatio: gateConfig.cachedPriceRatio,
  });

  if (gateConfig.mode === "always-apply" || cost.breakEvenCalls <= threshold) {
    return {
      accepted: candidates.map((c) => c.decision),
      rejected: [],
      mode: gateConfig.mode,
      threshold,
      earliestPosition,
      tailTokensAfterEarliestChange,
      totalTokensRemoved,
      cost,
    };
  }

  return {
    accepted: [],
    rejected: candidates.map((c) => c.decision),
    mode: gateConfig.mode,
    threshold,
    earliestPosition,
    tailTokensAfterEarliestChange,
    totalTokensRemoved,
    cost,
  };
}

export interface PruneStatsRecord {
  idempotencyKey: string;
  strategyId: string;
  tokensRemoved: number;
  appliedAt: string;
}

export function buildStatsRecord(
  decision: PruneDecisionRecord,
  tokensRemoved: number,
  appliedAt: string = new Date().toISOString(),
): PruneStatsRecord {
  return {
    idempotencyKey: decision.idempotencyKey,
    strategyId: decision.strategyId,
    tokensRemoved: Math.max(0, tokensRemoved),
    appliedAt,
  };
}

/** Parse a persisted stats CustomEntry payload back into a record. Returns undefined if malformed. */
export function parseStatsRecord(data: unknown): PruneStatsRecord | undefined {
  if (!data || typeof data !== "object") return undefined;
  const raw = data as Record<string, unknown>;
  if (typeof raw.idempotencyKey !== "string" || !raw.idempotencyKey) return undefined;
  if (typeof raw.strategyId !== "string") return undefined;
  if (
    typeof raw.tokensRemoved !== "number" ||
    !Number.isFinite(raw.tokensRemoved) ||
    raw.tokensRemoved < 0
  )
    return undefined;
  if (typeof raw.appliedAt !== "string") return undefined;
  return {
    idempotencyKey: raw.idempotencyKey,
    strategyId: raw.strategyId,
    tokensRemoved: raw.tokensRemoved,
    appliedAt: raw.appliedAt,
  };
}

export interface StrategyStats {
  tokensRemoved: number;
  pruneCount: number;
}

export interface CumulativePruneStats {
  totalTokensRemoved: number;
  totalPruneCount: number;
  byStrategy: Record<string, StrategyStats>;
}

export function emptyCumulativeStats(): CumulativePruneStats {
  return { totalTokensRemoved: 0, totalPruneCount: 0, byStrategy: {} };
}

/** Fold a single stats record into cumulative stats (pure; returns a new object). */
export function foldStatsRecord(
  stats: CumulativePruneStats,
  record: PruneStatsRecord,
): CumulativePruneStats {
  const existing = Object.hasOwn(stats.byStrategy, record.strategyId)
    ? stats.byStrategy[record.strategyId]
    : { tokensRemoved: 0, pruneCount: 0 };
  return {
    totalTokensRemoved: stats.totalTokensRemoved + record.tokensRemoved,
    totalPruneCount: stats.totalPruneCount + 1,
    byStrategy: {
      ...stats.byStrategy,
      [record.strategyId]: {
        tokensRemoved: existing.tokensRemoved + record.tokensRemoved,
        pruneCount: existing.pruneCount + 1,
      },
    },
  };
}

export interface RebuiltStatsState {
  stats: CumulativePruneStats;
  seenKeys: Set<string>;
}

/**
 * Rebuild cumulative stats from persisted CustomEntry records on a branch.
 * Idempotent: duplicate or replayed entries for the same idempotencyKey collapse to a single fold.
 */
export function rebuildStatsStateFromEntries(entries: MinimalSessionEntry[]): RebuiltStatsState {
  let stats = emptyCumulativeStats();
  const seenKeys = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== STATS_ENTRY_TYPE) continue;
    const record = parseStatsRecord(entry.data);
    if (!record) continue;
    if (seenKeys.has(record.idempotencyKey)) continue;
    seenKeys.add(record.idempotencyKey);
    stats = foldStatsRecord(stats, record);
  }
  return { stats, seenKeys };
}

/** Live (non-persisted) snapshot of raw vs effective (post-prune) context size for a single call. */
export interface ContextSizeSnapshot {
  rawTokens: number;
  effectiveTokens: number;
  tokensSavedThisCall: number;
}

export function computeContextSizeSnapshot(
  rawMessages: MinimalMessage[],
  effectiveMessages: MinimalMessage[],
  estimateTokens: TokenEstimator = estimateTokensForText,
): ContextSizeSnapshot {
  const rawTokens = estimateTailTokens(rawMessages, 0, estimateTokens);
  const effectiveTokens = estimateTailTokens(effectiveMessages, 0, estimateTokens);
  return {
    rawTokens,
    effectiveTokens,
    tokensSavedThisCall: Math.max(0, rawTokens - effectiveTokens),
  };
}

export interface StrategyProposeInput {
  pairIndex?: Map<string, ToolCallPairIndices>;
  messages: MinimalMessage[];
  /**
   * Full config, so strategies can read their own enable flag and any
   * strategy-specific settings (e.g. error-purge's `minTurnsOld`).
   * Protection/recency filtering is handled centrally by the pipeline
   * (see `isDecisionProtected`); strategies do not need to re-check it.
   */
  config: DynamicContextPruningConfig;
  /**
   * Session working directory, used to normalize relative file
   * paths (e.g. from read/write/edit tool args) against an absolute base so
   * the same file referenced via different relative/absolute spellings is
   * recognized as the same path. Optional/backward-compatible: undefined
   * when the caller doesn't have a cwd available (e.g. older callers/tests);
   * strategies that need it should degrade gracefully (best-effort relative
   * normalization only) rather than throw.
   */
  cwd?: string;
}

export interface PruneStrategy {
  id: string;
  propose(input: StrategyProposeInput): ProposedPrune[];
}

/**
 * Recursively canonicalize a parsed tool-call arguments value: object keys
 * are sorted (recursively); array order and all string/number/boolean VALUES
 * are left untouched (never normalize argument values beyond
 * structural key ordering). Serializing the result via JSON.stringify then
 * yields a deterministic, whitespace-free representation regardless of the
 * original key order.
 */
export function canonicalizeArguments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalizeArguments(item));
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    // Define own data properties, including a literal JSON "__proto__" key.
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .map((key) => [key, canonicalizeArguments(obj[key])]),
    );
  }
  return value;
}

/** Canonical JSON string for a tool call's arguments (see `canonicalizeArguments`). */
export function canonicalizeArgumentsJSON(args: unknown): string {
  return JSON.stringify(canonicalizeArguments(args ?? {}));
}

/** Dedup key: identical tool name (case-insensitive) + canonicalized args JSON. */
export function buildDedupeKey(toolName: string, args: unknown): string {
  return `${toolName.trim().toLowerCase()}::${canonicalizeArgumentsJSON(args)}`;
}

/** Exported for /prune picker item building and direct unit testing. */
export interface ToolCallOccurrence {
  toolCallId: string;
  toolName: string;
  arguments: Record<string, unknown> | undefined;
  assistantIndex: number;
  resultIndex: number;
  isError: boolean;
}

/**
 * Collect every transcript assistant toolCall block that has a matching
 * transcript toolResult message, in message order. `nestedCalls` is deliberately
 * not expanded: Pi keeps only bounded call metadata there and does not record
 * child results as transcript messages, so expanding it would double-count or
 * invent prune targets.
 */
export function collectCompletedToolCallOccurrences(
  messages: MinimalMessage[],
  pairIndex = buildToolCallPairIndex(messages),
): ToolCallOccurrence[] {
  const occurrences: ToolCallOccurrence[] = [];
  messages.forEach((message, assistantIndex) => {
    if (message.role !== "assistant") return;
    const content = (message as MinimalAssistantMessage).content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (!isToolCall(block) || !withinArgumentDepth(block.arguments)) continue;
      const resultIndex = pairIndex.get(block.id)?.resultIndex;
      if (resultIndex === undefined || !isUsableResult(messages[resultIndex])) continue;
      occurrences.push({
        toolCallId: block.id,
        toolName: block.name,
        arguments: block.arguments,
        assistantIndex,
        resultIndex,
        isError: (messages[resultIndex] as MinimalToolResultMessage).isError,
      });
    }
  });
  return occurrences;
}

function isAutomaticDedupe(record: PruneDecisionRecord): boolean {
  return (
    record.strategyId === DEDUPE_STRATEGY_ID &&
    record.kind === "tool_result_content" &&
    record.source !== "manual"
  );
}

/**
 * Old canonicalization dropped own __proto__ properties at every level.
 * Either side could have supplied the dropped key. Require a later, exact
 * match only for affected groups, even if the dedupe strategy is now off.
 */
function unverifiedDedupeIds(
  messages: MinimalMessage[],
  pairIndex: Map<string, ToolCallPairIndices>,
  suspectIds?: ReadonlySet<string>,
): Set<string> {
  const unverified = new Set(suspectIds);
  const laterKeys = new Set<string>();
  const legacyKeysWithDroppedProperties = new Set<string>();
  const unverifiableLaterTools = new Set<string>();
  // An ambiguous later ID can still explain an old collision, but only
  // a complete, unambiguous pair can prove a genuine duplicate.
  const calls = messages.flatMap((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? message.content.filter(isToolCall)
      : [],
  );
  for (let i = calls.length - 1; i >= 0; i--) {
    const call = calls[i];
    const name = call.name.trim().toLowerCase();
    if (!withinArgumentDepth(call.arguments)) {
      // This call cannot prove an exact match and may conceal a dropped key.
      unverified.add(call.id);
      unverifiableLaterTools.add(name);
      continue;
    }
    const args = canonicalizeArguments(call.arguments);
    const key = `${name}::${JSON.stringify(args)}`;
    const legacy = key.includes('"__proto__":')
      ? `${name}::${JSON.stringify(args, (k, v) => (k === "__proto__" ? undefined : v))}`
      : key;
    if (legacy !== key) legacyKeysWithDroppedProperties.add(legacy);
    const resultIndex = pairIndex.get(call.id)?.resultIndex;
    if (resultIndex === undefined || !isUsableResult(messages[resultIndex])) continue;
    if (laterKeys.has(key)) unverified.delete(call.id);
    else if (unverifiableLaterTools.has(name) || legacyKeysWithDroppedProperties.has(legacy))
      unverified.add(call.id);
    laterKeys.add(key);
  }
  return unverified;
}

// A manual prune or restore owns its target even when an older, previously
// ineligible automatic decision becomes applicable again on this branch.
function manualTargetKeys(
  decisions: PruneDecisionRecord[],
  restoredKeys?: ReadonlySet<string>,
): Set<string> {
  const targets = new Set<string>();
  for (const key of restoredKeys ?? []) {
    // Both strategy IDs and tool call IDs can contain colons.
    const kindSeparator = key.search(/:(?:tool_result_content|tool_call_input):/);
    if (kindSeparator >= 0) targets.add(key.slice(kindSeparator + 1));
  }
  for (const decision of decisions) {
    if (decision.source === "manual") targets.add(buildDecisionTargetKey(decision));
  }
  return targets;
}

function replayableDecisions(
  decisions: PruneDecisionRecord[],
  messages: MinimalMessage[],
  pairIndex: Map<string, ToolCallPairIndices>,
  manualTargets: ReadonlySet<string>,
  suspectIds?: ReadonlySet<string>,
): PruneDecisionRecord[] {
  const eligible = decisions.filter(
    (d) => d.source === "manual" || !manualTargets.has(buildDecisionTargetKey(d)),
  );
  if (!eligible.some(isAutomaticDedupe)) return eligible;
  const unverified = unverifiedDedupeIds(messages, pairIndex, suspectIds);
  return eligible.filter((d) => !isAutomaticDedupe(d) || !unverified.has(d.correlation.toolCallId));
}

/** Placeholder text for a duplicate tool result whose content was replaced. */
function buildDedupePlaceholder(toolName: string, newestToolCallId: string): string {
  return `[pruned by ${EXTENSION_ID}: duplicate ${toolName} call result; see newest occurrence (call ${newestToolCallId})]`;
}

export const dedupeStrategy: PruneStrategy = {
  id: DEDUPE_STRATEGY_ID,
  propose(input: StrategyProposeInput): ProposedPrune[] {
    if (input.config.strategies.dedupe.enabled === false) return [];

    const occurrences = collectCompletedToolCallOccurrences(input.messages, input.pairIndex);
    const groups = new Map<string, ToolCallOccurrence[]>();
    for (const occurrence of occurrences) {
      const key = buildDedupeKey(occurrence.toolName, occurrence.arguments);
      const group = groups.get(key);
      if (group) group.push(occurrence);
      else groups.set(key, [occurrence]);
    }

    const proposals: ProposedPrune[] = [];
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      // Occurrences are collected in message order, so the last one is newest.
      const newest = group[group.length - 1];
      for (const occurrence of group.slice(0, -1)) {
        proposals.push({
          strategyId: DEDUPE_STRATEGY_ID,
          toolCallId: occurrence.toolCallId,
          kind: "tool_result_content",
          reason: `duplicate ${occurrence.toolName} call; see result of call ${newest.toolCallId}`,
          placeholder: buildDedupePlaceholder(occurrence.toolName, newest.toolCallId),
        });
      }
    }
    return proposals;
  },
};

export const errorPurgeStrategy: PruneStrategy = {
  id: ERROR_PURGE_STRATEGY_ID,
  propose(input: StrategyProposeInput): ProposedPrune[] {
    if (input.config.strategies.errorPurge.enabled === false) return [];
    const minTurnsOld = input.config.strategies.errorPurge.minTurnsOld;

    const occurrences = collectCompletedToolCallOccurrences(input.messages, input.pairIndex);
    const proposals: ProposedPrune[] = [];
    for (const occurrence of occurrences) {
      if (!occurrence.isError) continue;
      const turnsElapsed = computeTurnsElapsedSince(input.messages, occurrence.assistantIndex);
      // Strictly older than `minTurnsOld` turns (e.g. default 4: eligible at 5+, not at exactly 4).
      if (turnsElapsed <= minTurnsOld) continue;
      proposals.push({
        strategyId: ERROR_PURGE_STRATEGY_ID,
        toolCallId: occurrence.toolCallId,
        kind: "tool_call_input",
        reason: `errored ${occurrence.toolName} call input older than ${minTurnsOld} turns`,
      });
    }
    return proposals;
  },
};

const SUPERSEDED_FILE_OPS_STRATEGY_ID = "superseded-file-ops";

type FileOpKind = "read" | "write" | "edit";

const FILE_OP_TOOL_NAMES: ReadonlySet<string> = new Set(["read", "write", "edit"]);

/** Extract a file path from tool-call arguments, checking common arg names defensively. */
export function extractFileOpPathArg(
  args: Record<string, unknown> | undefined,
): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const raw = (args.path ?? args.file_path ?? args.filePath) as unknown;
  return typeof raw === "string" && raw.trim().length > 0 ? raw : undefined;
}

/**
 * Normalize a raw path for path-identity comparisons. When `cwd` is
 * provided, relative paths are resolved against it so `"a.txt"`,
 * `"./a.txt"`, and `"<cwd>/a.txt"` are all recognized as the same file.
 * Without a `cwd` (best-effort/back-compat), only structural normalization
 * (`./` prefixes, redundant separators) is applied — relative vs. absolute
 * spellings of the same file will NOT be unified in that case.
 */
export function normalizeFileOpsPath(rawPath: string, cwd: string | undefined): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return trimmed;
  const absoluteOrRelative =
    cwd && !path.isAbsolute(trimmed) ? path.resolve(cwd, trimmed) : trimmed;
  return path.normalize(absoluteOrRelative);
}

/** A read's line range. `end === undefined` means the read continues through end-of-file. */
export interface FileReadRange {
  start: number;
  end: number | undefined;
}

/** Compute a read's line range from its `offset`/`limit` args (see pi's `read` tool: 1-indexed offset, line-count limit). */
export function computeFileReadRange(args: Record<string, unknown> | undefined): FileReadRange {
  const offsetRaw = args?.offset;
  const limitRaw = args?.limit;
  const offset =
    typeof offsetRaw === "number" && Number.isFinite(offsetRaw) && offsetRaw > 0
      ? offsetRaw
      : undefined;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw) && limitRaw > 0
      ? limitRaw
      : undefined;
  const start = offset ?? 1;
  const end = limit !== undefined ? start + limit - 1 : undefined;
  return { start, end };
}

/**
 * Implements README rule 1: does `later` fully cover `earlier`?
 * An undefined end means EOF; a bounded range cannot prove coverage to EOF.
 */
export function readRangeCovers(later: FileReadRange, earlier: FileReadRange): boolean {
  if (later.start > earlier.start) return false;
  if (later.end === undefined) return true;
  if (earlier.end === undefined) return false;
  return later.end >= earlier.end;
}

/**
 * Derive the range delivered by a read result. Successful untruncated results
 * retain the request-derived range; a truncated result is limited to the
 * positive line count reported by the SDK. Unknown truncation metadata is
 * treated as unprovable so it cannot establish read coverage.
 */
function computeDeliveredFileReadRange(
  args: Record<string, unknown> | undefined,
  resultMessage: MinimalToolResultMessage,
): FileReadRange | undefined {
  const requestedRange = computeFileReadRange(args);
  const details = resultMessage.details;
  if (!isRecord(details) || !("truncation" in details)) return requestedRange;

  const truncation = details.truncation;
  if (!isRecord(truncation)) return undefined;
  if (truncation.truncated === false) return requestedRange;
  if (truncation.truncated !== true) return undefined;

  const outputLines = truncation.outputLines;
  if (typeof outputLines !== "number" || !Number.isSafeInteger(outputLines) || outputLines <= 0)
    return undefined;
  const deliveredEnd = requestedRange.start + outputLines - 1;
  if (!Number.isSafeInteger(deliveredEnd)) return undefined;
  return {
    start: requestedRange.start,
    end:
      requestedRange.end === undefined ? deliveredEnd : Math.min(requestedRange.end, deliveredEnd),
  };
}

interface FileOpOccurrence {
  toolCallId: string;
  kind: FileOpKind;
  normalizedPath: string;
  range: FileReadRange | undefined;
  isError: boolean;
  resultTextLength: number;
  assistantIndex: number;
}

function collectFileOpOccurrences(
  messages: MinimalMessage[],
  cwd: string | undefined,
  pairIndex?: Map<string, ToolCallPairIndices>,
): FileOpOccurrence[] {
  const occurrences: FileOpOccurrence[] = [];
  for (const occurrence of collectCompletedToolCallOccurrences(messages, pairIndex)) {
    const kind = occurrence.toolName.trim().toLowerCase();
    if (!FILE_OP_TOOL_NAMES.has(kind)) continue;
    const rawPath = extractFileOpPathArg(occurrence.arguments);
    if (!rawPath) continue; // can't safely correlate without a path
    const normalizedPath = normalizeFileOpsPath(rawPath, cwd);
    if (!normalizedPath) continue;
    const resultMessage = messages[occurrence.resultIndex] as MinimalToolResultMessage;
    occurrences.push({
      toolCallId: occurrence.toolCallId,
      kind: kind as FileOpKind,
      normalizedPath,
      range:
        kind === "read"
          ? computeDeliveredFileReadRange(occurrence.arguments, resultMessage)
          : undefined,
      isError: occurrence.isError,
      resultTextLength: contentTextLength(resultMessage.content),
      assistantIndex: occurrence.assistantIndex,
    });
  }
  return occurrences;
}

function buildFileChangedPlaceholder(
  normalizedPath: string,
  supersedingKind: FileOpKind,
  supersedingToolCallId: string,
): string {
  return `[pruned by ${EXTENSION_ID}: file has since changed — ${normalizedPath} was modified by a later ${supersedingKind} (call ${supersedingToolCallId})]`;
}

function buildSupersededReadPlaceholder(
  normalizedPath: string,
  supersedingToolCallId: string,
): string {
  return `[pruned by ${EXTENSION_ID}: superseded by newer read of ${normalizedPath} (call ${supersedingToolCallId})]`;
}

function buildSupersededWritePlaceholder(
  normalizedPath: string,
  supersedingKind: FileOpKind,
  supersedingToolCallId: string,
): string {
  return `[pruned by ${EXTENSION_ID}: superseded by newer ${supersedingKind} of ${normalizedPath} (call ${supersedingToolCallId})]`;
}

export const supersededFileOpsStrategy: PruneStrategy = {
  id: SUPERSEDED_FILE_OPS_STRATEGY_ID,
  propose(input: StrategyProposeInput): ProposedPrune[] {
    if (input.config.strategies.supersededFileOps.enabled === false) return [];

    const occurrences = collectFileOpOccurrences(input.messages, input.cwd, input.pairIndex);
    const byPath = new Map<string, FileOpOccurrence[]>();
    for (const occurrence of occurrences) {
      const group = byPath.get(occurrence.normalizedPath);
      if (group) group.push(occurrence);
      else byPath.set(occurrence.normalizedPath, [occurrence]);
    }

    const proposals: ProposedPrune[] = [];
    for (const group of byPath.values()) {
      // `group` is already in message/chronological order because
      // `collectCompletedToolCallOccurrences` iterates messages in order.
      //
      // Single reverse pass: instead of `group.slice(i + 1).find(...)`
      // per index (O(k^2) allocations+scans for a group of size k), walk the
      // group back-to-front and maintain:
      //  - `nearestLaterSuccessfulWrite`: the nearest (chronologically first)
      //    later successful write/edit, updated as we pass one going backward.
      //    This is exactly equivalent to `later.find(non-read && !isError)`
      //    because `later` preserves chronological order and `.find` returns
      //    the first (nearest) match.
      //  - `nearestCoveringReads`: later reads not yet known-redundant, nearest
      //    first. A read R dominates (renders redundant) any later-tracked read
      //    E once `readRangeCovers(R.range, E.range)` holds, because coverage is
      //    transitive and R is nearer than E — so R already satisfies anything
      //    E would have satisfied, and is checked first anyway. Dominated reads
      //    are dropped on insert, which keeps this list small in the common case
      //    (e.g. monotonically-widening re-reads of the same file) while still
      //    producing byte-for-byte the same first-match result as the original
      //    forward `.find`.
      let nearestLaterSuccessfulWrite: FileOpOccurrence | undefined;
      const nearestCoveringReads: FileOpOccurrence[] = [];

      for (let i = group.length - 1; i >= 0; i--) {
        const occurrence = group[i];
        // Never supersede the newest operation for this path (rule: "never
        // supersede the newest op for a path") — but still fold it into the
        // tracking state below so earlier occurrences can see it as "later".
        if (i !== group.length - 1) {
          if (occurrence.kind === "read") {
            // Rule 3 takes priority: any later successful write/edit makes
            // this read stale outright, regardless of read-vs-read coverage.
            if (nearestLaterSuccessfulWrite) {
              if (occurrence.resultTextLength > 0) {
                proposals.push({
                  strategyId: SUPERSEDED_FILE_OPS_STRATEGY_ID,
                  toolCallId: occurrence.toolCallId,
                  kind: "tool_result_content",
                  reason: `${occurrence.normalizedPath} has since been modified (see ${nearestLaterSuccessfulWrite.kind} call ${nearestLaterSuccessfulWrite.toolCallId})`,
                  placeholder: buildFileChangedPlaceholder(
                    occurrence.normalizedPath,
                    nearestLaterSuccessfulWrite.kind,
                    nearestLaterSuccessfulWrite.toolCallId,
                  ),
                });
              }
            } else if (occurrence.range !== undefined) {
              // Rules 1+2: superseded by a later read whose range covers this one's.
              const occurrenceRange = occurrence.range;
              const laterCoveringRead = nearestCoveringReads.find(
                (candidate) =>
                  candidate.range !== undefined &&
                  readRangeCovers(candidate.range, occurrenceRange),
              );
              if (laterCoveringRead && occurrence.resultTextLength > 0) {
                proposals.push({
                  strategyId: SUPERSEDED_FILE_OPS_STRATEGY_ID,
                  toolCallId: occurrence.toolCallId,
                  kind: "tool_result_content",
                  reason: `superseded by newer read of ${occurrence.normalizedPath} (call ${laterCoveringRead.toolCallId})`,
                  placeholder: buildSupersededReadPlaceholder(
                    occurrence.normalizedPath,
                    laterCoveringRead.toolCallId,
                  ),
                });
              }
            }
          } else if (nearestLaterSuccessfulWrite) {
            // occurrence.kind is "write" or "edit": rule 4 — superseded only by a
            // LATER *successful* write/edit (an errored later write/edit never
            // supersedes; reads never supersede writes/edits).
            if (occurrence.resultTextLength > 0) {
              proposals.push({
                strategyId: SUPERSEDED_FILE_OPS_STRATEGY_ID,
                toolCallId: occurrence.toolCallId,
                kind: "tool_result_content",
                reason: `superseded by newer ${nearestLaterSuccessfulWrite.kind} of ${occurrence.normalizedPath} (call ${nearestLaterSuccessfulWrite.toolCallId})`,
                placeholder: buildSupersededWritePlaceholder(
                  occurrence.normalizedPath,
                  nearestLaterSuccessfulWrite.kind,
                  nearestLaterSuccessfulWrite.toolCallId,
                ),
              });
            }
          }
        }

        // Fold this occurrence into the tracking state for the next (earlier) iteration.
        if (occurrence.kind !== "read") {
          if (!occurrence.isError) nearestLaterSuccessfulWrite = occurrence;
        } else if (!occurrence.isError && occurrence.range !== undefined) {
          const occurrenceRange = occurrence.range;
          for (let j = nearestCoveringReads.length - 1; j >= 0; j--) {
            const existing = nearestCoveringReads[j];
            if (existing.range !== undefined && readRangeCovers(occurrenceRange, existing.range)) {
              nearestCoveringReads.splice(j, 1);
            }
          }
          nearestCoveringReads.unshift(occurrence);
        }
      }
    }
    return proposals;
  },
};

/**
 * Strategies PROPOSE prunes; only this pipeline ever APPLIES them.
 */
export const STRATEGIES: PruneStrategy[] = [
  dedupeStrategy,
  errorPurgeStrategy,
  supersededFileOpsStrategy,
];

function collectProposals(input: StrategyProposeInput): ProposedPrune[] {
  const proposals: ProposedPrune[] = [];
  for (const strategy of STRATEGIES) {
    try {
      proposals.push(...strategy.propose(input));
    } catch {
      // A misbehaving strategy must never break the pipeline or corrupt context.
    }
  }
  return proposals;
}

export interface PipelineInput {
  /** Repeated IDs on the active branch or in the projection, including hidden pairs. */
  ambiguousIds?: ReadonlySet<string>;
  /** Potential old dedupe collisions, including a later call hidden by an edit. */
  suspectDedupeIds?: ReadonlySet<string>;
  messages: MinimalMessage[];
  config: DynamicContextPruningConfig;
  persistedDecisions: PruneDecisionRecord[];
  /** Idempotency keys already known/persisted; used to avoid re-emitting appendEntry calls. */
  knownIdempotencyKeys: ReadonlySet<string>;
  /** Track accounting separately so an applied decision can repair a missing stats write. */
  knownStatsKeys?: ReadonlySet<string>;
  /** A restore blocks automatic prunes of the same kind and tool call across strategies. */
  restoredIdempotencyKeys?: ReadonlySet<string>;
  /** Omitted defaults to idle. The context handler passes the classified state. */
  agentState?: AgentState;
  /** Session working directory, forwarded to strategies for path normalization. */
  cwd?: string;
}

export interface PipelineResult {
  messages: MinimalMessage[];
  /** Decisions that were applied this call and are not yet persisted; caller should appendEntry these once. */
  newlyAppliedDecisions: PruneDecisionRecord[];
  /** Uncredited applications. Without knownStatsKeys these match newlyAppliedDecisions 1:1. */
  newlyAppliedStats: PruneStatsRecord[];
  /** Live (non-persisted) snapshot of raw vs effective context size for this call. */
  contextSizeSnapshot: ContextSizeSnapshot;
  /** Net-benefit gate outcome for this call's fresh automatic proposals (debug/stats consumers). */
  gate: NetBenefitGateResult;
}

/**
 * Centrally applies persisted + freshly-proposed prune decisions to a deep
 * copy of the messages array. Strategies only propose; this function is the
 * single place that mutates content. Pairing invariants are preserved by
 * construction: messages/blocks are never added or removed, only replaced.
 *
 * Net-benefit gate: only NEW, automatic (non-manual) proposals are
 * gated; already-persisted decisions stay applied (their cache bust already
 * happened) and manual decisions always bypass the gate (user intent wins).
 */
export function runDynamicContextPruningPipeline(input: PipelineInput): PipelineResult {
  if (!input.config.enabled) {
    return {
      messages: input.messages,
      newlyAppliedDecisions: [],
      newlyAppliedStats: [],
      contextSizeSnapshot: computeContextSizeSnapshot(input.messages, input.messages),
      gate: {
        accepted: [],
        rejected: [],
        mode: input.config.gate.mode,
        threshold: resolveBreakEvenThreshold(input.config.gate, input.agentState ?? "idle"),
        earliestPosition: undefined,
        tailTokensAfterEarliestChange: 0,
        totalTokensRemoved: 0,
        cost: undefined,
      },
    };
  }

  const agentState = input.agentState ?? "idle";
  const messages = input.messages.map((message) => ({ ...message }));
  const recencyBoundaryIndex = computeRecencyBoundaryIndex(
    messages,
    input.config.protections.recentTurns,
  );
  // Built once and reused across all protection/savings/apply checks below so
  // each per-decision lookup is O(1) instead of an O(n) rescan of `messages`.
  // Positions are stable across the apply loop below (and against
  // `input.messages`) because decisions only ever replace a message's
  // content at its existing index, never insert/remove/reorder messages.
  const pairIndex = buildToolCallPairIndex(messages, new Set(input.ambiguousIds));

  const claimedTargetKeys = manualTargetKeys(
    input.persistedDecisions,
    input.restoredIdempotencyKeys,
  );
  const replay = replayableDecisions(
    input.persistedDecisions,
    messages,
    pairIndex,
    claimedTargetKeys,
    input.suspectDedupeIds,
  );

  const proposals = collectProposals({
    pairIndex,
    messages,
    config: input.config,
    cwd: input.cwd,
  });

  const seenKeys = new Set(input.persistedDecisions.map((decision) => decision.idempotencyKey));
  const freshDecisions = proposals
    .filter((proposal) => !seenKeys.has(buildIdempotencyKey(proposal)))
    .map((proposal) => proposalToDecisionRecord(proposal));

  // De-dup fresh proposals against each other too (multiple strategies could
  // theoretically propose the same idempotency key in one call).
  const dedupedFresh: PruneDecisionRecord[] = [];
  const freshKeys = new Set<string>();
  for (const decision of freshDecisions) {
    if (freshKeys.has(decision.idempotencyKey)) continue;
    freshKeys.add(decision.idempotencyKey);
    dedupedFresh.push(decision);
  }

  // Manual decisions (source: "manual") always bypass the net-benefit gate.
  // Only fresh *automatic* proposals are ever gated; gating happens here
  // against the pre-mutation `messages` clone, before the apply loop below
  // mutates anything.
  const freshManual = dedupedFresh.filter((decision) => decision.source === "manual");
  const freshAutomaticUnfiltered = dedupedFresh.filter((decision) => decision.source !== "manual");

  // Minimum-size floor: drop fresh automatic proposals whose character
  // savings fall below `thresholds.minCharsSaved` BEFORE gate evaluation, so
  // dropped candidates never consume batch/earliest-position consideration.
  // Manual and already-persisted decisions bypass this floor. Image-bearing
  // tool results bypass it too (no character count) and still hit the token
  // gate. A floor of 0 is a no-op.
  const minCharsSaved = input.config.thresholds.minCharsSaved;
  const freshAutomatic =
    minCharsSaved <= 0
      ? freshAutomaticUnfiltered
      : freshAutomaticUnfiltered.filter((decision) => {
          if (isImageBearingToolResultTarget(messages, decision, pairIndex)) return true;
          const charsSaved = estimateDecisionCharsSaved(messages, decision, pairIndex);
          return charsSaved !== undefined && charsSaved >= minCharsSaved;
        });

  // Collapse fresh AUTOMATIC candidates that target the same (kind,
  // correlation) down to a single decision. Two strategies (e.g.
  // `dedupe` and `superseded-file-ops`) can independently propose a decision
  // for the exact same tool result; their idempotencyKeys differ (each
  // embeds its own strategyId) so the self-dedup above does not catch this,
  // and letting both through would double-count the same tokensRemoved in
  // the net-benefit gate and double-apply/double-credit in the apply loop
  // below. The winner is chosen by a DETERMINISTIC strategy priority derived
  // from `STRATEGIES` array order: earlier entries in `STRATEGIES` win. Only
  // the winning decision's placeholder/reason is what ends up gated/applied/
  // persisted. Manual decisions (already filtered out above) and persisted
  // decisions are never collapsed here — only fresh automatic overlap causes
  // the double-count this call.
  const strategyPriority = new Map(STRATEGIES.map((strategy, index) => [strategy.id, index]));
  const collapsedByTarget = new Map<string, PruneDecisionRecord>();
  for (const decision of freshAutomatic) {
    const targetKey = buildDecisionTargetKey(decision);
    const existing = collapsedByTarget.get(targetKey);
    if (!existing) {
      collapsedByTarget.set(targetKey, decision);
      continue;
    }
    const existingPriority = strategyPriority.get(existing.strategyId) ?? Number.POSITIVE_INFINITY;
    const candidatePriority = strategyPriority.get(decision.strategyId) ?? Number.POSITIVE_INFINITY;
    if (candidatePriority < existingPriority) collapsedByTarget.set(targetKey, decision);
  }
  const collapsedFreshAutomatic = Array.from(collapsedByTarget.values());

  // Exclude restored and already claimed targets before the gate counts their savings.
  for (const decision of [...replay, ...freshManual]) {
    claimedTargetKeys.add(buildDecisionTargetKey(decision));
  }

  const savingsByKey = new Map<string, number>();
  const gateCandidates: GateCandidate[] = [];
  for (const decision of collapsedFreshAutomatic) {
    if (claimedTargetKeys.has(buildDecisionTargetKey(decision))) continue;
    if (
      isDecisionProtected(
        decision,
        messages,
        input.config.protections,
        recencyBoundaryIndex,
        pairIndex,
      )
    )
      continue;
    const estimate = estimateDecisionSavings(messages, decision, estimateTokensForText, pairIndex);
    if (!estimate || estimate.tokensRemoved <= 0) continue;
    savingsByKey.set(decision.idempotencyKey, estimate.tokensRemoved);
    gateCandidates.push({
      decision,
      position: estimate.position,
      tokensRemoved: estimate.tokensRemoved,
    });
  }

  const gate = evaluateNetBenefitGate(
    gateCandidates,
    messages,
    input.config.gate,
    agentState,
    estimateTokensForText,
  );

  const allCandidates = [...replay, ...freshManual, ...gate.accepted];
  const newlyAppliedDecisions: PruneDecisionRecord[] = [];
  const newlyAppliedStats: PruneStatsRecord[] = [];

  // Guards against double-apply/double-count when more than one candidate in
  // `allCandidates` targets the same (kind, correlation) — e.g. a persisted
  // decision from a different strategy and a fresh automatic decision (from
  // a strategy that started proposing overlap only after the persisted one
  // was written) both targeting the same toolCallId+kind in this SAME call.
  // `applyPruneDecision` unconditionally re-applies its placeholder even when
  // the target is already a placeholder and reports `applied: true`, so
  // without this guard the second candidate would silently overwrite the
  // first's placeholder AND still be credited full stats/newlyAppliedDecisions.
  // The pre-gate collapse above already prevents this among fresh
  // automatic candidates; this guard additionally covers persisted-vs-fresh
  // (and any other) overlap within a single call.
  const appliedTargetKeys = new Set<string>();
  for (const decision of allCandidates) {
    if (
      isDecisionProtected(
        decision,
        messages,
        input.config.protections,
        recencyBoundaryIndex,
        pairIndex,
      )
    )
      continue;
    const targetKey = buildDecisionTargetKey(decision);
    if (appliedTargetKeys.has(targetKey)) continue; // already pruned by an earlier candidate this call
    const result = applyPruneDecision(messages, decision, pairIndex);
    if (!result.applied) continue; // graceful no-op: target absent/already safe
    appliedTargetKeys.add(targetKey);
    if (!input.knownIdempotencyKeys.has(decision.idempotencyKey)) {
      newlyAppliedDecisions.push(decision);
    }
    if (!(input.knownStatsKeys ?? input.knownIdempotencyKeys).has(decision.idempotencyKey)) {
      const tokensRemoved =
        savingsByKey.get(decision.idempotencyKey) ??
        estimateDecisionSavings(input.messages, decision, estimateTokensForText, pairIndex)
          ?.tokensRemoved ??
        0;
      newlyAppliedStats.push(buildStatsRecord(decision, tokensRemoved));
    }
  }

  const contextSizeSnapshot = computeContextSizeSnapshot(
    input.messages,
    messages,
    estimateTokensForText,
  );

  return { messages, newlyAppliedDecisions, newlyAppliedStats, contextSizeSnapshot, gate };
}

// Scan each view separately so an occurrence present in multiple views
// counts only once. Raw history detects ambiguity even when a pair has
// disappeared through compaction or a context edit. Never restore its content.
function sessionTargets(ctx: ExtensionContext) {
  const branch = ctx.sessionManager.getBranch() as unknown as MinimalSessionEntry[];
  const raw = sessionEntriesToMessages(branch);
  const ambiguousIds = new Set<string>();
  const rawIndex = buildToolCallPairIndex(raw, ambiguousIds);
  const projection = resolveSessionProjection(ctx);
  if (!projection) return { messages: raw, pairIndex: rawIndex, ambiguousIds };
  const messages = sessionEntriesToMessages(branch, projection);
  const pairIndex = buildToolCallPairIndex(messages, ambiguousIds);
  return { messages, pairIndex, ambiguousIds };
}

function resolveSessionProjection(ctx: ExtensionContext): MinimalSessionProjection | undefined {
  try {
    const sessionManager = ctx.sessionManager as unknown as {
      buildSessionProjection?: () => unknown;
    };
    const buildProjection = sessionManager.buildSessionProjection;
    if (typeof buildProjection !== "function") return undefined;
    // A broken canonical view must not resurrect omitted raw messages.
    return normalizeSessionProjection(buildProjection.call(sessionManager)) ?? { entries: [] };
  } catch {
    return { entries: [] };
  }
}

export function sessionEntriesToMessages(
  entries: MinimalSessionEntry[],
  projection?: MinimalSessionProjection,
): MinimalMessage[] {
  if (projection) return projection.entries.flatMap((entry) => entry.messages);
  const messages: MinimalMessage[] = [];
  for (const entry of entries) {
    if (entry.type === "message" && entry.message) messages.push(entry.message);
  }
  return messages;
}

/** Truncated, canonicalized single-line digest of a tool call's arguments, for compact picker display. */
export function buildArgsDigest(args: unknown, maxLength = 80): string {
  const json = canonicalizeArgumentsJSON(args);
  if (json.length <= maxLength) return json;
  return `${json.slice(0, Math.max(0, maxLength - 1))}\u2026`;
}

export type PrunableItemStatus = "active" | "pending" | "pruned" | "restored";

export interface PrunableItem {
  toolCallId: string;
  toolName: string;
  argsDigest: string;
  /** Estimated tokens of the ORIGINAL (unpruned) tool result content, i.e. what pruning would save / restoring would bring back. */
  estimatedTokens: number;
  status: PrunableItemStatus;
  blockedReason?: string;
  /** A saved decision can be restored even while pending. */
  activeDecision?: PruneDecisionRecord;
}

/**
 * Build picker rows for every completed tool call whose result is eligible
 * for manual prune/restore. `activeByToolCallId` should be built from
 * currently-ACTIVE decisions only (kind: "tool_result_content"), keyed by
 * toolCallId; `restoredToolCallIds` from currently-restored keys' underlying
 * toolCallId (see `buildActiveResultDecisionMap` in the extension wiring).
 */
export function buildPrunableItems(
  messages: MinimalMessage[],
  activeByToolCallId: Map<string, PruneDecisionRecord>,
  restoredToolCallIds: ReadonlySet<string>,
  pairIndex = buildToolCallPairIndex(messages),
  config?: DynamicContextPruningConfig,
  knownStatsKeys?: ReadonlySet<string>,
): PrunableItem[] {
  const boundary = computeRecencyBoundaryIndex(messages, config?.protections.recentTurns ?? 0);
  const items: PrunableItem[] = [];
  for (const occurrence of collectCompletedToolCallOccurrences(messages, pairIndex)) {
    const resultMessage = messages[occurrence.resultIndex] as MinimalToolResultMessage;
    // Only provider-visible transcript content is economically attributable;
    // bounded nested-call metadata has no child result content to estimate.
    const estimatedTokens = estimateTokensForContent(resultMessage.content);
    const activeDecision = activeByToolCallId.get(occurrence.toolCallId);
    let blockedReason: string | undefined;
    if (config) {
      blockedReason = config.enabled
        ? protectionReason(
            pairIndex.get(occurrence.toolCallId)!,
            messages,
            config.protections,
            boundary,
          )
        : "pruning disabled";
    }
    let status: PrunableItemStatus = restoredToolCallIds.has(occurrence.toolCallId)
      ? "restored"
      : "active";
    if (activeDecision) {
      const uncredited = knownStatsKeys && !knownStatsKeys.has(activeDecision.idempotencyKey);
      status = blockedReason || uncredited ? "pending" : "pruned";
    }
    items.push({
      toolCallId: occurrence.toolCallId,
      toolName: occurrence.toolName,
      argsDigest: buildArgsDigest(occurrence.arguments),
      estimatedTokens,
      blockedReason,
      status,
      activeDecision,
    });
  }
  return items;
}

/** Build a Map<toolCallId, decision> from active decisions, restricted to tool_result_content kind. First match per toolCallId wins. */
export function buildActiveResultDecisionMap(
  activeDecisions: PruneDecisionRecord[],
): Map<string, PruneDecisionRecord> {
  const map = new Map<string, PruneDecisionRecord>();
  for (const decision of activeDecisions) {
    if (decision.kind !== "tool_result_content") continue;
    if (!map.has(decision.correlation.toolCallId))
      map.set(decision.correlation.toolCallId, decision);
  }
  return map;
}

/** Single-line label for a /prune picker option row. */
export function formatPrunableItemOption(item: PrunableItem): string {
  let statusLabel = "not pruned";
  if (item.status === "pending")
    statusLabel = `pending (${item.activeDecision?.strategyId ?? "?"})`;
  if (item.status === "pruned") {
    const source = item.activeDecision?.source === "manual" ? " (manual)" : "";
    statusLabel = `pruned by ${item.activeDecision?.strategyId ?? "?"}${source}`;
  }
  if (item.status === "restored")
    statusLabel = item.blockedReason ? "restored" : "restored (prunable again)";
  const reason = item.blockedReason ? ` — ${item.blockedReason}` : "";
  return `${item.toolName} ${item.argsDigest} — ~${item.estimatedTokens} tok — ${statusLabel}${reason}`;
}

/**
 * Picker option rows for the /prune interactive selector: a stable, guaranteed-unique label
 * (a 1-based row-number prefix) paired with its source item, so the caller can recover the
 * exact selected row even when two items would otherwise render byte-identical labels
 * (e.g. duplicate tool calls with the same args digest, estimated tokens, and status).
 * Do NOT recover a selection via `formatPrunableItemOption(item) === choice` or
 * `options.indexOf(choice)` on re-derived labels — always match against these rows' `label`.
 */
export function buildPrunableItemPickerOptions(
  items: PrunableItem[],
): Array<{ label: string; item: PrunableItem }> {
  return items.map((item, index) => ({
    label: `${index + 1}) ${formatPrunableItemOption(item)}`,
    item,
  }));
}

/** Multi-line detail text for a /prune confirm dialog, describing the item and (when pruning) the predicted cache-bust cost. */
export function formatPrunableItemDetail(item: PrunableItem, cost?: CacheCostModelResult): string {
  const lines = [
    `Tool: ${item.toolName}`,
    `Args: ${item.argsDigest}`,
    `Estimated tokens: ${item.estimatedTokens}`,
  ];
  if (item.status === "pending")
    lines.push("Saved prune pending", item.blockedReason ?? "Awaiting application or accounting.");
  if (item.status === "pruned" && item.activeDecision) {
    lines.push(
      `Currently pruned by "${item.activeDecision.strategyId}": ${item.activeDecision.reason}`,
    );
  }
  if (cost) {
    lines.push(
      `Predicted cache-bust cost: penalty \u2248${cost.penalty.toFixed(0)} tok, recurring saving \u2248${cost.recurringSaving.toFixed(0)} tok/call, break-even \u2248${Number.isFinite(cost.breakEvenCalls) ? cost.breakEvenCalls.toFixed(1) : "\u221e"} calls.`,
      "Manual prunes always bypass the net-benefit gate, so this preview is informational only.",
    );
  }
  return lines.join("\n");
}

/** Plain-text report used both by the non-UI /prune fallback and as a debugging aid. */
export function formatPrunableItemsReport(items: PrunableItem[]): string[] {
  if (items.length === 0) return ["No prunable tool results found in the current model context."];
  return items.map((item, index) => `${index + 1}. ${formatPrunableItemOption(item)}`);
}

export type StrategyKey = "dedupe" | "errorPurge" | "supersededFileOps";

const STRATEGY_ALIASES: Record<string, StrategyKey> = {
  dedupe: "dedupe",
  "error-purge": "errorPurge",
  errorpurge: "errorPurge",
  error_purge: "errorPurge",
  "superseded-file-ops": "supersededFileOps",
  supersededfileops: "supersededFileOps",
  superseded_file_ops: "supersededFileOps",
};

const STRATEGY_DISPLAY_NAMES: Record<StrategyKey, string> = {
  dedupe: "dedupe",
  errorPurge: "error-purge",
  supersededFileOps: "superseded-file-ops",
};

export type ContextPruningSubcommand =
  | { kind: "help" }
  | { kind: "status" }
  | { kind: "stats" }
  | { kind: "enabled"; value: boolean }
  | { kind: "toggle" }
  | { kind: "strategy"; strategy: StrategyKey; value: boolean }
  | { kind: "gate"; mode: GateMode }
  | { kind: "unknown"; raw: string };

/** Parse `/context-pruning <...>` arguments into a typed subcommand. Pure; never throws. */
export function parseContextPruningArgs(rawArgs: string): ContextPruningSubcommand {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { kind: "help" };
  const [head, ...rest] = tokens;
  const cmd = head.toLowerCase();

  switch (cmd) {
    case "help":
    case "-h":
    case "--help":
      return { kind: "help" };
    case "status":
      return { kind: "status" };
    case "stats":
      return { kind: "stats" };
    case "on":
      return { kind: "enabled", value: true };
    case "off":
      return { kind: "enabled", value: false };
    case "toggle":
      return { kind: "toggle" };
    case "strategy": {
      const [nameRaw, valueRaw] = rest;
      const normalizedName = nameRaw?.toLowerCase();
      const key =
        normalizedName && Object.hasOwn(STRATEGY_ALIASES, normalizedName)
          ? STRATEGY_ALIASES[normalizedName]
          : undefined;
      const value = valueRaw?.toLowerCase();
      if (!key || (value !== "on" && value !== "off")) return { kind: "unknown", raw: rawArgs };
      return { kind: "strategy", strategy: key, value: value === "on" };
    }
    case "gate": {
      const modeRaw = rest[0]?.toLowerCase();
      if (modeRaw === "on" || modeRaw === "off" || modeRaw === "always-apply")
        return { kind: "gate", mode: modeRaw };
      return { kind: "unknown", raw: rawArgs };
    }
    default:
      return { kind: "unknown", raw: rawArgs };
  }
}

export function contextPruningUsage(): string {
  return [
    "Usage: /context-pruning <status|stats|on|off|toggle|strategy <name> on|off|gate <on|off|always-apply>>",
    "",
    "  status                        Show enabled state, strategies, protections, and context size.",
    "  stats                         Show cumulative tokens saved per strategy.",
    "  on | off | toggle             Enable/disable dynamic context pruning entirely.",
    "  strategy <name> on|off        Toggle one strategy: dedupe | error-purge | superseded-file-ops.",
    "  gate on|off|always-apply      Control the net-benefit gate: reject/bypass/model-only.",
  ].join("\n");
}

export interface ConfigMutationResult {
  config: DynamicContextPruningConfig;
  message: string;
}

/** Apply a config-mutating subcommand ((enabled|toggle|strategy|gate)) to a config. Pure; returns a new config object. */
export function applyContextPruningConfigMutation(
  config: DynamicContextPruningConfig,
  subcommand: Extract<
    ContextPruningSubcommand,
    { kind: "enabled" | "toggle" | "strategy" | "gate" }
  >,
): ConfigMutationResult {
  if (subcommand.kind === "enabled") {
    return {
      config: { ...config, enabled: subcommand.value },
      message: `Dynamic context pruning ${subcommand.value ? "enabled" : "disabled"}.`,
    };
  }
  if (subcommand.kind === "toggle") {
    const value = !config.enabled;
    return {
      config: { ...config, enabled: value },
      message: `Dynamic context pruning ${value ? "enabled" : "disabled"}.`,
    };
  }
  if (subcommand.kind === "strategy") {
    const strategies = {
      ...config.strategies,
      [subcommand.strategy]: {
        ...config.strategies[subcommand.strategy],
        enabled: subcommand.value,
      },
    };
    return {
      config: { ...config, strategies },
      message: `Strategy "${STRATEGY_DISPLAY_NAMES[subcommand.strategy]}" ${subcommand.value ? "enabled" : "disabled"}.`,
    };
  }
  return {
    config: { ...config, gate: { ...config.gate, mode: subcommand.mode } },
    message: `Net-benefit gate set to "${subcommand.mode}".`,
  };
}

export interface StatusReportInput {
  config: DynamicContextPruningConfig;
  contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null };
  lastSnapshot?: ContextSizeSnapshot;
}

/** Human-readable `/context-pruning status` report lines. Pure; testable with fixture inputs. */
export function formatStatusReport(input: StatusReportInput): string[] {
  const { config, contextUsage, lastSnapshot } = input;
  const lines: string[] = [];
  lines.push(`Dynamic context pruning: ${config.enabled ? "ENABLED" : "disabled"}`);
  lines.push(
    `Gate: mode=${config.gate.mode} thresholds={idle:${resolveBreakEvenThreshold(config.gate, "idle")}, mid_loop:${resolveBreakEvenThreshold(config.gate, "mid_loop")}} cachedPriceRatio=${config.gate.cachedPriceRatio}`,
  );
  lines.push("Strategies:");
  lines.push(`  dedupe: ${config.strategies.dedupe.enabled ? "on" : "off"}`);
  lines.push(
    `  error-purge: ${config.strategies.errorPurge.enabled ? "on" : "off"} (minTurnsOld=${config.strategies.errorPurge.minTurnsOld})`,
  );
  lines.push(
    `  superseded-file-ops: ${config.strategies.supersededFileOps.enabled ? "on" : "off"}`,
  );
  lines.push(
    `Protections: recentTurns=${config.protections.recentTurns}, protectedTools=${config.protections.toolNames.length}, protectedPathGlobs=${config.protections.pathGlobs.length}`,
  );
  if (lastSnapshot) {
    lines.push(
      `Last call: raw=${lastSnapshot.rawTokens} tok, effective=${lastSnapshot.effectiveTokens} tok, saved=${lastSnapshot.tokensSavedThisCall} tok`,
    );
  } else {
    lines.push(
      "Last call: no context snapshot yet (nothing has run through the pipeline this session).",
    );
  }
  if (contextUsage) {
    const percent = contextUsage.percent != null ? ` (${contextUsage.percent.toFixed(1)}%)` : "";
    lines.push(
      `Current context usage: ${contextUsage.tokens ?? "unknown"} / ${contextUsage.contextWindow} tokens${percent}`,
    );
  }
  return lines;
}

/** Human-readable `/context-pruning stats` report lines. Pure; testable with fixture inputs. */
export function formatStatsReport(stats: CumulativePruneStats): string[] {
  const lines: string[] = [
    `Total tokens saved: ${stats.totalTokensRemoved} across ${stats.totalPruneCount} prune(s).`,
  ];
  const strategyIds = Object.keys(stats.byStrategy).sort();
  if (strategyIds.length === 0) {
    lines.push("No prunes recorded yet.");
    return lines;
  }
  for (const id of strategyIds) {
    const s = stats.byStrategy[id];
    lines.push(`  ${id}: ${s.tokensRemoved} tok saved across ${s.pruneCount} prune(s)`);
  }
  return lines;
}

function notify(
  ctx: ExtensionContext,
  message: string,
  level: "info" | "warning" | "error" = "info",
): void {
  if (ctx.hasUI) {
    ctx.ui.notify(message, level);
    return;
  }
  console.error(message);
}

export const __testing = {
  getConfigPath,
  readConfig,
  writeConfig,
};

export default function dynamicContextPruningExtension(pi: ExtensionAPI) {
  let config: DynamicContextPruningConfig = defaultConfig();
  let persistedDecisions: PruneDecisionRecord[] = [];
  let knownIdempotencyKeys = new Set<string>();
  let restoredIdempotencyKeys = new Set<string>();
  let lastDecisionByKey = new Map<string, PruneDecisionRecord>();
  let cumulativeStats: CumulativePruneStats = emptyCumulativeStats();
  let knownStatsKeys = new Set<string>();
  let lastContextSizeSnapshot: ContextSizeSnapshot | undefined;
  let suspectDedupeIds = new Set<string>();
  // These already passed the gate and affected the request. Retry only on
  // this branch, and only if the decision can still actually be applied.
  const pendingDecisions = new Map<string, PruneDecisionRecord>();

  let branchRevision = 0;
  const rebuildState = (ctx: ExtensionContext) => {
    branchRevision++;
    const branchEntries = ctx.sessionManager.getBranch() as unknown as MinimalSessionEntry[];
    const tombstoneState = resolvePruneTombstoneState(branchEntries);
    persistedDecisions = tombstoneState.activeDecisions;
    suspectDedupeIds = new Set();
    if (persistedDecisions.some(isAutomaticDedupe)) {
      const raw = sessionEntriesToMessages(branchEntries);
      suspectDedupeIds = unverifiedDedupeIds(raw, buildToolCallPairIndex(raw));
    }
    knownIdempotencyKeys = tombstoneState.activeIdempotencyKeys;
    restoredIdempotencyKeys = tombstoneState.restoredKeys;
    lastDecisionByKey = tombstoneState.lastDecisionByKey;
    const rebuiltStats = rebuildStatsStateFromEntries(branchEntries);
    cumulativeStats = rebuiltStats.stats;
    knownStatsKeys = rebuiltStats.seenKeys;
  };

  pi.on("session_start", async (_event, ctx) => {
    config = await readConfig();
    pendingDecisions.clear();
    rebuildState(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    pendingDecisions.clear();
    rebuildState(ctx);
  });

  // Pi may throw before committing (I/O rollback) or afterwards (a throwing
  // entry_appended listener). Re-read the authoritative branch on either path.
  const append = (
    ctx: ExtensionContext,
    type: string,
    data: PruneDecisionRecord | PruneStatsRecord | RestoreRecord,
    onSuccess: () => void,
    isSaved: () => boolean,
  ): boolean => {
    try {
      pi.appendEntry(type, data);
    } catch {
      rebuildState(ctx);
      const saved = isSaved();
      notify(
        ctx,
        `Context pruning: ${type.slice(EXTENSION_ID.length + 1)} ${saved ? "saved despite an append error" : "could not be saved"}.`,
        "warning",
      );
      return saved;
    }
    onSuccess();
    return true;
  };

  const persistDecision = (ctx: ExtensionContext, decision: PruneDecisionRecord) => {
    const key = decision.idempotencyKey;
    if (knownIdempotencyKeys.has(key)) return true;
    return append(
      ctx,
      DECISION_ENTRY_TYPE,
      decision,
      () => {
        knownIdempotencyKeys.add(key);
        persistedDecisions.push(decision);
        restoredIdempotencyKeys.delete(key);
        lastDecisionByKey.set(key, decision);
      },
      () => knownIdempotencyKeys.has(key),
    );
  };

  const persistStats = (ctx: ExtensionContext, record: PruneStatsRecord) => {
    const key = record.idempotencyKey;
    if (!knownIdempotencyKeys.has(key) || knownStatsKeys.has(key)) return;
    append(
      ctx,
      STATS_ENTRY_TYPE,
      record,
      () => {
        knownStatsKeys.add(key);
        cumulativeStats = foldStatsRecord(cumulativeStats, record);
      },
      () => knownStatsKeys.has(key),
    );
  };

  const persistRestore = (ctx: ExtensionContext, key: string) => {
    return append(
      ctx,
      RESTORE_ENTRY_TYPE,
      buildRestoreRecord(key),
      () => {
        persistedDecisions = persistedDecisions.filter((d) => d.idempotencyKey !== key);
        knownIdempotencyKeys.delete(key);
        restoredIdempotencyKeys.add(key);
      },
      () => restoredIdempotencyKeys.has(key),
    );
  };

  pi.on("context", async (event, ctx) => {
    if (!config.enabled) return undefined;

    const result = runDynamicContextPruningPipeline({
      messages: event.messages as unknown as MinimalMessage[],
      ambiguousIds: sessionTargets(ctx).ambiguousIds,
      suspectDedupeIds,
      config,
      persistedDecisions: [...persistedDecisions, ...pendingDecisions.values()],
      knownIdempotencyKeys,
      knownStatsKeys,
      restoredIdempotencyKeys,
      agentState: classifyAgentStateFromMessages(event.messages as unknown as MinimalMessage[]),
      cwd: ctx.sessionManager.getCwd(),
    });

    for (const decision of result.newlyAppliedDecisions) {
      const target = buildDecisionTargetKey(decision);
      if (persistDecision(ctx, decision)) pendingDecisions.delete(target);
      else pendingDecisions.set(target, decision);
    }
    for (const statRecord of result.newlyAppliedStats) persistStats(ctx, statRecord);

    lastContextSizeSnapshot = result.contextSizeSnapshot;
    return { messages: result.messages as never };
  });

  // Accounting is emitted by the context handler on the first effective application.
  const persistManualPrune = (ctx: ExtensionContext, toolCallId: string) => {
    const decision = proposalToDecisionRecord(buildManualPruneProposal(toolCallId));
    if (!persistDecision(ctx, decision)) return false;
    pendingDecisions.delete(buildDecisionTargetKey(decision));
    return true;
  };

  pi.registerCommand("prune", {
    description:
      "Review, manually prune, and restore prunable tool results (interactive picker in TUI/RPC)",
    handler: async (_args, ctx) => {
      const inventory = () => {
        const { messages, pairIndex } = sessionTargets(ctx);
        const activeByToolCallId = buildActiveResultDecisionMap(
          replayableDecisions(
            persistedDecisions,
            messages,
            pairIndex,
            manualTargetKeys(persistedDecisions, restoredIdempotencyKeys),
            suspectDedupeIds,
          ),
        );
        const restoredToolCallIds = new Set(
          Array.from(lastDecisionByKey.values())
            .filter(
              (d) =>
                d.kind === "tool_result_content" && restoredIdempotencyKeys.has(d.idempotencyKey),
            )
            .map((d) => d.correlation.toolCallId),
        );
        const items = buildPrunableItems(
          messages,
          activeByToolCallId,
          restoredToolCallIds,
          pairIndex,
          config,
          knownStatsKeys,
        );
        // Digest and token count alone can collide after edits.
        const selection = (id: string) => {
          const pair = pairIndex.get(id);
          if (
            pair?.assistantIndex === undefined ||
            pair.toolCallBlockIndex === undefined ||
            pair.resultIndex === undefined
          )
            return undefined;
          const assistant = messages[pair.assistantIndex] as MinimalAssistantMessage;
          const result = messages[pair.resultIndex] as MinimalToolResultMessage;
          return tryStringify([
            assistant.content[pair.toolCallBlockIndex],
            result.toolName,
            result.content,
            result.isError,
          ]);
        };
        return { messages, items, pairIndex, selection, revision: branchRevision };
      };
      const { items } = inventory();

      if (!ctx.hasUI) {
        notify(
          ctx,
          [
            "/prune: no interactive UI available. Prunable tool results in the current model context:",
            "",
            ...formatPrunableItemsReport(items),
          ].join("\n"),
          "info",
        );
        return;
      }

      if (items.length === 0) {
        notify(ctx, "No prunable tool results found in the current model context.", "info");
        return;
      }

      const doneLabel = "Done";
      while (true) {
        const {
          messages: latestMessages,
          items: latestItems,
          pairIndex,
          selection,
          revision,
        } = inventory();
        if (latestItems.length === 0) {
          notify(ctx, "No prunable tool results found in the current model context.", "info");
          return;
        }

        // Labels may collide (e.g. duplicate tool calls with identical args/tokens/status), so each
        // option is disambiguated with a stable row-number prefix and the selection is recovered by
        // matching that unique label back to its own row — never by indexOf on re-derived base labels.
        // The projection can be mutated in place during either UI prompt.
        // Snapshot each target before yielding to the selector.
        const pickerOptions = buildPrunableItemPickerOptions(latestItems).map(
          ({ label, item }) => ({
            label,
            item,
            original: selection(item.toolCallId),
          }),
        );
        const options = pickerOptions.map((option) => option.label);
        const choice = await ctx.ui.select(
          "/prune \u2014 select a tool result to prune or restore",
          [...options, doneLabel],
        );
        if (!choice || choice === doneLabel) return;

        const selected = pickerOptions.find((option) => option.label === choice);
        if (!selected) continue;
        const { item, original } = selected;

        if (!item.activeDecision && item.blockedReason) {
          notify(ctx, `Cannot prune this result — ${item.blockedReason}.`, "warning");
          continue;
        }
        const stillCurrent = () => {
          const latest = inventory();
          const current = latest.items.find(
            (candidate) => candidate.toolCallId === item.toolCallId,
          );
          if (
            original === undefined ||
            revision !== latest.revision ||
            !current ||
            current.activeDecision?.idempotencyKey !== item.activeDecision?.idempotencyKey ||
            (!current.activeDecision && current.blockedReason) ||
            latest.selection(item.toolCallId) !== original
          ) {
            notify(
              ctx,
              "The selected result or its eligibility changed. Review it again.",
              "warning",
            );
            return false;
          }
          return true;
        };

        if (!stillCurrent()) continue;
        if (item.activeDecision) {
          const confirmed = await ctx.ui.confirm(
            "Restore this tool result?",
            formatPrunableItemDetail(item),
          );
          if (
            confirmed &&
            stillCurrent() &&
            persistRestore(ctx, item.activeDecision.idempotencyKey)
          ) {
            notify(
              ctx,
              `Restored ${item.toolName} result; it will show its original content on the next call.`,
              "info",
            );
          }
          continue;
        }

        // active or restored: offer a (re-)prune, with a predicted cache-bust cost preview.
        const previewProposal = buildManualPruneProposal(item.toolCallId);
        const previewDecision = proposalToDecisionRecord(previewProposal);
        const estimate = estimateDecisionSavings(
          latestMessages,
          previewDecision,
          estimateTokensForText,
          pairIndex,
        );
        const cost = estimate
          ? computeCacheCostModel({
              tailTokensAfterEarliestChange: estimateTailTokens(
                latestMessages,
                estimate.position,
                estimateTokensForText,
              ),
              tokensRemoved: estimate.tokensRemoved,
              cachedPriceRatio: config.gate.cachedPriceRatio,
            })
          : undefined;

        const confirmed = await ctx.ui.confirm(
          `Prune ${item.toolName} result?`,
          formatPrunableItemDetail(item, cost),
        );
        if (confirmed && stillCurrent() && persistManualPrune(ctx, item.toolCallId)) {
          notify(ctx, `Saved a prune for ${item.toolName}. It will apply when eligible.`, "info");
        }
      }
    },
  });

  pi.registerCommand("context-pruning", {
    description:
      "Inspect and control dynamic context pruning: status, stats, on/off, strategy, gate",
    handler: async (args, ctx) => {
      const subcommand = parseContextPruningArgs(args);

      if (subcommand.kind === "help") {
        notify(ctx, contextPruningUsage(), "info");
        return;
      }
      if (subcommand.kind === "unknown") {
        notify(
          ctx,
          `Unknown /context-pruning subcommand: "${subcommand.raw}".\n\n${contextPruningUsage()}`,
          "error",
        );
        return;
      }
      if (subcommand.kind === "status") {
        const usage = ctx.getContextUsage();
        notify(
          ctx,
          formatStatusReport({
            config,
            contextUsage: usage,
            lastSnapshot: lastContextSizeSnapshot,
          }).join("\n"),
          "info",
        );
        return;
      }
      if (subcommand.kind === "stats") {
        notify(ctx, formatStatsReport(cumulativeStats).join("\n"), "info");
        return;
      }

      const { config: nextConfig, message } = applyContextPruningConfigMutation(config, subcommand);
      config = nextConfig;
      try {
        await writeConfig(config);
      } catch {
        // Config is still updated in-memory for this session even if the write fails
        // (e.g. read-only filesystem); surface the change but note persistence failed.
        notify(ctx, `${message} (warning: failed to persist config to disk)`, "warning");
        return;
      }
      notify(ctx, message, "info");
    },
  });
}
