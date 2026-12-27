import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";

const source = "shared/read-only-bash/read-only-bash.ts";
const labelOverrides = {
  "code-reviewer": "Code Reviewer bash",
  "triage-comments": "Triage bash",
};
const ROLES = sharedConsumers(source).map(({ name, destination }) => ({
  name,
  modulePath: path.join(path.dirname(destination), "index.ts"),
  roleLabel:
    labelOverrides[name] ?? `${name[0].toUpperCase()}${name.slice(1).replaceAll("-", " ")} bash`,
}));

// Historical drift cases: triage allowed `git remote show` while code-reviewer
// blocked it before #178, and later copies missed grouped `gh` browser flags.
const CORPUS = [
  "git status --short",
  "git branch --show-current",
  "git branch --contains abc123def",
  "git remote",
  "git remote -v",
  "git remote get-url origin",
  "git remote show origin",
  "git remote show -n origin",
  "git checkout main",
  "git blame --contents=.git/config src/index.ts",
  "git diff --ext-diff",
  "gh pr view 18",
  "gh pr view 123 --web",
  "gh repo view -w",
  "gh pr view 123 -cw",
  "gh pr view 123 -cw=true",
  "gh repo view -wb",
  "gh api repos/acme/widgets/pulls/18",
  "gh api repos/o/r --cache 1h",
  "gh api graphql",
  "pwd -P",
  "pwd src",
  "git -C .. status",
  "git diff | cat",
  "echo hi",
  "git status && rm -rf .",
];

async function loadGuard(modulePath) {
  const moduleUrl = pathToFileURL(path.join(repoRoot, modulePath)).href;
  const extensionModule = await import(moduleUrl);
  return extensionModule.__test__;
}

function decision(reason) {
  return reason === undefined ? "allow" : "block";
}

test("read-only bash guards share one allow/block policy across copied consumers", async () => {
  const loaded = [];
  for (const role of ROLES) {
    loaded.push({ ...role, utils: await loadGuard(role.modulePath) });
  }

  for (const command of CORPUS) {
    const decisions = loaded.map((role) => ({
      name: role.name,
      decision: decision(role.utils.getBlockedBashReason(command)),
      reason: role.utils.getBlockedBashReason(command),
    }));
    const unique = new Set(decisions.map((entry) => entry.decision));
    assert.equal(
      unique.size,
      1,
      `${command} drifted across read-only bash guards: ${JSON.stringify(decisions)}`,
    );
  }
});

test("read-only bash guards keep role-specific block messages", async () => {
  for (const role of ROLES) {
    const { getBlockedBashReason } = await loadGuard(role.modulePath);
    assert.match(getBlockedBashReason("git remote show origin") ?? "", new RegExp(role.roleLabel));
    assert.match(getBlockedBashReason("gh pr view 123 -cw") ?? "", /gh --web/);
  }
});

test("gh guards distinguish literal search terms from commands and blocked options", async () => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);
  for (const { modulePath, roleLabel } of ROLES) {
    for (const guard of [canonical.createReadOnlyBash(roleLabel), await loadGuard(modulePath)]) {
      const { getBlockedBashReason } = guard;
      for (const command of [
        'gh search issues "gh pr merge"',
        "gh search code 'gh auth token'",
        'gh -R acme/widgets issue list --search "gh workflow run"',
      ]) {
        assert.equal(getBlockedBashReason(command), undefined, `${roleLabel}: ${command}`);
      }

      for (const command of [
        "gh pr merge 1",
        "gh -R acme/widgets pr merge 1",
        "gh workflow run ci",
      ]) {
        assert.equal(getBlockedBashReason(command), `${roleLabel} blocks mutating gh commands.`);
      }
      assert.equal(
        getBlockedBashReason("gh auth token"),
        `${roleLabel} blocks gh auth commands and token inspection.`,
      );
      assert.match(getBlockedBashReason('gh search issues "gh pr merge" --web'), /gh --web/);
      assert.match(getBlockedBashReason("gh api repos/o/r -X POST"), /mutating methods/);
      assert.match(getBlockedBashReason("gh unknown"), /only known read-only gh commands/);
      assert.match(getBlockedBashReason('gh search issues "gh auth token" && pwd'), /allows one/);
    }
  }
});

test("canonical read-only bash module matches each consumer on the shared corpus", async () => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);

  for (const role of ROLES) {
    const consumer = await loadGuard(role.modulePath);
    const generated = canonical.createReadOnlyBash(role.roleLabel);
    for (const command of CORPUS) {
      assert.equal(
        consumer.getBlockedBashReason(command),
        generated.getBlockedBashReason(command),
        `${role.name} drifted from the canonical guard for: ${command}`,
      );
    }
  }
});
