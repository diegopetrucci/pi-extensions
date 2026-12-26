/** Inclusive end for a one-based read. Callers validate or recover their own inputs. */
export function lastReadLine(start: number, count: number): number {
  return start + count - 1;
}
