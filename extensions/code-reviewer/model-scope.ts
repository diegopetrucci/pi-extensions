// Generated copy of shared/model-selection/model-scope.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export type ModelIdentity = { provider: string; id: string };
type Scope = { scopedModels?: readonly { model: ModelIdentity }[] };

export type ModelSelectionContext<M extends ModelIdentity> = Scope & {
  model?: M;
  modelRegistry: { getAvailable(): M[] | Promise<M[]> };
};

export function modelKey(model: ModelIdentity): string {
  return JSON.stringify([model.provider.toLowerCase(), model.id.toLowerCase()]);
}

export function hasModelScope(ctx: Scope): boolean {
  return Array.isArray(ctx.scopedModels) && ctx.scopedModels.length > 0;
}

export function isModelInScope(ctx: Scope, model: ModelIdentity): boolean {
  if (!hasModelScope(ctx)) return true;
  const key = modelKey(model);
  return ctx.scopedModels!.some((entry) => modelKey(entry.model) === key);
}

export async function getAutoSelectableModels<M extends ModelIdentity>(
  ctx: ModelSelectionContext<M>,
): Promise<M[]> {
  const available = await ctx.modelRegistry.getAvailable();
  if (!hasModelScope(ctx)) return available;
  const allowed = new Set(ctx.scopedModels!.map(({ model }) => modelKey(model)));
  return available.filter((model) => allowed.has(modelKey(model)));
}

// Explicit overrides search the authenticated catalog even outside the automatic selection scope.
export async function findAvailableModel<M extends ModelIdentity>(
  ctx: ModelSelectionContext<M>,
  reference: string,
): Promise<M | undefined> {
  const available = await ctx.modelRegistry.getAvailable();
  const ref = reference.trim().toLowerCase();
  if (!ref) return undefined;
  // Provider IDs may themselves contain slashes. Pi gives the longest
  // authenticated prefix priority, then considers a literal gateway ID.
  let prefix = "";
  for (const model of available) {
    const provider = model.provider.toLowerCase();
    if (provider.length > prefix.length && ref.startsWith(provider + "/")) prefix = provider;
  }
  const current = ctx.model?.provider?.toLowerCase();
  const provider = prefix || (ref.includes("/") ? undefined : current);
  const id = prefix ? ref.slice(prefix.length + 1) : ref;
  if (!id) return undefined;
  const candidates = provider
    ? available.filter((model) => model.provider.toLowerCase() === provider)
    : available;
  if (prefix) {
    const exact = candidates.find((model) => model.id.toLowerCase() === id);
    if (exact) return exact;
  }
  if (ref.includes("/")) {
    const raw = available.filter((model) => model.id.toLowerCase() === ref);
    if (raw.length)
      return (
        raw.find((model) => model.provider.toLowerCase() === prefix) ??
        raw.find((model) => model.provider.toLowerCase() === current) ??
        (raw.length === 1 ? raw[0] : undefined)
      );
    if (!prefix) return undefined;
  }
  return (
    candidates.find((model) => model.id.toLowerCase() === id) ??
    candidates.find((model) => model.id.toLowerCase().includes(id))
  );
}
