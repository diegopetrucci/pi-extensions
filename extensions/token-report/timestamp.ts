/** Pi timestamps messages in epoch milliseconds and session entries in ISO format. */
export function sessionTime(value: unknown, fallback?: unknown): number | undefined {
  for (const raw of [value, fallback]) {
    const time =
      typeof raw === "number"
        ? new Date(raw).getTime()
        : typeof raw === "string"
          ? Date.parse(raw)
          : NaN;
    if (Number.isFinite(time)) return time;
  }
  return undefined;
}
