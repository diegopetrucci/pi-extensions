// Generated copy of shared/read-range/read-range.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Inclusive end for a one-based read. Callers validate or recover their own inputs. */
export function lastReadLine(start: number, count: number): number {
  return start + (count - 1);
}

/** Prefer Pi's canonical argument over aliases in historical transcripts. */
export function filePathArgument(
  args: Record<string, unknown> | undefined,
): string | null | undefined {
  if (!args) return undefined;
  const value = args.path ?? args.file_path ?? args.filePath;
  if (value == null) return undefined;
  return typeof value === "string" ? value : null;
}

function parseReadLineNumber(value: unknown): number | undefined {
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function formatReadLineRange(record: Record<string, unknown> | undefined): string {
  const offset = record?.offset;
  const limit = record?.limit;
  if (offset == null && limit == null) return "";
  const range = computeFileReadRange({
    offset: offset == null ? undefined : (parseReadLineNumber(offset) ?? NaN),
    limit: limit == null ? undefined : (parseReadLineNumber(limit) ?? NaN),
  });
  if (!range) return "";
  return ":" + range.start + (range.end === undefined ? "" : "-" + range.end);
}
/** A read's line range. `end === undefined` means the read continues through end-of-file. */
export interface FileReadRange {
  start: number;
  end: number | undefined;
}

/** Compute a read's line range from its `offset`/`limit` args (see pi's `read` tool: 1-indexed offset, line-count limit). */
export function computeFileReadRange(
  args: Record<string, unknown> | undefined,
): FileReadRange | undefined {
  const start = args?.offset === undefined ? 1 : args.offset;
  const limit = args?.limit;
  // A supplied but unusable count gives no proof of coverage, even on a successful read.
  if (typeof start !== "number" || !Number.isSafeInteger(start) || start < 1) return undefined;
  if (limit === undefined) return { start, end: undefined };
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1) return undefined;
  const end = lastReadLine(start, limit);
  return Number.isSafeInteger(end) ? { start, end } : undefined;
}
