import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { execFileSync } from "./support/fixture-process.mjs";
import { SYNC_PAIRS } from "../scripts/sync-shared.mjs";
import { changedPaths, selectTests } from "../scripts/test-affected.mjs";
import { getWorkspacePackageDefs, readJson } from "./workspace-package-helpers.mjs";

function focused(...paths) {
  const { selected, full } = selectTests(paths);
  assert.ok(selected, `Unexpected full validation for ${full}`);
  return [...selected.keys()].sort();
}

test("single-extension edits select their suites and deduplicate explicit test changes", () => {
  const notify = ["test/notify-extension.test.mjs", "test/notify-text.test.mjs"];
  assert.deepEqual(focused("extensions/notify/notification-text.ts", notify[1]), notify);
  assert.deepEqual(focused(notify[1]), [notify[1]]);
  assert.deepEqual(focused(), []);
});

test("shared edits cover every registered consumer and the cross-extension checks", () => {
  const source = "shared/notification-eligibility/notification-eligibility.ts";
  const expected = [
    "test/brrr-extension.test.mjs",
    "test/notify-extension.test.mjs",
    "test/notify-text.test.mjs",
  ];
  assert.deepEqual(focused(source), expected);
  assert.deepEqual(focused(source, "extensions/notify/notification-eligibility.ts"), expected);

  const guards = focused("shared/checkout-path-guard/checkout-path-guard.ts");
  for (const suite of [
    "checkout-path-guard-parity",
    "tool-path-guards",
    "code-reviewer-runtime",
    "repo-scout-runtime",
  ]) {
    assert.ok(guards.includes("test/" + suite + ".test.mjs"), suite);
  }
  assert.ok(focused("extensions/inline-bash/index.ts").includes("test/shell-safety.test.mjs"));
  assert.ok(
    focused("extensions/annotate-git-diff/web/app.js").includes(
      "test/annotate-command-orchestration.test.mjs",
    ),
  );
});

test("every executable workspace has focused coverage and every shared selection includes its destinations", () => {
  for (const { manifestPath } of getWorkspacePackageDefs()) {
    const { pi } = readJson(manifestPath);
    for (const entry of pi.extensions ?? []) {
      const file = path.posix.join(path.posix.dirname(manifestPath), entry);
      assert.ok(focused(file).length, file);
    }
  }
  for (const [source, pairs] of Map.groupBy(SYNC_PAIRS, (pair) => pair.source)) {
    assert.deepEqual(focused(source), focused(...pairs.map((pair) => pair.destination)), source);
  }
});

test("unknown paths and deleted tests override a narrow selection with the full gate", () => {
  for (const file of [
    "package-lock.json",
    "scripts/sync-shared.mjs",
    "test/support/environment.mjs",
    "test/deleted.test.mjs",
    "extensions/notify/package.json",
    "extensions/test/index.ts",
    "shared/unregistered/helper.ts",
  ]) {
    assert.deepEqual(selectTests(["test/notify-text.test.mjs", file]), { full: file });
  }
});

test("Git selection includes staged, unstaged, untracked, renamed and optional committed paths", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "affected-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const write = (file, text) => writeFileSync(path.join(root, file), text);
  const commit = () =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "test",
      "--no-gpg-sign",
    );
  git("init", "-q");
  write("old path.ts", "original");
  write("tracked.ts", "original");
  write(".gitignore", "ignored.ts\n");
  git("add", ".");
  commit();
  write("committed.ts", "committed");
  git("add", ".");
  commit();
  assert.deepEqual(changedPaths(root), []);
  git("mv", "old path.ts", "new path.ts");
  write("tracked.ts", "unstaged");
  write("ignored.ts", "ignored");
  write("new file.ts", "untracked");
  const expected = ["new file.ts", "new path.ts", "old path.ts", "tracked.ts"];
  assert.deepEqual(changedPaths(root), expected);
  assert.deepEqual(changedPaths(root, "HEAD~1"), ["committed.ts", ...expected]);
});
