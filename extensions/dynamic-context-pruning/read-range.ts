// Generated copy of shared/read-range/read-range.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Inclusive end for a one-based read. Callers validate or recover their own inputs. */
export function lastReadLine(start: number, count: number): number {
  return start + count - 1;
}
