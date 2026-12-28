import assert from "node:assert/strict";
import test from "node:test";

import {
  PROVIDER_POLICY_CONTRACT,
  createModelSelectionContext,
  loadRoleTestUtils,
} from "./support/provider-policy-contract-support.mjs";

for (const [role, method] of [
  ["contrarian", "selectContrarianModel"],
  ["code-reviewer", "selectCodeReviewerModel"],
]) {
  test(`${role} selects Astra across providers ahead of GPT-5.6`, async () => {
    const utils = await loadRoleTestUtils(role);
    const result = await utils[method](
      createModelSelectionContext({
        model: { provider: "anthropic", id: "claude-opus-5", reasoning: true },
        available: [
          { provider: "openai", id: "gpt-5.6-sol", reasoning: true },
          { provider: "openai", id: "gpt-6.1-sol", reasoning: true },
          { provider: "openai-codex", id: "gpt-6-astra", reasoning: true },
        ],
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(
      result.selection.modelRef ?? `${result.selection.provider}/${result.selection.id}`,
      "openai-codex/gpt-6-astra",
    );
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.orderingAndFallbackCases) {
  test(`${fixture.role} contract: ${fixture.description}`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    const result = await utils[fixture.method](
      createModelSelectionContext(fixture.ctx),
      ...(fixture.args ?? []),
    );

    if (fixture.role === "librarian") {
      assert.deepEqual(
        result.map((candidate) => candidate.details.modelRef),
        fixture.expected.orderedModelRefs,
      );
      assert.deepEqual(
        result.map((candidate) => candidate.details.thinkingLevel),
        fixture.expected.thinkingLevels,
      );
      if (fixture.expected.firstCandidateProperties) {
        for (const [property, expected] of Object.entries(
          fixture.expected.firstCandidateProperties,
        )) {
          assert.deepEqual(result[0].details[property], expected);
        }
      }
      fixture.expected.selectionReasons?.forEach((pattern, index) => {
        assert.match(result[index].details.selectionReason, pattern);
      });
      return;
    }

    assert.equal(result.ok, true);

    const selectedModelRef =
      result.selection.modelRef ?? `${result.selection.provider}/${result.selection.id}`;
    assert.equal(selectedModelRef, fixture.expected.selectionModelRef);
    assert.deepEqual(
      result.ordered.map(
        (candidate) => candidate.modelRef ?? `${candidate.provider}/${candidate.id}`,
      ),
      fixture.expected.orderedModelRefs,
    );
    for (const [property, expected] of Object.entries(fixture.expected.selectionProperties ?? {})) {
      assert.deepEqual(result.selection[property], expected);
    }
    if (fixture.expected.selectionReason) {
      assert.match(result.selection.selectionReason, fixture.expected.selectionReason);
    }
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.scopedModelSelectionCases) {
  test(`${fixture.role} contract: automatic model candidates honor the current session scope`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    const result = await utils[fixture.method](
      createModelSelectionContext(fixture.ctx),
      ...(fixture.args ?? []),
    );
    const actualModelRefs =
      fixture.role === "librarian"
        ? result.map((candidate) => candidate.details.modelRef)
        : result.ordered.map(
            (candidate) => candidate.modelRef ?? `${candidate.provider}/${candidate.id}`,
          );

    assert.deepEqual(actualModelRefs, fixture.expectedModelRefs);
  });
}

for (const role of ["oracle", "contrarian", "code-reviewer"]) {
  test(`${role} honors session scope while keeping a GPT-6.1 Sol override explicit where supported`, async () => {
    const utils = await loadRoleTestUtils(role);
    const newer = { provider: "openai", id: "gpt-6.1-sol", reasoning: true };
    const scoped = { provider: "openai", id: "gpt-6-sol", reasoning: true };
    const ctx = createModelSelectionContext({
      model: scoped,
      available: [newer, scoped],
      scopedModels: [{ model: scoped }],
    });
    const method =
      role === "oracle"
        ? "selectOracleModel"
        : role === "contrarian"
          ? "selectContrarianModel"
          : "selectCodeReviewerModel";
    const automatic = await utils[method](ctx);
    assert.equal(automatic.ok, true);
    assert.equal(
      automatic.selection.modelRef ?? `${automatic.selection.provider}/${automatic.selection.id}`,
      "openai/gpt-6-sol",
    );

    if (role !== "code-reviewer") {
      const explicit = await utils.findAvailableModel(ctx, "openai/gpt-6.1-sol");
      assert.equal(`${explicit.provider}/${explicit.id}`, "openai/gpt-6.1-sol");
    }
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.emptyScopedModelSelectionCases) {
  test(`${fixture.role} contract: reports when the current session scope has no authenticated models`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    const ctx = createModelSelectionContext({
      model: { provider: "openai", id: "gpt-5.5", reasoning: true },
      available: [{ provider: "openai", id: "gpt-5.5", reasoning: true }],
      scopedModels: [{ model: { provider: "custom", id: "missing", reasoning: true } }],
    });
    const invoke = () => utils[fixture.method](ctx, ...(fixture.args ?? []));

    if (fixture.type === "throws") {
      await assert.rejects(invoke, new Error(fixture.expectedMessage));
      return;
    }

    assert.deepEqual(await invoke(), fixture.expected);
  });
}

for (const role of ["oracle", "contrarian"]) {
  test(`${role} contract: current-session fallback cannot escape a non-empty model scope`, async () => {
    const utils = await loadRoleTestUtils(role);
    const outOfScope = { provider: "openai", id: "gpt-5.5", reasoning: true };
    const scoped = { provider: "custom", id: "small", reasoning: false };

    assert.equal(
      utils.buildSessionFallbackSelection(
        createModelSelectionContext({
          model: outOfScope,
          available: [outOfScope, scoped],
          scopedModels: [{ model: scoped }],
        }),
        "high",
      ),
      undefined,
    );
    assert.equal(
      utils.buildSessionFallbackSelection(
        createModelSelectionContext({
          model: scoped,
          available: [outOfScope, scoped],
          scopedModels: [{ model: scoped }],
        }),
        "high",
      ).modelRef,
      "custom/small",
    );
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.parseModelPreferenceCases) {
  for (const role of fixture.roles) {
    test(`${role} contract: shared model preference parsing preserves model refs and thinking suffixes`, async () => {
      const utils = await loadRoleTestUtils(role);
      for (const assertion of fixture.assertions) {
        assert.deepEqual(utils.parseModelPreference(assertion.input), assertion.expected);
      }
    });
  }
}

for (const fixture of PROVIDER_POLICY_CONTRACT.exactProviderQualifiedMatchingCases) {
  test(`${fixture.role} contract: exact provider-qualified model references beat fuzzy substring matches`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    const match = await utils.findAvailableModel(
      createModelSelectionContext(fixture.ctx),
      fixture.requestedModelRef,
    );
    assert.ok(match, "expected a matched model");
    assert.equal(`${match.provider}/${match.id}`, fixture.expectedModelRef);
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.noAuthenticatedModelCases) {
  test(`${fixture.role} contract: reports when no authenticated models are available`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    const invoke = () =>
      utils[fixture.method](createModelSelectionContext(fixture.ctx), ...(fixture.args ?? []));

    if (fixture.type === "throws") {
      await assert.rejects(invoke, new Error(fixture.expectedMessage));
      return;
    }

    assert.deepEqual(await invoke(), fixture.expected);
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.thinkingLevelCases) {
  test(`${fixture.role} contract: ${fixture.description}`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    for (const assertion of fixture.assertions) {
      assert.deepEqual(
        utils[assertion.method ?? fixture.method](...assertion.args),
        assertion.expected,
      );
    }
  });
}

for (const fixture of PROVIDER_POLICY_CONTRACT.availabilityErrorCases) {
  test(`${fixture.role} contract: model availability detection stays distinct from transient failures`, async () => {
    const utils = await loadRoleTestUtils(fixture.role);
    for (const entry of fixture.messages) {
      assert.equal(
        utils[fixture.method](entry.message),
        entry.expected,
        `${fixture.role} misclassified ${entry.message ?? "undefined"}`,
      );
    }
  });
}

for (const [role, method] of [
  ["oracle", "selectOracleModel"],
  ["contrarian", "selectContrarianModel"],
  ["code-reviewer", "selectCodeReviewerModel"],
]) {
  test(`${role} distinguishes model versions from snapshot dates and size labels`, async () => {
    const utils = await loadRoleTestUtils(role);
    const base = { provider: "custom", reasoning: true, maxTokens: 4096, contextWindow: 128000 };
    for (const [older, newer] of [
      [{ id: "solver-1-mini-20240101" }, { id: "solver-2-pro" }],
      [{ id: "solver-1-2024-12-30" }, { id: "solver-1.1" }],
      [{ id: "solver-1", name: "Solver Mini 2025_11_22" }, { id: "solver-2" }],
      [{ id: "solver-1-70B", name: "Solver 1 (128K)" }, { id: "solver-2" }],
      [{ id: "solver-2-pro" }, { id: "solver-2.1-mini-20240712" }],
    ]) {
      const available = [
        { ...base, ...older },
        { ...base, ...newer },
      ];
      const result = await utils[method](
        createModelSelectionContext({ model: available[0], available }),
      );
      assert.equal(result.selection.modelId ?? result.selection.id, newer.id, older.id);
    }
  });
}

test("fallback ranking retains the version separators each role recognizes", async () => {
  const { orderModels } = await import("../shared/model-selection/model-ranking.ts");
  const candidates = ["model-5-6", "model-5.8"].map((id) => ({ id, provider: "custom" }));
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const { modelPreferences } = await loadRoleTestUtils(role);
    const { preferred, orderedModels } = orderModels(candidates, modelPreferences, "custom");
    assert.equal(preferred, undefined);
    assert.equal(orderedModels[0].id, role === "code-reviewer" ? "model-5.8" : "model-5-6");
  }
});

test("model scope ignores case and preserves registry order while explicit picks can use the full catalog", async () => {
  const { findAvailableModel, getAutoSelectableModels, isModelInScope } =
    await import("../shared/model-selection/model-scope.ts");
  const models = ["Family/A", "Family/B", "Family/C"].map((id) => ({ provider: "Custom", id }));
  const ctx = createModelSelectionContext({
    model: models[1],
    available: models,
    scopedModels: ["family/c", "family/a"].map((id) => ({ model: { provider: "CUSTOM", id } })),
  });
  assert.deepEqual(await getAutoSelectableModels(ctx), [models[0], models[2]]);
  assert.equal(isModelInScope(ctx, models[1]), false);
  assert.equal(await findAvailableModel(ctx, "custom/family/b"), models[1]);
  assert.deepEqual(await getAutoSelectableModels({ ...ctx, scopedModels: [] }), models);
});

test("scope and retry keys preserve provider boundaries", async () => {
  const { modelKey, getAutoSelectableModels, isModelInScope } =
    await import("../shared/model-selection/model-scope.ts");
  const a = { provider: "a/b", id: "c" };
  const b = { provider: "a", id: "b/c" };
  const ctx = { scopedModels: [{ model: a }], modelRegistry: { getAvailable: () => [a, b] } };
  assert.notEqual(modelKey(a), modelKey(b));
  assert.equal(isModelInScope(ctx, b), false);
  assert.deepEqual(await getAutoSelectableModels(ctx), [a]);
});
