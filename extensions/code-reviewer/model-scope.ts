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
  // Lookup order. When the reference starts with an available provider (the
  // longest such prefix, as provider IDs may contain slashes): that provider's
  // exact ID, then its literal ID equal to the whole reference, then its partial
  // match. Only then, or without such a prefix, literal gateway IDs on any
  // provider: the current one, else the only one. References without a slash
  // search the current provider, exact before partial.
  let prefix = "";
  for (const model of available) {
    const provider = model.provider.toLowerCase();
    if (provider.length > prefix.length && ref.startsWith(provider + "/")) prefix = provider;
  }
  const current = ctx.model?.provider?.toLowerCase();
  const slash = ref.includes("/");
  const provider = prefix || (slash ? undefined : current);
  const id = prefix ? ref.slice(prefix.length + 1) : ref;
  if (!id) return undefined;
  const candidates = provider
    ? available.filter((model) => model.provider.toLowerCase() === provider)
    : available;
  const exact = (wanted: string) => candidates.find((model) => model.id.toLowerCase() === wanted);
  const partial = () => candidates.find((model) => model.id.toLowerCase().includes(id));
  if (!slash) return exact(id) ?? partial();
  if (prefix) {
    const match = exact(id) ?? exact(ref) ?? partial();
    if (match) return match;
  }
  const literal = available.filter((model) => model.id.toLowerCase() === ref);
  return (
    literal.find((model) => model.provider.toLowerCase() === current) ??
    (literal.length === 1 ? literal[0] : undefined)
  );
}
