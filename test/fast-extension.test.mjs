import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { streamSimple as streamAnthropicSimple } from "@earendil-works/pi-ai/api/anthropic-messages";
import { streamSimple as streamOpenAIResponsesSimple } from "@earendil-works/pi-ai/api/openai-responses";
import { ANTHROPIC_MODELS as CATALOG_ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { setAgentDirEnv as setAgentDir } from "./support/environment.mjs";
import {
  createExtensionHarness,
  loadExtension,
  getCommand as getRegisteredCommand,
  getHandler,
} from "./extension-test-helpers.mjs";

const OPENAI_CANONICAL_BASE_URL = "https://api.openai.com/v1";
const OPENAI_CODEX_MODELS = [
  "gpt-5.5",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-6-astra",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-6.3-astra",
  "gpt-6-sol",
  "gpt-6-luna",
];
const OPENAI_API_MODELS = [
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-6.3-astra",
  "gpt-5.6-sol",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
];
const ANTHROPIC_MODELS = [
  "claude-opus-5",
  "claude-opus-5-5",
  "claude-fable-5-2",
  "claude-mythos-5-2",
];
const ANTHROPIC_FAST_BETA = "fast-mode-2026-02-01";

function setupTempDirs(t) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "unified-fast-test-"));
  const agentDir = path.join(rootDir, "agent");
  const projectDir = path.join(rootDir, "project");
  const nestedDir = path.join(projectDir, "packages", "app");
  mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
  mkdirSync(path.join(projectDir, CONFIG_DIR_NAME), { recursive: true });
  mkdirSync(nestedDir, { recursive: true });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  return { agentDir, projectDir, nestedDir };
}

function writeConfig(filePath, config) {
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`);
}

function createContext({ cwd, model, trusted = true, hasUI = true, oauth = false }) {
  const statuses = [];
  const notifications = [];
  const oauthCalls = [];
  const sessionManager = {};
  const ctx = {
    cwd,
    model,
    hasUI,
    sessionManager,
    isProjectTrusted() {
      return trusted;
    },
    ui: {
      setStatus(key, value) {
        statuses.push({ key, value });
      },
      notify(message, level) {
        notifications.push({ message, level });
      },
    },
    modelRegistry: {
      hasConfiguredAuth() {
        return true;
      },
      isUsingOAuth(currentModel) {
        oauthCalls.push(currentModel);
        return oauth;
      },
    },
  };
  return { ctx, statuses, notifications, oauthCalls };
}

function getCommand(harness, name = "fast") {
  return getRegisteredCommand(harness, name);
}

function ultrafastModel(overrides = {}) {
  return {
    provider: "openai",
    api: "openai-responses",
    id: "gpt-6-astra",
    baseUrl: OPENAI_CANONICAL_BASE_URL,
    ...overrides,
  };
}

function betaValues(headers) {
  const value = Object.entries(headers)
    .filter(([name]) => name.toLowerCase() === "anthropic-beta")
    .map(([, headerValue]) => headerValue ?? "")
    .join(",");
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

test("fast routes one enabled session across supported OpenAI and Anthropic models", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const modelSelect = getHandler(harness, "model_select");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);
  const context = createContext({
    cwd: projectDir,
    model: { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.5" },
    oauth: true,
  });

  await sessionStart({}, context.ctx);
  await command.handler("", context.ctx);
  assert.match(context.notifications.at(-1).message, /active for openai-codex\/gpt-5\.5/);
  assert.deepEqual(
    await beforeRequest({ payload: { model: "gpt-5.5", input: "hello" } }, context.ctx),
    { model: "gpt-5.5", input: "hello", service_tier: "priority" },
  );

  context.ctx.model = {
    provider: "anthropic",
    api: "anthropic-messages",
    id: "claude-opus-5",
    compat: { forceAdaptiveThinking: true },
  };
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "fast" });

  assert.deepEqual(
    await beforeRequest(
      {
        payload: {
          model: "claude-opus-5",
          messages: [],
          betas: ["existing-beta", "oauth-2025-04-20"],
        },
      },
      context.ctx,
    ),
    {
      model: "claude-opus-5",
      messages: [],
      betas: ["existing-beta", "oauth-2025-04-20", ANTHROPIC_FAST_BETA],
      speed: "fast",
    },
  );
  assert.deepEqual(
    await beforeRequest({ payload: { model: "claude-opus-5", messages: [] } }, context.ctx),
    { model: "claude-opus-5", messages: [], betas: [ANTHROPIC_FAST_BETA], speed: "fast" },
  );

  context.ctx.model = { provider: "google", api: "google-generative-ai", id: "gemini-test" };
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: undefined });
  assert.equal(await beforeRequest({ payload: { model: "gemini-test" } }, context.ctx), undefined);

  context.ctx.model = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.6-sol",
  };
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.deepEqual(
    await beforeRequest({ payload: { model: "gpt-5.6-sol", input: "again" } }, context.ctx),
    { model: "gpt-5.6-sol", input: "again", service_tier: "priority" },
  );
});

test("fast supports every legacy allowlisted model and preserves provider-specific auth rules", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: true, showStatus: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");

  for (const id of OPENAI_CODEX_MODELS) {
    const context = createContext({
      cwd: projectDir,
      model: { provider: "openai-codex", api: "openai-codex-responses", id },
      oauth: true,
    });
    await sessionStart({}, context.ctx);
    assert.deepEqual(await beforeRequest({ payload: { model: id } }, context.ctx), {
      model: id,
      service_tier: "priority",
    });
  }

  for (const id of ANTHROPIC_MODELS) {
    const context = createContext({
      cwd: projectDir,
      model: { provider: "anthropic", api: "anthropic-messages", id },
      oauth: false,
    });
    await sessionStart({}, context.ctx);
    assert.deepEqual(await beforeRequest({ payload: { model: id } }, context.ctx), {
      model: id,
      speed: "fast",
      betas: [ANTHROPIC_FAST_BETA],
    });
  }

  const apiKeyOpenAI = createContext({
    cwd: projectDir,
    model: { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.5" },
    oauth: false,
  });
  await sessionStart({}, apiKeyOpenAI.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-5.5" } }, apiKeyOpenAI.ctx), undefined);
  assert.deepEqual(apiKeyOpenAI.statuses.at(-1), { key: "fast", value: undefined });
});

test("fast selects direct OpenAI service tier by auth type", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");

  for (const api of ["openai-responses", "openai-completions"]) {
    for (const id of OPENAI_API_MODELS) {
      for (const [oauth, serviceTier] of [
        [false, "fast"],
        [true, "priority"],
      ]) {
        const context = createContext({
          cwd: projectDir,
          model: { provider: "openai", api, id },
          oauth,
        });
        await sessionStart({}, context.ctx);
        assert.deepEqual(
          await beforeRequest({ payload: { model: id, input: "hello" } }, context.ctx),
          {
            model: id,
            input: "hello",
            service_tier: serviceTier,
          },
        );
        assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "fast" });
      }
    }
  }

  const directApiContext = createContext({
    cwd: projectDir,
    model: { provider: "openai", api: "openai-responses", id: "gpt-6-astra" },
    oauth: true,
  });
  await sessionStart({}, directApiContext.ctx);
  const existingTierPayload = { model: "gpt-6-astra", input: "hello", service_tier: "default" };
  assert.equal(
    await beforeRequest({ payload: existingTierPayload }, directApiContext.ctx),
    undefined,
  );
  assert.deepEqual(existingTierPayload, {
    model: "gpt-6-astra",
    input: "hello",
    service_tier: "default",
  });

  for (const model of [
    { provider: "openai", api: "openai-responses", id: "gpt-5.6-luna" },
    { provider: "openai", api: "openai-responses", id: "gpt-6.1-sol-fast" },
    { provider: "openai", api: "openai-responses", id: "gpt-6.1-sol-pro" },
    { provider: "openai", api: "openai-codex-responses", id: "gpt-6-astra" },
    { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.3-codex-spark" },
  ]) {
    const context = createContext({ cwd: projectDir, model, oauth: true });
    await sessionStart({}, context.ctx);
    assert.equal(
      await beforeRequest({ payload: { model: model.id, input: "hello" } }, context.ctx),
      undefined,
      `${model.provider}/${model.api}/${model.id} must remain ineligible`,
    );
    assert.deepEqual(context.statuses.at(-1), { key: "fast", value: undefined });
  }
});

test("fast enables direct GPT-6.1 Sol only after toggling", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);

  const direct = createContext({
    cwd: projectDir,
    model: { provider: "openai", api: "openai-responses", id: "gpt-6.1-sol" },
    oauth: false,
  });
  await sessionStart({}, direct.ctx);
  const disabledPayload = { model: "gpt-6.1-sol", input: "disabled" };
  assert.equal(await beforeRequest({ payload: disabledPayload }, direct.ctx), undefined);
  assert.deepEqual(disabledPayload, { model: "gpt-6.1-sol", input: "disabled" });
  assert.deepEqual(direct.statuses.at(-1), { key: "fast", value: undefined });
  assert.deepEqual(
    direct.oauthCalls,
    [],
    "API-key direct OpenAI auth must not use Codex OAuth checks",
  );

  await command.handler("", direct.ctx);
  assert.match(
    direct.notifications.at(-1).message,
    /active for openai\/gpt-6\.1-sol; requests will use service_tier=fast\./,
  );
  assert.deepEqual(
    await beforeRequest({ payload: { model: "gpt-6.1-sol", input: "enabled" } }, direct.ctx),
    { model: "gpt-6.1-sol", input: "enabled", service_tier: "fast" },
  );
});

test("fast reports priority for direct OpenAI OAuth after toggling", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);
  const context = createContext({
    cwd: projectDir,
    model: { provider: "openai", api: "openai-responses", id: "gpt-6.1-sol" },
    oauth: true,
  });

  await sessionStart({}, context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6.1-sol" } }, context.ctx), undefined);

  await command.handler("", context.ctx);
  assert.match(
    context.notifications.at(-1).message,
    /active for openai\/gpt-6\.1-sol; requests will use service_tier=priority\./,
  );
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6.1-sol" } }, context.ctx), {
    model: "gpt-6.1-sol",
    service_tier: "priority",
  });
});

test("ultrafast commands toggle through one session-only implementation without Fast fallback", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const fastCommand = getCommand(harness);
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({ cwd: projectDir, model: ultrafastModel(), oauth: false });

  await sessionStart({}, context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);

  await ultrafastCommand.handler("", context.ctx);
  assert.equal(context.notifications.at(-1).level, "info");
  assert.match(
    context.notifications.at(-1).message,
    /Ultrafast mode is on .*eligible for .*requested service_tier=ultrafast/,
  );
  assert.doesNotMatch(context.notifications.at(-1).message, /\bactive\b/i);
  assert.match(context.notifications.at(-1).message, /actual API pricing is 6x Standard/i);
  assert.match(context.notifications.at(-1).message, /cost display omits this premium/i);
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "ultrafast" });
  assert.deepEqual(
    await beforeRequest({ payload: { model: "gpt-6-astra", input: "hello" } }, context.ctx),
    {
      model: "gpt-6-astra",
      input: "hello",
      service_tier: "ultrafast",
    },
  );

  await fastCommand.handler("", context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: undefined });
  assert.match(context.notifications.at(-1).message, /Ultrafast mode is off/);

  await fastCommand.handler("ultrafast", context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });
  const stateBeforeUnknownArguments = context.statuses.length;
  await ultrafastCommand.handler("status", context.ctx);
  await fastCommand.handler("unknown", context.ctx);
  assert.equal(context.statuses.length, stateBeforeUnknownArguments);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });

  await fastCommand.handler("ultrafast", context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);
  await fastCommand.handler("", context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "fast",
  });
});

test("ultrafast accepts GPT-6.2 Sol and Astra on direct openai-responses", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  for (const id of ["gpt-6.2-sol", "gpt-6.2-astra"]) {
    const extension = await loadExtension("extensions/fast/index.ts");
    const harness = createExtensionHarness();
    extension(harness.pi);
    const context = createContext({ cwd: projectDir, model: ultrafastModel({ id }), oauth: false });
    await getHandler(harness, "session_start")({}, context.ctx);
    await getCommand(harness, "ultrafast").handler("", context.ctx);
    assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "ultrafast" }, id);
    assert.deepEqual(
      await getHandler(harness, "before_provider_request")({ payload: { model: id } }, context.ctx),
      { model: id, service_tier: "ultrafast" },
    );
  }
});

test("ultrafast activation fails closed for every initial gate and preserves ordinary Fast state", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");

  const deniedModels = [
    {
      name: "provider",
      model: ultrafastModel({ provider: "openai-codex" }),
      reason: /requires the direct OpenAI provider/,
    },
    {
      name: "API",
      model: ultrafastModel({ api: "openai-completions" }),
      reason: /requires API openai-responses/,
    },
    { name: "model", model: ultrafastModel({ id: "gpt-6-astra-preview" }) },
    { name: "GPT-6.3 Astra", model: ultrafastModel({ id: "gpt-6.3-astra" }) },
    { name: "Sol pro model", model: ultrafastModel({ id: "gpt-6.1-sol-pro" }) },
    { name: "OAuth auth", model: ultrafastModel(), oauth: true },
    { name: "missing endpoint", model: ultrafastModel({ baseUrl: undefined }) },
    { name: "malformed endpoint", model: ultrafastModel({ baseUrl: "not-a-url" }) },
    {
      name: "regional endpoint",
      model: ultrafastModel({ baseUrl: "https://us.api.openai.com/v1" }),
    },
    { name: "proxy endpoint", model: ultrafastModel({ baseUrl: "https://proxy.example.test/v1" }) },
    { name: "HTTP endpoint", model: ultrafastModel({ baseUrl: "http://api.openai.com/v1" }) },
    {
      name: "endpoint query",
      model: ultrafastModel({ baseUrl: `${OPENAI_CANONICAL_BASE_URL}?proxy=true` }),
    },
  ];

  for (const denied of deniedModels) {
    const context = createContext({
      cwd: projectDir,
      model: denied.model,
      oauth: denied.oauth ?? false,
    });
    await sessionStart({}, context.ctx);
    await ultrafastCommand.handler("", context.ctx);
    assert.equal(
      context.notifications.at(-1).level,
      "error",
      `${denied.name} gate must be an error`,
    );
    assert.match(
      context.notifications.at(-1).message,
      denied.reason ?? /Ultrafast|direct OpenAI|canonical endpoint/,
    );
    assert.equal(
      await beforeRequest({ payload: { model: denied.model.id, input: "blocked" } }, context.ctx),
      undefined,
      `${denied.name} gate must not inject a tier`,
    );
    assert.deepEqual(context.statuses.at(-1), { key: "fast", value: undefined });
    if (denied.name.includes("endpoint")) {
      assert.deepEqual(context.oauthCalls, [], `${denied.name} must fail before auth inspection`);
    }
  }

  const trailingSlash = createContext({
    cwd: projectDir,
    model: ultrafastModel({ baseUrl: `${OPENAI_CANONICAL_BASE_URL}/` }),
    oauth: false,
  });
  await sessionStart({}, trailingSlash.ctx);
  await ultrafastCommand.handler("", trailingSlash.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, trailingSlash.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });

  const ordinaryFast = createContext({
    cwd: projectDir,
    model: ultrafastModel({ baseUrl: "https://proxy.example.test/v1" }),
    oauth: false,
  });
  await sessionStart({}, ordinaryFast.ctx);
  await getCommand(harness).handler("", ordinaryFast.ctx);
  await ultrafastCommand.handler("", ordinaryFast.ctx);
  assert.deepEqual(
    await beforeRequest({ payload: { model: "gpt-6-astra" } }, ordinaryFast.ctx),
    { model: "gpt-6-astra", service_tier: "fast" },
    "a rejected Ultrafast activation preserves the previous ordinary Fast state",
  );
});

test("ultrafast payloads preserve explicit tiers, malformed inputs, and Anthropic requests", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const modelSelect = getHandler(harness, "model_select");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({ cwd: projectDir, model: ultrafastModel(), oauth: false });

  await sessionStart({}, context.ctx);
  await ultrafastCommand.handler("", context.ctx);

  for (const payload of [
    ["malformed"],
    { model: "gpt-6.1-sol", input: "mismatched" },
    { model: "gpt-6-astra", input: "default", service_tier: "default" },
    { model: "gpt-6-astra", input: "fast", service_tier: "fast" },
    { model: "gpt-6-astra", input: "priority", service_tier: "priority" },
    { model: "gpt-6-astra", input: "null", service_tier: null },
  ]) {
    const original = Array.isArray(payload) ? [...payload] : { ...payload };
    assert.equal(await beforeRequest({ payload }, context.ctx), undefined);
    assert.deepEqual(payload, original);
  }

  const matchingPayload = { model: "gpt-6-astra", input: "eligible", custom: { keep: true } };
  assert.deepEqual(await beforeRequest({ payload: matchingPayload }, context.ctx), {
    model: "gpt-6-astra",
    input: "eligible",
    custom: { keep: true },
    service_tier: "ultrafast",
  });
  assert.deepEqual(matchingPayload, {
    model: "gpt-6-astra",
    input: "eligible",
    custom: { keep: true },
  });

  context.ctx.model = {
    provider: "anthropic",
    api: "anthropic-messages",
    id: "claude-opus-5",
    compat: { forceAdaptiveThinking: true },
  };
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.match(context.notifications.at(-1).message, /Ultrafast mode disabled/);
  assert.equal(
    await beforeRequest({ payload: { model: "claude-opus-5", messages: [] } }, context.ctx),
    undefined,
  );

  context.ctx.model = ultrafastModel();
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);

  await ultrafastCommand.handler("", context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });
  await sessionStart({}, context.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);
});

test("ultrafast request-time gate loss clears ordinary Fast fallback and stays off after restoration", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: true, showStatus: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({ cwd: projectDir, model: ultrafastModel(), oauth: false });

  await sessionStart({}, context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "fast",
  });

  await ultrafastCommand.handler("", context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });

  context.ctx.model.baseUrl = "https://proxy.example.test/v1";
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);
  assert.equal(context.notifications.at(-1).level, "warning");
  assert.match(context.notifications.at(-1).message, /Ultrafast mode disabled/);
  assert.match(context.notifications.at(-1).message, /remains off/);

  context.ctx.model.baseUrl = OPENAI_CANONICAL_BASE_URL;
  assert.equal(
    await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx),
    undefined,
    "restoring the endpoint without model_select must not fall back to configured Fast",
  );

  await ultrafastCommand.handler("", context.ctx);
  context.ctx.modelRegistry.isUsingOAuth = () => true;
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), undefined);
  assert.equal(context.notifications.at(-1).level, "warning");
  assert.match(context.notifications.at(-1).message, /Ultrafast mode disabled/);

  context.ctx.modelRegistry.isUsingOAuth = () => false;
  assert.equal(
    await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx),
    undefined,
    "restoring auth without model_select must not reactivate either tier",
  );
});

test("ultrafast configuration is ignored and status behavior remains session/UI scoped", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), {
    enabled: true,
    showStatus: true,
    ultrafast: true,
  });
  writeConfig(path.join(projectDir, CONFIG_DIR_NAME, "fast.json"), { ultrafast: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({ cwd: projectDir, model: ultrafastModel(), oauth: false });

  await sessionStart({}, context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "fast",
  });
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "fast" });

  await ultrafastCommand.handler("", context.ctx);
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "ultrafast" });

  // Starting another session on the same extension must preserve the first override.
  const second = createContext({ cwd: projectDir, model: ultrafastModel() });
  await sessionStart({}, second.ctx);
  assert.deepEqual(second.statuses.at(-1), { key: "fast", value: "fast" });
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, second.ctx), {
    model: "gpt-6-astra",
    service_tier: "fast",
  });
  await getCommand(harness).handler("", second.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });
  assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "ultrafast" });
  assert.equal(await beforeRequest({ payload: { model: "gpt-6-astra" } }, second.ctx), undefined);
  assert.deepEqual(second.statuses.at(-1), { key: "fast", value: undefined });

  const headlessHarness = createExtensionHarness();
  const headlessExtension = await loadExtension("extensions/fast/index.ts");
  headlessExtension(headlessHarness.pi);
  const headlessSessionStart = getHandler(headlessHarness, "session_start");
  const headlessCommand = getCommand(headlessHarness, "ultrafast");
  const headless = createContext({
    cwd: projectDir,
    model: ultrafastModel(),
    oauth: false,
    hasUI: false,
  });
  await headlessSessionStart({}, headless.ctx);
  await headlessCommand.handler("", headless.ctx);
  assert.deepEqual(headless.statuses, []);
  assert.match(headless.notifications.at(-1).message, /session only/);
});

test("ultrafast wire capture uses Pi openai-responses streamSimple without real networking", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({ cwd: projectDir, model: ultrafastModel(), oauth: false });

  await sessionStart({}, context.ctx);

  const model = {
    ...ultrafastModel(),
    name: "GPT-6 Astra fixture",
    reasoning: false,
    input: ["text"],
    cost: { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
    contextWindow: 272000,
    maxTokens: 128000,
  };
  let fetchCalls = 0;

  const runWire = async (expectedTier) => {
    let generatedPayload;
    let capturedUrl;
    let capturedBody;
    const stream = streamOpenAIResponsesSimple(
      model,
      {
        systemPrompt: "fixture system",
        messages: [
          { role: "user", content: [{ type: "text", text: "wire" }], timestamp: Date.now() },
        ],
      },
      {
        apiKey: "sk-fixture-only",
        onPayload: (payload) => {
          generatedPayload = payload;
          return beforeRequest({ payload }, context.ctx);
        },
        fetch: async (input, init) => {
          fetchCalls += 1;
          capturedUrl = String(input);
          capturedBody = JSON.parse(init.body);
          return new Response(
            JSON.stringify({ error: { message: "fixture rejection; no fallback expected" } }),
            {
              status: 400,
              headers: { "content-type": "application/json" },
            },
          );
        },
      },
    );
    const result = await stream.result();

    assert.equal(generatedPayload.model, "gpt-6-astra");
    assert.ok(Array.isArray(generatedPayload.input), "onPayload must receive Pi's generated input");
    assert.equal(
      "service_tier" in generatedPayload,
      false,
      "Pi must generate the payload before Ultrafast injection",
    );
    assert.equal(capturedUrl, `${OPENAI_CANONICAL_BASE_URL}/responses`);
    assert.equal(capturedBody.model, "gpt-6-astra");
    if (expectedTier === undefined) {
      assert.equal(
        "service_tier" in capturedBody,
        false,
        "off mode must leave the generated wire payload unchanged",
      );
    } else {
      assert.equal(capturedBody.service_tier, expectedTier);
    }
    assert.equal(result.stopReason, "error");
  };

  await runWire(undefined);
  await ultrafastCommand.handler("", context.ctx);
  await runWire("ultrafast");
  assert.equal(fetchCalls, 2);
});

for (const id of ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"]) {
  test(`fast gates Codex ${id} priority injection on OAuth and an explicit toggle`, async (t) => {
    const { agentDir, projectDir } = setupTempDirs(t);
    setAgentDir(t, agentDir);
    const extension = await loadExtension("extensions/fast/index.ts");
    const harness = createExtensionHarness();
    extension(harness.pi);
    const sessionStart = getHandler(harness, "session_start");
    const beforeRequest = getHandler(harness, "before_provider_request");
    const command = getCommand(harness);
    const model = { provider: "openai-codex", api: "openai-codex-responses", id };
    const context = createContext({ cwd: projectDir, model, oauth: true });
    const payload = { model: id, input: "hello" };

    await sessionStart({}, context.ctx);
    assert.equal(await beforeRequest({ payload }, context.ctx), undefined);
    assert.deepEqual(context.statuses.at(-1), { key: "fast", value: undefined });
    await command.handler("", context.ctx);
    assert.ok(
      context.notifications
        .at(-1)
        .message.includes(
          `active for openai-codex/${id}; requests will use service_tier=priority.`,
        ),
    );
    assert.deepEqual(await beforeRequest({ payload }, context.ctx), {
      ...payload,
      service_tier: "priority",
    });
    assert.deepEqual(payload, { model: id, input: "hello" });
    assert.deepEqual(context.statuses.at(-1), { key: "fast", value: "fast" });

    for (const service_tier of ["default", "flex", "fast", "priority", null]) {
      const existing = { ...payload, service_tier };
      assert.equal(await beforeRequest({ payload: existing }, context.ctx), undefined);
      assert.deepEqual(existing, { ...payload, service_tier });
    }
    assert.equal(await beforeRequest({ payload: { model: `${id}-pro` } }, context.ctx), undefined);
    await command.handler("", context.ctx);
    assert.equal(await beforeRequest({ payload }, context.ctx), undefined);
    await command.handler("", context.ctx);
    await sessionStart({}, context.ctx);
    assert.equal(
      await beforeRequest({ payload }, context.ctx),
      undefined,
      "session start resets the toggle",
    );

    for (const blocked of [
      { model, oauth: false },
      { model: { ...model, provider: "unsupported" }, oauth: true },
      { model: { ...model, api: "openai-responses" }, oauth: true },
      { model: { ...model, id: `${id}-pro` }, oauth: true },
    ]) {
      const denied = createContext({ cwd: projectDir, ...blocked });
      await sessionStart({}, denied.ctx);
      await command.handler("", denied.ctx);
      const deniedPayload = { model: blocked.model.id };
      assert.equal(await beforeRequest({ payload: deniedPayload }, denied.ctx), undefined);
      assert.deepEqual(deniedPayload, { model: blocked.model.id });
      assert.deepEqual(denied.statuses.at(-1), { key: "fast", value: undefined });
    }
  });
}

test("fast never overwrites provider fields or mutates malformed and mismatched payloads", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const context = createContext({
    cwd: projectDir,
    model: { provider: "anthropic", api: "anthropic-messages", id: "claude-opus-5-5" },
  });
  await sessionStart({}, context.ctx);

  assert.equal(await beforeRequest({ payload: ["bad"] }, context.ctx), undefined);
  assert.equal(
    await beforeRequest({ payload: { model: "claude-opus-5" } }, context.ctx),
    undefined,
  );
  const speedPayload = { model: "claude-opus-5-5", speed: "standard" };
  assert.equal(await beforeRequest({ payload: speedPayload }, context.ctx), undefined);
  assert.deepEqual(speedPayload, { model: "claude-opus-5-5", speed: "standard" });
  for (const betas of ["context-1m-2025-08-07", null]) {
    const betasPayload = { model: "claude-opus-5-5", betas };
    assert.equal(await beforeRequest({ payload: betasPayload }, context.ctx), undefined);
    assert.deepEqual(betasPayload, { model: "claude-opus-5-5", betas });
  }

  context.ctx.model = { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.5" };
  context.ctx.modelRegistry.isUsingOAuth = () => true;
  const tierPayload = { model: "gpt-5.5", service_tier: "default" };
  assert.equal(await beforeRequest({ payload: tierPayload }, context.ctx), undefined);
  assert.deepEqual(tierPayload, { model: "gpt-5.5", service_tier: "default" });
});

test("fast uses trusted project config, ignores untrusted project config, and does not read legacy configs", async (t) => {
  const { agentDir, projectDir, nestedDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: false, showStatus: true });
  writeConfig(path.join(agentDir, "extensions", "openai-fast.json"), {
    enabled: true,
    showStatus: true,
  });
  writeConfig(path.join(projectDir, CONFIG_DIR_NAME, "fast.json"), {
    enabled: true,
    showStatus: false,
  });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const model = { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-5.5" };

  const trusted = createContext({ cwd: nestedDir, model, trusted: true, oauth: true });
  await sessionStart({}, trusted.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-5.5" } }, trusted.ctx), {
    model: "gpt-5.5",
    service_tier: "priority",
  });
  assert.deepEqual(trusted.statuses.at(-1), { key: "fast", value: undefined });

  const untrusted = createContext({ cwd: nestedDir, model, trusted: false, oauth: true });
  await sessionStart({}, untrusted.ctx);
  assert.equal(await beforeRequest({ payload: { model: "gpt-5.5" } }, untrusted.ctx), undefined);
  assert.deepEqual(untrusted.statuses.at(-1), { key: "fast", value: undefined });
});

test("fast does not register a before_provider_headers hook", async (t) => {
  const { agentDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  assert.equal(harness.handlers.has("before_provider_headers"), false);
});

test("fast only adds the Anthropic beta to the payload while active and keeps existing betas", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);
  const context = createContext({
    cwd: projectDir,
    model: {
      provider: "anthropic",
      api: "anthropic-messages",
      id: "claude-opus-5",
      compat: { forceAdaptiveThinking: true },
    },
    oauth: false,
  });
  await sessionStart({}, context.ctx);

  const payload = { model: "claude-opus-5", messages: [], betas: ["existing-beta"] };
  assert.equal(await beforeRequest({ payload }, context.ctx), undefined);

  await command.handler("", context.ctx);
  assert.deepEqual(await beforeRequest({ payload }, context.ctx), {
    ...payload,
    betas: ["existing-beta", ANTHROPIC_FAST_BETA],
    speed: "fast",
  });
  assert.deepEqual(payload.betas, ["existing-beta"]);

  const alreadyHasBeta = { model: "claude-opus-5", messages: [], betas: [ANTHROPIC_FAST_BETA] };
  assert.deepEqual((await beforeRequest({ payload: alreadyHasBeta }, context.ctx)).betas, [
    ANTHROPIC_FAST_BETA,
  ]);

  context.ctx.model = { provider: "anthropic", api: "anthropic-messages", id: "claude-sonnet-4-5" };
  assert.equal(
    await beforeRequest(
      { payload: { model: "claude-sonnet-4-5", messages: [], betas: ["keep-me"] } },
      context.ctx,
    ),
    undefined,
  );
});

test("fast preserves mid-conversation, thinking-binding, server-side fallback, OAuth and custom-header betas in final wire headers", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);

  async function captureWire({ oauth, compat, modelHeaders }) {
    const authToken = oauth ? "sk-ant-oat-wire-test" : "sk-ant-api-wire-test";
    const model = {
      provider: "anthropic",
      api: "anthropic-messages",
      id: "claude-opus-5-5",
      name: "Claude Opus 5.5 test",
      baseUrl: "https://anthropic-wire-test.invalid",
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 100_000,
      maxTokens: 4096,
      compat,
      headers: modelHeaders,
    };
    const context = createContext({ cwd: projectDir, model, oauth });
    await sessionStart({}, context.ctx);
    await command.handler("", context.ctx);

    const request = {};
    const stream = streamAnthropicSimple(
      model,
      {
        systemPrompt: "test",
        messages: [
          { role: "user", content: [{ type: "text", text: "hello" }], timestamp: Date.now() },
        ],
        tools: [
          { name: "read", description: "test", parameters: { type: "object", properties: {} } },
        ],
      },
      {
        apiKey: authToken,
        reasoning: "medium",
        onPayload: (payload) => beforeRequest({ payload }, context.ctx),
        fetch: async (_input, init) => {
          request.headers = Object.fromEntries(new Headers(init?.headers));
          request.body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({ error: { message: "wire capture complete" } }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        },
      },
    );
    await stream.result();
    assert.ok(request.headers, "expected Anthropic request to reach the fake fetch");
    return request;
  }

  // Regression: a Fast header rewrite dropped Pi's mid-conversation-output-config beta, so
  // Anthropic rejected the per-message `output_config` with a 400 on Opus 5/5.5.
  const midConvo = await captureWire({
    oauth: false,
    compat: {
      supportsMidConvoEffort: true,
      forceAdaptiveThinking: true,
      allowedFallbackModels: [{ provider: "anthropic", model: "claude-sonnet-4-5" }],
    },
    modelHeaders: undefined,
  });
  assert.equal(midConvo.body.speed, "fast");
  assert.ok(
    midConvo.body.messages.some((message) => message.output_config !== undefined),
    "expected per-message output_config",
  );
  const midConvoBetas = betaValues(midConvo.headers);
  assert.ok(midConvoBetas.includes("mid-conversation-output-config-2026-07-01"));
  assert.ok(midConvoBetas.includes("thinking-binding-controls-2026-08-01"));
  assert.ok(midConvoBetas.includes("server-side-fallback-2026-07-01"));
  assert.ok(midConvoBetas.includes(ANTHROPIC_FAST_BETA));

  const oauth = await captureWire({
    oauth: true,
    compat: { forceAdaptiveThinking: true, supportsEagerToolInputStreaming: true },
    modelHeaders: undefined,
  });
  const oauthBetas = betaValues(oauth.headers);
  assert.ok(oauthBetas.includes("claude-code-20250219"));
  assert.ok(oauthBetas.includes("oauth-2025-04-20"));
  assert.ok(oauthBetas.includes(ANTHROPIC_FAST_BETA));

  const customHeader = await captureWire({
    oauth: false,
    compat: { forceAdaptiveThinking: false, supportsEagerToolInputStreaming: false },
    modelHeaders: { "Anthropic-Beta": "model-custom-beta" },
  });
  assert.deepEqual(betaValues(customHeader.headers), ["model-custom-beta", ANTHROPIC_FAST_BETA]);
});

test("fast treats removed models gpt-5.4, claude-opus-4-6, and claude-opus-4-7 as ineligible", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  writeConfig(path.join(agentDir, "extensions", "fast.json"), { enabled: true });

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");

  for (const id of ["gpt-5.4"]) {
    const context = createContext({
      cwd: projectDir,
      model: { provider: "openai-codex", api: "openai-codex-responses", id },
      oauth: true,
    });
    await sessionStart({}, context.ctx);
    assert.equal(
      await beforeRequest({ payload: { model: id, input: "hello" } }, context.ctx),
      undefined,
      `expected ${id} to be ineligible`,
    );
  }

  for (const id of ["claude-opus-4-6", "claude-opus-4-7"]) {
    const context = createContext({
      cwd: projectDir,
      model: { provider: "anthropic", api: "anthropic-messages", id },
      oauth: false,
    });
    await sessionStart({}, context.ctx);
    assert.equal(
      await beforeRequest({ payload: { model: id } }, context.ctx),
      undefined,
      `expected ${id} to be ineligible`,
    );
  }
});

test("fast reports unsupported models, respects headless mode, and rejects command arguments", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness);
  const context = createContext({ cwd: projectDir, model: undefined, hasUI: false });

  await sessionStart({}, context.ctx);
  assert.deepEqual(context.statuses, []);
  await command.handler("", context.ctx);
  assert.match(context.notifications.at(-1).message, /inactive for no-model: no model is selected/);
  await command.handler("status", context.ctx);
  assert.deepEqual(context.notifications.at(-1), {
    message: "Usage: /fast [ultrafast]",
    level: "warning",
  });
});

test("fast preserves installed Anthropic provider betas across supported models and auth paths", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);
  const transcript = {
    messages: [
      {
        role: "system",
        content: "Diagnostic",
        toolsAdded: [
          {
            name: "read",
            description: "read",
            parameters: { type: "object", properties: {} },
          },
        ],
        timestamp: 0,
      },
      { role: "user", content: "hello", timestamp: 0 },
      { role: "system", content: "", toolsAdded: [], timestamp: 1 },
      { role: "user", content: "continue", timestamp: 2 },
    ],
  };

  async function capture(model, context, { apiKey, headers } = {}) {
    let request;
    const stream = streamAnthropicSimple(model, transcript, {
      apiKey: apiKey ?? "sk-ant-api-capture-test",
      headers,
      onPayload: (payload) => beforeRequest({ payload }, context.ctx),
      fetch: async (_url, init) => {
        request = {
          headers: Object.fromEntries(new Headers(init.headers)),
          body: JSON.parse(String(init.body)),
        };
        return new Response(JSON.stringify({ error: { message: "capture" } }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      },
    });
    await stream.result();
    assert.ok(request, "request must reach fake fetch");
    return { betas: betaValues(request.headers), body: request.body };
  }

  for (const id of ["claude-opus-5", "claude-opus-5-5"]) {
    const catalogModel = Object.values(CATALOG_ANTHROPIC_MODELS).find((model) => model.id === id);
    assert.ok(catalogModel, `model ${id} must exist in the installed catalog`);
    const model = { ...catalogModel, baseUrl: "https://capture.invalid" };
    const context = createContext({ cwd: projectDir, model });
    await sessionStart({}, context.ctx);

    const fastOff = await capture(model, context);
    assert.equal(fastOff.body.speed, undefined, `${id} Fast-off request must not set speed`);
    assert.equal(fastOff.betas.includes(ANTHROPIC_FAST_BETA), false);

    await command.handler("", context.ctx);
    const fastOn = await capture(model, context);
    assert.equal(fastOn.body.speed, "fast", `${id} Fast-on request must set speed`);
    assert.equal(
      fastOn.betas.filter((beta) => beta === ANTHROPIC_FAST_BETA).length,
      1,
      `${id} must contain the Fast beta exactly once`,
    );
    for (const beta of fastOff.betas) {
      assert.ok(
        fastOn.betas.includes(beta),
        `${id} must preserve provider beta ${JSON.stringify(beta)} when Fast is enabled`,
      );
    }
  }

  const oauthModel = {
    ...Object.values(CATALOG_ANTHROPIC_MODELS).find((model) => model.id === "claude-opus-5"),
    baseUrl: "https://capture.invalid",
  };
  const oauthContext = createContext({ cwd: projectDir, model: oauthModel, oauth: true });
  await sessionStart({}, oauthContext.ctx);
  await command.handler("", oauthContext.ctx);
  const oauth = await capture(oauthModel, oauthContext, {
    apiKey: "sk-ant-oat-oauth-capture-test",
  });
  assert.ok(oauth.betas.includes("claude-code-20250219"));
  assert.ok(oauth.betas.includes("oauth-2025-04-20"));
  assert.equal(oauth.betas.filter((beta) => beta === ANTHROPIC_FAST_BETA).length, 1);

  const explicitHeaderModel = {
    ...Object.values(CATALOG_ANTHROPIC_MODELS).find((model) => model.id === "claude-opus-5"),
    baseUrl: "https://capture.invalid",
  };
  const explicitHeaderContext = createContext({ cwd: projectDir, model: explicitHeaderModel });
  await sessionStart({}, explicitHeaderContext.ctx);
  await command.handler("", explicitHeaderContext.ctx);
  const explicitHeader = await capture(explicitHeaderModel, explicitHeaderContext, {
    headers: { "Anthropic-Beta": "user-beta-A,User-Beta-B" },
  });
  assert.deepEqual(explicitHeader.betas, ["user-beta-A", "User-Beta-B", ANTHROPIC_FAST_BETA]);
});

test("fast does not inject Anthropic Fast mode for deprecated Claude Opus 4.8", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const command = getCommand(harness);
  const context = createContext({
    cwd: projectDir,
    model: {
      provider: "anthropic",
      api: "anthropic-messages",
      id: "claude-opus-4-8",
    },
  });

  await sessionStart({}, context.ctx);
  await command.handler("", context.ctx);
  assert.equal(
    await beforeRequest(
      {
        payload: {
          model: "claude-opus-4-8",
          messages: [],
          betas: ["existing-beta"],
        },
      },
      context.ctx,
    ),
    undefined,
  );
});

test("ultrafast supports gpt-6.1-sol and stays on when switching between eligible models", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);

  const extension = await loadExtension("extensions/fast/index.ts");
  const harness = createExtensionHarness();
  extension(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  const modelSelect = getHandler(harness, "model_select");
  const beforeRequest = getHandler(harness, "before_provider_request");
  const ultrafastCommand = getCommand(harness, "ultrafast");
  const context = createContext({
    cwd: projectDir,
    model: ultrafastModel({ id: "gpt-6.1-sol" }),
    oauth: false,
  });

  await sessionStart({}, context.ctx);
  await ultrafastCommand.handler("", context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6.1-sol" } }, context.ctx), {
    model: "gpt-6.1-sol",
    service_tier: "ultrafast",
  });

  context.ctx.model = ultrafastModel();
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6-astra" } }, context.ctx), {
    model: "gpt-6-astra",
    service_tier: "ultrafast",
  });

  context.ctx.model = ultrafastModel({ id: "gpt-6.1-sol" });
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.deepEqual(await beforeRequest({ payload: { model: "gpt-6.1-sol" } }, context.ctx), {
    model: "gpt-6.1-sol",
    service_tier: "ultrafast",
  });

  context.ctx.model = ultrafastModel({ id: "gpt-6.1-sol-pro" });
  await modelSelect({ model: context.ctx.model }, context.ctx);
  assert.match(context.notifications.at(-1).message, /Ultrafast mode disabled/);
});

test("gpt-6.3-astra is Fast-eligible on Codex and direct API", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const id = "gpt-6.3-astra";

  const cases = [
    {
      model: { provider: "openai-codex", api: "openai-codex-responses", id },
      oauth: true,
      tier: "priority",
    },
    { model: ultrafastModel({ id }), oauth: false, tier: "fast" },
  ];
  for (const { model, oauth, tier } of cases) {
    const extension = await loadExtension("extensions/fast/index.ts");
    const harness = createExtensionHarness();
    extension(harness.pi);
    const context = createContext({ cwd: projectDir, model, oauth });
    const beforeRequest = getHandler(harness, "before_provider_request");
    await getHandler(harness, "session_start")({}, context.ctx);
    await getCommand(harness, "fast").handler("", context.ctx);
    assert.deepEqual(await beforeRequest({ payload: { model: id } }, context.ctx), {
      model: id,
      service_tier: tier,
    });
  }
});

test("ultrafast verifies configured auth at activation and before each request", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const harness = createExtensionHarness();
  (await loadExtension("extensions/fast/index.ts"))(harness.pi);
  const { ctx, statuses, notifications } = createContext({
    cwd: projectDir,
    model: ultrafastModel(),
    oauth: false,
  });
  let configured = false;
  ctx.modelRegistry.hasConfiguredAuth = (model) => configured && model === ctx.model;
  await getHandler(harness, "session_start")({}, ctx);
  const command = getCommand(harness, "ultrafast");
  const request = () =>
    getHandler(harness, "before_provider_request")({ payload: { model: ctx.model.id } }, ctx);
  await command.handler("", ctx);
  assert.equal(statuses.at(-1)?.value, undefined);
  assert.match(notifications.at(-1).message, /auth/i);
  assert.equal(await request(), undefined);
  configured = true;
  await command.handler("", ctx);
  assert.equal((await request()).service_tier, "ultrafast");
  configured = false;
  assert.equal(await request(), undefined);
  assert.match(notifications.at(-1).message, /disabled/);
  configured = true;
  assert.equal(await request(), undefined);
});

test("Ultrafast uses a single auth decision for each command and request", async (t) => {
  const { projectDir, agentDir } = setupTempDirs(t);
  setAgentDir(t, agentDir);
  const harness = createExtensionHarness();
  (await loadExtension("extensions/fast/index.ts"))(harness.pi);
  const { ctx, statuses } = createContext({ cwd: projectDir, model: ultrafastModel() });
  await getHandler(harness, "session_start")({}, ctx);
  let checks = 0;
  ctx.modelRegistry.isUsingOAuth = () => {
    checks++;
    return false;
  };
  await getCommand(harness, "ultrafast").handler("", ctx);
  assert.equal(checks, 1);
  const result = await getHandler(harness, "before_provider_request")(
    { payload: { model: ctx.model.id } },
    ctx,
  );
  assert.equal(checks, 2);
  assert.equal(result.service_tier, "ultrafast");
  assert.equal(statuses.at(-1).value, "ultrafast");
});
