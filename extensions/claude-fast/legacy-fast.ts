// Generated copy of shared/legacy-fast/legacy-fast.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
// Frozen migration target, independent of the current Fast request beta.
const FAST_BETA = "fast-mode-2026-02-01";
export function stripFastBeta(headers: Record<string, string> | undefined): void {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== "anthropic-beta") continue;
    const next = headers[key]
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && part !== FAST_BETA);
    if (next.length === 0) delete headers[key];
    else headers[key] = next.join(",");
  }
}
