import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import ts from "typescript";

import { accumulateAssistantMessages } from "./support/usage-accumulator.mjs";
import { loadRoleTestUtils } from "./support/provider-policy-contract-support.mjs";
import { copyExtensionSiblingRuntimeFiles } from "./support/transpile-extension.mjs";

const tempDirs = [];

test.after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function loadExtensionTestUtils(name) {
  const sourcePath = path.resolve(`extensions/${name}/index.ts`);
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dir = await mkdtemp(path.join(path.resolve("test"), `.tmp-usage-${name}-`));
  tempDirs.push(dir);
  const file = path.join(dir, "index.mjs");
  await writeFile(file, compiled, "utf8");
  await copyExtensionSiblingRuntimeFiles(sourcePath, dir);
  return (await import(pathToFileURL(file).href)).__test__;
}

function usageRecord(total, totalFromProvider) {
  return {
    input: 1,
    output: 2,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 3,
    cost: {
      input: total / 2,
      output: total / 2,
      cacheRead: 0,
      cacheWrite: 0,
      total,
      ...(totalFromProvider === undefined ? {} : { totalFromProvider }),
    },
  };
}

const assistant = (usage) => ({ role: "assistant", usage });

const subprocessExtensions = [
  "code-reviewer",
  "developer",
  "diff-summarizer",
  "librarian",
  "repo-scout",
  "test-runner",
  "triage-comments",
  "web-scout",
];

for (const name of subprocessExtensions) {
  test(`${name} propagates provider-billed cost only when every record is billed`, async () => {
    const { createEmptyUsage, addSessionEventUsage } = await loadExtensionTestUtils(name);
    const run = (records) =>
      accumulateAssistantMessages(createEmptyUsage, addSessionEventUsage, records.map(assistant));

    const allBilled = run([usageRecord(1, true), usageRecord(2, true)]);
    assert.equal(allBilled.cost.totalFromProvider, true);
    assert.equal(allBilled.cost.total, 3);

    for (const records of [
      [usageRecord(1, true), usageRecord(2, false)],
      [usageRecord(1, false), usageRecord(2, true)],
      [usageRecord(1, true), usageRecord(2)],
      [usageRecord(1)],
      [usageRecord(1, true), { ...usageRecord(2), cost: undefined }, usageRecord(4, true)],
    ]) {
      const mixed = run(records);
      assert.equal("totalFromProvider" in mixed.cost, false);
    }
    const mixedTotal = run([usageRecord(1, true), usageRecord(2, false), usageRecord(4, true)]);
    assert.equal(mixedTotal.cost.total, 7);
    assert.equal(mixedTotal.totalTokens, 9);

    const empty = run([]);
    assert.equal("totalFromProvider" in empty.cost, false);
    assert.equal(empty.cost.total, 0);
  });
}

for (const role of ["oracle", "contrarian"]) {
  test(`${role} propagates provider-billed cost through usage stats`, async () => {
    const { createEmptyUsage, addUsageStats, mergeUsageStats, usageStatsToToolUsage } =
      await loadRoleTestUtils(role);
    const run = (records) => {
      const stats = createEmptyUsage();
      for (const record of records) addUsageStats(stats, record);
      return stats;
    };
    const emit = (stats) => usageStatsToToolUsage(stats).cost;

    const billed = emit(run([usageRecord(1, true), usageRecord(2, true)]));
    assert.equal(billed.totalFromProvider, true);
    assert.equal(billed.total, 3);

    const mixed = emit(run([usageRecord(1, true), usageRecord(2, false), usageRecord(4, true)]));
    assert.equal("totalFromProvider" in mixed, false);
    assert.equal(mixed.total, 7);
    assert.equal("totalFromProvider" in emit(run([usageRecord(1)])), false);

    const empty = emit(run([]));
    assert.equal("totalFromProvider" in empty, false);
    assert.equal(empty.total, 0);

    // Merging attempts: empty attempts do not poison the flag; unbilled ones clear it.
    const merged = createEmptyUsage();
    mergeUsageStats(merged, run([]));
    mergeUsageStats(merged, run([usageRecord(1, true)]));
    mergeUsageStats(merged, run([usageRecord(2, true)]));
    assert.equal(emit(merged).totalFromProvider, true);
    assert.equal(emit(merged).total, 3);
    mergeUsageStats(merged, run([usageRecord(4, false)]));
    assert.equal("totalFromProvider" in emit(merged), false);
    assert.equal(emit(merged).total, 7);
  });
}

test("child totals derive missing amounts without adding optional subcategories twice", async () => {
  const { createEmptyUsage, addUsage } = await import("../shared/child-usage/child-usage.ts");
  const total = createEmptyUsage();
  addUsage(total, {
    input: 2,
    output: 3,
    cacheRead: 4,
    cacheWrite: 1,
    cacheWrite1h: 1,
    reasoning: 2,
    cost: { input: 1, output: 2 },
  });
  addUsage(total, {
    input: 1,
    totalTokens: 0,
    cost: { total: 0, input: 2, totalFromProvider: true },
  });
  assert.equal(total.totalTokens, 10);
  assert.equal(total.cost.total, 3);
  assert.equal(total.cost.totalFromProvider, undefined);
});

test("assistant completions, compactions and warm requests contribute SDK tool spend", async () => {
  const { createEmptyUsage, addSessionEventUsage } =
    await import("../shared/child-usage/child-usage.ts");
  const total = createEmptyUsage(),
    usage = usageRecord(1, true);
  for (const event of [
    { type: "message_end", message: { role: "assistant", usage } },
    { type: "message_end", message: { role: "toolResult", usage } },
    { type: "message_update", message: { role: "assistant", usage } },
    { type: "entry_appended", entry: { type: "usage", kind: "cache_warm", usage } },
    { type: "compaction_end", result: { usage } },
  ])
    addSessionEventUsage(total, event);
  assert.equal(total.cost.total, 3);
  assert.equal(total.totalTokens, 9);
});

test("CLI and audit preserve components, explicit zeros and billing provenance", async () => {
  const cli = await import("../shared/child-usage/cli-usage.ts");
  const { createUsageRecorder } = await loadExtensionTestUtils("agent-workflow-audit");
  const partial = {
    input: 12,
    output: 4,
    cacheRead: 2,
    cost: { input: 0.12, output: 0.08, totalFromProvider: true },
  };
  const zero = { input: 1, totalTokens: 0, cost: { input: 1, total: 0, totalFromProvider: true } };
  for (const [usage, tokens, cost, billed] of [
    [partial, 18, 0.2, undefined],
    [{ cost: { input: 0.25 } }, 0, 0.25, undefined],
    [zero, 0, 0, true],
  ]) {
    const stats = cli.createEmptyUsage();
    cli.addUsageStats(stats, usage);
    const recorder = createUsageRecorder();
    recorder.handleEvent({
      type: "message_end",
      message: { role: "assistant", provider: "p", model: "m", usage },
    });
    const records = [];
    recorder.flush({ appendUsage: (r) => records.push(r.usage) });
    assert.equal(records.length, 1);
    for (const u of [cli.usageStatsToToolUsage(stats), ...records]) {
      assert.equal(u.totalTokens, tokens);
      assert.equal(u.cost.total, cost);
      assert.equal(u.cost.totalFromProvider, billed);
    }
  }
});

test("the last assistant context may be zero, even across attempts", async () => {
  const cli = await import("../shared/child-usage/cli-usage.ts");
  const stats = cli.createEmptyUsage();
  const opts = { countTurn: true, updateContextTokens: true };
  cli.addUsageStats(stats, { totalTokens: 120 }, opts);
  cli.addUsageStats(stats, { totalTokens: 8 });
  const next = cli.createEmptyUsage();
  cli.mergeUsageStats(stats, next);
  assert.equal(stats.contextTokens, 120);
  cli.addUsageStats(next, { totalTokens: 0 }, opts);
  cli.mergeUsageStats(stats, next);
  assert.equal(stats.contextTokens, 0);
  cli.addUsageStats(stats, { totalTokens: 30 }, opts);
  cli.addUsageStats(stats, { totalTokens: 0 }, opts);
  assert.equal(stats.contextTokens, 0);
});

test("image output is a subset of output and survives CLI fallback", async () => {
  const sdk = await import("../shared/child-usage/child-usage.ts");
  const cli = await import("../shared/child-usage/cli-usage.ts");
  const usage = { ...sdk.createEmptyUsage(), output: 100, imageOutput: 85, totalTokens: 100 };
  const sdkTotal = sdk.createEmptyUsage(),
    stats = cli.createEmptyUsage();
  for (let i = 0; i < 2; i++) {
    sdk.addUsage(sdkTotal, usage);
    const attempt = cli.createEmptyUsage();
    cli.addUsageStats(attempt, usage);
    cli.mergeUsageStats(stats, attempt);
  }
  assert.equal(sdkTotal.imageOutput, 170);
  assert.equal(sdkTotal.totalTokens, 200);
  assert.deepEqual(cli.usageStatsToToolUsage(stats), sdkTotal);
});
