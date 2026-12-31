import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { setupAgentDir } from "./support/environment.mjs";
import {
  createExtensionHarness,
  getCommand,
  getHandler,
  completionValues,
  loadFreshExtension,
} from "./extension-test-helpers.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadCommands(role) {
  const register = await loadFreshExtension(path.join("extensions", role, "index.ts"));
  const harness = createExtensionHarness();
  register(harness.pi);
  const sessionStart = getHandler(harness, "session_start");
  return {
    harness,
    sessionStart,
    command: getCommand(harness, role),
    modelCommand: getCommand(harness, role + "-model"),
  };
}

function createCommandContext({ model, available = [] } = {}) {
  const notifications = [];
  return {
    notifications,
    assertNotice(expected) {
      assert.match(notifications.at(-1).message, new RegExp(RegExp.escape(expected)));
    },
    ctx: {
      cwd: repoRoot,
      model,
      modelRegistry: {
        async getAvailable() {
          return available;
        },
      },
      hasUI: true,
      ui: {
        theme: {
          fg(_kind, text) {
            return text;
          },
        },
        notify(message, level) {
          notifications.push({ message, level });
        },
        setStatus() {},
        setWidget() {},
      },
    },
  };
}

const scenarios = {
  oracle: {
    label: "Oracle",
    ref: "openai/gpt-5.5-pro",
    modelArgs: "",
    selection: "Selected gpt-5.5-pro via the hardcoded preference list for openai.",
  },
  contrarian: {
    label: "Contrarian",
    ref: "anthropic/claude-opus-4.8",
    modelArgs: "status",
    selection:
      "Selected claude-opus-4.8 via the hardcoded preference lists while preferring an opposite provider/model family.",
  },
};

async function testPreferences(t, role) {
  const { label, ref, modelArgs, selection } = scenarios[role];
  const { configPath } = setupAgentDir(t, role);
  const { harness, sessionStart, command, modelCommand } = await loadCommands(role);
  const catalog = {
    model: { provider: "openai", id: "gpt-4.1", reasoning: true },
    // Neither role should simply choose the first available model.
    available: [
      { provider: "openai", id: "gpt-5.5", reasoning: true },
      { provider: "openai", id: "gpt-5.5-pro", reasoning: true },
      { provider: "anthropic", id: "claude-opus-4.8", reasoning: true },
    ],
  };

  const preferred = catalog.available.find((model) => model.provider + "/" + model.id === ref);
  assert.ok(preferred, ref);
  const { ctx, notifications, assertNotice } = createCommandContext({
    model: catalog.model,
    available: [
      {
        ...preferred,
        thinkingLevelMap: {
          off: {},
          minimal: {},
          low: {},
          medium: null,
          high: null,
          xhigh: null,
        },
      },
      ...catalog.available.filter((model) => model !== preferred),
    ],
  });

  await sessionStart({}, ctx);

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), [
    "status",
    "model",
    "thinking",
    "clear",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thi")), ["thinking"]);
  const levels = command.getArgumentCompletions("thinking ");
  assert.equal(levels.at(0).value, "thinking auto");
  assert.ok(levels.some(({ label, value }) => label === "medium" && value === "thinking medium"));
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking m")), [
    "thinking minimal",
    "thinking medium",
    "thinking max",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking max")), [
    "thinking max",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("clear ")), [
    "clear all",
    "clear model",
    "clear thinking",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("  CLEAR  t")), [
    "clear thinking",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("model ")), ["model auto"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking low ")), []);

  await command.handler("status", ctx);
  assertNotice(`${label} defaults: model=auto, thinkingLevel=auto.`);
  assertNotice(configPath);

  await command.handler(`model ${ref}:high`, ctx);
  assert.equal(notifications.at(-1).level, "info");
  assertNotice(`${label} default model set to ${ref}.`);
  assertNotice(`model=${ref}`);
  assert.match(notifications.at(-1).message, /thinkingLevel=high/);
  const configured = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(configured.model, ref);
  assert.equal(configured.thinkingLevel, "high");

  await modelCommand.handler(modelArgs, ctx);
  assertNotice(`${label}: ${ref} (low) — Configured default ${role} model is active.`);
  assert.match(notifications.at(-1).message, /Requested thinking level high was clamped to low/);

  await command.handler("clear model", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assertNotice(`${label} defaults cleared (model).`);
  assert.match(notifications.at(-1).message, /model=auto/);
  assert.match(notifications.at(-1).message, /thinkingLevel=high/);

  await command.handler("thinking medium", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assertNotice(`${label} default thinking level set to medium.`);

  const savedPreferences = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(savedPreferences.model, undefined);
  assert.equal(savedPreferences.thinkingLevel, "medium");
  assert.equal(typeof savedPreferences.updatedAt, "string");

  const reloaded = await loadCommands(role);
  const reloadedContext = createCommandContext(catalog);

  await reloaded.sessionStart({}, reloadedContext.ctx);
  await reloaded.command.handler("status", reloadedContext.ctx);
  reloadedContext.assertNotice(`${label} defaults: model=auto, thinkingLevel=medium.`);

  await reloaded.modelCommand.handler(modelArgs, reloadedContext.ctx);
  reloadedContext.assertNotice(`${label}: ${ref} (medium) — ${selection}`);

  await reloaded.command.handler("clear", reloadedContext.ctx);
  assert.equal(reloadedContext.notifications.at(-1).level, "info");
  reloadedContext.assertNotice(`${label} defaults cleared (all).`);
  assert.match(reloadedContext.notifications.at(-1).message, /model=auto, thinkingLevel=auto\./);

  const cleared = await loadCommands(role);
  const clearedContext = createCommandContext(catalog);
  await cleared.sessionStart({}, clearedContext.ctx);
  await cleared.command.handler("status", clearedContext.ctx);
  clearedContext.assertNotice(`${label} defaults: model=auto, thinkingLevel=auto.`);

  assert.deepEqual(harness.execCalls, []);
  assert.deepEqual(reloaded.harness.execCalls, []);
  assert.deepEqual(cleared.harness.execCalls, []);
}

async function testInvalidPreferences(t, role) {
  const { configPath } = setupAgentDir(t, role);
  const { harness, sessionStart: start, command, modelCommand } = await loadCommands(role);
  const { ctx, notifications } = createCommandContext();

  for (const raw of [
    '{"model":"test/saved",',
    "[]",
    '{"model":42}',
    '{"thinkingLevel":"invalid"}',
  ]) {
    writeFileSync(configPath, raw);
    await start({}, ctx);
    await command.handler("thinking medium", ctx);
    assert.equal(readFileSync(configPath, "utf8"), raw);
    assert.equal(notifications.at(-1).level, "error");
    assert.ok(notifications.at(-1).message.includes(configPath));
  }

  rmSync(configPath);
  mkdirSync(configPath);
  await start({}, ctx);
  const error = new RegExp("could not read.*" + role + "\\.json", "i");
  await modelCommand.handler("", ctx);
  assert.match(notifications.at(-1).message, error);
  await assert.rejects(
    harness.tools.get(role).execute("call", { task: "inspect" }, undefined, undefined, ctx),
    error,
  );

  rmSync(configPath, { recursive: true });
  writeFileSync(configPath, '{"defaultModel":"test/saved:high"}');
  await start({}, ctx);
  await command.handler("thinking medium", ctx);
  const saved = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(saved.model, "test/saved");
  assert.equal(saved.thinkingLevel, "medium");
}

async function testUnsavedPreferences(t, role) {
  const { configPath } = setupAgentDir(t, role, { extensionPathConflict: true });
  const { harness, sessionStart, command } = await loadCommands(role);
  const { ctx, notifications, assertNotice } = createCommandContext();

  await sessionStart({}, ctx);
  await command.handler("thinking high", ctx);

  assert.equal(notifications.at(-1).level, "warning");
  assert.match(
    notifications.at(-1).message,
    /Preference changed for this process, but could not save/,
  );
  assertNotice(configPath);

  await command.handler("status", ctx);
  assertNotice(`${scenarios[role].label} defaults: model=auto, thinkingLevel=high.`);
  assert.deepEqual(harness.execCalls, []);
}

for (const { name: role } of sharedConsumers("shared/subagent-thinking/cli-preferences.ts")) {
  test(`${role} completes and reloads model preferences`, (t) => testPreferences(t, role));
  test(`${role} protects invalid preferences until reload`, (t) => testInvalidPreferences(t, role));
  test(`${role} keeps unsaved changes for this process`, (t) => testUnsavedPreferences(t, role));
}
