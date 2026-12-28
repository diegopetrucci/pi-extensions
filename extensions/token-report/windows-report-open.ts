// Generated copy of shared/windows-report-open/windows-report-open.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Shell-free Windows report opener shared by HTML report extensions.
 *
 * `cmd /c start` would let `& | ^ %` in the path be reinterpreted by cmd.exe.
 * The absolute System32 path and a neutral cwd stop libuv from resolving a
 * bare `rundll32.exe` to a workspace-local copy.
 */
import { win32 as win32Path } from "node:path";

export type OpenCommand = { command: string; args: string[]; cwd?: string };

export function windowsReportOpenCommand(
  target: string,
  env: NodeJS.ProcessEnv = process.env,
): Required<OpenCommand> {
  const system32 = win32Path.join(env.SystemRoot || env.windir || "C:\\Windows", "System32");
  return {
    command: win32Path.join(system32, "rundll32.exe"),
    args: ["url.dll,FileProtocolHandler", target],
    cwd: system32,
  };
}

export function reportOpenCommands(
  target: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  fallback: "gio" | "none",
): OpenCommand[] {
  if (platform === "win32") return [windowsReportOpenCommand(target, env)];
  if (platform === "darwin") return [{ command: "open", args: [target] }];
  const commands = [{ command: "xdg-open", args: [target] }];
  if (fallback === "gio") commands.push({ command: "gio", args: ["open", target] });
  return commands;
}
