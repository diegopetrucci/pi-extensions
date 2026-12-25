import assert from "node:assert/strict";
import test from "node:test";

import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";

// Provider keys present in PROVIDER_MODEL_PREFERENCES for backwards-compat with Pi 1.0.0-1.0.2
// hosts but absent from the built-in catalog (renamed in Pi 1.0.3+).
const LEGACY_PROVIDER_ALIAS_KEYS = new Set(["azure-openai-responses"]);

import {
  PROVIDER_POLICY_CONTRACT,
  createModelSelectionContext,
  extractConst,
  loadRoleTestUtils,
} from "./support/provider-policy-contract-support.mjs";

function matchesPreferencePattern(model, pattern) {
  const haystack = `${model.id} ${model.name ?? ""}`.toLowerCase();
  const needle = pattern.toLowerCase();
  if (!needle.endsWith(" ")) return haystack.includes(needle);
  const separator = haystack.indexOf(" ");
  const id = separator === -1 ? haystack : haystack.slice(0, separator);
  return `${id} `.includes(needle);
}

function firstCatalogMatch(provider, patterns) {
  const models = getBuiltinModels(provider);
  return patterns.find((pattern) =>
    models.some((model) => matchesPreferencePattern(model, pattern)),
  );
}

function firstCatalogMatchId(provider, patterns) {
  return firstCatalogMatch(provider, patterns)?.trimEnd();
}

test("Pi 0.87.1 Astra leads direct OpenAI and Codex preferences with Sol/Luna fallbacks retained", () => {
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const provider of ["openai", "openai-codex"]) {
      assert.equal(firstCatalogMatchId(provider, preferences[provider]), "gpt-6.3-astra");
      assert.equal(preferences[provider][0], "gpt-6.3-astra ");
      assert.equal(preferences[provider][1], "gpt-6.2-astra ");
      assert.equal(preferences[provider][2], "gpt-6-astra ");
      assert.equal(preferences[provider][3], "gpt-6-astra");
      assert.ok(preferences[provider].includes("gpt-5.6-sol"));
    }
  }
});

test("Pi 0.87.1 Meta and Radius ladders prefer their current frontier models", () => {
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.equal(firstCatalogMatchId("meta", preferences.meta), "muse-spark-1.3");
    assert.equal(firstCatalogMatchId("radius", preferences.radius), "gpt-6.3-astra");
    assert.ok(preferences.radius.includes("kimi-k3"));
    assert.equal(preferences.radius.includes("gpt-5.4-mini"), false);
  }
});

test("Pi 1.5.0 Gemini 4 Argon and Mistral Large 4 lead their provider ladders", () => {
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const provider of ["google", "google-vertex", "opencode-go"]) {
      assert.equal(firstCatalogMatchId(provider, preferences[provider]), "gemini-4-argon");
    }
    assert.equal(firstCatalogMatchId("mistral", preferences.mistral), "mistral-large-4");
  }
});

test("oracle and contrarian hardcoded provider coverage matches the built-in provider catalog", () => {
  const builtinProviders = getBuiltinProviders().sort();
  for (const fixture of PROVIDER_POLICY_CONTRACT.catalogParity.providerPreferenceConstants) {
    const preferences = extractConst(fixture.source.file, fixture.source.constName);
    const catalogKeys = Object.keys(preferences)
      .filter((k) => !LEGACY_PROVIDER_ALIAS_KEYS.has(k))
      .sort();
    assert.deepEqual(
      catalogKeys,
      builtinProviders,
      `${fixture.source.file} provider coverage drifted from the built-in catalog`,
    );
    // Exactly the approved legacy alias keys must be present — no more, no fewer.
    const legacyKeys = Object.keys(preferences)
      .filter((k) => LEGACY_PROVIDER_ALIAS_KEYS.has(k))
      .sort();
    assert.deepEqual(
      legacyKeys,
      [...LEGACY_PROVIDER_ALIAS_KEYS].sort(),
      `${fixture.source.file} has unexpected or missing legacy alias keys`,
    );

    for (const parityTarget of fixture.parity) {
      assert.deepEqual(
        extractConst(parityTarget.file, parityTarget.constName),
        preferences,
        `${parityTarget.file} drifted from ${fixture.source.file}`,
      );
    }
  }
});

test("code-reviewer hardcoded provider coverage matches the built-in provider catalog", () => {
  const preferences = extractConst(
    "extensions/code-reviewer/index.ts",
    "PROVIDER_MODEL_PREFERENCES",
  );
  const keys = Object.keys(preferences);
  assert.deepEqual(
    keys.filter((k) => !LEGACY_PROVIDER_ALIAS_KEYS.has(k)).sort(),
    getBuiltinProviders().sort(),
    "code-reviewer provider coverage drifted from the built-in catalog",
  );
  assert.deepEqual(
    keys.filter((k) => LEGACY_PROVIDER_ALIAS_KEYS.has(k)).sort(),
    [...LEGACY_PROVIDER_ALIAS_KEYS].sort(),
    "code-reviewer has unexpected or missing legacy alias keys",
  );
});

test("hardcoded provider preference patterns still match the pinned built-in catalog", () => {
  const cases = [
    ["extensions/oracle/index.ts", "PROVIDER_MODEL_PREFERENCES"],
    ["extensions/contrarian/index.ts", "PROVIDER_MODEL_PREFERENCES"],
    ["extensions/code-reviewer/index.ts", "PROVIDER_MODEL_PREFERENCES"],
  ];

  // Collect all stale patterns across every file/provider before asserting, so a
  // single failure message lists every offending combination at once.
  const violations = [];
  for (const [file, constName] of cases) {
    const preferences = extractConst(file, constName);
    for (const [provider, patterns] of Object.entries(preferences)) {
      if (LEGACY_PROVIDER_ALIAS_KEYS.has(provider)) continue; // legacy key has no catalog entry
      const models = getBuiltinModels(provider);
      const missing = patterns.filter(
        (pattern) => !models.some((model) => matchesPreferencePattern(model, pattern)),
      );
      for (const pattern of missing) {
        violations.push(`${file} / ${provider}: ${pattern}`);
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Stale provider preference patterns found:\n  ${violations.join("\n  ")}`,
  );
});

test("trailing-space catalog matching checks model IDs instead of display names", () => {
  assert.equal(
    firstCatalogMatch("github-copilot", ["gpt-5.4 "]),
    undefined,
    "Copilot gpt-5.4 must not match the gpt-5.4 nano display name",
  );
  assert.equal(
    firstCatalogMatch("openai", ["gpt-5.4 "]),
    "gpt-5.4 ",
    "an ID-only trailing-space pattern should match the exact gpt-5.4 ID",
  );
});

test("Pi 1.7.0 drops the retired OpenRouter Kimi K2 Thinking preference", () => {
  const pattern = "moonshotai/kimi-k2-thinking";
  assert.equal(firstCatalogMatch("openrouter", [pattern]), undefined);
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.equal(preferences.openrouter.includes(pattern), false, `${role} kept ${pattern}`);
    assert.equal(preferences["vercel-ai-gateway"].includes(pattern), false);
  }
});

test("Pi 1.7.0 approved ladder additions keep their ordering", () => {
  const above = (ladder, upper, lower, label) => {
    const u = ladder.indexOf(upper);
    const l = ladder.indexOf(lower);
    assert.notEqual(u, -1, `${label} is missing ${upper}`);
    assert.equal(u + 1, l, `${label}: ${upper} must sit directly above ${lower}`);
  };
  const qwen = {
    "qwen-token-plan": ["qwen4-max", "qwen3.8-max"],
    "qwen-token-plan-cn": ["qwen4-max", "qwen3.8-max"],
    "qwen-token-plan-individual": ["qwen4-max", "qwen3.8-max"],
    "qwen-token-plan-individual-cn": ["qwen4-max", "qwen3.8-max"],
    "opencode-go": ["qwen4-max ", "qwen3.8-max "],
    "vercel-ai-gateway": ["alibaba/qwen4-max ", "alibaba/qwen3.8-max "],
    together: ["Qwen/Qwen4-Max", "Qwen/Qwen3.7-Max"],
  };
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.deepEqual(
      preferences["ant-ling"],
      ["Ling-3.1-flash ", "Ling-3.2-flash ", "Ling-3.0-flash "],
      `${role} ant-ling order`,
    );
    for (const provider of ["zai", "zai-coding-cn"]) {
      above(preferences[provider], "glm-5.4 ", "glm-5.3 ", `${role}/${provider}`);
    }
    for (const [provider, [upper, lower]] of Object.entries(qwen)) {
      if (!preferences[provider]?.includes(qwen[provider][1])) continue;
      above(preferences[provider], upper, lower, `${role}/${provider}`);
    }
    above(preferences.together, "zai-org/GLM-5.3 ", "zai-org/GLM-5.3-Flash", `${role}/together`);
    if (role !== "code-reviewer") {
      above(preferences.opencode, "kimi-k3.1-pro ", "kimi-k3", `${role}/opencode`);
    }
    for (const provider of ["opencode-go"]) {
      assert.equal(
        preferences[provider].some((p) => p.includes("longcat-2.5")),
        false,
      );
    }
    assert.equal(
      preferences.fireworks.some((p) => /qwen4-max|glm-5p3/.test(p)),
      false,
    );
  }
});

test("cross-provider frontier preference patterns still match the pinned built-in catalog", () => {
  const catalog = getBuiltinProviders().flatMap((provider) => getBuiltinModels(provider));
  // Collect all stale patterns across every file before asserting, so a single
  // failure message lists every offending file/pattern at once.
  const violations = [];
  for (const [file, constName] of [
    ["extensions/contrarian/index.ts", "CONTRARIAN_MODEL_PREFERENCES"],
    ["extensions/code-reviewer/index.ts", "CODE_REVIEWER_MODEL_PREFERENCES"],
  ]) {
    const patterns = extractConst(file, constName);
    const missing = patterns.filter(
      (pattern) => !catalog.some((model) => matchesPreferencePattern(model, pattern)),
    );
    for (const pattern of missing) {
      violations.push(`${file}: ${pattern}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Stale cross-provider preference patterns found:\n  ${violations.join("\n  ")}`,
  );
});

test("selected Pi 0.84.3 and 0.84.4 frontier additions stay represented in curated preferences", () => {
  const preferences = extractConst("extensions/oracle/index.ts", "PROVIDER_MODEL_PREFERENCES");
  const expectedPatterns = {
    "amazon-bedrock": ["openai.gpt-5.6-sol", "xai.grok-4.6"],
    baseten: ["zai-org/GLM-5.3 "],
    "cloudflare-ai-gateway": ["workers-ai/@cf/zai-org/glm-5.3 "],
    "cloudflare-workers-ai": ["@cf/zai-org/glm-5.3 "],
    nvidia: ["nvidia/nemotron-3-ultra-550b-a55b"],
    openrouter: ["z-ai/glm-5.3 "],
    together: ["zai-org/GLM-5.3 ", "zai-org/GLM-5.3-Flash"],
    "vercel-ai-gateway": ["zai/glm-5.3 "],
  };

  for (const [provider, patterns] of Object.entries(expectedPatterns)) {
    for (const pattern of patterns) {
      assert.ok(
        preferences[provider].includes(pattern),
        `${provider} omitted pinned frontier pattern ${pattern}`,
      );
    }
  }
});

test("cross-provider frontier preference lists stay in sync where roles intentionally share them", () => {
  for (const fixture of PROVIDER_POLICY_CONTRACT.catalogParity.frontierPreferenceConstants) {
    const source = extractConst(fixture.source.file, fixture.source.constName);
    for (const parityTarget of fixture.parity) {
      assert.deepEqual(
        extractConst(parityTarget.file, parityTarget.constName),
        source,
        `${parityTarget.file} drifted from ${fixture.source.file}`,
      );
    }
  }
});

test("providers with empty oracle ladders expose no chat models except intentionally unranked ones", () => {
  const preferences = extractConst("extensions/oracle/index.ts", "PROVIDER_MODEL_PREFERENCES");
  for (const [provider, patterns] of Object.entries(preferences)) {
    if (patterns.length !== 0 || provider === "google-ai-ultra") continue;
    assert.equal(
      getBuiltinModels(provider).length,
      0,
      `${provider} unexpectedly exposes chat models`,
    );
  }
});

test("Pi 0.99 TypeSafe classifier provider has no chat preference or selectable model", () => {
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.deepEqual(
      preferences.typesafe,
      [],
      `${role} must not select a classifier as a chat model`,
    );
  }
  assert.deepEqual(
    getBuiltinModels("typesafe"),
    [],
    "TypeSafe exposes classifier models only, not chat models",
  );
  assert.equal(firstCatalogMatchId("typesafe", []), undefined);
});

test("Pi 1.10.0 google-ai-ultra is intentionally unranked", () => {
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.deepEqual(preferences["google-ai-ultra"], [], `${role} must not rank google-ai-ultra`);
  }
});

test("Pi 1.10.0 GPT-6.3 Astra, GLM-5.4, Kimi K3.1 Pro and MiniMax M4 sit above their predecessors", () => {
  const above = (list, top, below) => {
    assert.ok(list.includes(top) && list.includes(below), `${top} / ${below} missing`);
    assert.equal(
      list.indexOf(top) + 1,
      list.indexOf(below),
      `${top} must directly precede ${below}`,
    );
  };
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const prefs = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const provider of ["openai", "openai-codex", "azure", "opencode"]) {
      above(prefs[provider], "gpt-6.3-astra ", "gpt-6.2-astra ");
    }
    for (const provider of ["openrouter", "vercel-ai-gateway"]) {
      above(prefs[provider], "openai/gpt-6.3-astra ", "openai/gpt-6.2-astra ");
    }
    for (const provider of ["qwen-token-plan", "qwen-token-plan-cn"]) {
      above(prefs[provider], "glm-5.4 ", "glm-5.3 ");
      above(prefs[provider], "kimi-k3.1-pro ", "kimi-k2.7-code ");
    }
    above(prefs.minimax, "MiniMax-M4", "MiniMax-M3");
    above(prefs["minimax-cn"], "MiniMax-M4", "MiniMax-M3");
    above(prefs["opencode-go"], "minimax-m4", "minimax-m3");
  }
});

test("Pi 1.11.0 Opus/Sonnet 5.6 and GPT-6.3 Astra sit directly above their predecessors", () => {
  const above = (list, top, below) => {
    assert.ok(list.includes(top) && list.includes(below), `${top} / ${below} missing`);
    assert.equal(
      list.indexOf(top) + 1,
      list.indexOf(below),
      `${top} must directly precede ${below}`,
    );
  };
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const prefs = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.equal(firstCatalogMatchId("anthropic", prefs.anthropic), "claude-opus-5-6");
    above(prefs.anthropic, "claude-opus-5-6 ", "claude-opus-5-5 ");
    above(prefs.opencode, "claude-opus-5-6 ", "claude-opus-5-5 ");
    for (const provider of ["openrouter", "vercel-ai-gateway"]) {
      above(prefs[provider], "anthropic/claude-opus-5.6 ", "anthropic/claude-opus-5.5 ");
    }
    for (const provider of ["anthropic", "vercel-ai-gateway"]) {
      const sonnet = provider === "anthropic" ? "claude-sonnet-5-" : "anthropic/claude-sonnet-5.";
      above(prefs[provider], `${sonnet}6 `, `${sonnet}5 `);
    }
    for (const provider of ["cloudflare-ai-gateway", "github-copilot", "radius"]) {
      above(prefs[provider], "gpt-6.3-astra ", "gpt-6.2-astra ");
      assert.match(
        firstCatalogMatchId(provider, prefs[provider]) ?? "",
        /^(?:claude-fable|gpt-6\.3-astra|claude-opus)/,
      );
    }
    for (const prefix of ["global.", "us.", ""]) {
      above(
        prefs["amazon-bedrock"],
        `${prefix}openai.gpt-6.3-astra `,
        `${prefix}openai.gpt-6.2-astra `,
      );
    }
    for (const list of Object.values(prefs)) {
      assert.equal(
        list.some((p) => /-batch|:batch/.test(p)),
        false,
        "batch ids stay unranked",
      );
    }
  }
});

test("Pi 1.12.0 Opus/Sonnet 5.6 sit directly above their predecessors and set first picks", () => {
  const adjacent = (list, patterns, label) => {
    const start = list.indexOf(patterns[0]);
    assert.notEqual(start, -1, `${label} is missing ${patterns[0]}`);
    assert.deepEqual(list.slice(start, start + patterns.length), patterns, `${label} order`);
  };
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const prefs = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    const bedrock = prefs["amazon-bedrock"];
    adjacent(
      bedrock,
      [
        "global.anthropic.claude-opus-5-6 ",
        "us.anthropic.claude-opus-5-6 ",
        "global.anthropic.claude-opus-5-5 ",
      ],
      `${role} Bedrock Opus`,
    );
    adjacent(
      bedrock,
      [
        "global.anthropic.claude-sonnet-5-6 ",
        "us.anthropic.claude-sonnet-5-6 ",
        "claude-sonnet-5-6 ",
        "claude-sonnet-5-5",
      ],
      `${role} Bedrock Sonnet`,
    );
    adjacent(
      prefs["github-copilot"],
      ["claude-opus-5.6 ", "claude-opus-5.5 "],
      `${role} Copilot Opus`,
    );
    adjacent(prefs.radius, ["claude-opus-5-6 ", "claude-opus-5-5 "], `${role} Radius Opus`);
    if (role !== "code-reviewer") {
      adjacent(
        prefs["github-copilot"],
        ["claude-sonnet-5.6 ", "claude-sonnet-5.5 "],
        `${role} Copilot Sonnet`,
      );
      adjacent(prefs.radius, ["claude-sonnet-5-6 ", "claude-sonnet-5-5 "], `${role} Radius Sonnet`);
    }

    assert.equal(
      firstCatalogMatchId("amazon-bedrock", bedrock),
      "global.anthropic.claude-opus-5-6",
    );
    assert.equal(
      firstCatalogMatchId("github-copilot", prefs["github-copilot"]),
      role === "code-reviewer" ? "gpt-6.3-astra" : "claude-opus-5.6",
    );
    assert.equal(firstCatalogMatchId("radius", prefs.radius), "gpt-6.3-astra");
  }

  for (const [file, constName] of [
    ["extensions/contrarian/index.ts", "CONTRARIAN_MODEL_PREFERENCES"],
    ["extensions/code-reviewer/index.ts", "CODE_REVIEWER_MODEL_PREFERENCES"],
  ]) {
    const patterns = extractConst(file, constName);
    for (const [family, version] of [
      ["opus", "5.6"],
      ["sonnet", "5.6"],
    ]) {
      const dashed = `claude-${family}-${version.replace(".", "-")}`;
      adjacent(
        patterns,
        [
          `anthropic/claude-${family}-${version} `,
          `global.anthropic.${dashed} `,
          `us.anthropic.${dashed} `,
          `claude-${family}-${version} `,
          `${dashed} `,
        ],
        `${file} ${family}`,
      );
    }
  }
});

for (const [role, provider] of [
  ["oracle", "amazon-bedrock"],
  ["contrarian", "amazon-bedrock"],
  ["code-reviewer", "amazon-bedrock"],
  ["contrarian", "custom"],
  ["code-reviewer", "custom"],
]) {
  test(`${role} selects global Bedrock Sonnet 5.6 via the ${provider} ladder in either order`, async () => {
    const models = frontierCatalogModels("amazon-bedrock", /claude-sonnet-5/i);
    assert.ok(models.length > 1, "amazon-bedrock needs complete Sonnet 5 alias coverage");
    const normal = await selectRoleModel(role, provider, models);
    const reversed = await selectRoleModel(role, provider, [...models].reverse());
    assert.equal(normal.modelId, "global.anthropic.claude-sonnet-5-6");
    assert.equal(reversed.modelId, "global.anthropic.claude-sonnet-5-6");
  });

  test(`${role} selects us. Bedrock Sonnet 5.6 without global via the ${provider} ladder in either order`, async () => {
    const models = frontierCatalogModels("amazon-bedrock", /claude-sonnet-5/i).filter(
      (model) => !model.id.startsWith("global."),
    );
    assert.ok(models.length > 1, "amazon-bedrock needs regional Sonnet 5 alias coverage");
    const normal = await selectRoleModel(role, provider, models);
    const reversed = await selectRoleModel(role, provider, [...models].reverse());
    assert.equal(normal.modelId, "us.anthropic.claude-sonnet-5-6");
    assert.equal(reversed.modelId, "us.anthropic.claude-sonnet-5-6");
  });
}

test("Pi 1.4.0 dead-entry cleanup preserves the approved survivor order", () => {
  const expected = {
    fireworks: [
      "accounts/fireworks/models/kimi-k3p1-pro",
      "accounts/fireworks/models/kimi-k3",
      "accounts/fireworks/routers/kimi-k3-fast",
      "accounts/fireworks/models/minimax-m3",
    ],
    "opencode-go": [
      "gemini-4-argon ",
      "gpt-6-luna ",
      "gpt-6-luna",
      "gpt-5.6-luna",
      "deepseek-v4-pro",
      "glm-5.4 ",
      "glm-5.3 ",
      "qwen4-max ",
      "qwen3.8-max ",
      "qwen3.7-plus",
      "mimo-v2.6-pro",
      "minimax-m4",
      "minimax-m3",
      "kimi-k3.1-pro ",
      "kimi-k3",
      "grok-4.7 ",
      "grok-4.7",
    ],
    radius: [
      "gpt-6.3-astra ",
      "gpt-6.2-astra ",
      "gpt-6-astra ",
      "gpt-6-astra",
      "claude-opus-5-6 ",
      "claude-opus-5-5 ",
      "claude-opus-5-5",
      "claude-opus-5",
      "gpt-6-sol ",
      "gpt-6-sol",
      "gpt-5.6-sol",
      "gpt-6.1-terra ",
      "gpt-5.6-terra",
      "gpt-6-luna ",
      "gpt-6-luna",
      "gpt-5.6-luna",
      "claude-fable-5-2",
      "claude-fable-5-1",
      "claude-fable-5",
      "claude-opus-4-8",
      "claude-sonnet-5-6 ",
      "claude-sonnet-5-5 ",
      "claude-sonnet-5",
      "gemini-4-carbon ",
      "kimi-k3.1-pro ",
      "kimi-k3",
      "glm-5.4 ",
      "glm-5.3 ",
      "mistral-large-4 ",
      "minimax-m3 ",
      "deepseek-v4.1-flash",
      "glm-5.3-flash",
    ],
    together: [
      "moonshotai/Kimi-K3.1-Pro",
      "moonshotai/Kimi-K3",
      "zai-org/GLM-5.3 ",
      "zai-org/GLM-5.3-Flash",
      "zai-org/GLM-5.2",
      "MiniMaxAI/MiniMax-M3",
    ],
  };
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const [provider, survivors] of Object.entries(expected)) {
      assert.deepEqual(
        preferences[provider],
        survivors,
        `${role} changed survivor order for ${provider}`,
      );
    }
  }
});

test("Pi 1.8.0 GLM-5.4 sits directly above GLM-5.3 and Mistral uses zai-glm-5-4", () => {
  const placements = {
    baseten: ["zai-org/GLM-5.4 ", "zai-org/GLM-5.3 ", ["oracle", "contrarian", "code-reviewer"]],
    "opencode-go": ["glm-5.4 ", "glm-5.3 ", ["oracle", "contrarian", "code-reviewer"]],
    radius: ["glm-5.4 ", "glm-5.3 ", ["oracle", "contrarian"]],
    openrouter: ["z-ai/glm-5.4 ", "z-ai/glm-5.3 ", ["oracle", "contrarian"]],
    "vercel-ai-gateway": ["zai/glm-5.4 ", "zai/glm-5.3 ", ["oracle", "contrarian"]],
  };
  for (const [provider, [upper, lower, roles]] of Object.entries(placements)) {
    for (const role of roles) {
      const ladder = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES")[
        provider
      ];
      assert.ok(ladder.indexOf(upper) >= 0, `${role}/${provider}: ${upper} missing`);
      assert.equal(
        ladder.indexOf(upper) + 1,
        ladder.indexOf(lower),
        `${role}/${provider}: ${upper} must sit directly above ${lower}`,
      );
    }
  }
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const { mistral } = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    assert.equal(mistral.at(-1), "zai-glm-5-4", `${role} mistral GLM slot`);
    assert.equal(mistral.includes("zai-glm-5-2"), false, `${role} mistral stale GLM`);
  }
});

test("Pi 1.4.0 Xiaomi preference ladders use the published 2.6 tiers in order", () => {
  const expected = {
    xiaomi: ["mimo-v2.6-pro-ultraspeed", "mimo-v2.6-pro", "mimo-v2.6-flash"],
    "xiaomi-token-plan-ams": ["mimo-v2.6-pro", "mimo-v2.6-flash"],
    "xiaomi-token-plan-cn": ["mimo-v2.6-pro", "mimo-v2.6-flash"],
    "xiaomi-token-plan-sgp": ["mimo-v2.6-pro", "mimo-v2.6-flash"],
  };

  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const [provider, patterns] of Object.entries(expected)) {
      assert.deepEqual(
        preferences[provider],
        patterns,
        `${role}/${provider} changed the Pi 1.4.0 Xiaomi tier order`,
      );
      for (const pattern of patterns) {
        assert.ok(
          firstCatalogMatch(provider, [pattern]),
          `${role}/${provider} preference ${pattern} is absent from the Pi 1.4.0 catalog`,
        );
      }
    }
  }
});

const FRONTIER_CATALOG_CASES = [
  {
    kind: "opus-5.6",
    providers: [
      "amazon-bedrock",
      "anthropic",
      "github-copilot",
      "opencode",
      "openrouter",
      "radius",
      "vercel-ai-gateway",
    ],
    catalogPattern: /claude-opus-5/i,
    expected: {
      "amazon-bedrock": "global.anthropic.claude-opus-5-6",
      anthropic: "claude-opus-5-6",
      "github-copilot": "claude-opus-5.6",
      opencode: "claude-opus-5-6",
      openrouter: "anthropic/claude-opus-5.6",
      radius: "claude-opus-5-6",
      "vercel-ai-gateway": "anthropic/claude-opus-5.6",
    },
    codeReviewerProviders: [
      "amazon-bedrock",
      "anthropic",
      "github-copilot",
      "opencode",
      "openrouter",
      "radius",
      "vercel-ai-gateway",
    ],
  },
  {
    kind: "gpt-6-astra",
    providers: [
      "amazon-bedrock",
      "azure",
      "cloudflare-ai-gateway",
      "github-copilot",
      "openai",
      "openai-codex",
      "opencode",
      "openrouter",
      "radius",
      "vercel-ai-gateway",
    ],
    catalogPattern: /gpt-(?:6-(?:astra|sol|luna)|5\.6-(?:sol|terra|luna))/i,
    expected: {
      "amazon-bedrock": /^(?:(?:global|us)\.)?openai\.gpt-6-astra$/,
      azure: "gpt-6-astra",
      "cloudflare-ai-gateway": "gpt-6-astra",
      "github-copilot": "gpt-6-astra",
      openai: "gpt-6-astra",
      "openai-codex": "gpt-6-astra",
      opencode: "gpt-6-astra",
      openrouter: "openai/gpt-6-astra",
      radius: "gpt-6-astra",
      "vercel-ai-gateway": "openai/gpt-6-astra",
    },
    codeReviewerProviders: [
      "amazon-bedrock",
      "azure",
      "cloudflare-ai-gateway",
      "github-copilot",
      "openai",
      "openai-codex",
      "opencode",
      "openrouter",
      "radius",
      "vercel-ai-gateway",
    ],
  },
  {
    kind: "grok-4.7",
    providers: ["github-copilot", "opencode-go", "openrouter", "vercel-ai-gateway", "xai"],
    catalogPattern: /grok-4\.[567]/i,
    expected: {
      "github-copilot": "grok-4.7",
      "opencode-go": "grok-4.7",
      openrouter: "x-ai/grok-4.7",
      "vercel-ai-gateway": "spacexai/grok-4.7",
      xai: "grok-4.7",
    },
    codeReviewerProviders: [
      "github-copilot",
      "opencode-go",
      "openrouter",
      "vercel-ai-gateway",
      "xai",
    ],
  },
];

function frontierCatalogModels(provider, pattern) {
  return getBuiltinModels(provider).filter((model) =>
    pattern.test(`${model.id} ${model.name ?? ""}`),
  );
}

function selectionModel(result) {
  assert.equal(result.ok, true);
  const model = result.selection;
  return {
    modelId: model.modelId ?? model.id,
    modelName: model.modelName ?? model.name,
  };
}

async function selectRoleModel(role, provider, available) {
  const utils = await loadRoleTestUtils(role);
  const method =
    role === "oracle"
      ? "selectOracleModel"
      : role === "contrarian"
        ? "selectContrarianModel"
        : "selectCodeReviewerModel";
  const result = await utils[method](
    createModelSelectionContext({
      model: { provider, id: `catalog-test-${provider}`, reasoning: true },
      available,
    }),
  );
  return selectionModel(result);
}

for (const frontierCase of FRONTIER_CATALOG_CASES) {
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const providers =
      role === "code-reviewer" ? frontierCase.codeReviewerProviders : frontierCase.providers;
    for (const provider of providers) {
      test(`${role} resolves the ${frontierCase.kind} catalog tier on ${provider} regardless of catalog order`, async () => {
        const preferences = extractConst(
          `extensions/${role}/index.ts`,
          "PROVIDER_MODEL_PREFERENCES",
        );
        assert.ok(
          preferences[provider],
          `${role} is missing a provider preference ladder for ${provider}`,
        );

        const available = frontierCatalogModels(provider, frontierCase.catalogPattern);
        assert.ok(
          available.length > 0,
          `${provider} has no pinned ${frontierCase.kind} catalog models`,
        );
        const normal = await selectRoleModel(role, provider, available);
        const reversed = await selectRoleModel(role, provider, [...available].reverse());

        const expectedId = frontierCase.expected[provider];
        assert.ok(expectedId, `${frontierCase.kind} has no expected base ID for ${provider}`);
        assert.equal(normal.modelId, reversed.modelId);
        if (expectedId instanceof RegExp) {
          assert.match(normal.modelId, expectedId);
        } else {
          assert.equal(normal.modelId, expectedId);
        }
      });
    }
  }
}

const CODE_REVIEWER_GPT6_CATALOG_CASES = [
  {
    provider: "azure",
    modelIds: [
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-sol",
      "gpt-6-astra",
    ],
    expected: "gpt-6-astra",
  },
  {
    provider: "openai",
    modelIds: [
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-sol",
      "gpt-6-astra",
    ],
    expected: "gpt-6-astra",
  },
  {
    provider: "openai-codex",
    modelIds: [
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-sol",
      "gpt-6-astra",
    ],
    expected: "gpt-6-astra",
  },
  {
    provider: "github-copilot",
    modelIds: ["gpt-5.6-luna", "gpt-6-luna", "gpt-5.6-sol", "gpt-6-sol", "gpt-6-astra"],
    expected: "gpt-6-astra",
  },
  {
    provider: "opencode",
    modelIds: [
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-sol",
      "gpt-6-astra",
    ],
    expected: "gpt-6-astra",
  },
  {
    provider: "openrouter",
    modelIds: [
      "openai/gpt-5.6-luna",
      "openai/gpt-6-luna",
      "openai/gpt-5.6-sol",
      "openai/gpt-5.6-terra",
      "openai/gpt-6-sol",
      "openai/gpt-6-astra",
    ],
    expected: "openai/gpt-6-astra",
  },
  {
    provider: "radius",
    modelIds: [
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-sol",
      "gpt-6-astra",
    ],
    expected: "gpt-6-astra",
  },
  {
    provider: "vercel-ai-gateway",
    modelIds: [
      "openai/gpt-5.6-luna",
      "openai/gpt-6-luna",
      "openai/gpt-5.6-sol",
      "openai/gpt-5.6-terra",
      "openai/gpt-6-sol",
      "openai/gpt-6-astra",
    ],
    expected: "openai/gpt-6-astra",
  },
];

for (const { provider, modelIds, expected } of CODE_REVIEWER_GPT6_CATALOG_CASES) {
  test(`code-reviewer resolves ${expected} on ${provider} from actual catalog IDs in either order`, async () => {
    const models = modelIds.map((id) => {
      const model = getBuiltinModels(provider).find((candidate) => candidate.id === id);
      assert.ok(model, `missing pinned catalog model ${provider}/${id}`);
      return model;
    });
    const normal = await selectRoleModel("code-reviewer", provider, models);
    const reversed = await selectRoleModel("code-reviewer", provider, [...models].reverse());
    assert.equal(normal.modelId, expected);
    assert.equal(reversed.modelId, expected);
  });
}

const GPT61_SOL_CATALOG_CASES = [
  {
    provider: "amazon-bedrock",
    roles: ["oracle", "contrarian"],
    normalIds: ["global.openai.gpt-6.1-sol", "openai.gpt-6.1-sol", "us.openai.gpt-6.1-sol"],
    olderId: "global.openai.gpt-5.6-sol",
    expected: "global.openai.gpt-6.1-sol",
  },
  ...["azure", "github-copilot", "openai", "openai-codex", "opencode"].map((provider) => ({
    provider,
    normalIds: ["gpt-6.1-sol"],
    olderId: "gpt-6-sol",
    expected: "gpt-6.1-sol",
  })),
  {
    provider: "openrouter",
    normalIds: ["openai/gpt-6.1-sol"],
    olderId: "openai/gpt-6-sol",
    expected: "openai/gpt-6.1-sol",
  },
  {
    provider: "vercel-ai-gateway",
    normalIds: ["openai/gpt-6.1-sol"],
    olderId: "openai/gpt-6-sol",
    expected: "openai/gpt-6.1-sol",
  },
];

for (const {
  provider,
  roles = ["oracle", "contrarian", "code-reviewer"],
  normalIds,
  olderId,
  expected,
} of GPT61_SOL_CATALOG_CASES) {
  for (const role of roles) {
    test(`${role} selects the published GPT-6.1 Sol slot on ${provider} before the older Sol and falls back without it`, async () => {
      const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
      assert.ok(
        preferences[provider],
        `${role} is missing a provider preference ladder for ${provider}`,
      );
      for (const id of normalIds) {
        assert.ok(
          preferences[provider].includes(`${id} `),
          `${role}/${provider} is missing the exact normal GPT-6.1 Sol pattern for ${id}`,
        );
        assert.equal(
          preferences[provider].includes(id),
          false,
          `${role}/${provider} must not use an unbounded GPT-6.1 Sol pattern for ${id}`,
        );
      }

      const normalModels = normalIds.map((id) => {
        const model = getBuiltinModels(provider).find((candidate) => candidate.id === id);
        assert.ok(model, `missing pinned catalog model ${provider}/${id}`);
        return model;
      });
      const older = getBuiltinModels(provider).find((model) => model.id === olderId);
      assert.ok(older, `missing pinned catalog model ${provider}/${olderId}`);

      const available = [...normalModels, older];
      const selected = await selectRoleModel(role, provider, available);
      const reversed = await selectRoleModel(role, provider, [...available].reverse());
      assert.equal(selected.modelId, expected);
      assert.equal(reversed.modelId, expected);

      const fallback = await selectRoleModel(role, provider, [older]);
      assert.equal(fallback.modelId, olderId);
    });
  }
}

for (const { provider, variantId, olderId } of [
  { provider: "openrouter", variantId: "openai/gpt-6.1-sol-pro", olderId: "openai/gpt-6-sol" },
  {
    provider: "vercel-ai-gateway",
    variantId: "openai/gpt-6.1-sol-fast",
    olderId: "openai/gpt-6-sol",
  },
]) {
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    test(`${role} does not treat the GPT-6.1 Sol Pro/Fast variant as the normal Sol slot on ${provider}`, async () => {
      const variant = getBuiltinModels(provider).find((model) => model.id === variantId);
      const older = getBuiltinModels(provider).find((model) => model.id === olderId);
      assert.ok(variant && older, `missing pinned catalog variant models for ${provider}`);
      const result = await selectRoleModel(role, provider, [variant, older]);
      assert.equal(result.modelId, olderId);
    });
  }
}

const CROSS_PROVIDER_CATALOG_CASES = [
  {
    kind: "Opus 5.5",
    models: [
      ["anthropic", "claude-opus-5"],
      ["anthropic", "claude-opus-5-5"],
    ],
    expected: "claude-opus-5-5",
  },
  {
    kind: "GPT-6 Astra",
    models: [
      ["openai", "gpt-6-sol"],
      ["openai", "gpt-6-astra"],
      ["openai", "gpt-6-luna"],
    ],
    expected: "gpt-6-astra",
  },
  {
    kind: "GPT-6.1 Sol",
    models: [
      ["openai", "gpt-6-sol"],
      ["openai", "gpt-6.1-sol"],
    ],
    expected: "gpt-6.1-sol",
  },
  {
    kind: "Grok 4.7",
    models: [
      ["xai", "grok-4.6"],
      ["xai", "grok-4.7"],
    ],
    expected: "grok-4.7",
  },
];

for (const crossCase of CROSS_PROVIDER_CATALOG_CASES) {
  for (const role of ["contrarian", "code-reviewer"]) {
    test(`${role} cross-provider ladder selects ${crossCase.kind} from actual catalog models in either order`, async () => {
      const models = crossCase.models.map(([provider, id]) => {
        const model = getBuiltinModels(provider).find((candidate) => candidate.id === id);
        assert.ok(model, `missing pinned catalog model ${provider}/${id}`);
        return model;
      });
      const normal = await selectRoleModel(role, "custom", models);
      const reversed = await selectRoleModel(role, "custom", [...models].reverse());
      assert.equal(normal.modelId, crossCase.expected);
      assert.equal(reversed.modelId, crossCase.expected);
    });
  }
}

for (const role of ["contrarian", "code-reviewer"]) {
  for (const prefix of ["global.", "us.", ""]) {
    const currentId = `${prefix}openai.gpt-6.3-astra`;
    test(`${role} prefers Bedrock ${currentId} from an Anthropic session in either order`, async () => {
      const catalog = getBuiltinModels("amazon-bedrock");
      const current = catalog.find((model) => model.id === currentId);
      const older = catalog.find((model) => model.id === `${prefix}openai.gpt-6.2-astra`);
      const base = catalog.find((model) => model.id === `${prefix}openai.gpt-6-astra`);
      assert.ok(current && older && base, `missing pinned Bedrock models for ${currentId}`);

      const normal = await selectRoleModel(role, "anthropic", [current, older]);
      const reversed = await selectRoleModel(role, "anthropic", [older, current]);
      const fallback = await selectRoleModel(role, "anthropic", [base, older]);
      assert.equal(normal.modelId, currentId);
      assert.equal(reversed.modelId, currentId);
      assert.equal(fallback.modelId, older.id);
    });
  }
}

const CROSS_PROVIDER_ALIAS_CATALOG_CASES = [
  {
    kind: "Opus 5.6",
    provider: "amazon-bedrock",
    pattern: /claude-opus-5/i,
    expected: "global.anthropic.claude-opus-5-6",
  },
  {
    kind: "Opus 5.6",
    provider: "openrouter",
    pattern: /claude-opus-5/i,
    expected: "anthropic/claude-opus-5.6",
  },
  {
    kind: "Opus 5.6",
    provider: "vercel-ai-gateway",
    pattern: /claude-opus-5/i,
    expected: "anthropic/claude-opus-5.6",
  },
  {
    kind: "GPT-6 frontier",
    provider: "amazon-bedrock",
    pattern: /gpt-(?:6-(?:astra|sol|luna)|5\.6-(?:sol|terra|luna))/i,
    expected: /^(?:(?:global|us)\.)?openai\.gpt-6-astra$/,
  },
  {
    kind: "GPT-6 frontier",
    provider: "openrouter",
    pattern: /gpt-(?:6-(?:astra|sol|luna)|5\.6-(?:sol|terra|luna))/i,
    expected: "openai/gpt-6-astra",
  },
  {
    kind: "GPT-6 frontier",
    provider: "vercel-ai-gateway",
    pattern: /gpt-(?:6-(?:astra|sol|luna)|5\.6-(?:sol|terra|luna))/i,
    expected: "openai/gpt-6-astra",
  },
  {
    kind: "Grok 4.7",
    provider: "openrouter",
    pattern: /grok-4\.[567]/i,
    expected: "x-ai/grok-4.7",
  },
  {
    kind: "Grok 4.7",
    provider: "vercel-ai-gateway",
    pattern: /grok-4\.[567]/i,
    expected: "spacexai/grok-4.7",
  },
];

for (const { kind, provider, pattern, expected } of CROSS_PROVIDER_ALIAS_CATALOG_CASES) {
  for (const role of ["contrarian", "code-reviewer"]) {
    test(`${role} cross-provider ${kind} on ${provider} resolves a stable ID across aliases`, async () => {
      const models = frontierCatalogModels(provider, pattern);
      assert.ok(models.length > 1, `${provider} needs complete alias coverage for ${kind}`);
      const normal = await selectRoleModel(role, "custom", models);
      const reversed = await selectRoleModel(role, "custom", [...models].reverse());
      assert.equal(normal.modelId, reversed.modelId);
      if (expected instanceof RegExp) {
        assert.match(normal.modelId, expected);
      } else {
        assert.equal(normal.modelId, expected);
      }
    });
  }
}

test("direct, Copilot, and Radius ladders keep Astra above Sol/Luna with GPT-5.6 fallbacks", () => {
  const directCases = [
    {
      provider: "azure",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    },
    {
      provider: "github-copilot",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      // Pi 1.7.0 dropped github-copilot/gpt-5.6-terra from the built-in catalog.
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-luna"],
    },
    {
      provider: "openai",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    },
    {
      provider: "openai-codex",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    },
    {
      provider: "opencode",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    },
    {
      provider: "openrouter",
      astra: "openai/gpt-6-astra",
      sol: "openai/gpt-6-sol",
      luna: "openai/gpt-6-luna",
      fallbacks: ["openai/gpt-5.6-sol", "openai/gpt-5.6-terra", "openai/gpt-5.6-luna"],
    },
    {
      provider: "radius",
      astra: "gpt-6-astra",
      sol: "gpt-6-sol",
      luna: "gpt-6-luna",
      fallbacks: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
    },
    {
      provider: "vercel-ai-gateway",
      astra: "openai/gpt-6-astra",
      sol: "openai/gpt-6-sol",
      luna: "openai/gpt-6-luna",
      fallbacks: ["openai/gpt-5.6-sol", "openai/gpt-5.6-terra", "openai/gpt-5.6-luna"],
    },
  ];

  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const { provider, astra, sol, luna, fallbacks } of directCases) {
      const patterns = preferences[provider];
      assert.ok(patterns, `${role} is missing a provider preference ladder for ${provider}`);
      const astraIndex = patterns.indexOf(astra);
      const solIndex = patterns.indexOf(sol);
      const lunaIndex = patterns.indexOf(luna);
      assert.ok(
        astraIndex >= 0 && astraIndex < solIndex,
        `${role}/${provider} placed Astra below Sol`,
      );
      assert.ok(astraIndex < lunaIndex, `${role}/${provider} placed Astra below Luna`);
      assert.ok(solIndex < lunaIndex, `${role}/${provider} placed Sol below Luna`);
      for (const fallback of fallbacks) {
        assert.ok(
          patterns.includes(fallback),
          `${role}/${provider} omitted GPT-5.6 fallback ${fallback}`,
        );
      }
    }
  }
});

test("specific frontier spellings precede ambiguous generations in every affected ladder", () => {
  const affectedProviders = [
    "amazon-bedrock",
    "anthropic",
    "github-copilot",
    "opencode",
    "openrouter",
    "radius",
    "vercel-ai-gateway",
    "xai",
    "opencode-go",
  ];
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const providerPreferences = extractConst(
      `extensions/${role}/index.ts`,
      "PROVIDER_MODEL_PREFERENCES",
    );
    for (const provider of affectedProviders) {
      const patterns = providerPreferences[provider];
      if (!patterns) continue;
      const exact = patterns.findIndex((pattern) => /claude-opus-5(?:-5|\.5)/i.test(pattern));
      const ambiguous = patterns.indexOf("claude-opus-5");
      if (exact >= 0 && ambiguous >= 0)
        assert.ok(exact < ambiguous, `${role}/${provider} placed Opus 5.5 after Opus 5`);
      const grok47 = patterns.findIndex((pattern) => /(?:^|\/)grok-4\.7$/i.test(pattern));
      const grok46 = patterns.findIndex((pattern) => /(?:^|\/)grok-4\.6$/i.test(pattern));
      if (grok47 >= 0 && grok46 >= 0)
        assert.ok(grok47 < grok46, `${role}/${provider} placed Grok 4.7 after Grok 4.6`);
    }
  }

  for (const [file, constName] of [
    ["extensions/contrarian/index.ts", "CONTRARIAN_MODEL_PREFERENCES"],
    ["extensions/code-reviewer/index.ts", "CODE_REVIEWER_MODEL_PREFERENCES"],
  ]) {
    const patterns = extractConst(file, constName);
    const astra = patterns.indexOf("gpt-6-astra");
    const sol = patterns.indexOf("gpt-6-sol");
    const luna = patterns.indexOf("gpt-6-luna");
    assert.ok(
      astra >= 0 && astra < sol && astra < luna,
      `${file} violated cross-provider Astra tier precedence`,
    );
    assert.ok(sol < luna, `${file} placed cross-provider Sol below Luna`);
    assert.ok(
      patterns.indexOf("grok-4.7") < patterns.indexOf("grok-4.6"),
      `${file} placed cross-provider Grok 4.7 after Grok 4.6`,
    );
    assert.ok(patterns.indexOf("claude-opus-5-5") < patterns.indexOf("claude-opus-5"));
    assert.ok(patterns.indexOf("claude-opus-5.5") < patterns.indexOf("claude-opus-5"));
  }
});

test("unified direct API and Codex Fast mode allow the confirmed GPT models", () => {
  const prohibitedModels = ["claude-opus-5-5", "claude-opus-5.5", "grok-4.7"];
  const confirmedDirectOpenAIModels = [
    "gpt-5.6-sol",
    "gpt-6-astra",
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
    "gpt-6.3-astra",
  ];
  const directOpenAIAllowlist = extractConst(
    "extensions/fast/index.ts",
    "OPENAI_API_SUPPORTED_MODELS",
  );

  assert.deepEqual([...directOpenAIAllowlist].sort(), confirmedDirectOpenAIModels);

  const codexAllowlist = extractConst("extensions/fast/index.ts", "OPENAI_SUPPORTED_MODELS");
  for (const model of confirmedDirectOpenAIModels) {
    assert.equal(codexAllowlist.has(model), true, `unified Codex Fast mode should allow ${model}`);
  }
  for (const model of prohibitedModels) {
    assert.equal(
      codexAllowlist.has(model),
      false,
      `unified Codex Fast mode unexpectedly enabled ${model}`,
    );
  }

  // ANTHROPIC_SUPPORTED_MODELS intentionally includes claude-opus-5-5 (added by #92);
  // verify GPT-6 models, grok-4.7, claude-opus-5.5 (dot notation), and deprecated
  // claude-opus-4-8 (removed from Anthropic Fast) still stay out.
  const anthropicAllowlist = extractConst("extensions/fast/index.ts", "ANTHROPIC_SUPPORTED_MODELS");
  const anthropicProhibited = ["claude-opus-4-8", "claude-opus-5.5", "grok-4.7"];
  for (const model of [...anthropicProhibited, ...confirmedDirectOpenAIModels]) {
    assert.equal(
      anthropicAllowlist.has(model),
      false,
      `extensions/fast/index.ts unexpectedly fast-enabled ${model}`,
    );
  }
});

const TERRA_61_PATTERNS = {
  azure: ["gpt-6.1-terra "],
  "azure-openai-responses": ["gpt-6.1-terra "],
  "github-copilot": ["gpt-6.1-terra "],
  openai: ["gpt-6.1-terra "],
  "openai-codex": ["gpt-6.1-terra "],
  openrouter: ["openai/gpt-6.1-terra-pro ", "openai/gpt-6.1-terra "],
  "vercel-ai-gateway": ["openai/gpt-6.1-terra "],
};

test("Pi 1.5.0 ranks exact GPT-6.1 Terra below every Sol and above GPT-5.6 Terra", () => {
  const bedrockTerra = [
    "global.openai.gpt-6.1-terra ",
    "us.openai.gpt-6.1-terra ",
    "openai.gpt-6.1-terra ",
  ];
  for (const role of ["oracle", "contrarian", "code-reviewer"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    // code-reviewer has no GPT-5.6 Terra sibling on Bedrock, so only oracle/contrarian carry it.
    const terraCases =
      role === "code-reviewer"
        ? TERRA_61_PATTERNS
        : { ...TERRA_61_PATTERNS, "amazon-bedrock": bedrockTerra };
    if (role === "code-reviewer") {
      assert.equal(
        preferences["amazon-bedrock"].some((p) => p.includes("gpt-6.1-terra")),
        false,
      );
    } else {
      assert.equal(firstCatalogMatch("amazon-bedrock", bedrockTerra), bedrockTerra[0]);
    }
    for (const [provider, terraPatterns] of Object.entries(terraCases)) {
      const ladder = preferences[provider];
      assert.ok(ladder, `${role} is missing ${provider}`);
      const terra56 = ladder.findIndex((pattern) => /gpt-5\.6-terra(-pro)?$/.test(pattern));
      // Pi 1.7.0 dropped github-copilot/gpt-5.6-terra from the catalog, so its ladder has none.
      if (provider === "github-copilot") {
        assert.equal(terra56, -1, `${role}/${provider} kept a stale GPT-5.6 Terra entry`);
      } else {
        assert.notEqual(terra56, -1, `${role}/${provider} lost its GPT-5.6 Terra entry`);
      }
      const terra61 = terraPatterns.map((pattern) => ladder.indexOf(pattern));
      assert.ok(
        terra61.every((index) => index !== -1),
        `${role}/${provider} missing 6.1 Terra`,
      );
      assert.deepEqual(
        terra61,
        [...terra61].sort((a, b) => a - b),
      );
      const sols = ladder
        .map((pattern, index) => (/gpt-[\d.]+-sol/.test(pattern) ? index : -1))
        .filter((index) => index !== -1);
      assert.ok(sols.length > 0);
      assert.ok(Math.max(...sols) < terra61[0], `${role}/${provider}: Sol must precede 6.1 Terra`);
      if (terra56 !== -1) {
        assert.ok(
          terra61.at(-1) < terra56,
          `${role}/${provider}: 6.1 Terra must precede 5.6 Terra`,
        );
      }
    }
    // Exact-ID patterns must not select :batch / -fast aliases.
    for (const [provider, id] of [
      ["openrouter", "openai/gpt-6.1-terra:batch"],
      ["openrouter", "openai/gpt-6.1-terra-pro:batch"],
      ["vercel-ai-gateway", "openai/gpt-6.1-terra-fast"],
    ]) {
      const model = getBuiltinModels(provider).find((entry) => entry.id === id);
      assert.ok(model, `${provider}/${id} missing from catalog`);
      for (const pattern of TERRA_61_PATTERNS[provider]) {
        assert.equal(matchesPreferencePattern(model, pattern), false, `${pattern} matched ${id}`);
      }
    }
    // Every 6.1 Terra pattern resolves to a live catalog model.
    for (const [provider, patterns] of Object.entries(terraCases)) {
      if (LEGACY_PROVIDER_ALIAS_KEYS.has(provider)) continue;
      for (const pattern of patterns) {
        assert.equal(firstCatalogMatch(provider, [pattern]), pattern, `${provider}: ${pattern}`);
      }
    }
  }
});

test("Pi 1.5.0 ranks Kimi K3.1 Pro above K3 on every provider that lists both", () => {
  const expected = {
    "kimi-coding": ["k3.1-pro ", "k3.1-pro-highspeed", "k3"],
    moonshotai: ["kimi-k3.1-pro ", "kimi-k3.1-pro-highspeed", "kimi-k3"],
    "moonshotai-cn": ["kimi-k3.1-pro ", "kimi-k3.1-pro-highspeed", "kimi-k3"],
    openrouter: ["moonshotai/kimi-k3.1-pro ", "moonshotai/kimi-k3"],
    "vercel-ai-gateway": [
      "moonshotai/kimi-k3.1-pro ",
      "moonshotai/kimi-k3.1-pro-highspeed",
      "moonshotai/kimi-k3",
    ],
    "opencode-go": ["kimi-k3.1-pro ", "kimi-k3"],
  };
  for (const role of ["oracle", "contrarian"]) {
    const preferences = extractConst(`extensions/${role}/index.ts`, "PROVIDER_MODEL_PREFERENCES");
    for (const [provider, patterns] of Object.entries(expected)) {
      const indexes = patterns.map((pattern) => preferences[provider].indexOf(pattern));
      assert.ok(
        indexes.every((index) => index !== -1),
        `${role}/${provider} missing K3.1 entry`,
      );
      assert.deepEqual(
        indexes,
        [...indexes].sort((a, b) => a - b),
      );
      for (const pattern of patterns) {
        assert.equal(firstCatalogMatch(provider, [pattern]), pattern, `${provider}: ${pattern}`);
      }
    }
  }
  for (const [provider, pro, k3] of [
    ["kimi-coding", "k3.1-pro", "k3"],
    ["moonshotai", "kimi-k3.1-pro", "kimi-k3"],
  ]) {
    const models = getBuiltinModels(provider).filter((m) => [pro, k3].includes(m.id));
    assert.equal(models.length, 2, `${provider} catalog must contain both ${pro} and ${k3}`);
  }
});
