import { sessionTime } from "./timestamp.ts";
import { isNonArrayRecord as isObject } from "./object-guards.ts";
/**
 * Pure tool-call pairing logic.
 *
 * Takes an array of already-parsed session entries and returns matched
 * call/result pairs plus pairing statistics.
 *
 * This module is intentionally pure: no fs, path, or stream imports.
 * It may be used by in-memory analyzers running inside an extension.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * A matched pair of an assistant tool-call and its corresponding tool-result,
 * keyed on toolCallId.
 *
 * `observedLatencyMs` is the wall-clock interval between the assistant entry
 * timestamp and the tool-result entry timestamp.  It includes queueing,
 * subprocess startup, streaming, supervisor pauses, and in-tool retries.
 * It is intentionally named `observedLatencyMs` (never `durationMs`) because
 * real sessions contains intervals exceeding 8 million ms for paused runs.
 */
export interface ToolPair {
  toolCallId: string;
  toolName: string;
  callTimestamp: string;
  resultTimestamp: string;
  /** Wall-clock ms between the assistant call and the tool result. */
  observedLatencyMs: number;
  isError: boolean;
}

type PendingCall = { entry: unknown; toolName?: string; timestamp: string | null };

/** Result returned by {@link pairToolCalls}. */
interface PairingResult {
  toolPairs: ToolPair[];
  /** Attribution is independent of timestamp availability. */
  owners: Map<unknown, Required<Pick<PendingCall, "entry" | "toolName">>>;
  /** Tool calls with no matching tool result (session may still be active). */
  unmatchedToolCallCount: number;
  /** Tool results with no matching tool call (e.g. call was in a prior file). */
  unmatchedToolResultCount: number;
  /**
   * Total number of tool-call occurrences observed, including unmatched and
   * duplicate IDs.  Always >= toolPairs.length.
   */
  observedToolCallCount: number;
  /**
   * Number of tool-call IDs that appeared more than once on the call side.
   * Sequential reuse pairs separately. Overlapping calls cannot be attributed safely.
   */
  duplicateToolCallIdCount: number;
  /**
   * Number of matched call+result pairs skipped because one or both timestamps
   * could not be parsed as a finite value or produced a negative interval.
   */
  invalidTimestampPairCount: number;
}

// ---------------------------------------------------------------------------
// Shared statistical helpers
// ---------------------------------------------------------------------------

/**
 * Compute the median of a sorted or unsorted array of numbers.
 *
 * Returns `null` for empty input so callers can distinguish "no data" from
 * a zero result.  For even-sized arrays the two middle values are averaged,
 * matching the standard statistical definition.
 *
 * Callers adapt the `null` empty-input contract at their own call site,
 * e.g. `computeMedian(latencies) ?? 0`.
 */
export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Return the best available timestamp from a message entry.
 *
 * Prefer the entry timestamp, written when the message was saved. Pi sets an
 * assistant `message.timestamp` when the model request starts, which would count
 * the reply time as tool latency. Fall back to it when the entry has none.
 */
function resolveTimestamp(
  entry: Record<string, unknown>,
  message: Record<string, unknown>,
): string | null {
  const ms = sessionTime(entry.timestamp, message.timestamp);
  return ms === undefined ? null : new Date(ms).toISOString();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Pair assistant tool-calls to tool-results within an array of already-parsed
 * session entries.
 *
 * Pairing is keyed on `toolCallId` only — never adjacency or tool name.
 * A single assistant message may contain multiple interleaved tool calls.
 *
 * Both timestamps must parse to finite values and yield a non-negative
 * interval for a pair to be emitted.  Invalid pairs are counted separately.
 *
 * Duplicate `toolCallId` occurrences on the call side are surfaced as an
 * explicit statistic rather than silently overwriting.
 *
 * @param entries Already-parsed (valid JSON) session-entry objects from a
 *   JSONL stream.  Malformed or unparseable lines must be filtered out by
 *   the caller before passing here.
 */
export function pairToolCalls(entries: unknown[]): PairingResult {
  let observedToolCallCount = 0;
  let duplicateToolCallIdCount = 0;
  let invalidTimestampPairCount = 0;

  const owners: PairingResult["owners"] = new Map();
  const toolPairs: ToolPair[] = [];
  const seen = new Set<string>();
  // A number counts outstanding ambiguous occurrences. Never guess which result belongs to which call.
  const pending = new Map<string, PendingCall | number>();
  const duplicates = new Set<string>();
  let unmatchedToolCallCount = 0;
  let unmatchedToolResultCount = 0;
  for (const entry of entries) {
    if (!isObject(entry) || entry.type !== "message" || !isObject(entry.message)) continue;
    const message = entry.message;
    if (message.role === "assistant" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isObject(block) || block.type !== "toolCall") continue;
        const id = typeof block.toolCallId === "string" ? block.toolCallId : block.id;
        if (typeof id !== "string" || !id) continue;
        observedToolCallCount++;
        unmatchedToolCallCount++;
        if (seen.has(id) && !duplicates.has(id)) {
          duplicates.add(id);
          duplicateToolCallIdCount++;
        }
        seen.add(id);
        const call = {
          entry,
          toolName: toolCallName(block),
          timestamp: resolveTimestamp(entry, message),
        };
        const previous = pending.get(id);
        pending.set(id, typeof previous === "number" ? previous + 1 : previous ? 2 : call);
      }
      continue;
    }
    const id = message.toolCallId;
    if (message.role !== "toolResult" || typeof id !== "string" || !id) continue;
    const call = pending.get(id);
    if (typeof call === "number" || !call) {
      if (typeof call === "number") {
        if (call === 1) pending.delete(id);
        else pending.set(id, call - 1);
      }
      unmatchedToolResultCount++;
      continue;
    }
    pending.delete(id);
    unmatchedToolCallCount--;
    const toolName = call.toolName ?? resultName(message);
    owners.set(entry, { entry: call.entry, toolName });
    const callTimestamp = call.timestamp;
    const resultTimestamp = resolveTimestamp(entry, message);
    if (!callTimestamp || !resultTimestamp) {
      invalidTimestampPairCount++;
      continue;
    }
    const observedLatencyMs = Date.parse(resultTimestamp) - Date.parse(callTimestamp);
    if (!Number.isFinite(observedLatencyMs) || observedLatencyMs < 0) {
      invalidTimestampPairCount++;
      continue;
    }
    toolPairs.push({
      toolCallId: id,
      toolName,
      callTimestamp,
      resultTimestamp,
      observedLatencyMs,
      isError: Boolean(message.isError),
    });
  }

  return {
    toolPairs,
    owners,
    unmatchedToolCallCount,
    unmatchedToolResultCount,
    observedToolCallCount,
    duplicateToolCallIdCount,
    invalidTimestampPairCount,
  };
}

/** Normalize the two persisted call shapes even when a timestamp or ID is absent. */
export function toolCallName(item: unknown): string | undefined {
  if (!isObject(item)) return undefined;
  return typeof item.toolName === "string"
    ? item.toolName
    : typeof item.name === "string"
      ? item.name
      : undefined;
}

export function resultName(message: { toolName?: unknown }): string {
  return typeof message.toolName === "string" ? message.toolName : "unknown";
}
