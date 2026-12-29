#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
export const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");

const RANKED_MODEL_ROLES = ["code-reviewer", "contrarian", "oracle"];
const SDK_ROLES = [
  "agent-workflow-audit",
  "code-reviewer",
  "developer",
  "diff-summarizer",
  "librarian",
  "repo-scout",
  "test-runner",
  "triage-comments",
  "web-scout",
];

// Keep this allowlist explicit: only these package-local copies are generated.
export const SYNC_PAIRS = Object.freeze([
  ...["oracle", "contrarian", "gnosis", "todo"].map((role) =>
    Object.freeze({
      source: "shared/subagent-cli/string-enum.ts",
      destination: `extensions/${role}/string-enum.ts`,
    }),
  ),
  ...[...SDK_ROLES, "oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/child-usage/duration.ts",
      destination: `extensions/${role}/duration.ts`,
    }),
  ),
  ...["agent-workflow-audit", "triage-comments"].map((role) =>
    Object.freeze({
      source: "shared/subagent-runtime/notify-command.ts",
      destination: `extensions/${role}/notify-command.ts`,
    }),
  ),
  ...["developer", "diff-summarizer", "repo-scout", "test-runner", "web-scout"].map((role) =>
    Object.freeze({
      source: "shared/subagent-runtime/single-model.ts",
      destination: `extensions/${role}/single-model.ts`,
    }),
  ),
  ...SDK_ROLES.map((role) =>
    Object.freeze({
      source: "shared/subagent-runtime/isolated-session.ts",
      destination: `extensions/${role}/isolated-session.ts`,
    }),
  ),
  ...["oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/subagent-cli/cli-role.ts",
      destination: `extensions/${role}/cli-role.ts`,
    }),
  ),
  ...[...SDK_ROLES, "oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/version/version.mts",
      destination: `extensions/${role}/version.ts`,
    }),
  ),
  ...[...SDK_ROLES, "oracle", "contrarian", "token-report"].map((role) =>
    Object.freeze({
      source: "shared/subagent-mcp/mcp-names.ts",
      destination: `extensions/${role}/mcp-names.ts`,
    }),
  ),
  ...["oracle", "contrarian", "code-reviewer", "librarian"].map((role) =>
    Object.freeze({
      source: "shared/model-errors/model-errors.ts",
      destination: `extensions/${role}/model-errors.ts`,
    }),
  ),
  ...["openai-fast", "claude-fast"].map((role) =>
    Object.freeze({
      source: "shared/legacy-fast/legacy-fast.ts",
      destination: `extensions/${role}/legacy-fast.ts`,
    }),
  ),
  ...RANKED_MODEL_ROLES.map((role) =>
    Object.freeze({
      source: "shared/model-selection/model-ranking.ts",
      destination: `extensions/${role}/model-ranking.ts`,
    }),
  ),
  ...RANKED_MODEL_ROLES.map((role) =>
    Object.freeze({
      source: "shared/model-selection/model-preferences.ts",
      destination: `extensions/${role}/model-preferences.ts`,
    }),
  ),
  ...[...RANKED_MODEL_ROLES, "librarian"].map((role) =>
    Object.freeze({
      source: "shared/model-selection/model-scope.ts",
      destination: `extensions/${role}/model-scope.ts`,
    }),
  ),
  ...[
    "code-reviewer",
    "contrarian",
    "developer",
    "diff-summarizer",
    "librarian",
    "oracle",
    "repo-scout",
    "test-runner",
    "web-scout",
  ].map((role) =>
    Object.freeze({
      source: "shared/subagent-thinking/subagent-thinking.ts",
      destination: `extensions/${role}/subagent-thinking.ts`,
    }),
  ),
  ...["oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/subagent-cli/subagent-cli.ts",
      destination: `extensions/${role}/subagent-cli.ts`,
    }),
  ),
  ...["librarian", "triage-comments"].map((role) =>
    Object.freeze({
      source: "shared/subagent-tool-calls/tool-history.ts",
      destination: `extensions/${role}/tool-history.ts`,
    }),
  ),
  ...["oracle", "contrarian", "librarian", "triage-comments"].map((role) =>
    Object.freeze({
      source: "shared/expand-hint/expand-hint.ts",
      destination: `extensions/${role}/expand-hint.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/footer/git-status.ts",
    destination: "extensions/git-footer/git-status.ts",
  }),
  ...["notify", "fast", "brrr", "minimal-footer", "git-footer", "review"].map((role) =>
    Object.freeze({
      source: "shared/project-trust/project-trust.ts",
      destination: `extensions/${role}/project-trust.ts`,
    }),
  ),
  ...["notify", "fast", "brrr", "minimal-footer"].map((role) =>
    Object.freeze({
      source: "shared/config-layers/config-layers.ts",
      destination: `extensions/${role}/config-layers.ts`,
    }),
  ),
  ...["brrr", "notify"].map((role) =>
    Object.freeze({
      source: "shared/notification-eligibility/notification-eligibility.ts",
      destination: `extensions/${role}/notification-eligibility.ts`,
    }),
  ),
  ...["quiet-tools", "token-report", "developer"].map((role) =>
    Object.freeze({
      source: "shared/builtin-tools/builtin-tools.ts",
      destination: `extensions/${role}/builtin-tools.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/footer/git-status.ts",
    destination: "extensions/minimal-footer/git-status.ts",
  }),
  ...["review", "annotate-git-diff", "triage-comments", "git-footer", "minimal-footer"].map(
    (role) =>
      Object.freeze({
        source: "shared/footer/git-references.ts",
        destination: `extensions/${role}/git-references.ts`,
      }),
  ),
  ...["review", "annotate-git-diff", "triage-comments"].map((role) =>
    Object.freeze({
      source: "shared/command-interruption/command-interruption.ts",
      destination: `extensions/${role}/command-interruption.ts`,
    }),
  ),
  ...[
    "agent-workflow-audit",
    "code-reviewer",
    "developer",
    "diff-summarizer",
    "librarian",
    "repo-scout",
    "test-runner",
    "triage-comments",
    "web-scout",
    "review",
    "brrr",
    "notify",
    "annotate-last-message",
  ].map((role) =>
    Object.freeze({
      source: "shared/assistant-message/assistant-message.ts",
      destination: `extensions/${role}/assistant-message.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/glimpse/quiet-glimpse.ts",
    destination: "extensions/annotate-git-diff/quiet-glimpse.ts",
  }),
  Object.freeze({
    source: "shared/glimpse/quiet-glimpse.ts",
    destination: "extensions/annotate-last-message/quiet-glimpse.ts",
  }),
  Object.freeze({
    source: "shared/glimpse/glimpseui.d.ts",
    destination: "extensions/annotate-git-diff/glimpseui.d.ts",
  }),
  Object.freeze({
    source: "shared/glimpse/glimpseui.d.ts",
    destination: "extensions/annotate-last-message/glimpseui.d.ts",
  }),
  ...["annotate-git-diff", "annotate-last-message"].map((role) =>
    Object.freeze({
      source: "shared/window-result/window-result.ts",
      destination: `extensions/${role}/window-result.ts`,
    }),
  ),
  ...["annotate-git-diff", "annotate-last-message", "context-inspector"].map((role) =>
    Object.freeze({
      source: "shared/inline-script/inline-script.ts",
      destination: `extensions/${role}/inline-script.ts`,
    }),
  ),
  ...[
    "annotate-git-diff",
    "context-cap",
    "context-inspector",
    "dynamic-context-pruning",
    "fast",
    "minimal-footer",
    "project-mcp-json",
    "token-report",
    "triage-comments",
    "web-scout",
  ].map((role) =>
    Object.freeze({
      source: "shared/object-guards/object-guards.ts",
      destination: `extensions/${role}/object-guards.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/dynamic-context-pruning/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/agent-workflow-audit/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/code-reviewer/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/developer/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/diff-summarizer/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/librarian/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/permission-gate/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/repo-scout/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/test-runner/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/triage-comments/pi-tool-paths.ts",
  }),
  Object.freeze({
    source: "shared/pi-tool-paths/pi-tool-paths.ts",
    destination: "extensions/web-scout/pi-tool-paths.ts",
  }),
  ...[...SDK_ROLES, "oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/child-usage/child-usage.ts",
      destination: `extensions/${role}/child-usage.ts`,
    }),
  ),
  ...["oracle", "contrarian", "librarian"].map((role) =>
    Object.freeze({
      source: "shared/subagent-thinking/preference-completions.ts",
      destination: `extensions/${role}/preference-completions.ts`,
    }),
  ),
  ...["oracle", "contrarian"].flatMap((role) => [
    Object.freeze({
      source: "shared/subagent-thinking/cli-preferences.ts",
      destination: `extensions/${role}/cli-preferences.ts`,
    }),
    Object.freeze({
      source: "shared/child-usage/cli-attempts.ts",
      destination: `extensions/${role}/cli-attempts.ts`,
    }),
  ]),
  ...["oracle", "contrarian"].map((role) =>
    Object.freeze({
      source: "shared/child-usage/cli-usage.ts",
      destination: `extensions/${role}/cli-usage.ts`,
    }),
  ),
  ...["token-report", "dynamic-context-pruning", "context-inspector"].map((role) =>
    Object.freeze({
      source: "shared/token-estimate/token-estimate.ts",
      destination: `extensions/${role}/token-estimate.ts`,
    }),
  ),
  ...["token-report", "dynamic-context-pruning"].map((role) =>
    Object.freeze({
      source: "shared/session-branch/session-branch.ts",
      destination: `extensions/${role}/session-branch.ts`,
    }),
  ),
  ...["context-inspector", "dynamic-context-pruning"].map((role) =>
    Object.freeze({
      source: "shared/session-projection/session-projection.ts",
      destination: `extensions/${role}/session-projection.ts`,
    }),
  ),
  ...["context-cap", "context-inspector"].map((role) =>
    Object.freeze({
      source: "shared/model-window/model-window.ts",
      destination: `extensions/${role}/model-window.ts`,
    }),
  ),
  ...[
    "agent-workflow-audit",
    "code-reviewer",
    "developer",
    "diff-summarizer",
    "librarian",
    "repo-scout",
    "triage-comments",
    "web-scout",
    "test-runner",
    "quiet-tools",
    "context-inspector",
    "dynamic-context-pruning",
  ].map((role) =>
    Object.freeze({
      source: "shared/read-range/read-range.ts",
      destination: `extensions/${role}/read-range.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/read-only-bash/read-only-bash.ts",
    destination: "extensions/code-reviewer/read-only-bash.ts",
  }),
  Object.freeze({
    source: "shared/read-only-bash/read-only-bash.ts",
    destination: "extensions/diff-summarizer/read-only-bash.ts",
  }),
  Object.freeze({
    source: "shared/read-only-bash/read-only-bash.ts",
    destination: "extensions/repo-scout/read-only-bash.ts",
  }),
  Object.freeze({
    source: "shared/read-only-bash/read-only-bash.ts",
    destination: "extensions/triage-comments/read-only-bash.ts",
  }),
  ...[
    "code-reviewer",
    "diff-summarizer",
    "repo-scout",
    "triage-comments",
    "agent-workflow-audit",
  ].map((role) =>
    Object.freeze({
      source: "shared/read-only-bash/git-read-policy.ts",
      destination: `extensions/${role}/git-read-policy.ts`,
    }),
  ),
  ...["permission-gate", "minimal-footer", "git-footer"].map((role) =>
    Object.freeze({
      source: "shared/footer/timer-limits.ts",
      destination: `extensions/${role}/timer-limits.ts`,
    }),
  ),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/agent-workflow-audit/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/code-reviewer/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/developer/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/diff-summarizer/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/librarian/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/repo-scout/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/triage-comments/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/is-inside/is-inside.ts",
    destination: "extensions/web-scout/is-inside.ts",
  }),
  Object.freeze({
    source: "shared/windows-report-open/windows-report-open.ts",
    destination: "extensions/context-inspector/windows-report-open.ts",
  }),
  Object.freeze({
    source: "shared/windows-report-open/windows-report-open.ts",
    destination: "extensions/token-report/windows-report-open.ts",
  }),
  ...[...SDK_ROLES, "oracle", "contrarian", "review"].map((role) =>
    Object.freeze({
      source: "shared/subagent-answer/subagent-completion.ts",
      destination: `extensions/${role}/subagent-completion.ts`,
    }),
  ),
  ...["code-reviewer", "diff-summarizer", "repo-scout", "triage-comments"].map((role) =>
    Object.freeze({
      source: "shared/subagent-runtime/inspection-guard.ts",
      destination: `extensions/${role}/inspection-guard.ts`,
    }),
  ),
  ...SDK_ROLES.flatMap((role) =>
    ["subagent-answer", "subagent-runtime", "subagent-tool-calls"].map((helper) =>
      Object.freeze({
        source: `shared/${helper}/${helper}.ts`,
        destination: `extensions/${role}/${helper}.ts`,
      }),
    ),
  ),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/agent-workflow-audit/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/code-reviewer/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/developer/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/diff-summarizer/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/librarian/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/repo-scout/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/test-runner/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/triage-comments/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/subagent-project-trust/subagent-project-trust.ts",
    destination: "extensions/web-scout/subagent-project-trust.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/agent-workflow-audit/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/code-reviewer/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/diff-summarizer/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/repo-scout/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/triage-comments/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/checkout-path-guard/checkout-path-guard.ts",
    destination: "extensions/web-scout/checkout-path-guard.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/agent-workflow-audit/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/code-reviewer/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/contrarian/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/developer/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/diff-summarizer/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/librarian/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/oracle/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/repo-scout/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/test-runner/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/triage-comments/subagent-mcp.ts",
  }),
  Object.freeze({
    source: "shared/subagent-mcp/subagent-mcp.ts",
    destination: "extensions/web-scout/subagent-mcp.ts",
  }),
]);

function generatedHeader(source) {
  return [
    `// Generated copy of ${source}.`,
    "// Edit the canonical source, then run `npm run sync:shared`.",
    "// Do not edit this package-local copy directly.",
    "",
  ].join("\n");
}

export function generatedCopy(source, canonicalContent) {
  return `${generatedHeader(source)}${canonicalContent}`;
}

async function readText(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function syncShared({ root = REPO_ROOT, check = false } = {}) {
  const repoRoot = path.resolve(root);
  const issues = [];
  const sources = new Map();

  for (const pair of SYNC_PAIRS) {
    if (sources.has(pair.source)) continue;
    const sourcePath = path.join(repoRoot, pair.source);
    const sourceContent = await readText(sourcePath);
    if (sourceContent === null) issues.push(`missing canonical source: ${pair.source}`);
    else sources.set(pair.source, sourceContent);
  }

  // Do not partially synchronize package copies when a canonical source is missing.
  if (issues.length) return { check, changed: [], unchanged: [], issues };

  const changed = [];
  const unchanged = [];
  for (const pair of SYNC_PAIRS) {
    const destinationPath = path.join(repoRoot, pair.destination);
    const expected = generatedCopy(pair.source, sources.get(pair.source));
    const actual = await readText(destinationPath);
    if (actual === expected) {
      unchanged.push(pair.destination);
      continue;
    }

    if (check) {
      issues.push(
        actual === null
          ? `missing generated copy: ${pair.destination}`
          : `stale generated copy: ${pair.destination}`,
      );
      continue;
    }

    await mkdir(path.dirname(destinationPath), { recursive: true });
    await writeFile(destinationPath, expected, "utf8");
    changed.push(pair.destination);
  }

  return { check, changed, unchanged, issues };
}

export async function main(
  argv = process.argv.slice(2),
  {
    root = REPO_ROOT,
    stdout = (...args) => console.log(...args),
    stderr = (...args) => console.error(...args),
  } = {},
) {
  const unknownArgs = argv.filter((argument) => argument !== "--check");
  if (unknownArgs.length) {
    stderr(`Usage: node scripts/sync-shared.mjs [--check]`);
    return 2;
  }

  const check = argv.includes("--check");
  try {
    const result = await syncShared({ root, check });
    for (const destination of result.changed) stdout(`synced ${destination}`);
    for (const issue of result.issues) stderr(issue);

    if (result.issues.length) return 1;
    if (check) stdout("Shared copies are synchronized.");
    else if (result.changed.length === 0) stdout("Shared copies are already synchronized.");
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`sync-shared failed: ${message}`);
    return 1;
  }
}

if (path.resolve(process.argv[1] ?? "") === SCRIPT_PATH) {
  main().then((exitCode) => {
    process.exitCode = exitCode;
  });
}
