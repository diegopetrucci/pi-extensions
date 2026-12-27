// Generated copy of shared/child-usage/child-usage.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { Usage } from "@earendil-works/pi-ai";

export function createEmptyUsage(): Usage {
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

export function addUsage(total: Usage, usage: Usage): void {
  total.input += usage.input || 0;
  total.output += usage.output || 0;
  total.cacheRead += usage.cacheRead || 0;
  total.cacheWrite += usage.cacheWrite || 0;
  if (usage.cacheWrite1h !== undefined)
    total.cacheWrite1h = (total.cacheWrite1h ?? 0) + usage.cacheWrite1h;
  if (usage.reasoning !== undefined) total.reasoning = (total.reasoning ?? 0) + usage.reasoning;
  // Preserve a reported provider total, even when it excludes cached input.
  // For partial records use Pi's four disjoint token components.
  total.totalTokens += Number.isFinite(usage.totalTokens)
    ? usage.totalTokens
    : (usage.input || 0) + (usage.output || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0);
  total.cost.input += usage.cost?.input || 0;
  total.cost.output += usage.cost?.output || 0;
  total.cost.cacheRead += usage.cost?.cacheRead || 0;
  total.cost.cacheWrite += usage.cost?.cacheWrite || 0;
  const hasCostTotal = Number.isFinite(usage.cost?.total);
  total.cost.total += hasCostTotal
    ? usage.cost.total
    : (usage.cost?.input || 0) +
      (usage.cost?.output || 0) +
      (usage.cost?.cacheRead || 0) +
      (usage.cost?.cacheWrite || 0);
  const allProviderBilled =
    (providerBilledCostState.get(total) ?? true) &&
    hasCostTotal &&
    usage.cost?.totalFromProvider === true;
  providerBilledCostState.set(total, allProviderBilled);
  if (allProviderBilled) total.cost.totalFromProvider = true;
  else delete total.cost.totalFromProvider;
}

// Only assistant completions and compactions are parent tool spend.
// The workflow audit records cache warm events separately via appendUsage.
export function addAssistantMessageUsage(total: Usage, message: unknown): void {
  const assistant = message as { role?: unknown; usage?: unknown };
  if (assistant?.role !== "assistant" || !assistant.usage || typeof assistant.usage !== "object")
    return;
  addUsage(total, assistant.usage as Usage);
}
export function addSessionEventUsage(total: Usage, event: unknown): void {
  const sessionEvent = event as { type?: string; message?: unknown; result?: { usage?: Usage } };
  if (sessionEvent?.type === "message_end")
    return void addAssistantMessageUsage(total, sessionEvent.message);
  if (sessionEvent?.type === "compaction_end" && sessionEvent.result?.usage)
    addUsage(total, sessionEvent.result.usage);
}
