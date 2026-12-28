// Generated copy of shared/subagent-runtime/notify-command.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

export function notifyCommand(
  ctx: ExtensionCommandContext,
  message: string,
  type: NonNullable<Parameters<ExtensionCommandContext["ui"]["notify"]>[1]> = "info",
): void {
  if (ctx.hasUI) ctx.ui.notify(message, type);
  else if (type === "error") console.error(message);
  else console.log(message);
}
