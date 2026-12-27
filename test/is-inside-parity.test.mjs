import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { assertSharedHelperImports } from "./support/shared-helper-imports.mjs";

const source = "shared/is-inside/is-inside.ts";
const consumers = sharedConsumers(source);
const volume = path.parse(repoRoot).root;

const CORPUS = [
  [volume, volume, true],
  [volume, repoRoot, true],
  [volume, path.join(volume, "nested", "file"), true],
  ["/repo", "/repo", true],
  ["/repo", "/repo/src/index.ts", true],
  ["/repo", "/repo/../outside", false],
  ["/tmp/foo", "/tmp/foobar", false],
  ["/tmp/foo", "/tmp/foo/bar", true],
  ["/tmp/foo", "/tmp/foo", true],
];

if (process.platform === "win32") {
  CORPUS.push(
    ["C:\\", "D:\\file", false],
    ["\\\\host\\share\\", "\\\\host\\share\\file", true],
    ["\\\\host\\share\\", "\\\\host\\other\\file", false],
  );
  test("drive and UNC roots are distinct from their subdirectories", async () => {
    const { isFilesystemRoot } = await import("../shared/is-inside/is-inside.ts");
    for (const root of ["C:\\", "\\\\host\\share", "\\\\?\\UNC\\host\\share"]) {
      assert.equal(isFilesystemRoot(path.resolve(root)), true);
      assert.equal(isFilesystemRoot(path.resolve(root, "dir")), false);
    }
  });
}

async function loadIsInside(relativePath) {
  const module = await import(pathToFileURL(path.join(repoRoot, relativePath)).href);
  return module.isInside;
}

test("isInside copies share one containment policy, including the path-prefix case", async () => {
  const canonical = await loadIsInside(source);
  for (const [parent, child, expected] of CORPUS) {
    assert.equal(canonical(parent, child), expected, `${parent} vs ${child}`);
  }

  for (const { name, destination } of consumers) {
    const isInside = await loadIsInside(destination);
    for (const [parent, child, expected] of CORPUS) {
      assert.equal(
        isInside(parent, child),
        canonical(parent, child),
        `${name} drifted for ${parent} vs ${child}`,
      );
      assert.equal(isInside(parent, child), expected, `${name} ${parent} vs ${child}`);
    }
  }
});

const CHECKOUT_PATH_GUARD_CONSUMERS = new Set([
  "agent-workflow-audit",
  "code-reviewer",
  "diff-summarizer",
  "repo-scout",
  "triage-comments",
  "web-scout",
]);

test("extension entry points import isInside instead of redefining it", () => {
  assertSharedHelperImports(
    consumers.filter(({ name }) => !CHECKOUT_PATH_GUARD_CONSUMERS.has(name)),
    "isInside",
  );
});

test("prefix-without-separator isInside is rejected by the shared corpus", async () => {
  const drifted = (parent, child) => {
    const parentResolved = path.resolve(parent);
    const childResolved = path.resolve(child);
    return childResolved === parentResolved || childResolved.startsWith(parentResolved);
  };
  assert.equal(drifted("/tmp/foo", "/tmp/foobar"), true);
  const canonical = await loadIsInside(source);
  assert.equal(canonical("/tmp/foo", "/tmp/foobar"), false);
});
