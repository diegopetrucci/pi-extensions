import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import {
  assertSharedHelperImports,
  inspectSharedHelper,
} from "./support/shared-helper-imports.mjs";

const source = "shared/checkout-path-guard/checkout-path-guard.ts";
const consumers = sharedConsumers(source);

async function loadModule(relativePath) {
  return import(pathToFileURL(path.join(repoRoot, relativePath)).href);
}

async function withGuardFixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-checkout-guard-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = path.join(root, "checkout");
  const outside = path.join(root, "outside");
  await mkdir(checkout);
  await mkdir(outside);
  await writeFile(path.join(checkout, "README.md"), "ok");
  await writeFile(path.join(outside, "secret.txt"), "no");
  await symlink(path.join(outside, "secret.txt"), path.join(checkout, "escape"));
  await mkdir(path.join(root, "checkout-extra"));
  return { checkout, outside };
}

test("checkout path-guard copies share one containment policy", async (t) => {
  const fixture = await withGuardFixture(t);
  const modules = [{ name: "canonical", module: await loadModule(source) }];
  for (const { name, destination } of consumers) {
    modules.push({ name, module: await loadModule(destination) });
  }

  for (const { name, module } of modules) {
    const volume = path.parse(fixture.checkout).root;
    for (const tool of ["read", "grep", "find", "ls"]) {
      assert.equal(
        await module.assertToolPathInsideCwd(volume, fixture.checkout, tool),
        undefined,
        name + ": " + tool + " under an explicit filesystem root",
      );
    }
    assert.equal(
      await module.assertToolPathInsideCwd(fixture.checkout, "README.md", "read"),
      undefined,
      `${name}: in-checkout read`,
    );
    assert.match(
      (await module.assertToolPathInsideCwd(fixture.checkout, "../outside/secret.txt", "read")) ??
        "",
      /limited to the local checkout/,
      `${name}: parent escape`,
    );
    assert.match(
      (await module.assertToolPathInsideCwd(fixture.checkout, "escape", "read")) ?? "",
      /limited to the local checkout/,
      `${name}: symlink escape`,
    );
    assert.equal(
      module.getUnsafePathPatternReason("../secret", "pattern"),
      "pattern must not traverse outside the local checkout.",
      `${name}: parent pattern`,
    );
    assert.equal(
      module.getUnsafePathPatternReason("/tmp/secret", "glob"),
      "glob must be relative to the local checkout.",
      `${name}: absolute pattern`,
    );
    assert.equal(module.getUnsafePathPatternReason("src/**/*.ts", "glob"), undefined);
  }
});

test("extension entry points import checkout path guards instead of redefining them", () => {
  assertSharedHelperImports(consumers, "assertToolPathInsideCwd");
  assertSharedHelperImports(
    consumers.filter(({ name }) => name !== "agent-workflow-audit"),
    "getUnsafePathPatternReason",
  );
});

test("generated checkout path guards import isInside from the sibling helper", () => {
  const offenders = [];
  for (const { destination } of consumers) {
    const text = readFileSync(path.join(repoRoot, destination), "utf8");
    const { imported, redefined } = inspectSharedHelper(text, "isInside", "./is-inside.ts");
    if (!imported) offenders.push(`${destination} does not import isInside from ./is-inside.ts`);
    if (redefined) offenders.push(`${destination} redefines isInside`);
  }
  assert.deepEqual(offenders, [], offenders.join("\n"));
});

test("a lexical-only checkout guard is rejected by the shared corpus", async (t) => {
  const fixture = await withGuardFixture(t);
  const drifted = async (cwd, rawPath, toolName) => {
    const resolved = path.resolve(cwd, typeof rawPath === "string" ? rawPath : ".");
    if (resolved === path.resolve(cwd) || resolved.startsWith(`${path.resolve(cwd)}${path.sep}`)) {
      return undefined;
    }
    return `${toolName} is limited to the local checkout: ${resolved}`;
  };
  assert.equal(await drifted(fixture.checkout, "escape", "read"), undefined);
  const canonical = await loadModule(source);
  assert.match(
    (await canonical.assertToolPathInsideCwd(fixture.checkout, "escape", "read")) ?? "",
    /limited to the local checkout/,
  );
});
