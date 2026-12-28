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
  const slash = ref.indexOf("/");
  const provider = slash < 0 ? ctx.model?.provider?.toLowerCase() : ref.slice(0, slash);
  const id = ref.slice(slash + 1);
  const candidates = provider
    ? available.filter((model) => model.provider.toLowerCase() === provider)
    : available;
  return (
    candidates.find((model) => model.id.toLowerCase() === id) ??
    candidates.find((model) => model.id.toLowerCase().includes(id))
  );
}
