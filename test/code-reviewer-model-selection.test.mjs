import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import ts from "typescript";

import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";

import { createExtensionHarness } from "./extension-test-helpers.mjs";
import { copyExtensionSiblingRuntimeFiles } from "./support/transpile-extension.mjs";
import {
  createModelSelectionContext,
  loadRoleTestUtils,
  repoRoot,
} from "./support/provider-policy-contract-support.mjs";

async function loadCodeReviewerTestUtils() {
  return loadRoleTestUtils("code-reviewer");
}

async function loadCodeReviewerExtensionWithMockPi(t) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "code-reviewer-selection-"));
  t.after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  const sourcePath = path.join(repoRoot, "extensions/code-reviewer/index.ts");
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const packageDir = path.join(tempDir, "node_modules", "@earendil-works", "pi-coding-agent");
  await mkdir(packageDir, { recursive: true });
  const typeboxDir = path.join(tempDir, "node_modules", "typebox");
  await mkdir(typeboxDir, { recursive: true });
  await writeFile(
    path.join(packageDir, "package.json"),
    JSON.stringify({
      name: "@earendil-works/pi-coding-agent",
      type: "module",
      exports: "./index.js",
    }),
    "utf8",
  );
  await writeFile(
    path.join(typeboxDir, "package.json"),
    JSON.stringify({ name: "typebox", type: "module", exports: "./index.js" }),
    "utf8",
  );
  await writeFile(
    path.join(typeboxDir, "index.js"),
    `
export const Type = {
  Object(value) {
    return value;
  },
  Optional(value) {
    return value;
  },
  String(value) {
    return value;
  },
};
`,
    "utf8",
  );
  await writeFile(
    path.join(packageDir, "index.js"),
    `
export class DefaultResourceLoader {
  constructor(options) {
    this.options = options;
  }
  async reload() {}
}

export const SessionManager = {
  inMemory(cwd) {
    return { cwd };
  },
};

export const SettingsManager = {
  inMemory(settings) {
    return { settings };
  },
};

export function getAgentDir() {
  return '/tmp/mock-agent-dir';
}

const calls = globalThis.__codeReviewerCreateAgentSessionCalls ?? (globalThis.__codeReviewerCreateAgentSessionCalls = []);
const behaviors = globalThis.__codeReviewerCreateAgentSessionBehaviors ?? (globalThis.__codeReviewerCreateAgentSessionBehaviors = []);

export async function createAgentSession(args) {
  calls.push(args);
  const behavior = behaviors.shift();
  if (behavior?.type === 'throw') {
    throw new Error(behavior.message);
  }
  return {
    session: {
      state: {
        messages: [
          {
            role: 'assistant',
            content: [{ type: 'text', text: behavior?.text ?? 'review ok' }],
          },
        ],
      },
      subscribe() {
        return () => {};
      },
      async prompt() {},
      async abort() {},
      dispose() {},
    },
  };
}

export function __getCreateAgentSessionCalls() {
  return calls;
}

export function __setCreateAgentSessionBehaviors(nextBehaviors) {
  calls.length = 0;
  behaviors.length = 0;
  behaviors.push(...nextBehaviors);
}
`,
    "utf8",
  );

  const compiledPath = path.join(tempDir, "code-reviewer.mjs");
  await writeFile(compiledPath, compiled, "utf8");
  await copyExtensionSiblingRuntimeFiles(sourcePath, path.dirname(compiledPath));
  const extensionModule = await import(`${pathToFileURL(compiledPath).href}?t=${Date.now()}`);
  const piModule = await import(
    `${pathToFileURL(path.join(packageDir, "index.js")).href}?t=${Date.now()}`
  );
  return {
    extension: extensionModule.default,
    getCreateAgentSessionCalls: piModule.__getCreateAgentSessionCalls,
    setCreateAgentSessionBehaviors: piModule.__setCreateAgentSessionBehaviors,
  };
}

const WEAKER_SIBLING_CASES = [
  ["vercel-ai-gateway", "openai/gpt-6.1-terra", "openai/gpt-6.1-terra-fast"],
  ["openrouter", "openai/gpt-6.1-terra-pro", "openai/gpt-6.1-terra-pro:batch"],
  ["openrouter", "openai/gpt-6.1-terra", "openai/gpt-6.1-terra:batch"],
  ["vercel-ai-gateway", "google/gemini-3.5-flash", "google/gemini-3.5-flash-lite"],
];

test("code_reviewer anchored preferences keep stronger ids ahead of weaker siblings", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  for (const [provider, strongId, weakId] of WEAKER_SIBLING_CASES) {
    const models = getBuiltinModels(provider);
    const strong = models.find((model) => model.id === strongId);
    const weak = models.find((model) => model.id === weakId);
    assert.ok(strong && weak, `expected ${provider} siblings in the pinned catalog`);
    for (const available of [[weak, strong], [weak]]) {
      const result = await selectCodeReviewerModel(
        createModelSelectionContext({ model: weak, available }),
      );
      assert.equal(result.ok, true);
      assert.equal(
        `${result.selection.provider}/${result.selection.id}`,
        `${provider}/${available.length === 2 ? strongId : weakId}`,
        `${provider} did not select the preferred available sibling`,
      );
    }
  }
});

test("code_reviewer selects the refreshed frontier model on providers it newly covers", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  for (const [provider, expectedId] of [
    ["deepseek", "deepseek-v4-pro"],
    ["google", "gemini-4-argon"],
    ["kimi-coding", "k3.1-pro"],
  ]) {
    const models = getBuiltinModels(provider);
    const expected = models.find((model) => model.id === expectedId);
    assert.ok(expected, `expected ${provider}/${expectedId} in the pinned catalog`);
    for (const available of [models, [...models].reverse()]) {
      const result = await selectCodeReviewerModel(
        createModelSelectionContext({ model: available[0], available }),
      );
      assert.equal(result.ok, true);
      assert.equal(
        `${result.selection.provider}/${result.selection.id}`,
        `${provider}/${expectedId}`,
      );
    }
  }
});

test("code_reviewer suffix preferences match only the model id", async () => {
  const { orderModels } = await import("../extensions/code-reviewer/model-ranking.ts");
  function matchesPreferencePattern(model, pattern) {
    const policy = { providers: { custom: [pattern] }, versionSeparators: "dots" };
    return orderModels([model], policy, "Custom").preferred === model;
  }
  const suffix = { idSuffix: "gpt-6-astra" };
  assert.equal(matchesPreferencePattern({ id: "gpt-6-astra", name: "gpt-6 astra" }, suffix), true);
  assert.equal(matchesPreferencePattern({ id: "gpt-6-astra" }, suffix), true);
  assert.equal(matchesPreferencePattern({ id: "OpenAI/GPT-6-ASTRA" }, suffix), true);
  assert.equal(
    matchesPreferencePattern({ id: "gpt-6-astra:batch", name: "gpt-6-astra" }, suffix),
    false,
  );
  assert.equal(matchesPreferencePattern({ id: "gpt-6-astra-fast" }, suffix), false);
  assert.equal(matchesPreferencePattern({ id: "gpt-6-astra-fast" }, "gpt-6-astra"), true);
  assert.equal(matchesPreferencePattern({ id: "other", name: "GPT-6-ASTRA" }, "gpt-6-astra"), true);
});

test("code_reviewer auto-selection prefers an opposite provider and model family when available", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const result = await selectCodeReviewerModel(
    createModelSelectionContext({
      model: { provider: "openai", id: "gpt-5.5", reasoning: true },
      available: [
        { provider: "openai", id: "gpt-5.5-pro", reasoning: true },
        { provider: "anthropic", id: "claude-sonnet-4.6", reasoning: true },
        { provider: "anthropic", id: "claude-opus-4.8", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(`${result.selection.provider}/${result.selection.id}`, "anthropic/claude-opus-4.8");
  assert.deepEqual(
    result.ordered.map((model) => `${model.provider}/${model.id}`),
    ["anthropic/claude-opus-4.8", "anthropic/claude-sonnet-4.6", "openai/gpt-5.5-pro"],
  );
});

test("code_reviewer keeps the first ranked fallback for each model identity", async (t) => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const current = { provider: "openai", id: "gpt-5.5" };
  const preferred = { provider: "CUSTOM", id: "A", reasoning: true };
  const opposite = { provider: "anthropic", id: "claude-opus-4.8", reasoning: true };
  const cases = [
    ...["::", "/"].map((delimiter) => {
      const left = { provider: `a${delimiter}b`, id: "c" };
      const right = { provider: "a", id: `b${delimiter}c` };
      return {
        name: `keeps distinct pairs containing ${delimiter}`,
        available: [left, right],
        expected: [left, right],
      };
    }),
    {
      name: "keeps the higher-ranked case variant even when listed last",
      available: [{ provider: "custom", id: "a" }, preferred],
      expected: [preferred],
    },
    {
      name: "skips repeats across groups without changing fallback order",
      available: [current, preferred, opposite],
      expected: [opposite, preferred, current],
    },
  ];

  for (const { name, available, expected } of cases) {
    await t.test(name, async () => {
      const result = await selectCodeReviewerModel(
        createModelSelectionContext({ model: current, available }),
      );
      assert.equal(result.ok, true);
      assert.equal(result.selection, expected[0]);
      assert.deepEqual(result.ordered, expected);
    });
  }
});

test("code_reviewer Bedrock selection keeps Sonnet 5 ahead of GPT-6.1 Sol", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const result = await selectCodeReviewerModel(
    createModelSelectionContext({
      model: { provider: "amazon-bedrock", id: "bedrock-current", reasoning: true },
      available: [
        { provider: "amazon-bedrock", id: "global.openai.gpt-6.1-sol", reasoning: true },
        { provider: "amazon-bedrock", id: "claude-sonnet-5", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(
    `${result.selection.provider}/${result.selection.id}`,
    "amazon-bedrock/claude-sonnet-5",
  );
  assert.deepEqual(
    result.ordered.map((model) => `${model.provider}/${model.id}`),
    ["amazon-bedrock/claude-sonnet-5", "amazon-bedrock/global.openai.gpt-6.1-sol"],
  );
});

test("code_reviewer auto-selection falls back to the current provider when no opposite provider or family exists", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const result = await selectCodeReviewerModel(
    createModelSelectionContext({
      model: { provider: "custom", id: "solver-1", reasoning: true },
      available: [
        { provider: "custom", id: "solver-1", reasoning: true },
        { provider: "custom", id: "solver-2", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(`${result.selection.provider}/${result.selection.id}`, "custom/solver-2");
});

test("code_reviewer auto-selection prefers gpt-5.6-sol first within openai fallback paths", async () => {
  const { selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const result = await selectCodeReviewerModel(
    createModelSelectionContext({
      model: { provider: "anthropic", id: "claude-opus-4.8", reasoning: true },
      available: [
        { provider: "openai", id: "gpt-5.5-pro", reasoning: true },
        { provider: "openai", id: "gpt-5.6-sol", reasoning: true },
        { provider: "openai", id: "gpt-5.5", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(`${result.selection.provider}/${result.selection.id}`, "openai/gpt-5.6-sol");
  assert.deepEqual(
    result.ordered.map((model) => `${model.provider}/${model.id}`),
    ["openai/gpt-5.6-sol", "openai/gpt-5.5-pro", "openai/gpt-5.5"],
  );
});

test("code_reviewer same-provider openai-codex fallback keeps the gpt-5.6 sol/terra/luna ordering with high thinking", async () => {
  const { resolveThinkingLevel, selectCodeReviewerModel } = await loadCodeReviewerTestUtils();
  const result = await selectCodeReviewerModel(
    createModelSelectionContext({
      model: { provider: "openai-codex", id: "gpt-5.4", reasoning: true },
      available: [
        { provider: "openai-codex", id: "gpt-5.6-luna", reasoning: true },
        { provider: "openai-codex", id: "gpt-5.6-terra", reasoning: true },
        { provider: "openai-codex", id: "gpt-5.4", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(`${result.selection.provider}/${result.selection.id}`, "openai-codex/gpt-5.6-terra");
  assert.deepEqual(
    result.ordered.map((model) => `${model.provider}/${model.id}`),
    ["openai-codex/gpt-5.6-terra", "openai-codex/gpt-5.6-luna", "openai-codex/gpt-5.4"],
  );
  assert.deepEqual(resolveThinkingLevel(result.selection, undefined), {
    requested: "high",
    effective: "high",
    clamped: false,
    note: "defaulted to high",
  });
});

test("code_reviewer auto-selection works without ctx.model, clamps active thinking, and reports the final model details", async (t) => {
  const { extension, getCreateAgentSessionCalls, setCreateAgentSessionBehaviors } =
    await loadCodeReviewerExtensionWithMockPi(t);
  setCreateAgentSessionBehaviors([]);
  const harness = createExtensionHarness();
  harness.pi.getThinkingLevel = () => "xhigh";
  extension(harness.pi);
  const tool = harness.tools.get("code_reviewer");
  assert.ok(tool, "expected code_reviewer tool to be registered");

  const ctx = {
    cwd: repoRoot,
    model: undefined,
    modelRegistry: {
      async getAvailable() {
        return [
          { provider: "custom", id: "solver-1", reasoning: false },
          {
            provider: "custom",
            id: "solver-2",
            reasoning: true,
            thinkingLevelMap: { high: true, xhigh: null },
          },
        ];
      },
    },
  };

  const result = await tool.execute(
    "call-1",
    { task: "Review this change for correctness." },
    undefined,
    undefined,
    ctx,
  );
  assert.match(result.content[0].text, /review ok/);
  assert.match(
    result.content[0].text,
    /Run details: model custom\/solver-2; thinking high \(requested xhigh; clamped to high\)/,
  );
  assert.equal(result.details.modelRef, "custom/solver-2");
  assert.equal(result.details.requestedThinkingLevel, "xhigh");
  assert.equal(result.details.effectiveThinkingLevel, "high");
  assert.equal(result.details.thinkingLevelClamped, true);
  assert.equal(result.details.thinkingLevelNote, "requested xhigh; clamped to high");

  const createCalls = getCreateAgentSessionCalls();
  assert.equal(createCalls.length, 1);
  assert.equal(`${createCalls[0].model.provider}/${createCalls[0].model.id}`, "custom/solver-2");
  assert.equal(createCalls[0].thinkingLevel, "high");
});

test("code_reviewer retries Sol before Terra after an unavailable Astra in either provider tier", async (t) => {
  const { extension, getCreateAgentSessionCalls, setCreateAgentSessionBehaviors } =
    await loadCodeReviewerExtensionWithMockPi(t);
  const harness = createExtensionHarness();
  harness.pi.getThinkingLevel = () => "high";
  extension(harness.pi);
  const catalog = getBuiltinModels("openai");
  const available = ["gpt-6.1-terra", "gpt-6-sol", "gpt-6.3-astra"].map((id) =>
    catalog.find((model) => model.id === id),
  );
  for (const model of [available[0], { provider: "anthropic", id: "claude-opus-5" }]) {
    setCreateAgentSessionBehaviors([
      { type: "throw", message: "404 model not found" },
      { type: "return", text: "review ok" },
    ]);
    const result = await harness.tools
      .get("code_reviewer")
      .execute("retry", { task: "Review this change." }, undefined, undefined, {
        cwd: repoRoot,
        ...createModelSelectionContext({ model, available }),
      });
    assert.deepEqual(
      getCreateAgentSessionCalls().map((call) => call.model.id),
      ["gpt-6.3-astra", "gpt-6-sol"],
    );
    assert.equal(result.details.modelRef, "openai/gpt-6-sol");
  }
});

test("code_reviewer falls back to lower-priority selected models when preferred contrarian candidates are unavailable and reports the successful fallback model", async (t) => {
  const { extension, getCreateAgentSessionCalls, setCreateAgentSessionBehaviors } =
    await loadCodeReviewerExtensionWithMockPi(t);
  setCreateAgentSessionBehaviors([
    { type: "throw", message: "404 model_not_found_error: model does not exist" },
    { type: "return", text: "review ok after fallback" },
  ]);
  const harness = createExtensionHarness();
  harness.pi.getThinkingLevel = () => "high";
  extension(harness.pi);
  const tool = harness.tools.get("code_reviewer");
  assert.ok(tool, "expected code_reviewer tool to be registered");

  const ctx = {
    cwd: repoRoot,
    model: { provider: "openai", id: "gpt-5.5", reasoning: true },
    modelRegistry: {
      async getAvailable() {
        return [
          { provider: "openai", id: "gpt-5.5-pro", reasoning: true },
          { provider: "openai", id: "gpt-5.5-mini", reasoning: false },
          { provider: "anthropic", id: "claude-opus-4.8", reasoning: true },
        ];
      },
    },
  };

  const result = await tool.execute(
    "call-2",
    { task: "Review this change for correctness." },
    undefined,
    undefined,
    ctx,
  );
  assert.match(result.content[0].text, /review ok after fallback/);
  assert.match(
    result.content[0].text,
    /Run details: model openai\/gpt-5\.5-pro; thinking high \(requested high\)/,
  );
  assert.doesNotMatch(result.content[0].text, /Run details: model anthropic\/claude-opus-4\.8/);
  assert.equal(result.details.modelRef, "openai/gpt-5.5-pro");
  assert.equal(result.details.effectiveThinkingLevel, "high");
  assert.equal(result.details.thinkingLevelNote, "requested high");

  const createCalls = getCreateAgentSessionCalls();
  assert.equal(createCalls.length, 2);
  assert.deepEqual(
    createCalls.map((call) => `${call.model.provider}/${call.model.id}`),
    ["anthropic/claude-opus-4.8", "openai/gpt-5.5-pro"],
  );
  const subagentMcpTools = [
    "mcp__*",
    "tool_search",
    "list_mcp_resources",
    "list_mcp_resource_templates",
    "read_mcp_resource",
  ];
  assert.deepEqual(
    createCalls.map((call) => call.tools),
    [
      ["read", "grep", "find", "ls", "bash", ...subagentMcpTools],
      ["read", "grep", "find", "ls", "bash", ...subagentMcpTools],
    ],
  );
  assert.deepEqual(
    createCalls.map((call) => call.thinkingLevel),
    ["high", "high"],
  );
});

test("version separators preserve the role-specific fallback order", async () => {
  const { orderModels } = await import("../shared/model-selection/model-ranking.ts");
  const first = (id, versionSeparators) =>
    orderModels(
      [id, "model-5.8"].map((id) => ({ id, provider: "custom" })),
      { providers: {}, versionSeparators },
    ).orderedModels[0].id;
  for (const id of ["model-5-6", "model-5_6"]) {
    assert.equal(first(id, "dots"), id);
    assert.equal(first(id, "dots-dashes-underscores"), "model-5.8");
  }
  for (const policy of ["dots", "dots-dashes-underscores"]) {
    assert.equal(first("model-5.6", policy), "model-5.8");
    assert.equal(first("model-2026-01-03", policy), "model-5.8");
  }
});
