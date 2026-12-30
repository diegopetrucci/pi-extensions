import * as childProcess from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(childProcess.execFile);

// A test timeout cannot interrupt a synchronous command. Bound the child
// itself, including fixtures that trap SIGTERM. Allow extra time for packing.
function withDeadline(command, options) {
  return { timeout: command === "npm" ? 60_000 : 30_000, killSignal: "SIGKILL", ...options };
}

export function execFileSync(command, args, options) {
  return childProcess.execFileSync(command, args, withDeadline(command, options));
}

export function spawnSync(command, args, options) {
  const result = childProcess.spawnSync(command, args, withDeadline(command, options));
  if (result.error) throw result.error;
  return result;
}

export async function execFileAsync(command, args, options) {
  const settings = withDeadline(command, options);
  try {
    return await exec(command, args, settings);
  } catch (error) {
    if (error.killed && error.signal === settings.killSignal && error.code == null) {
      error.code = "ETIMEDOUT";
      error.message = `${command} timed out after ${settings.timeout}ms\n${error.message}`;
    }
    throw error;
  }
}
