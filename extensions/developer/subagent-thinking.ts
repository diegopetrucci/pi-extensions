// Generated copy of shared/subagent-thinking/subagent-thinking.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export type ThinkingLevelMap = Partial<Record<ThinkingLevel, unknown | null>>;

export type ThinkingModel = { reasoning?: boolean; thinkingLevelMap?: ThinkingLevelMap };

export function normalizeThinkingLevel(value: unknown): ThinkingLevel | undefined {
  return typeof value === "string" && THINKING_LEVELS.includes(value as ThinkingLevel)
    ? (value as ThinkingLevel)
    : undefined;
}

// Config values are case insensitive. Parent levels must match Pi's exact vocabulary.
export function parseThinkingLevel(value: unknown): ThinkingLevel | undefined {
  return typeof value === "string" ? normalizeThinkingLevel(value.trim().toLowerCase()) : undefined;
}

const suffix = new RegExp(`^(.*):(${THINKING_LEVELS.join("|")})$`, "i");
const cliSuffix = new RegExp(`(?:^|/)[^:]+:(${THINKING_LEVELS.join("|")})$`, "i");

export type ModelDefaults = { model?: string; thinkingLevel?: ThinkingLevel };

export function parseModelPreference(value: unknown): ModelDefaults {
  const model = typeof value === "string" ? value.trim() : "";
  if (!model) return {};
  const match = model.match(suffix);
  if (!match?.[1]) return { model };
  return { model: match[1], thinkingLevel: parseThinkingLevel(match[2]) };
}

export function withThinking(modelRef: string, thinkingLevel: ThinkingLevel): string {
  return cliSuffix.test(modelRef) ? modelRef : `${modelRef}:${thinkingLevel}`;
}

// Keep support checks compatible with Pi hosts predating the clamp helpers.
export function isThinkingLevelSupported(model: ThinkingModel, level: ThinkingLevel): boolean {
  if (!model.reasoning) return level === "off";

  const map = model.thinkingLevelMap;
  if (level === "xhigh" || level === "max") {
    return !!map && Object.prototype.hasOwnProperty.call(map, level) && map[level] != null;
  }
  return map?.[level] !== null;
}

export function clampThinkingLevel(model: ThinkingModel, requested: ThinkingLevel): ThinkingLevel {
  if (isThinkingLevelSupported(model, requested)) return requested;

  const requestedIndex = THINKING_LEVELS.indexOf(requested);
  for (let index = requestedIndex + 1; index < THINKING_LEVELS.length; index++) {
    const level = THINKING_LEVELS[index];
    if (isThinkingLevelSupported(model, level)) return level;
  }
  for (let index = requestedIndex - 1; index >= 0; index--) {
    const level = THINKING_LEVELS[index];
    if (isThinkingLevelSupported(model, level)) return level;
  }

  return "off";
}

export function resolveThinking(
  model: ThinkingModel | undefined,
  override: ThinkingLevel | undefined,
  defaultLevel: ThinkingLevel,
) {
  const requested = override ?? (model?.reasoning ? defaultLevel : "off");
  const effective = model ? clampThinkingLevel(model, requested) : requested;
  return { requested, effective, clamped: requested !== effective };
}

type Resolution = ReturnType<typeof resolveThinking>;

export function selectionThinking(thinking: Resolution) {
  return {
    thinkingLevel: thinking.effective,
    ...(thinking.clamped
      ? { requestedThinkingLevel: thinking.requested, thinkingLevelClamped: true }
      : {}),
  };
}

export function appendThinkingLevelClampReason(reason: string, resolution: Resolution): string {
  if (!resolution.clamped) return reason;
  return `${reason} Requested thinking level ${resolution.requested} was clamped to ${resolution.effective} based on the matched model's capabilities.`;
}

export function resolveThinkingWithNote(
  model: ThinkingModel | undefined,
  override: ThinkingLevel | undefined,
  defaultLevel: ThinkingLevel,
) {
  const resolution = resolveThinking(model, override, defaultLevel);
  const { requested, effective, clamped } = resolution;
  const note = clamped
    ? `requested ${requested}; clamped to ${effective}`
    : override
      ? `requested ${requested}`
      : model?.reasoning
        ? `defaulted to ${effective}`
        : "defaulted to off for non-reasoning model";
  return { ...resolution, note };
}

export type ModelAttemptDetails = {
  modelRef?: string;
  modelName?: string;
  requestedThinkingLevel?: ThinkingLevel;
  effectiveThinkingLevel?: ThinkingLevel;
  thinkingLevelClamped?: boolean;
  thinkingLevelNote?: string;
};

export function applyModelAttemptDetails(
  details: ModelAttemptDetails,
  model: { provider: string; id: string; name?: string },
  thinking: ReturnType<typeof resolveThinkingWithNote>,
): void {
  details.modelRef = `${model.provider}/${model.id}`;
  details.modelName = model.name;
  details.requestedThinkingLevel = thinking.requested;
  details.effectiveThinkingLevel = thinking.effective;
  details.thinkingLevelClamped = thinking.clamped || undefined;
  details.thinkingLevelNote = thinking.note;
}

export type StoredDefaults = {
  model?: unknown;
  defaultModel?: unknown;
  thinkingLevel?: unknown;
  defaultThinkingLevel?: unknown;
};
export function readModelDefaults(raw: StoredDefaults, parse = parseModelPreference) {
  const current = parse(raw.model),
    legacy = parse(raw.defaultModel);
  return {
    model: current.model ?? legacy.model,
    thinkingLevel:
      parseThinkingLevel(raw.thinkingLevel) ??
      parseThinkingLevel(raw.defaultThinkingLevel) ??
      current.thinkingLevel ??
      legacy.thinkingLevel,
  };
}
export function serializeModelDefaults({ model, thinkingLevel }: ModelDefaults) {
  return {
    ...(model ? { model } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    updatedAt: new Date().toISOString(),
  };
}
export function unsavedPreferenceWarning(path: string, message: string) {
  return `Preference changed for this process, but could not save ${path}: ${message}`;
}
