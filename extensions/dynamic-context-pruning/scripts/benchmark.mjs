#!/usr/bin/env node
/**
 * Offline benchmark for dynamic-context-pruning. Run with --help for usage.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const extensionIndexPath = path.join(scriptDir, "..", "index.ts");

const dcp = await import(pathToFileURL(extensionIndexPath).href);
const {
  normalizeConfig,
  runDynamicContextPruningPipeline,
  estimateTailTokens,
  computeCacheCostModel,
  classifyAgentStateFromMessages,
  sessionEntriesToMessages,
  buildToolCallPairIndex,
  computeRecencyBoundaryIndex,
  isProtectedToolName,
  isProtectedPath,
  collectArgStringValues,
} = dcp;

const DEFAULT_SESSIONS_DIR = path.join(os.homedir(), ".pi", "agent", "sessions");
const DEFAULT_RATIOS = [0.1];

// Compression-simulation mode defaults. See the "Compression-simulation
// mode" section below for the full model these back.
const DEFAULT_SIM_MIN_RANGE_TOKENS = 2000;
const DEFAULT_SIM_SUMMARY_FRACTIONS = [0.15];
const DEFAULT_SIM_SUMMARY_MIN_TOKENS = 200;
const DEFAULT_SIM_SUMMARIZER_COST_MULT = 1.0;
// Retain the historical 1..30 reporting window even for small corpora.
const THRESHOLD_SWEEP_MAX = 30;
// Hard runaway guard for auto-expansion when no --sweep-max is given: even a
// corpus-derived ceiling is clamped to this so a pathological candidate set can't
// make the sweep loop grow unbounded.
const HARD_SWEEP_CEILING = 500;

// ============================================================================
// CLI argument parsing
// ============================================================================

function printUsage() {
  console.log(
    [
      "Usage: node extensions/dynamic-context-pruning/scripts/benchmark.mjs [paths...] [options]",
      "",
      "Options:",
      "  --limit N     Only process the first N session files found.",
      "  --ratio R     Cached-price ratio(s) to model (repeatable/comma-separated). Default: 0.1.",
      "  --sweep-max N Test through this threshold. Default: corpus-derived, from 30 to 500.",
      "  --json        Emit a full machine-readable JSON dump instead of aligned text.",
      "  --simulate-compression       Additionally simulate v2-style range compression;",
      "                               see docs/v2-design.md §1/§4. SIMULATED results are reported",
      "                               alongside (never mixed into) the deterministic results.",
      "  --sim-summary-fraction F     Summary size as a fraction of range tokens (repeatable/",
      "                               comma-separated, e.g. 0.1,0.15,0.3). Default: 0.15.",
      "  --sim-summary-min-tokens N   Floor on summary tokens regardless of fraction. Default: 200.",
      "  --sim-summarizer-cost-mult M Relative per-token price of the summarizer call vs the main",
      "                               model (applies to rangeTokens input + summaryTokens output).",
      "                               Default: 1.0 (same per-token price as the main model).",
      "  --sim-min-range-tokens N     Minimum contiguous range size to be considered. Default: 2000.",
      "  --help        Print this usage text.",
      "",
      "With no positional paths, defaults to *.jsonl files under ~/.pi/agent/sessions.",
    ].join("\n"),
  );
}

export function parseArgs(argv) {
  const paths = [];
  let limit;
  const ratios = [];
  let json = false;
  let help = false;
  let sweepMax;
  let simulateCompression = false;
  const simSummaryFractions = [];
  let simSummaryMinTokens;
  let simSummarizerCostMult;
  let simMinRangeTokens;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--simulate-compression") {
      simulateCompression = true;
    } else if (arg === "--sim-summary-fraction") {
      simSummaryFractions.push(...String(argv[++i]).split(","));
    } else if (arg.startsWith("--sim-summary-fraction=")) {
      simSummaryFractions.push(...arg.slice("--sim-summary-fraction=".length).split(","));
    } else if (arg === "--sim-summary-min-tokens") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-summary-min-tokens expects a non-negative number, got: ${value}`);
      simSummaryMinTokens = parsed;
    } else if (arg.startsWith("--sim-summary-min-tokens=")) {
      const value = arg.slice("--sim-summary-min-tokens=".length);
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-summary-min-tokens expects a non-negative number, got: ${value}`);
      simSummaryMinTokens = parsed;
    } else if (arg === "--sim-summarizer-cost-mult") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-summarizer-cost-mult expects a non-negative number, got: ${value}`);
      simSummarizerCostMult = parsed;
    } else if (arg.startsWith("--sim-summarizer-cost-mult=")) {
      const value = arg.slice("--sim-summarizer-cost-mult=".length);
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-summarizer-cost-mult expects a non-negative number, got: ${value}`);
      simSummarizerCostMult = parsed;
    } else if (arg === "--sim-min-range-tokens") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-min-range-tokens expects a non-negative number, got: ${value}`);
      simMinRangeTokens = parsed;
    } else if (arg.startsWith("--sim-min-range-tokens=")) {
      const value = arg.slice("--sim-min-range-tokens=".length);
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error(`--sim-min-range-tokens expects a non-negative number, got: ${value}`);
      simMinRangeTokens = parsed;
    } else if (arg === "--limit") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed <= 0)
        throw new Error(`--limit expects a positive number, got: ${value}`);
      limit = Math.floor(parsed);
    } else if (arg.startsWith("--limit=")) {
      const value = arg.slice("--limit=".length);
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed <= 0)
        throw new Error(`--limit expects a positive number, got: ${value}`);
      limit = Math.floor(parsed);
    } else if (arg === "--sweep-max") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed <= 0)
        throw new Error(`--sweep-max expects a positive integer, got: ${value}`);
      sweepMax = parsed;
    } else if (arg.startsWith("--sweep-max=")) {
      const value = arg.slice("--sweep-max=".length);
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed <= 0)
        throw new Error(`--sweep-max expects a positive integer, got: ${value}`);
      sweepMax = parsed;
    } else if (arg === "--ratio") {
      ratios.push(...String(argv[++i]).split(","));
    } else if (arg.startsWith("--ratio=")) {
      ratios.push(...arg.slice("--ratio=".length).split(","));
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      paths.push(arg);
    }
  }

  const parsedRatios = ratios
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => Number(value));
  for (const ratio of parsedRatios) {
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1)
      throw new Error(`--ratio expects a number in [0,1], got: ${ratio}`);
  }

  const parsedSimSummaryFractions = simSummaryFractions
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => Number(value));
  for (const fraction of parsedSimSummaryFractions) {
    if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1)
      throw new Error(`--sim-summary-fraction expects a number in (0,1], got: ${fraction}`);
  }

  return {
    paths,
    limit,
    ratios: parsedRatios.length > 0 ? parsedRatios : [...DEFAULT_RATIOS],
    json,
    help,
    sweepMax,
    simulateCompression,
    simSummaryFractions:
      parsedSimSummaryFractions.length > 0
        ? parsedSimSummaryFractions
        : [...DEFAULT_SIM_SUMMARY_FRACTIONS],
    simSummaryMinTokens,
    simSummarizerCostMult,
    simMinRangeTokens,
  };
}

// ============================================================================
// Session file discovery
// ============================================================================

async function findJsonlFilesRecursive(rootPath) {
  const results = [];
  async function visit(currentPath) {
    let entries;
    try {
      entries = await fs.readdir(currentPath, { withFileTypes: true });
    } catch (error) {
      console.error(`warning: could not read ${currentPath}: ${error.message}`);
      return;
    }
    for (const entry of entries) {
      const entryPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        await visit(entryPath);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        results.push(entryPath);
      }
    }
  }
  await visit(rootPath);
  results.sort();
  return results;
}

export async function resolveSessionFiles(inputPaths) {
  if (inputPaths.length === 0) {
    return findJsonlFilesRecursive(DEFAULT_SESSIONS_DIR);
  }
  const files = [];
  for (const inputPath of inputPaths) {
    const stat = await fs.stat(inputPath).catch(() => undefined);
    if (!stat) {
      console.error(`warning: path does not exist, skipping: ${inputPath}`);
      continue;
    }
    if (stat.isDirectory()) {
      files.push(...(await findJsonlFilesRecursive(inputPath)));
    } else {
      files.push(inputPath);
    }
  }
  return files;
}

// ============================================================================
// Session parsing & active-branch replay (session-format v1-v3)
// ============================================================================

/**
 * Parse a session JSONL file's lines into entries, skipping the header and
 * any unparseable lines (with a stderr warning). Tolerant of v1 (linear,
 * no id/parentId), v2/v3 (tree structure with id/parentId): entries lacking
 * an `id` are treated as already-linear (v1) and kept in file order.
 */
function parseSession(sessionFile, rawText) {
  let cwd;
  const entries = [];
  const lines = rawText.split("\n");
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    const line = lines[lineNo].trim();
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      console.error(
        `warning: ${sessionFile}:${lineNo + 1}: unparseable JSON line, skipping (${error.message})`,
      );
      continue;
    }
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      console.error(
        `warning: ${sessionFile}:${lineNo + 1}: entry missing a string "type", skipping`,
      );
      continue;
    }
    if (parsed.type === "session") {
      if (typeof parsed.cwd === "string") cwd ??= parsed.cwd;
      continue;
    }
    entries.push(parsed);
  }
  return { entries, cwd };
}

export function parseSessionLines(sessionFile, rawText) {
  return parseSession(sessionFile, rawText).entries;
}

/**
 * Resolve the active branch (leaf path) of a v2/v3 tree-structured session:
 * follow the parentId chain starting from the last entry in the file back to
 * the root, then return it in chronological (root -> leaf) order. Entries
 * without an `id` (v1, already-linear sessions) are returned as-is in file
 * order, since there is no tree to walk.
 */
export function resolveActiveBranch(entries) {
  if (entries.length === 0) return [];
  const hasTreeStructure = entries.every((entry) => typeof entry.id === "string");
  if (!hasTreeStructure) return entries;

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path = [];
  const seen = new Set();
  let current = entries[entries.length - 1];
  while (current) {
    if (seen.has(current.id)) break; // guard against malformed cycles
    seen.add(current.id);
    path.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  path.reverse();
  return path;
}

// ============================================================================
// Turn/boundary classification
// ============================================================================

/**
 * Classify the agent state at the call boundary immediately before
 * `assistantIndex` (aligned to the SAME runtime-observable
 * definition the live `context` event handler uses -- see
 * `classifyAgentStateFromMessages`'s doc comment in index.ts for the exact
 * semantics). This is a re-export/thin wrapper so the benchmark and the
 * runtime can never drift apart: it classifies from `messages.slice(0,
 * assistantIndex)`, i.e. exactly the prefix the runtime would have seen right
 * before making this call.
 *
 * NOTE (definition change): earlier revisions of this benchmark used a
 * turn-END definition ("idle" = this IS the turn's last assistant message,
 * only knowable in hindsight via replay). That definition was never
 * runtime-observable, so it has been retired in favor of the turn-START
 * definition below, which the live extension can actually compute.
 */
export function classifyTurnState(messages, assistantIndex) {
  return classifyAgentStateFromMessages(messages.slice(0, assistantIndex));
}

// ============================================================================
// Per-session replay: propose -> cost-model -> realized outcome
// ============================================================================

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return undefined;
  const index = Math.min(sortedValues.length - 1, Math.floor((p / 100) * sortedValues.length));
  return sortedValues[index];
}

// Scan both sides independently. A pair index alone can drop earlier
// occurrences of a repeated ID, including their protected arguments.
function inspectToolIds(messages, protections) {
  const calls = new Set();
  const results = new Set();
  const ambiguous = new Set();
  const protectedIds = new Set();
  for (const message of messages) {
    if (message.role === "toolResult") {
      if (results.has(message.toolCallId)) ambiguous.add(message.toolCallId);
      results.add(message.toolCallId);
      if (isProtectedToolName(message.toolName, protections)) protectedIds.add(message.toolCallId);
    }
    if (message.role !== "assistant") continue;
    for (const block of message.content) {
      if (block.type !== "toolCall") continue;
      if (calls.has(block.id)) ambiguous.add(block.id);
      calls.add(block.id);
      if (
        isProtectedToolName(block.name, protections) ||
        collectArgStringValues(block.arguments, Infinity).some((value) =>
          isProtectedPath(value, protections),
        )
      )
        protectedIds.add(block.id);
    }
  }
  return { ambiguous, protectedIds };
}

// The runtime proposes and prices changes against the original prefix. Earlier
// decisions claim a (kind, toolCallId) target across strategies. Gather the
// unclaimed proposals once per prefix, then give each policy its own claims.
function collectBatches(messages, config, cwd, protectedIds) {
  const offConfig = { ...config, gate: { ...config.gate, mode: "off" } };
  const pairs = buildToolCallPairIndex(messages);
  const tokensBefore = [0];
  const assistantIndices = [];
  messages.forEach((message, index) => {
    tokensBefore.push(tokensBefore[index] + estimateTailTokens([message], 0));
    if (message.role === "assistant") assistantIndices.push(index);
  });

  const batches = [];
  for (const [call, boundaryMessageIndex] of assistantIndices.entries()) {
    const prefix = messages.slice(0, boundaryMessageIndex);
    const turnState = classifyAgentStateFromMessages(prefix);
    const result = runDynamicContextPruningPipeline({
      messages: prefix,
      cwd,
      config: offConfig,
      persistedDecisions: [],
      knownIdempotencyKeys: new Set(),
      agentState: turnState,
    });
    const proposals = [];
    for (const [i, decision] of result.newlyAppliedDecisions.entries()) {
      const { toolCallId } = decision.correlation;
      if (protectedIds.has(toolCallId)) continue;
      const pair = pairs.get(toolCallId);
      const position = decision.kind === "tool_call_input" ? pair.assistantIndex : pair.resultIndex;
      proposals.push({
        target: `${decision.kind}:${toolCallId}`,
        kind: decision.kind,
        strategyId: decision.strategyId,
        toolCallId,
        reason: decision.reason,
        position,
        tokensRemoved: result.newlyAppliedStats[i].tokensRemoved,
        tailTokensAfterEarliestChange: tokensBefore[boundaryMessageIndex] - tokensBefore[position],
      });
    }
    if (proposals.length) {
      batches.push({
        boundaryMessageIndex,
        turnState,
        actualRemainingCalls: assistantIndices.length - call,
        gateThreshold: result.gate.threshold,
        proposals,
      });
    }
  }
  return { batches, assistantCallCount: assistantIndices.length };
}

function replayBatches(batches, ratio, policy, threshold, visit) {
  const claimed = new Set();
  let total = 0;
  let nextThreshold = Infinity;
  for (const batch of batches) {
    const fresh = batch.proposals.filter((proposal) => !claimed.has(proposal.target));
    if (!fresh.length) continue;
    const tokensRemoved = fresh.reduce((sum, p) => sum + p.tokensRemoved, 0);
    const tailTokensAfterEarliestChange = fresh.reduce(
      (max, p) => Math.max(max, p.tailTokensAfterEarliestChange),
      0,
    );
    const cost = computeCacheCostModel({
      tokensRemoved,
      tailTokensAfterEarliestChange,
      cachedPriceRatio: ratio,
    });
    const varying = policy === "overall" || policy === batch.turnState;
    const accepted = cost.breakEvenCalls <= (varying ? threshold : batch.gateThreshold);
    if (accepted) {
      for (const proposal of fresh) claimed.add(proposal.target);
      total += batch.actualRemainingCalls * cost.recurringSaving - cost.penalty;
    } else if (varying) {
      nextThreshold = Math.min(nextThreshold, Math.ceil(cost.breakEvenCalls));
    }
    visit?.(batch, fresh, { ...cost, tokensRemoved, tailTokensAfterEarliestChange, accepted });
  }
  return { total, nextThreshold };
}

// Until the first rejected batch can switch to accepted, the entire sequence
// of claims stays the same. At that change point replay from the beginning:
// a new early acceptance can change every later batch and even lower the total.
function policyChanges(batches, ratio, policy, sweepMax) {
  if (!batches.length) return [];
  const changes = [];
  let previous = 0;
  let threshold = 1;
  while (Number.isSafeInteger(threshold) && threshold <= sweepMax) {
    const { total, nextThreshold } = replayBatches(batches, ratio, policy, threshold);
    changes.push({ threshold, delta: total - previous });
    previous = total;
    threshold = nextThreshold;
  }
  // A finite later change means the corpus-derived ceiling reaches the cap.
  if (Number.isFinite(threshold) && changes.at(-1)?.threshold !== sweepMax)
    changes.push({ threshold: sweepMax, delta: 0 });
  return changes;
}

export function replaySession(
  sessionFile,
  messages,
  {
    ratios = DEFAULT_RATIOS,
    config = normalizeConfig(undefined),
    cwd,
    sweepMax = Number.MAX_SAFE_INTEGER,
  } = {},
) {
  const { ambiguous, protectedIds } = inspectToolIds(messages, config.protections);
  if (ambiguous.size) throw new Error("ambiguous tool call or result IDs");
  const { batches, assistantCallCount } = collectBatches(messages, config, cwd, protectedIds);
  const candidates = new Map();
  const sweepChangesByRatio = {};

  for (const ratio of ratios) {
    replayBatches(batches, ratio, "default", undefined, (batch, fresh, cost) => {
      const { boundaryMessageIndex, turnState, actualRemainingCalls, gateThreshold } = batch;
      for (const proposal of fresh) {
        const { target, ...details } = proposal;
        if (!candidates.has(target)) {
          candidates.set(target, {
            sessionFile,
            ...details,
            boundaryMessageIndex,
            turnState,
            actualRemainingCalls,
            byRatio: {},
          });
        }
        // Keep the first estimate until the target is actually accepted.
        // Apportion one shared penalty by token savings for strategy totals.
        const { byRatio } = candidates.get(target);
        if (byRatio[ratio] && !cost.accepted) continue;
        const share = proposal.tokensRemoved / cost.tokensRemoved;
        const penalty = cost.penalty * share;
        const recurringSaving = cost.recurringSaving * share;
        byRatio[ratio] = {
          ratio,
          boundaryMessageIndex,
          turnState,
          actualRemainingCalls,
          gateThreshold,
          strategyId: proposal.strategyId,
          tokensRemoved: proposal.tokensRemoved,
          batchTokensRemoved: cost.tokensRemoved,
          tailTokensAfterEarliestChange: cost.tailTokensAfterEarliestChange,
          penalty,
          recurringSaving,
          breakEvenCalls: cost.breakEvenCalls,
          gatedAcceptedDefault: cost.accepted,
          realizedNetBenefit: actualRemainingCalls * recurringSaving - penalty,
        };
      }
    });
    sweepChangesByRatio[ratio] = {
      overall: policyChanges(batches, ratio, "overall", sweepMax),
      mid_loop: policyChanges(batches, ratio, "mid_loop", sweepMax),
      idle: policyChanges(batches, ratio, "idle", sweepMax),
    };
  }
  return {
    sessionFile,
    assistantCallCount,
    candidates: [...candidates.values()],
    sweepChangesByRatio,
  };
}

// ============================================================================
// Compression-simulation mode: v2 go/no-go evidence WITHOUT
// building v2. Simulates v2-style agentic RANGE compression (docs/v2-design.md
// §1.1: the `compress` tool's range mode -- one or more contiguous message
// spans, each replaced by a single summary) during the same replay pass
// deterministic candidates use, and reports REALIZED net benefit for that
// separate, independent population. This never changes runtime extension
// behavior; it is a read-only estimate layered on top of the same exported
// pure helpers (`computeRecencyBoundaryIndex`, `isProtectedToolName`/
// `isProtectedPath`, `buildToolCallPairIndex`, `estimateTailTokens`,
// `computeCacheCostModel`) the runtime pipeline itself uses.
// ============================================================================

/**
 * Per-message exclusion flags for range compression: a message is excluded
 * from EVER being part of a simulated range if it (or its paired
 * toolCall/toolResult counterpart) touches a protected tool name or a
 * protected path glob (same protections config/semantics the runtime
 * pipeline enforces via `isProtectedToolName`/`isProtectedPath`).
 *
 * Exclusion is a static property of message content + protections config,
 * independent of which call boundary is replaying (protections/config never
 * change mid-replay) -- so this is computed once per session up front, not
 * recomputed per boundary.
 *
 * Pair integrity: a toolCall's assistant message and its toolResult message
 * are always excluded together ("never split a toolCall/toolResult pair") --
 * if either half is protected, both are marked excluded, conservatively
 * dropping the whole pair from ever joining a range.
 */
export function computeSimulatedRangeExclusions(messages, pairIndex, protections) {
  const { ambiguous, protectedIds } = inspectToolIds(messages, protections);
  const exclude = (id) => ambiguous.has(id) || protectedIds.has(id);
  const excluded = messages.map((message) => {
    if (message.role === "toolResult") return exclude(message.toolCallId);
    return (
      message.role === "assistant" &&
      message.content.some((block) => block.type === "toolCall" && exclude(block.id))
    );
  });

  // Pair-integrity fixup: never split a toolCall/toolResult pair across the
  // exclusion boundary -- if either half is excluded, exclude both.
  for (const pair of pairIndex.values()) {
    if (pair.assistantIndex === undefined || pair.resultIndex === undefined) continue;
    if (excluded[pair.assistantIndex] || excluded[pair.resultIndex]) {
      excluded[pair.assistantIndex] = true;
      excluded[pair.resultIndex] = true;
    }
  }

  return excluded;
}

/**
 * Identify plausible v2-style compression RANGES for one session
 * (deliberately conservative): contiguous spans of complete,
 * non-recent, non-protected messages that approximate what v2's `compress`
 * tool (range mode; docs/v2-design.md §1.1) would target.
 *
 * Turn integrity: only messages strictly before `computeRecencyBoundaryIndex`
 * (a turn-start-aligned boundary) are ever considered, so every candidate
 * message belongs to an already-completed turn by construction.
 *
 * Each distinct range is recorded exactly once, at the earliest call
 * boundary where it exists AND already meets the minimum size floor --
 * independently of later deterministic retries. Ranges never
 * overlap: a `consumedEnd` cursor tracks how much of the old region has
 * already been claimed by a previously-recorded range, so a growing old
 * region across boundaries can never double-count a previously-recorded
 * span (or the tokens inside it) in a later, larger range.
 *
 * A contiguous run that is bounded on its right by an excluded (protected)
 * message can never grow further, so if it doesn't meet the floor it is
 * skipped permanently. A run bounded on its right by the (still-advancing)
 * recency boundary itself is left open so it can be re-evaluated -- and
 * possibly recorded -- once more messages age out of the recent window at a
 * later boundary.
 */
export function identifySimulatedRanges(
  sessionFile,
  messages,
  { config, minRangeTokens = DEFAULT_SIM_MIN_RANGE_TOKENS } = {},
) {
  const protections = config.protections;
  const pairIndex = buildToolCallPairIndex(messages);
  const excluded = computeSimulatedRangeExclusions(messages, pairIndex, protections);

  const assistantIndices = [];
  messages.forEach((message, index) => {
    if (message.role === "assistant") assistantIndices.push(index);
  });

  const ranges = [];
  const knownRangeKeys = new Set();
  let consumedEnd = 0;

  for (const assistantIndex of assistantIndices) {
    const prefix = messages.slice(0, assistantIndex);
    const oldRegionEnd = Math.min(
      computeRecencyBoundaryIndex(prefix, protections.recentTurns),
      prefix.length,
    );

    let i = consumedEnd;
    while (i < oldRegionEnd) {
      if (excluded[i]) {
        i++;
        consumedEnd = i; // an excluded message can never join a range; skip past it permanently.
        continue;
      }
      const runStart = i;
      while (i < oldRegionEnd && !excluded[i]) i++;
      const runEnd = i;
      const isOpenEnded = runEnd === oldRegionEnd;
      const rangeTokens =
        estimateTailTokens(messages, runStart) - estimateTailTokens(messages, runEnd);

      if (rangeTokens >= minRangeTokens) {
        const key = `${runStart}:${runEnd}`;
        if (!knownRangeKeys.has(key)) {
          knownRangeKeys.add(key);
          const tailTokensAfterEarliestChange = estimateTailTokens(prefix, runStart);
          const actualRemainingCalls = assistantIndices.filter(
            (idx) => idx >= assistantIndex,
          ).length;
          ranges.push({
            sessionFile,
            rangeStart: runStart,
            rangeEnd: runEnd,
            rangeTokens,
            boundaryMessageIndex: assistantIndex,
            tailTokensAfterEarliestChange,
            actualRemainingCalls,
          });
        }
        consumedEnd = runEnd;
        continue; // keep scanning: further runs may already be visible within this boundary's old region.
      }

      if (isOpenEnded) break; // still growing; leave consumedEnd where it is, retry at a later boundary.
      consumedEnd = runEnd; // bounded by an excluded message and below the floor -- will never grow; skip permanently.
    }
  }

  return ranges;
}

/**
 * Model the simulated compression outcome + REALIZED net benefit for one
 * identified range, at a given summary-size fraction:
 *
 *   summaryTokens      = max(fraction * rangeTokens, summaryMinTokens)
 *   oneTimeCost        = cacheBustPenalty(earliest range position)
 *                          + summarizerCostMult * (rangeTokens + summaryTokens)
 *   recurringSaving    = r * (rangeTokens - summaryTokens)
 *   realizedNetBenefit = actualRemainingCalls * recurringSaving - oneTimeCost
 *
 * The runtime helper models removals only. Pass the magnitude to get the same
 * cache penalty and price scaling, then restore the sign for a growing range.
 * The summarizer adds a one-time cost and we ignore latency and availability.
 */
export function buildSimulatedCandidate(
  range,
  {
    fraction,
    summaryMinTokens = DEFAULT_SIM_SUMMARY_MIN_TOKENS,
    summarizerCostMult = DEFAULT_SIM_SUMMARIZER_COST_MULT,
    ratios,
  },
) {
  const summaryTokens = Math.max(fraction * range.rangeTokens, summaryMinTokens);
  const tokensRemoved = range.rangeTokens - summaryTokens;
  const byRatio = {};
  for (const ratio of ratios) {
    const cost = computeCacheCostModel({
      tailTokensAfterEarliestChange: range.tailTokensAfterEarliestChange,
      tokensRemoved: Math.abs(tokensRemoved),
      cachedPriceRatio: ratio,
    });
    const summarizerCost = summarizerCostMult * (range.rangeTokens + summaryTokens);
    const oneTimeCost = cost.penalty + summarizerCost;
    const recurringSaving =
      tokensRemoved < 0 && cost.recurringSaving > 0 ? -cost.recurringSaving : cost.recurringSaving;
    const breakEvenCalls =
      recurringSaving > 0
        ? oneTimeCost / recurringSaving
        : oneTimeCost > 0 || recurringSaving < 0
          ? Infinity
          : 0;
    const realizedNetBenefit = range.actualRemainingCalls * recurringSaving - oneTimeCost;
    byRatio[ratio] = {
      ratio,
      cacheBustPenalty: cost.penalty,
      summarizerCost,
      oneTimeCost,
      recurringSaving,
      breakEvenCalls,
      realizedNetBenefit,
    };
  }
  return {
    sessionFile: range.sessionFile,
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    rangeTokens: range.rangeTokens,
    summaryFraction: fraction,
    summaryTokens,
    boundaryMessageIndex: range.boundaryMessageIndex,
    actualRemainingCalls: range.actualRemainingCalls,
    byRatio,
  };
}

/**
 * Aggregate SIMULATED compression evidence across all sessions' identified
 * ranges: a range-size distribution (fraction-independent, since range
 * IDENTIFICATION doesn't depend on summary size), plus a per-fraction,
 * per-ratio auto-expanding threshold sweep (`sweepThresholdWithAutoExpand`,
 * reused as-is against simulated candidates -- a SEPARATE population from
 * deterministic candidates, never mixed into the same sweep).
 *
 * Sensitivity: `fractions` may contain multiple `--sim-summary-fraction`
 * values; each produces its own independent population/sweep so the go/no-go
 * conclusion's dependence on assumed summary size is directly visible.
 */
export function computeSimulatedAggregate(
  allRanges,
  { fractions, ratios, summaryMinTokens, summarizerCostMult, sweepMax } = {},
) {
  const rangeTokensSorted = allRanges.map((r) => r.rangeTokens).sort((a, b) => a - b);
  const rangeSizeDistribution = {
    count: rangeTokensSorted.length,
    p50: percentile(rangeTokensSorted, 50),
    p90: percentile(rangeTokensSorted, 90),
  };

  const byFraction = {};
  for (const fraction of fractions) {
    const candidates = allRanges.map((range) =>
      buildSimulatedCandidate(range, { fraction, summaryMinTokens, summarizerCostMult, ratios }),
    );
    const totalRangeTokens = candidates.reduce((sum, c) => sum + c.rangeTokens, 0);
    const totalSummaryTokens = candidates.reduce((sum, c) => sum + c.summaryTokens, 0);

    const byRatio = {};
    for (const ratio of ratios) {
      const sweep = sweepThresholdWithAutoExpand(candidates, ratio, { sweepMax });
      byRatio[ratio] = { ratio, sweep };
    }

    byFraction[fraction] = {
      summaryFraction: fraction,
      candidateCount: candidates.length,
      totalRangeTokens,
      totalSummaryTokens,
      byRatio,
    };
  }

  return { rangeCount: allRanges.length, rangeSizeDistribution, byFraction };
}

// ============================================================================
// Aggregation
// ============================================================================

function emptyStrategyAgg() {
  return {
    candidateCount: 0,
    totalTokensRemoved: 0,
    totalPenalty: 0,
    totalRealizedNetBenefit: 0,
    gatedAcceptedCount: 0,
  };
}

function foldCandidateIntoStrategyAgg(byStrategy, candidate, ratio) {
  const r = candidate.byRatio[ratio];
  const agg = (byStrategy[r.strategyId ?? candidate.strategyId] ??= emptyStrategyAgg());
  agg.candidateCount += 1;
  agg.totalTokensRemoved += r.tokensRemoved ?? candidate.tokensRemoved;
  if (!r.gatedAcceptedDefault) return;
  agg.totalPenalty += r.penalty;
  agg.totalRealizedNetBenefit += r.realizedNetBenefit;
  agg.gatedAcceptedCount += 1;
}

export function aggregateBySessionAndStrategy(sessionResult, ratio) {
  const byStrategy = {};
  for (const candidate of sessionResult.candidates) {
    foldCandidateIntoStrategyAgg(byStrategy, candidate, ratio);
  }
  return byStrategy;
}

// A change at T contributes to every total from T onward. Record all integer
// thresholds through 500, then only changes and the endpoint for large overrides.
function sweepChanges(changes, max) {
  const thresholds = new Set([max]);
  for (let t = 1; t <= Math.min(max, HARD_SWEEP_CEILING); t++) thresholds.add(t);
  for (const t of changes.keys()) if (t <= max) thresholds.add(t);
  const curve = [];
  let best = { threshold: 1, total: Number.NEGATIVE_INFINITY };
  let total = 0;
  for (const threshold of [...thresholds].sort((a, b) => a - b)) {
    total += changes.get(threshold) ?? 0;
    curve.push({ threshold, total });
    if (total > best.total) best = { threshold, total };
  }
  return { recommended: best.threshold, totalAtRecommended: best.total, curve };
}

function addIndependentChanges(changes, candidates, ratio, policy = "overall") {
  for (const candidate of candidates) {
    if (policy !== "overall" && candidate.turnState !== policy) continue;
    const r = candidate.byRatio[ratio];
    if (!Number.isFinite(r?.breakEvenCalls)) continue;
    const t = Math.max(1, Math.ceil(r.breakEvenCalls));
    changes.set(t, (changes.get(t) ?? 0) + r.realizedNetBenefit);
  }
}

export function sweepThreshold(candidates, ratio, max = THRESHOLD_SWEEP_MAX) {
  const changes = new Map();
  addIndependentChanges(changes, candidates, ratio);
  return sweepChanges(changes, max);
}

/**
 * Derive a sane, corpus-based ceiling for auto-expanding the threshold sweep.
 *
 * Once the tested max T reaches the largest finite breakEvenCalls seen across the
 * candidate set, every larger T accepts exactly the same set of candidates -- the
 * total-realized-net-benefit curve is provably flat beyond that point, so the true
 * global argmax (over all T from 1..Infinity) is guaranteed to already be visible in
 * the tested range. This is a tighter and more principled ceiling than sweeping an
 * arbitrary large fixed bound, while still being derived straight from the corpus.
 *
 * The result is clamped to HARD_SWEEP_CEILING as a runaway guard, and floored at
 * THRESHOLD_SWEEP_MAX so a corpus with no accepted candidates doesn't shrink the
 * sweep below the historical default.
 */
export function deriveSweepCeiling(candidates, ratio) {
  let maxBreakEven = 0;
  for (const candidate of candidates) {
    const r = candidate.byRatio?.[ratio];
    if (r && Number.isFinite(r.breakEvenCalls) && r.breakEvenCalls > maxBreakEven)
      maxBreakEven = r.breakEvenCalls;
  }
  if (maxBreakEven <= THRESHOLD_SWEEP_MAX) return THRESHOLD_SWEEP_MAX;
  return Math.min(HARD_SWEEP_CEILING, Math.ceil(maxBreakEven));
}

// An interior winner in a shorter window says nothing about later changes.
export function sweepThresholdWithAutoExpand(candidates, ratio, { sweepMax } = {}) {
  const maxTested = sweepMax ?? deriveSweepCeiling(candidates, ratio);
  const sweep = sweepThreshold(candidates, ratio, maxTested);
  const boundaryPinned = sweep.recommended >= maxTested;
  return { ...sweep, maxTested, boundaryPinned };
}

function sweepPolicy(sessionResults, ratio, policy, sweepMax) {
  const changes = new Map();
  for (const session of sessionResults) {
    const steps = session.sweepChangesByRatio?.[ratio]?.[policy];
    if (steps) {
      for (const { threshold, delta } of steps) {
        changes.set(threshold, (changes.get(threshold) ?? 0) + delta);
      }
    } else {
      // Older and synthetic inputs only have independent candidate estimates.
      addIndependentChanges(changes, session.candidates, ratio, policy);
    }
  }
  let maxTested = THRESHOLD_SWEEP_MAX;
  for (const t of changes.keys()) maxTested = Math.max(maxTested, t);
  maxTested = sweepMax ?? Math.min(HARD_SWEEP_CEILING, maxTested);
  const sweep = sweepChanges(changes, maxTested);
  return { ...sweep, maxTested, boundaryPinned: sweep.recommended === maxTested };
}

export function computeAggregate(sessionResults, ratios, { sweepMax } = {}) {
  const allCandidates = sessionResults.flatMap((session) => session.candidates);
  const primaryRatio = ratios[0];

  const byStrategy = {};
  for (const candidate of allCandidates) {
    foldCandidateIntoStrategyAgg(byStrategy, candidate, primaryRatio);
  }

  const remainingCallsSorted = allCandidates
    .map((c) => c.actualRemainingCalls)
    .sort((a, b) => a - b);
  const distribution = {
    count: remainingCallsSorted.length,
    p50: percentile(remainingCallsSorted, 50),
    p90: percentile(remainingCallsSorted, 90),
  };

  const thresholdSweepByRatio = {};
  for (const ratio of ratios) {
    thresholdSweepByRatio[ratio] = {
      overall: sweepPolicy(sessionResults, ratio, "overall", sweepMax),
      mid_loop: sweepPolicy(sessionResults, ratio, "mid_loop", sweepMax),
      idle: sweepPolicy(sessionResults, ratio, "idle", sweepMax),
    };
  }

  return {
    candidateCount: allCandidates.length,
    byStrategy,
    distribution,
    thresholdSweepByRatio,
    primaryRatio,
  };
}

// ============================================================================
// Text rendering
// ============================================================================

function formatNumber(value, digits = 1) {
  if (value === undefined || value === null || Number.isNaN(value)) return "-";
  if (!Number.isFinite(value)) return "inf";
  return value.toFixed(digits);
}

function padColumns(rows) {
  if (rows.length === 0) return "";
  const widths = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, String(cell).length);
    });
  }
  return rows
    .map((row) => row.map((cell, i) => String(cell).padEnd(widths[i])).join("  "))
    .join("\n");
}

function renderSessionTable(sessionResult, ratio) {
  const byStrategy = aggregateBySessionAndStrategy(sessionResult, ratio);
  const header = [
    "strategy",
    "candidates",
    "candidateTokens",
    "acceptedPenalty",
    "gatedAccepted",
    "realizedNetBenefit(sum)",
  ];
  const rows = [header];
  const strategyIds = Object.keys(byStrategy).sort();
  for (const strategyId of strategyIds) {
    const agg = byStrategy[strategyId];
    rows.push([
      strategyId,
      agg.candidateCount,
      formatNumber(agg.totalTokensRemoved, 0),
      formatNumber(agg.totalPenalty, 1),
      `${agg.gatedAcceptedCount}/${agg.candidateCount}`,
      formatNumber(agg.totalRealizedNetBenefit, 1),
    ]);
  }
  if (strategyIds.length === 0) rows.push(["(no candidates)", "", "", "", "", ""]);
  return padColumns(rows);
}

function renderAggregateSummary(aggregate, ratios) {
  const lines = [];
  lines.push(`Sessions processed: candidates=${aggregate.candidateCount}`);
  lines.push("");
  lines.push(`PREDICTED vs REALIZED by strategy (ratio r=${aggregate.primaryRatio}):`);
  const header = [
    "strategy",
    "candidates",
    "candidateTokens",
    "acceptedPenalty",
    "gatedAccepted",
    "realizedNetBenefit(sum)",
  ];
  const rows = [header];
  for (const strategyId of Object.keys(aggregate.byStrategy).sort()) {
    const agg = aggregate.byStrategy[strategyId];
    rows.push([
      strategyId,
      agg.candidateCount,
      formatNumber(agg.totalTokensRemoved, 0),
      formatNumber(agg.totalPenalty, 1),
      `${agg.gatedAcceptedCount}/${agg.candidateCount}`,
      formatNumber(agg.totalRealizedNetBenefit, 1),
    ]);
  }
  lines.push(padColumns(rows));
  lines.push("");
  lines.push(
    `REALIZED remaining-calls-after-position distribution: count=${aggregate.distribution.count} p50=${
      aggregate.distribution.p50 ?? "-"
    } p90=${aggregate.distribution.p90 ?? "-"}`,
  );
  lines.push("");
  lines.push("RECOMMENDED break-even threshold (all change points from T=1 through maxTested,");
  lines.push("maximizes total REALIZED net benefit, ties -> smallest T):");
  lines.push("State sweeps hold the other state at its default and score the entire session.");
  for (const ratio of ratios) {
    const sweep = aggregate.thresholdSweepByRatio[ratio];
    lines.push(`  ratio r=${ratio}:`);
    for (const [label, entry] of [
      ["overall ", sweep.overall],
      ["mid_loop", sweep.mid_loop],
      ["idle    ", sweep.idle],
    ]) {
      const marker = entry.boundaryPinned ? "  [boundary-pinned (optimum may be higher)]" : "";
      lines.push(
        `    ${label}: T=${entry.recommended}  totalRealizedNetBenefit=${formatNumber(entry.totalAtRecommended, 1)}  maxTested=${entry.maxTested}${marker}`,
      );
    }
  }
  return lines.join("\n");
}

/**
 * Render the SIMULATED-vs-deterministic side-by-side comparison.
 *
 * NON-OVERLAP SIMPLIFICATION (documented, not modeled): deterministic and
 * SIMULATED populations are computed fully independently. A SIMULATED range
 * may fully contain one or more deterministic candidates' toolCallIds (e.g. a
 * dedupe/error-purge opportunity inside an old turn that a range would also
 * compress away); this comparison does NOT net that overlap out or otherwise
 * model any interaction between the two strategies. Totals from both rows are
 * therefore NOT additive -- they are two independent estimates of value over
 * (mostly) the same old-turn content, not a combined total.
 */
function renderSimulatedSummary(aggregate, simulated, ratios) {
  const lines = [];
  lines.push(
    `Ranges identified: ${simulated.rangeCount}  (rangeTokens p50=${simulated.rangeSizeDistribution.p50 ?? "-"} p90=${
      simulated.rangeSizeDistribution.p90 ?? "-"
    })`,
  );
  lines.push(
    `minRangeTokens=${simulated.minRangeTokens}  summaryMinTokens=${simulated.summaryMinTokens}  summarizerCostMult=${simulated.summarizerCostMult}`,
  );
  lines.push("");
  lines.push(
    "NOTE: deterministic and SIMULATED populations below are computed INDEPENDENTLY -- a simulated",
  );
  lines.push(
    "range may fully contain deterministic candidates; no overlap/interaction is netted out or",
  );
  lines.push("modeled. Totals from the two rows are NOT additive.");
  lines.push("");

  const deterministicCandidateCount = aggregate.candidateCount;
  const deterministicTokensRemoved = Object.values(aggregate.byStrategy).reduce(
    (sum, agg) => sum + agg.totalTokensRemoved,
    0,
  );

  for (const ratio of ratios) {
    lines.push(`ratio r=${ratio}:`);
    const detSweep = aggregate.thresholdSweepByRatio[ratio]?.overall;
    lines.push(
      `  deterministic: candidates=${deterministicCandidateCount}  candidateTokens@r=${aggregate.primaryRatio}=${formatNumber(deterministicTokensRemoved, 0)}  realizedNetBenefit@T=${detSweep?.recommended ?? "-"}=${formatNumber(detSweep?.totalAtRecommended, 1)}`,
    );
    for (const fraction of Object.keys(simulated.byFraction)) {
      const byFraction = simulated.byFraction[fraction];
      const simSweepEntry = byFraction.byRatio[ratio];
      const sweep = simSweepEntry?.sweep;
      const marker = sweep?.boundaryPinned ? "  [boundary-pinned]" : "";
      lines.push(
        `  SIMULATED (summaryFraction=${fraction}): candidates=${byFraction.candidateCount}  rangeTokens=${formatNumber(byFraction.totalRangeTokens, 0)}  summaryTokens=${formatNumber(byFraction.totalSummaryTokens, 0)}  realizedNetBenefit@T=${sweep?.recommended ?? "-"}=${formatNumber(sweep?.totalAtRecommended, 1)}${marker}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

// ============================================================================
// Main
// ============================================================================

async function loadSessionMessages(sessionFile) {
  const rawText = await fs.readFile(sessionFile, "utf8");
  const { entries, cwd } = parseSession(sessionFile, rawText);
  const activeBranch = resolveActiveBranch(entries);
  // Neither raw history nor a single final projection describes what was
  // visible at each earlier call. Both replay modes need a stable sequence.
  const change = activeBranch.find((e) => e.type === "compaction" || e.type === "context_edit");
  if (change) throw new Error(`unsupported ${change.type} on active branch`);
  return { messages: sessionEntriesToMessages(activeBranch), cwd };
}

export async function runBenchmark({
  paths,
  limit,
  ratios,
  sweepMax,
  simulateCompression = false,
  simSummaryFractions,
  simSummaryMinTokens,
  simSummarizerCostMult,
  simMinRangeTokens,
}) {
  let sessionFiles = await resolveSessionFiles(paths);
  if (limit !== undefined) sessionFiles = sessionFiles.slice(0, limit);

  // Simulation always uses the DEFAULT config's protections/recentTurns (no config
  // override support here): a real go/no-go run should reflect real-world defaults,
  // same rationale as the deterministic replay path's corpus-benchmark entrypoint.
  const simConfig = normalizeConfig(undefined);
  const resolvedMinRangeTokens = simMinRangeTokens ?? DEFAULT_SIM_MIN_RANGE_TOKENS;
  const resolvedSummaryMinTokens = simSummaryMinTokens ?? DEFAULT_SIM_SUMMARY_MIN_TOKENS;
  const resolvedSummarizerCostMult = simSummarizerCostMult ?? DEFAULT_SIM_SUMMARIZER_COST_MULT;
  const resolvedFractions =
    simSummaryFractions && simSummaryFractions.length > 0
      ? simSummaryFractions
      : [...DEFAULT_SIM_SUMMARY_FRACTIONS];

  const sessionResults = [];
  const allSimulatedRanges = [];
  for (const sessionFile of sessionFiles) {
    try {
      const { messages, cwd } = await loadSessionMessages(sessionFile);
      // Check the final assistant too. It is counted as a call but will never
      // appear in a later prefix where the pipeline could detect bad content.
      for (const message of messages) {
        if (message.role !== "assistant") continue;
        if (
          !Array.isArray(message.content) ||
          message.content.some((block) => typeof block?.type !== "string")
        )
          throw new Error("malformed assistant content");
      }
      const sessionResult = replaySession(sessionFile, messages, {
        ratios,
        cwd,
        sweepMax: sweepMax ?? HARD_SWEEP_CEILING,
      });
      if (!sessionResult.assistantCallCount) {
        console.error(`warning: ${sessionFile}: no assistant calls on active branch, skipping`);
        continue;
      }
      if (simulateCompression) {
        const ranges = identifySimulatedRanges(sessionFile, messages, {
          config: simConfig,
          minRangeTokens: resolvedMinRangeTokens,
        });
        sessionResult.simulatedRanges = ranges;
        allSimulatedRanges.push(...ranges);
      }
      sessionResults.push(sessionResult);
    } catch (error) {
      console.error(`warning: ${sessionFile}: failed to replay, skipping (${error.message})`);
    }
  }

  if (sessionResults.length === 0) return { sessionFiles, sessionResults, ratios };
  const aggregate = computeAggregate(sessionResults, ratios, { sweepMax });
  const result = { sessionFiles, sessionResults, aggregate, ratios };

  if (simulateCompression) {
    result.simulated = {
      minRangeTokens: resolvedMinRangeTokens,
      summaryMinTokens: resolvedSummaryMinTokens,
      summarizerCostMult: resolvedSummarizerCostMult,
      ...computeSimulatedAggregate(allSimulatedRanges, {
        fractions: resolvedFractions,
        ratios,
        summaryMinTokens: resolvedSummaryMinTokens,
        summarizerCostMult: resolvedSummarizerCostMult,
        sweepMax,
      }),
    };
  }

  return result;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    printUsage();
    return;
  }

  const { sessionFiles, sessionResults, aggregate, ratios, simulated } = await runBenchmark(args);

  if (sessionResults.length === 0) {
    console.error(
      sessionFiles.length
        ? "No usable sessions to benchmark."
        : "No session files found to benchmark.",
    );
    process.exitCode = 1;
    return;
  }

  if (args.json) {
    const payload = {
      generatedAt: new Date().toISOString(),
      ratios,
      sessionFiles,
      sessions: sessionResults,
      aggregate,
    };
    if (simulated) payload.simulated = simulated;
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(
    `dynamic-context-pruning offline benchmark — ${sessionResults.length}/${sessionFiles.length} session(s) replayed`,
  );
  console.log(
    "All numbers are PREDICTED (cost-model) unless labeled REALIZED (uses replay's knowledge of the actual future).",
  );
  console.log("");

  for (const sessionResult of sessionResults) {
    console.log(`Session: ${sessionResult.sessionFile}`);
    console.log(`  assistant calls: ${sessionResult.assistantCallCount}`);
    console.log(renderSessionTable(sessionResult, ratios[0]));
    console.log("");
  }

  console.log("=".repeat(72));
  console.log("AGGREGATE SUMMARY");
  console.log("=".repeat(72));
  console.log(renderAggregateSummary(aggregate, ratios));

  if (simulated) {
    console.log("");
    console.log("=".repeat(72));
    console.log("SIMULATED compression (v2 go/no-go evidence; range-mode approximation)");
    console.log("=".repeat(72));
    console.log(renderSimulatedSummary(aggregate, simulated, ratios));
  }
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMainModule) {
  main().catch((error) => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  });
}
