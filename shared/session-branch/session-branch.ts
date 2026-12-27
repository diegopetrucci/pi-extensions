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
