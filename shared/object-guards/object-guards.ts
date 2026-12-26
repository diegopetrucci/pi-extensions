/** For session data, retain the existing acceptance of arrays as objects. */
export function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Window payloads and config records must be non-array objects. */
export function isNonArrayRecord(value: unknown): value is Record<string, unknown> {
  return isObjectLike(value) && !Array.isArray(value);
}
