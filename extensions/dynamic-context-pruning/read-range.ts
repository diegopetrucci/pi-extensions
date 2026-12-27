// Generated copy of shared/read-range/read-range.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Inclusive end for a one-based read. Callers validate or recover their own inputs. */
export function lastReadLine(start: number, count: number): number {
  return start + count - 1;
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
