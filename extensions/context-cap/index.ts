import { isNonArrayRecord } from "./object-guards.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isVirtualModel, isKnownContextWindow } from "./model-window.ts";

// What a conversation may hold before Pi compacts it. Pi's reserve for the answer comes on top.
const USABLE_CONTEXT_TOKENS = 400_000;
const DEFAULT_RESERVE_TOKENS = 16_384;
const PROCESS_STATE_KEY = Symbol.for("pi-extensions.context-cap.model-holds.v1");
type AnyModel = NonNullable<ExtensionContext["model"]>;

type ModelWindow = number | undefined;
type HolderToken = object;
type ModelHold = {
  original: number;
  cap: number;
  holders: Set<HolderToken>;
  // Each holder's reserve. Absent in a hold that an older copy of the extension made.
  reserves?: Map<HolderToken, number>;
};

type GlobalSymbolTable = typeof globalThis & { [key: symbol]: unknown };

// Pi can load the same extension source once per session. Keep coordination in
// a Symbol.for slot so separately loaded module copies share one WeakMap, while
// the WeakMap itself does not retain model objects after every holder releases.
function getProcessModelHolds(): WeakMap<AnyModel, ModelHold> {
  const globalObject = globalThis as GlobalSymbolTable;
  const existing = globalObject[PROCESS_STATE_KEY];
  if (existing instanceof WeakMap) return existing as WeakMap<AnyModel, ModelHold>;

  const created = new WeakMap<AnyModel, ModelHold>();
  globalObject[PROCESS_STATE_KEY] = created;
  return created;
}

const processModelHolds = getProcessModelHolds();

type CapReason = "virtual" | "unknown" | "modelOverride" | "settingsUnavailable";
type ApplyResult = {
  changed: boolean;
  key: string;
  original?: number;
  effective?: number;
  reserveTokens?: number;
  holders?: number;
  reason?: CapReason;
};
type CapGuard =
  | { allowed: true; reserveTokens: number }
  | { allowed: false; reason: Exclude<CapReason, "virtual" | "unknown"> };

function modelKey(model: AnyModel): string {
  return `${model.provider}/${model.id}`;
}

const isRecord = isNonArrayRecord;

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readCapGuard(pi: ExtensionAPI, model: AnyModel): CapGuard {
  const getSettings = pi.getSettings;
  // Pi before getSettings existed has no way to expose the effective
  // compaction settings. Preserve the older-host cap behavior there.
  const allowed: CapGuard = { allowed: true, reserveTokens: DEFAULT_RESERVE_TOKENS };
  if (typeof getSettings !== "function") return allowed;

  try {
    const settings = getSettings.call(pi);
    if (!isRecord(settings)) return { allowed: false, reason: "settingsUnavailable" };
    const compactionValue = settings.compaction;
    if (compactionValue === undefined) return allowed;
    if (!isRecord(compactionValue)) return { allowed: false, reason: "settingsUnavailable" };

    const overridesValue = compactionValue.modelOverrides;
    if (overridesValue !== undefined && !isRecord(overridesValue)) {
      return { allowed: false, reason: "settingsUnavailable" };
    }
    if (overridesValue && Object.prototype.hasOwnProperty.call(overridesValue, modelKey(model))) {
      return { allowed: false, reason: "modelOverride" };
    }

    const ordinaryReserve = compactionValue.reserveTokens;
    if (ordinaryReserve !== undefined && !isNonNegativeSafeInteger(ordinaryReserve)) {
      return { allowed: false, reason: "settingsUnavailable" };
    }
    return { allowed: true, reserveTokens: ordinaryReserve ?? DEFAULT_RESERVE_TOKENS };
  } catch {
    // A host settings implementation that cannot return a coherent snapshot
    // must not be guessed at: leave the model unmodified and report why.
    return { allowed: false, reason: "settingsUnavailable" };
  }
}

function originalContextWindow(model: AnyModel): ModelWindow {
  const hold = processModelHolds.get(model);
  return (
    hold?.original ?? (isKnownContextWindow(model.contextWindow) ? model.contextWindow : undefined)
  );
}

/**
 * Fits a hold to its holders' reserves. Sessions with different reserves share one window, so the
 * largest reserve decides: nobody gets less than the usable tokens, or a threshold below zero, and
 * a session with a smaller reserve compacts later. Returns whether the window changed.
 */
function fitHold(model: AnyModel, hold: ModelHold): boolean {
  // An older copy's holder has no reserve here: once only such are left, the window stays.
  if (!hold.reserves?.size) return false;
  // Somebody else has set the window since.
  if (model.contextWindow !== hold.cap) return false;
  const cap = Math.min(hold.original, USABLE_CONTEXT_TOKENS + Math.max(...hold.reserves.values()));
  if (cap === hold.cap) return false;
  hold.cap = cap;
  model.contextWindow = cap;
  return true;
}

function releaseContextCap(
  model: AnyModel | undefined,
  holderToken: HolderToken,
  heldModels: Set<AnyModel>,
): boolean {
  if (!model || !heldModels.delete(model)) return false;

  const hold = processModelHolds.get(model);
  if (!hold) return false;
  hold.holders.delete(holderToken);
  hold.reserves?.delete(holderToken);
  if (hold.holders.size > 0) {
    fitHold(model, hold);
    return false;
  }

  processModelHolds.delete(model);
  // Do not overwrite a value changed by the host or another extension while
  // this holder was active. Equality is the only safe signal available here.
  if (model.contextWindow !== hold.cap) return false;
  model.contextWindow = hold.original;
  return hold.cap !== hold.original;
}

function applyContextCap(
  pi: ExtensionAPI,
  model: AnyModel | undefined,
  holderToken: HolderToken,
  heldModels: Set<AnyModel>,
): ApplyResult | undefined {
  if (!model) return undefined;

  const key = modelKey(model);
  if (isVirtualModel(model)) {
    return { changed: false, key, reason: "virtual" };
  }

  const hold = processModelHolds.get(model);
  if (!isKnownContextWindow(model.contextWindow) && !hold) {
    return { changed: false, key, reason: "unknown" };
  }

  const original = hold?.original ?? model.contextWindow;
  if (!isKnownContextWindow(original)) {
    return { changed: false, key, reason: "unknown" };
  }
  if (!hold && original <= USABLE_CONTEXT_TOKENS) {
    return { changed: false, key, original, effective: original };
  }

  const guard = readCapGuard(pi, model);
  if (!guard.allowed) {
    if (heldModels.has(model)) releaseContextCap(model, holderToken, heldModels);
    return { changed: false, key, original, effective: model.contextWindow, reason: guard.reason };
  }

  const { reserveTokens } = guard;
  // Held also when this reserve needs no cap: another session may cap the same model later.
  const activeHold = hold ?? { original, cap: original, holders: new Set<HolderToken>() };
  if (!hold) processModelHolds.set(model, activeHold);
  activeHold.holders.add(holderToken);
  heldModels.add(model);
  activeHold.reserves ??= new Map();
  activeHold.reserves.set(holderToken, reserveTokens);
  const changed = fitHold(model, activeHold);

  return {
    changed,
    key,
    original: activeHold.original,
    effective: model.contextWindow,
    reserveTokens,
    holders: activeHold.holders.size,
  };
}

function restoreTouchedModels(holderToken: HolderToken, heldModels: Set<AnyModel>): number {
  let changed = 0;
  for (const model of [...heldModels]) {
    if (releaseContextCap(model, holderToken, heldModels)) changed++;
  }
  return changed;
}

function applyContextCapToSession(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  holderToken: HolderToken,
  heldModels: Set<AnyModel>,
): number {
  return applyContextCap(pi, ctx.model, holderToken, heldModels)?.changed ? 1 : 0;
}

function formatTokens(tokens: number): string {
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}

function formatWindow(window: ModelWindow): string {
  return isKnownContextWindow(window) ? formatTokens(window) : "unknown";
}

function isCapped({ original, effective }: ApplyResult): boolean {
  return original !== undefined && effective !== undefined && effective < original;
}

/** How much a conversation holds before Pi compacts it, at the window in effect. */
function formatUsable({ effective, reserveTokens = DEFAULT_RESERVE_TOKENS }: ApplyResult): string {
  return isKnownContextWindow(effective)
    ? formatTokens(Math.max(effective - reserveTokens, 0))
    : "unknown";
}

function unavailableReason(result: ApplyResult | undefined): string | undefined {
  if (result?.reason === "virtual") {
    return "virtual selection; routed physical limit is unavailable to this extension";
  }
  if (result?.reason === "unknown") {
    return "physical model has no compatible context-window limit";
  }
  if (result?.reason === "modelOverride") {
    return `compaction.modelOverrides[\"${result.key}\"] is configured; leaving the model window unchanged`;
  }
  if (result?.reason === "settingsUnavailable") {
    return "compaction settings could not be resolved safely";
  }
  return undefined;
}

function holdStatus(model: AnyModel, heldModels: Set<AnyModel>): string {
  const hold = processModelHolds.get(model);
  if (!hold) return " No process-wide context-cap hold is active.";

  const otherHolders = Math.max(hold.holders.size - (heldModels.has(model) ? 1 : 0), 0);
  const holderWord = otherHolders === 1 ? "holder" : "holders";
  const holderVerb = otherHolders === 1 ? "holds" : "hold";
  return ` Process-wide cap holders: ${hold.holders.size}; ${otherHolders} other ${holderWord} still ${holderVerb} the cap.`;
}

export default function contextCapExtension(pi: ExtensionAPI) {
  let enabled = true;
  const holderToken: HolderToken = {};
  const heldModels = new Set<AnyModel>();

  pi.on("session_start", async (_event, ctx) => {
    // A reload/session replacement can reuse model objects. Release only this
    // extension instance's holds before capturing the new active model.
    restoreTouchedModels(holderToken, heldModels);
    if (enabled) applyContextCapToSession(pi, ctx, holderToken, heldModels);
  });

  pi.on("model_select", async (event, ctx) => {
    // Selection changes are the narrowest reliable boundary available to an
    // extension. Release this instance's previous handle before applying the
    // new physical model, and never infer a virtual route from its metadata.
    releaseContextCap(event.previousModel, holderToken, heldModels);
    if (!enabled) return;

    const result = applyContextCap(pi, event.model, holderToken, heldModels);
    if (!result || !ctx.hasUI) return;

    const unavailable = unavailableReason(result);
    ctx.ui.setStatus(
      "context-cap",
      unavailable
        ? "ctx cap unavailable"
        : isCapped(result) && result.original !== undefined
          ? `ctx cap ${formatUsable(result)}/${formatTokens(result.original)}`
          : undefined,
    );
  });

  pi.on("session_tree", async (_event, ctx) => {
    // Branch changes do not expose a different routed model. Reapply only to
    // the active physical handle after releasing this instance's old hold.
    restoreTouchedModels(holderToken, heldModels);
    if (enabled) applyContextCapToSession(pi, ctx, holderToken, heldModels);
  });

  pi.on("session_shutdown", async (_event, _ctx) => {
    restoreTouchedModels(holderToken, heldModels);
  });

  function enableContextCap(ctx: ExtensionContext): void {
    enabled = true;
    const result = applyContextCap(pi, ctx.model, holderToken, heldModels);
    const changed = result?.changed ? 1 : 0;
    const unavailable = unavailableReason(result);
    ctx.ui.setStatus(
      "context-cap",
      unavailable
        ? "ctx cap unavailable"
        : result && isCapped(result)
          ? `ctx cap ${formatUsable(result)}`
          : `ctx cap ceiling ${formatTokens(USABLE_CONTEXT_TOKENS)}`,
    );
    ctx.ui.notify(
      unavailable
        ? `Context cap enabled, but unavailable: ${unavailable}.`
        : `Context cap enabled (${changed} active model window(s) capped/restored).`,
      "info",
    );
  }

  function disableContextCap(ctx: ExtensionContext): void {
    enabled = false;
    const changed = restoreTouchedModels(holderToken, heldModels);
    ctx.ui.setStatus("context-cap", undefined);
    ctx.ui.notify(
      `Context cap disabled for this extension session (${changed} active model window(s) restored).`,
      "info",
    );
  }

  pi.registerCommand("context-cap", {
    description: `Toggle the cap that has pi compact above ${formatTokens(USABLE_CONTEXT_TOKENS)} context tokens`,
    getArgumentCompletions: (prefix) => {
      const commands = ["on", "off", "toggle", "status"];
      const matches = commands.filter((command) => command.startsWith(prefix.trim()));
      return matches.length > 0 ? matches.map((value) => ({ value, label: value })) : null;
    },
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase() || "toggle";

      if (action === "on" || action === "enable") {
        enableContextCap(ctx);
        return;
      }

      if (action === "off" || action === "disable") {
        disableContextCap(ctx);
        return;
      }

      if (action === "toggle") {
        if (enabled) disableContextCap(ctx);
        else enableContextCap(ctx);
        return;
      }

      if (action === "status") {
        const model = ctx.model;
        const status = enabled ? "enabled" : "disabled";
        if (!model) {
          ctx.ui.notify(`Context cap is ${status}. No model selected.`, "info");
          return;
        }

        if (isVirtualModel(model)) {
          ctx.ui.notify(
            `Context cap is ${status}. Current model: ${modelKey(model)} is a virtual selection; the routed physical limit is unavailable to this extension.`,
            "info",
          );
          return;
        }

        const hold = processModelHolds.get(model);
        const original = originalContextWindow(model);
        const shouldCheckGuard =
          enabled &&
          (hold !== undefined ||
            (isKnownContextWindow(model.contextWindow) &&
              model.contextWindow > USABLE_CONTEXT_TOKENS));
        const guard = shouldCheckGuard ? readCapGuard(pi, model) : undefined;
        const unavailable =
          guard?.allowed === false
            ? unavailableReason({ changed: false, key: modelKey(model), reason: guard.reason })
            : undefined;
        const compactsAbove =
          hold && guard?.allowed
            ? ` Pi compacts it above ${formatTokens(Math.max(model.contextWindow - guard.reserveTokens, 0))} tokens.`
            : "";
        const prefix = unavailable
          ? `Context cap is ${status}, but unavailable: ${unavailable}.`
          : `Context cap is ${status}.`;
        ctx.ui.notify(
          `${prefix} Current model: ${modelKey(model)} (${formatWindow(model.contextWindow)}/${formatWindow(original)} effective/original).${compactsAbove}${holdStatus(model, heldModels)}`,
          "info",
        );
        return;
      }

      ctx.ui.notify("Usage: /context-cap on | off | toggle | status", "warning");
    },
  });
}
