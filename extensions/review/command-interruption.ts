// Generated copy of shared/command-interruption/command-interruption.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ExecResult } from "@earendil-works/pi-coding-agent";

export function commandInterruption(result: ExecResult): "truncated" | "killed" | undefined {
  // Pi also sets killed when it stops a command at the output limit.
  if (result.truncated) return "truncated";
  if (result.killed) return "killed";
}
