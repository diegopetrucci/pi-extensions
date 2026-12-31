import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { listTestFiles, localReportArgs, testEnvironment } from "./run-tests.mjs";
import { REPO_ROOT, SYNC_PAIRS, syncShared } from "./sync-shared.mjs";

// Most suites start with the extension directory name. Register exceptions and
// cross-extension suites here. Derive dynamic groups from the same registry as
// the tests, so adding a consumer also adds its parity and integration tests.
const bySource = Map.groupBy(SYNC_PAIRS, (pair) => pair.source);
function consumers(source) {
  const pairs = bySource.get(source);
  if (!pairs) throw new Error(`No shared consumers registered for ${source}`);
  return pairs.map(({ destination }) => destination.split("/")[1]);
}

const annotations = ["annotate-git-diff", "annotate-last-message"];
const sdk = consumers("shared/subagent-runtime/subagent-runtime.ts");
const cli = consumers("shared/subagent-cli/cli-role.ts");
const related = {
  "agent-workflow-audit-safety": ["repo-scout"],
  "annotate-command-orchestration": annotations,
  "annotate-git-access": ["annotate-git-diff"],
  "annotate-helpers": annotations,
  "annotate-review-server": annotations,
  "check-quiet-tools-runtime": ["quiet-tools"],
  "checkout-path-guard-parity": consumers("shared/checkout-path-guard/checkout-path-guard.ts"),
  "cli-command-config": consumers("shared/subagent-thinking/cli-preferences.ts"),
  "dirty-repo-guard": ["confirm-destructive"],
  "fast-extensions-config-status": consumers("shared/legacy-fast/legacy-fast.ts"),
  "footer-status": consumers("shared/footer/git-status.ts"),
  "illustration-assets": ["illustrations-to-explain-things"],
  "is-inside-parity": consumers("shared/is-inside/is-inside.ts"),
  "librarian-command-config-cache": ["token-report"],
  "object-guards": ["context-cap"],
  "oracle-contrarian-runtime": cli,
  "permission-gate-path-resolution": ["dynamic-context-pruning"],
  "provider-context-mutation-extensions": ["context-cap"],
  "provider-model-preferences-catalog": [
    "fast",
    ...consumers("shared/model-selection/model-preferences.ts"),
  ],
  "provider-policy-contract": consumers("shared/model-selection/model-scope.ts"),
  "quiet-glimpse": consumers("shared/glimpse/quiet-glimpse.ts"),
  "read-only-bash-parity": consumers("shared/read-only-bash/read-only-bash.ts"),
  "research-agent-tool-render-error": ["librarian", ...cli],
  "sdk-subagent-mcp": consumers("shared/subagent-runtime/isolated-session.ts"),
  "shell-safety": ["inline-bash", "permission-gate"],
  "subagent-answer": consumers("shared/subagent-answer/subagent-answer.ts"),
  "subagent-deadline": sdk,
  "subagent-identities": [...sdk, ...cli],
  "subagent-mcp-parity": consumers("shared/subagent-mcp/subagent-mcp.ts"),
  "subagent-progress": sdk,
  "subagent-project-trust-parity": consumers(
    "shared/subagent-project-trust/subagent-project-trust.ts",
  ),
  "subagent-prompts": ["code-reviewer", "test-runner"],
  "subagent-runtime": sdk,
  "subagent-thinking": consumers("shared/subagent-thinking/subagent-thinking.ts"),
  "subagent-turn-budget": sdk,
  "tool-path-guards": sdk,
  "tool-path-resolution-parity": consumers("shared/pi-tool-paths/pi-tool-paths.ts"),
  "transpile-extension-siblings": ["code-reviewer"],
  "usage-provider-billed-cost": consumers("shared/child-usage/child-usage.ts"),
  "windows-report-open-parity": consumers("shared/windows-report-open/windows-report-open.ts"),
};

export function changedPaths(root, base) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  // Disable rename detection so both old and new owners are included. With -z,
  // porcelain v1 gives a fixed "XY " prefix followed by an unquoted path.
  const status = git("status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "-z");
  const files = status
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3));
  if (base !== undefined) {
    const commit = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
    const diff = git("diff", "--name-only", "-z", "--no-renames", commit + "...HEAD", "--");
    files.push(...diff.split("\0").filter(Boolean));
  }
  return [...new Set(files)].sort();
}

export function selectTests(paths) {
  const suites = listTestFiles();
  const selected = new Map();
  function add(file, reason) {
    if (!selected.has(file)) selected.set(file, new Set());
    selected.get(file).add(reason);
  }

  for (const file of paths) {
    if (suites.includes(file)) {
      add(file, "changed test");
      continue;
    }
    const match = /^extensions\/([^/]+)\/.+\.(?:ts|mjs|js|html|example\.json)$/.exec(file);
    if (!match && !bySource.has(file)) return { full: file };
    const roles = match ? [match[1]] : consumers(file);
    for (const role of roles) {
      if (!existsSync(path.join(REPO_ROOT, "extensions", role, "package.json")))
        return { full: file };
      const prefix = "test/" + role;
      const tests = suites.filter(
        (name) => name === prefix + ".test.mjs" || name.startsWith(prefix + "-"),
      );
      for (const [suite, owners] of Object.entries(related)) {
        if (owners.includes(role)) tests.push("test/" + suite + ".test.mjs");
      }
      if (!tests.length || tests.some((name) => !suites.includes(name))) return { full: file };
      for (const name of tests) add(name, role);
    }
  }
  return { selected };
}

const usage = "Usage: npm run test:affected -- [--list] [--base <ref> | <repo-relative files...>]";

async function main() {
  const { values, positionals } = parseArgs({
    options: { list: { type: "boolean" }, base: { type: "string" }, help: { type: "boolean" } },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (values.base !== undefined && (!values.base || positionals.length)) throw new Error(usage);
  const files = positionals.length
    ? positionals.map((file) =>
        path.relative(REPO_ROOT, path.resolve(REPO_ROOT, file)).split(path.sep).join("/"),
      )
    : changedPaths(REPO_ROOT, values.base);
  if (!files.length) {
    console.log("No changes detected. No tests run.");
    return 0;
  }

  const { full, selected } = selectTests(files);
  const tests = selected && [...selected.keys()].sort();
  if (full !== undefined) {
    console.log(`Full validation (npm run ci) required for ${JSON.stringify(full)}.`);
  } else {
    console.log(`Affected test files (${selected.size})`);
    for (const name of tests) {
      console.log(`  ${name}  (${[...selected.get(name)].sort().join(", ")})`);
    }
  }
  if (values.list) return 0;

  if (selected) {
    const { issues } = await syncShared({ check: true });
    if (issues.length) {
      for (const issue of issues) console.error(issue);
      console.error("Check the canonical sources and run npm run sync:shared before testing.");
      return 1;
    }
  }
  const args = selected
    ? ["--test", ...localReportArgs("affected"), ...tests]
    : ["scripts/run-ci.mjs"];
  const child = spawnSync(process.execPath, args, {
    cwd: REPO_ROOT,
    env: selected ? testEnvironment() : process.env,
    stdio: "inherit",
  });
  if (child.error) throw child.error;
  return child.status ?? 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`test:affected failed: ${error.message}`);
    process.exitCode = 1;
  }
}
