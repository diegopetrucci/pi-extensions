// Generated copy of shared/object-guards/object-guards.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** For session data, retain the existing acceptance of arrays as objects. */
export function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Window payloads and config records must be non-array objects. */
export function isNonArrayRecord(value: unknown): value is Record<string, unknown> {
  return isObjectLike(value) && !Array.isArray(value);
}
