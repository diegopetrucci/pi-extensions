import { execFileSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { runValidation } from "./ci-queue.mjs";

const steps = ["preflight:install-state", "sync:shared:check", "format:check", "typecheck", "test"];
const checks = steps.map((step) => (step === "test" ? "npm test" : "npm run " + step)).join(" && ");

function localLockPath() {
  if (process.platform !== "darwin") return undefined;
  // Agents may have different TMPDIRs, even in worktrees on the same Mac.
  const dir = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
  }).trim();
  if (!isAbsolute(dir)) throw new Error("Missing macOS per-user temporary directory");
  return join(dir, "pi-extensions-full-ci.lock");
}

process.exitCode = await runValidation(checks, { lockPath: localLockPath() });
