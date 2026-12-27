import type { ExecResult } from "@earendil-works/pi-coding-agent";

export function commandInterruption(result: ExecResult): "truncated" | "killed" | undefined {
  // Pi also sets killed when it stops a command at the output limit.
  if (result.truncated) return "truncated";
  if (result.killed) return "killed";
}
