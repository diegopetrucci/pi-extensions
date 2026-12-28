// Generated copy of shared/version/version.mts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Exact SemVer components. Callers decide whether prereleases and builds are allowed. */
export function parseVersion(value: unknown) {
  if (typeof value !== "string") return;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w.-]+))?(?:\+([\w.-]+))?$/.exec(
    value,
  );
  if (!match) return;
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return;
  const [, , , , prerelease, build] = match;
  for (const part of [prerelease, build]) {
    if (part !== undefined && part.split(".").some((id) => !/^[0-9A-Za-z-]+$/.test(id))) return;
  }
  if (prerelease?.split(".").some((id) => /^0\d+$/.test(id))) return;
  return { major, minor, patch, prerelease, build };
}
