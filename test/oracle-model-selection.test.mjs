import assert from "node:assert/strict";
import test from "node:test";

import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";

import {
  createModelSelectionContext,
  loadRoleTestUtils,
} from "./support/provider-policy-contract-support.mjs";

async function loadOracleTestUtils() {
  return loadRoleTestUtils("oracle");
}

for (const provider of ["openai", "openai-codex", "github-copilot"]) {
  test(`Oracle selects Astra on ${provider} and falls back when unavailable`, async () => {
    const { selectOracleModel } = await loadOracleTestUtils();
    const older = { provider, id: "gpt-5.6-sol", reasoning: true };
    const astra = {
      provider,
      id: "gpt-6-astra",
      reasoning: true,
      thinkingLevelMap: { xhigh: "xhigh", max: "max" },
    };
    for (const available of [[older, astra], [older]]) {
      const result = await selectOracleModel(
        createModelSelectionContext({ model: older, available }),
      );
      assert.equal(result.ok, true);
      assert.equal(
        result.selection.modelRef,
        `${provider}/${available.length === 2 ? astra.id : older.id}`,
      );
    }
  });
}

test("Oracle preserves Copilot Claude precedence before Astra and Sol fallbacks", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const provider = "github-copilot";
  const sol = { provider, id: "gpt-5.6-sol", reasoning: true };
  const astra = { provider, id: "gpt-6-astra", reasoning: true };
  const claude = { provider, id: "claude-opus-5", reasoning: true };

  for (const [available, expected] of [
    [[sol, astra, claude], claude],
    [[sol, astra], astra],
  ]) {
    const result = await selectOracleModel(createModelSelectionContext({ model: sol, available }));
    assert.equal(result.ok, true);
    assert.equal(result.selection.modelRef, `${provider}/${expected.id}`);
  }
});

test("oracle auto-selection keeps the gpt-5.6 sol/terra/luna ordering before older openai-codex fallbacks", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const result = await selectOracleModel(
    createModelSelectionContext({
      model: { provider: "openai-codex", id: "gpt-5.4", reasoning: true },
      available: [
        {
          provider: "openai-codex",
          id: "gpt-5.6-luna",
          reasoning: true,
          thinkingLevelMap: { high: {}, xhigh: {} },
        },
        {
          provider: "openai-codex",
          id: "gpt-5.4",
          reasoning: true,
          thinkingLevelMap: { high: {}, xhigh: {} },
        },
        {
          provider: "openai-codex",
          id: "gpt-5.6-terra",
          reasoning: true,
          thinkingLevelMap: { high: {}, xhigh: {} },
        },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(result.selection.modelRef, "openai-codex/gpt-5.6-terra");
  assert.equal(result.selection.thinkingLevel, "xhigh");
  assert.deepEqual(
    result.ordered.map((candidate) => candidate.modelRef),
    ["openai-codex/gpt-5.6-terra", "openai-codex/gpt-5.6-luna", "openai-codex/gpt-5.4"],
  );
});

test("oracle auto-selection prefers Claude Sonnet 5 over Claude Sonnet 4 when Fable and Opus are unavailable", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const result = await selectOracleModel(
    createModelSelectionContext({
      model: { provider: "anthropic", id: "claude-3-7-sonnet", reasoning: true },
      available: [
        { provider: "anthropic", id: "claude-sonnet-4.6", reasoning: true },
        { provider: "anthropic", id: "claude-sonnet-5.0", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(result.selection.modelRef, "anthropic/claude-sonnet-5.0");
  assert.deepEqual(
    result.ordered.map((candidate) => candidate.modelRef),
    ["anthropic/claude-sonnet-5.0", "anthropic/claude-sonnet-4.6"],
  );
  assert.match(result.selection.selectionReason, /hardcoded preference list for anthropic/i);
});

test("oracle explains when the active provider has no eligible scoped candidates", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const model = { provider: "openai", id: "gpt-6-sol", reasoning: true };
  const alternative = { provider: "anthropic", id: "claude-opus-5", reasoning: true };
  const scoped = await selectOracleModel(
    createModelSelectionContext({
      model,
      available: [model, alternative],
      scopedModels: [{ model: alternative }],
    }),
  );
  assert.equal(scoped.selection.modelRef, "anthropic/claude-opus-5");
  assert.match(scoped.selection.selectionReason, /openai.*no eligible models.*scope/i);
  const inactive = await selectOracleModel(
    createModelSelectionContext({ available: [alternative] }),
  );
  assert.match(inactive.selection.selectionReason, /no current model\/provider was active/i);
});

test("oracle auto-selection stays on the current provider when it has no reasoning models", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const result = await selectOracleModel(
    createModelSelectionContext({
      model: { provider: "google", id: "gemini-2.5-flash-lite", reasoning: false },
      available: [
        { provider: "google", id: "project-random-lite", reasoning: false },
        { provider: "anthropic", id: "claude-opus-4.8", reasoning: true },
      ],
    }),
  );

  assert.equal(result.ok, true);

  assert.equal(result.selection.modelRef, "google/project-random-lite");
  assert.match(
    result.selection.selectionReason,
    /current provider has no reasoning models available, so the top-ranked model on that provider was used\./i,
  );
});

test("Oracle maps actual Pi 1.4.0 GPT-6 Sol to high while Astra and Opus 5.5 remain xhigh", async () => {
  const { resolveThinkingLevel } = await loadOracleTestUtils();
  const sol = getBuiltinModels("openai").find((model) => model.id === "gpt-6-sol");
  const astra = getBuiltinModels("openai").find((model) => model.id === "gpt-6-astra");
  const opus = getBuiltinModels("anthropic").find((model) => model.id === "claude-opus-5-5");
  assert.ok(sol && astra && opus, "expected Pi 1.4.0 frontier models in the pinned catalog");

  assert.equal(resolveThinkingLevel(sol, undefined).effective, "high");
  assert.equal(resolveThinkingLevel(astra, undefined).effective, "xhigh");
  assert.equal(resolveThinkingLevel(opus, undefined).effective, "xhigh");
});

test("Oracle maps published Pi 1.0 GPT-6.1 Sol to high without requesting unsupported off reasoning", async () => {
  const { resolveThinkingLevel } = await loadOracleTestUtils();
  for (const provider of ["openai", "azure", "openai-codex"]) {
    const sol = getBuiltinModels(provider).find((model) => model.id === "gpt-6.1-sol");
    assert.ok(sol, `expected Pi 1.0 GPT-6.1 Sol in the pinned ${provider} catalog`);
    assert.equal(sol.thinkingLevelMap?.off, null);
    if (provider === "openai-codex") assert.equal(sol.thinkingLevelMap?.minimal, "low");

    const automatic = resolveThinkingLevel(sol, undefined);
    assert.deepEqual(automatic, { requested: "high", effective: "high", clamped: false });
    assert.equal(
      resolveThinkingLevel(sol, "high").effective,
      "high",
      "explicit high must remain authoritative",
    );
    assert.equal(
      resolveThinkingLevel(sol, "off").effective,
      provider === "openai-codex" ? "minimal" : "low",
    );
  }
});

test("Oracle applies the GPT Sol high-thinking exception to base batch aliases", async () => {
  const { resolveThinkingLevel } = await loadOracleTestUtils();
  for (const [provider, id] of [
    ["openrouter", "openai/gpt-5.6-sol:batch"],
    ["openrouter", "openai/gpt-6-sol:batch"],
    ["openrouter", "openai/gpt-6.1-sol:batch"],
    ["vercel-ai-gateway", "openai/gpt-5.6-sol-batch"],
    ["vercel-ai-gateway", "openai/gpt-6-sol-batch"],
    ["vercel-ai-gateway", "openai/gpt-6.1-sol-batch"],
  ]) {
    const model = getBuiltinModels(provider).find((model) => model.id === id);
    assert.ok(model, `expected ${id} in the pinned ${provider} catalog`);
    assert.equal(resolveThinkingLevel(model, undefined).requested, "high", `${provider}/${id}`);
    assert.equal(resolveThinkingLevel(model, "xhigh").requested, "xhigh", `${provider}/${id}`);
  }
});

test("Oracle does not apply the GPT Sol high-thinking exception to Pro/Fast variants", async () => {
  const { resolveThinkingLevel } = await loadOracleTestUtils();
  for (const [provider, id] of [
    ["openrouter", "openai/gpt-5.6-sol-pro"],
    ["openrouter", "openai/gpt-6-sol-pro"],
    ["openrouter", "openai/gpt-6.1-sol-pro"],
    ["vercel-ai-gateway", "openai/gpt-5.6-sol-fast"],
    ["vercel-ai-gateway", "openai/gpt-6-sol-fast"],
    ["vercel-ai-gateway", "openai/gpt-6.1-sol-fast"],
  ]) {
    const model = getBuiltinModels(provider).find((model) => model.id === id);
    assert.ok(model, `expected ${id} in the pinned ${provider} catalog`);
    assert.equal(resolveThinkingLevel(model, undefined).requested, "xhigh", `${provider}/${id}`);
  }
});

test("oracle thinking-level resolution clamps unsupported levels for matched models", async () => {
  const { findAvailableModel, resolveThinkingLevel } = await loadOracleTestUtils();
  const matchedModel = {
    provider: "openai",
    id: "gpt-5.5-pro",
    reasoning: true,
    thinkingLevelMap: {
      off: {},
      minimal: {},
      low: {},
      medium: null,
      high: null,
      xhigh: null,
    },
  };
  const ctx = createModelSelectionContext({
    available: [matchedModel],
  });

  const matched = await findAvailableModel(ctx, "openai/gpt-5.5-pro");
  assert.equal(matched, matchedModel);
  assert.deepEqual(resolveThinkingLevel(matched, "xhigh"), {
    requested: "xhigh",
    effective: "low",
    clamped: true,
  });

  const maxModel = {
    ...matchedModel,
    thinkingLevelMap: { ...matchedModel.thinkingLevelMap, xhigh: {}, max: {} },
  };
  assert.deepEqual(resolveThinkingLevel(maxModel, "max"), {
    requested: "max",
    effective: "max",
    clamped: false,
  });
  assert.deepEqual(
    resolveThinkingLevel(
      { ...maxModel, thinkingLevelMap: { ...maxModel.thinkingLevelMap, max: null } },
      "max",
    ),
    {
      requested: "max",
      effective: "xhigh",
      clamped: true,
    },
  );
});

const WEAKER_SIBLING_CASES = [
  ["google", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  ["google-vertex", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  ["opencode", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  ["openrouter", "google/gemini-3.5-flash", "google/gemini-3.5-flash-lite"],
  ["vercel-ai-gateway", "google/gemini-3.5-flash", "google/gemini-3.5-flash-lite"],
  ["vercel-ai-gateway", "openai/gpt-5.3-codex", "openai/gpt-5.3-codex-fast"],
  ["openrouter", "z-ai/glm-5.3", "z-ai/glm-5.3-flash"],
  ["vercel-ai-gateway", "zai/glm-5.3", "zai/glm-5.3-flash"],
  ["vercel-ai-gateway", "openai/gpt-5.4", "openai/gpt-5.4-mini"],
  ["vercel-ai-gateway", "openai/gpt-5.4", "openai/gpt-5.4-nano"],
  ["zai", "glm-5.3", "glm-5.3-flash"],
  ["vercel-ai-gateway", "anthropic/claude-opus-5.6", "anthropic/claude-opus-5.6-batch"],
  ["vercel-ai-gateway", "anthropic/claude-sonnet-5.6", "anthropic/claude-sonnet-5.6-batch"],
  ["google", "gemini-2.5-flash", "gemini-2.5-flash-lite"],
  ["kimi-coding", "kimi-for-coding", "kimi-for-coding-highspeed"],
  ["moonshotai", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"],
  ["moonshotai-cn", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"],
  ["openai", "gpt-5.4", "gpt-5.4-mini"],
  ["azure", "gpt-5.4", "gpt-5.4-mini"],
  ["kimi-coding", "k3.1-pro", "k3.1-pro-highspeed"],
  ["moonshotai", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
  ["moonshotai-cn", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
  ["vercel-ai-gateway", "moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k3.1-pro-highspeed"],
  ["vercel-ai-gateway", "openai/gpt-6.1-terra", "openai/gpt-6.1-terra-fast"],
  ["openrouter", "openai/gpt-6.1-terra-pro", "openai/gpt-6.1-terra-pro:batch"],
  ["openrouter", "openai/gpt-6.1-terra", "openai/gpt-6.1-terra:batch"],
  ["openrouter", "openai/gpt-6.1-terra-pro", "openai/gpt-6.1-terra"],
  ["radius", "glm-5.3", "glm-5.3-flash"],
  ["zai-coding-cn", "glm-5.3", "glm-5.3-flash"],
];

function catalogModel(provider, id) {
  const model = getBuiltinModels(provider).find((entry) => entry.id === id);
  assert.ok(model, `expected ${provider}/${id} in the pinned catalog`);
  return model;
}

test("oracle anchored preferences keep stronger ids ahead of weaker siblings", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  for (const [provider, strongId, weakId] of WEAKER_SIBLING_CASES) {
    const strong = catalogModel(provider, strongId);
    const weak = catalogModel(provider, weakId);
    const both = await selectOracleModel(
      createModelSelectionContext({
        model: weak,
        available: [weak, strong],
      }),
    );
    assert.equal(both.ok, true);
    assert.equal(
      both.selection.modelRef,
      `${provider}/${strongId}`,
      `${provider} selected ${weakId} ahead of ${strongId}`,
    );

    const onlyWeak = await selectOracleModel(
      createModelSelectionContext({
        model: weak,
        available: [weak],
      }),
    );
    assert.equal(onlyWeak.ok, true);
    assert.equal(
      onlyWeak.selection.modelRef,
      `${provider}/${weakId}`,
      `${provider} did not fall back to ${weakId}`,
    );
  }
});

test("Oracle picks Claude Fable 5.1 over Fable 5 on anthropic when Opus models are unavailable", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const models = getBuiltinModels("anthropic").filter((model) =>
    ["claude-fable-5", "claude-fable-5-1"].includes(model.id),
  );
  assert.equal(models.length, 2, "expected both Fable models in the pinned catalog");
  for (const available of [models, [...models].reverse()]) {
    const result = await selectOracleModel(
      createModelSelectionContext({ model: available[0], available }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.selection.modelRef, "anthropic/claude-fable-5-1");
  }
});

test("Oracle picks GPT-6.1 Sol on cloudflare-ai-gateway when Astra is unavailable", async () => {
  const { selectOracleModel } = await loadOracleTestUtils();
  const models = getBuiltinModels("cloudflare-ai-gateway").filter((model) =>
    /^(?:openai\/)?gpt-(?:6\.1-sol|6-sol|5\.6-sol|6\.1-terra|5\.6-terra|6-luna|5\.6-luna)$/.test(
      model.id,
    ),
  );
  assert.ok(
    models.some((model) => /gpt-6\.1-sol$/.test(model.id)),
    "expected GPT-6.1 Sol in the pinned cloudflare-ai-gateway catalog",
  );
  for (const available of [models, [...models].reverse()]) {
    const result = await selectOracleModel(
      createModelSelectionContext({ model: available[0], available }),
    );
    assert.equal(result.ok, true);
    assert.match(result.selection.modelRef, /^cloudflare-ai-gateway\/(?:openai\/)?gpt-6\.1-sol$/);
  }
});

test("model overrides prefer the longest provider prefix and allow exact gateway IDs", async () => {
  const { findAvailableModel } = await loadOracleTestUtils();
  const models = [
    { provider: "a", id: "b/c" },
    { provider: "a/b", id: "c" },
    { provider: "gateway", id: "zai/glm-5" },
  ];
  const ctx = { model: models[0], modelRegistry: { getAvailable: () => models } };
  assert.equal(await findAvailableModel(ctx, "A/B/c"), models[1]);
  assert.equal(await findAvailableModel(ctx, "zai/glm-5"), models[2]);
  assert.equal(await findAvailableModel(ctx, "a/"), undefined);
});

for (const role of ["oracle", "contrarian"]) {
  test(`${role} prefers the named provider's partial match over another provider's literal ID`, async () => {
    const { findAvailableModel, resolveThinkingLevel } = await loadRoleTestUtils(role);
    const named = { provider: "openai", id: "gpt-5.1", reasoning: true };
    const openrouter = { provider: "openrouter", id: "openai/gpt-5", reasoning: true };
    const vercel = { provider: "vercel-ai-gateway", id: "openai/gpt-5", reasoning: true };
    const current = { provider: "anthropic", id: "claude-opus-5", reasoning: true };
    for (const available of [
      [openrouter, named],
      [openrouter, vercel, named],
    ]) {
      const ctx = createModelSelectionContext({ model: current, available });
      const matched = await findAvailableModel(ctx, "openai/gpt-5");
      assert.equal(matched, named);
      assert.equal(resolveThinkingLevel(matched, "high").effective, "high");
    }
  });

  test(`${role} keeps literal gateway IDs reachable`, async () => {
    const { findAvailableModel } = await loadRoleTestUtils(role);
    const free = { provider: "openrouter", id: "openrouter/free" };
    const otherFree = { provider: "openrouter", id: "meta/llama:free" };
    const gateway = { provider: "openrouter", id: "openai/gpt-5" };
    const second = { provider: "vercel-ai-gateway", id: "openai/gpt-5" };
    const unrelated = { provider: "openai", id: "o3" };
    const find = (reference, available, model) =>
      findAvailableModel(createModelSelectionContext({ model, available }), reference);

    // The provider's own literal ID beats its partial match ("meta/llama:free").
    assert.equal(await find("openrouter/free", [otherFree, free]), free);
    // Without a signed-in "openai" provider, or without a match on it.
    assert.equal(await find("openai/gpt-5", [gateway]), gateway);
    assert.equal(await find("openai/gpt-5", [unrelated, gateway]), gateway);
    assert.equal(await find("openai/gpt-5", [gateway, second], second), second);
    assert.equal(await find("openai/gpt-5", [unrelated, gateway, second]), undefined);
  });
}
