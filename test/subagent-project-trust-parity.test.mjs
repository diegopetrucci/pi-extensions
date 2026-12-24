import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { assertSharedHelperImports } from "./support/shared-helper-imports.mjs";

const source = "shared/subagent-project-trust/subagent-project-trust.ts";
const consumers = sharedConsumers(source);

async function loadTrust(relativePath) {
  const module = await import(pathToFileURL(path.join(repoRoot, relativePath)).href);
  return module.resolveSubagentProjectTrusted;
}

async function withTrustFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-subagent-trust-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = path.join(root, "host");
  const other = path.join(root, "other");
  await mkdir(host);
  await mkdir(other);
  await symlink(host, path.join(root, "host-link"));
  return {
    host: await realpath(host),
    other: await realpath(other),
    hostLink: path.join(root, "host-link"),
  };
}

test("subagent project-trust copies share one fail-closed policy", async (t) => {
  const fixture = await withTrustFixture(t);
  const cases = [
    {
      name: "untrusted host",
      ctx: { cwd: fixture.host, isProjectTrusted: () => false },
      subagentCwd: fixture.host,
      expected: false,
    },
    {
      name: "trusted same cwd",
      ctx: { cwd: fixture.host, isProjectTrusted: () => true },
      subagentCwd: fixture.host,
      expected: true,
    },
    {
      name: "trusted different cwd",
      ctx: { cwd: fixture.host, isProjectTrusted: () => true },
      subagentCwd: fixture.other,
      expected: false,
    },
    {
      name: "older host without isProjectTrusted",
      ctx: { cwd: fixture.host },
      subagentCwd: fixture.host,
      expected: false,
    },
    {
      name: "trusted symlink cwd matches host realpath",
      ctx: { cwd: fixture.host, isProjectTrusted: () => true },
      subagentCwd: fixture.hostLink,
      expected: true,
    },
    {
      name: "missing subagent cwd fails closed",
      ctx: { cwd: fixture.host, isProjectTrusted: () => true },
      subagentCwd: path.join(fixture.host, "missing"),
      expected: false,
    },
  ];

  const canonical = await loadTrust(source);
  const modules = [{ name: "canonical", resolve: canonical }];
  for (const { name, destination } of consumers) {
    modules.push({ name, resolve: await loadTrust(destination) });
  }

  for (const entry of modules) {
    for (const testCase of cases) {
      assert.equal(
        entry.resolve(testCase.ctx, testCase.subagentCwd),
        testCase.expected,
        `${entry.name}: ${testCase.name}`,
      );
    }
  }
});

test("extension entry points import resolveSubagentProjectTrusted instead of redefining it", () => {
  assertSharedHelperImports(consumers, "resolveSubagentProjectTrusted");
});

test("lexical cwd comparison is rejected by the shared trust corpus", async (t) => {
  const fixture = await withTrustFixture(t);
  const drifted = (ctx, subagentCwd) =>
    Boolean(ctx.isProjectTrusted?.()) && subagentCwd === ctx.cwd;
  assert.equal(
    drifted({ cwd: fixture.host, isProjectTrusted: () => true }, fixture.hostLink),
    false,
  );
  const canonical = await loadTrust(source);
  assert.equal(
    canonical({ cwd: fixture.host, isProjectTrusted: () => true }, fixture.hostLink),
    true,
  );
});
