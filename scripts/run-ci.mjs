import { execFileSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { runValidation } from "./ci-queue.mjs";

const checks =
  "npm run preflight:install-state && npm run sync:shared:check && npm run format:check && npm run typecheck && npm test";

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
