// Generated copy of shared/session-branch/session-branch.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Walk leaf first. A missing parent ends the known branch, as does a cycle. */
export function branchIds(
  leaf: string | null | undefined,
  byId: ReadonlyMap<string, { parentId?: string | null }>,
): Set<string> {
  const ids = new Set<string>();
  let id = leaf;
  while (id != null && byId.has(id) && !ids.has(id)) {
    ids.add(id);
    id = byId.get(id)?.parentId || undefined;
  }
  return ids;
}
