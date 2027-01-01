import assert from "node:assert/strict";
import test from "node:test";
import {
  createExtensionHarness,
  loadExtension,
  getCommand,
  getHandler,
} from "./extension-test-helpers.mjs";

const contextCapModuleUrl = new URL("../extensions/context-cap/index.ts", import.meta.url).href;

// 400,000 tokens for the conversation and Pi's default reserve of 16,384 for the answer.
const CAPPED = 416_384;

async function loadContextCapCopy(label) {
  return (await import(`${contextCapModuleUrl}?${label}`)).default;
}

function createUI() {
  const statuses = [];
  const notifications = [];
  return {
    statuses,
    notifications,
    ui: {
      setStatus(key, value) {
        statuses.push({ key, value });
      },
      notify(message, level) {
        notifications.push({ message, level });
      },
    },
  };
}

function createContextCapContext({ model, registryModels = [] }) {
  const uiState = createUI();
  return {
    ...uiState,
    ctx: {
      model,
      hasUI: true,
      ui: uiState.ui,
      modelRegistry: {
        getAll() {
          return registryModels;
        },
      },
    },
  };
}

function createContextCapHarness(settings) {
  return settings === undefined
    ? createExtensionHarness()
    : createExtensionHarness({ getSettings: () => settings });
}

function completionValues(result) {
  return result?.map(({ value }) => value) ?? null;
}

test("context-cap caps only the active known physical model and restores it on shutdown", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const sessionShutdown = getHandler(harness, "session_shutdown");

  const activeModel = { provider: "anthropic", id: "claude-opus-4-8", contextWindow: 500_000 };
  const largeRegistryModel = { provider: "openai", id: "gpt-5.5", contextWindow: 600_000 };
  const smallRegistryModel = { provider: "openai", id: "gpt-5.5-mini", contextWindow: 128_000 };
  const { ctx } = createContextCapContext({
    model: activeModel,
    registryModels: [largeRegistryModel, smallRegistryModel],
  });

  await sessionStart({}, ctx);
  assert.equal(activeModel.contextWindow, CAPPED);
  assert.equal(
    largeRegistryModel.contextWindow,
    600_000,
    "registry inventory must not be pre-mutated",
  );
  assert.equal(smallRegistryModel.contextWindow, 128_000);

  await sessionShutdown({}, ctx);
  assert.equal(activeModel.contextWindow, 500_000);
  assert.equal(largeRegistryModel.contextWindow, 600_000);
  assert.equal(smallRegistryModel.contextWindow, 128_000);
});

test("context-cap skips virtual and incompatible windows without fabricating a routed limit", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "context-cap");
  const virtualModel = {
    provider: "pi",
    api: "pi-virtual",
    id: "router",
    contextWindow: 1_000_000,
  };
  const missingWindow = { provider: "anthropic", id: "missing-window" };
  const invalidWindow = { provider: "openai", id: "invalid-window", contextWindow: Number.NaN };

  for (const model of [virtualModel, missingWindow, invalidWindow]) {
    const { ctx, notifications } = createContextCapContext({ model, registryModels: [model] });
    await sessionStart({}, ctx);
    if (model === virtualModel) {
      assert.equal(model.contextWindow, 1_000_000);
    } else if (model === missingWindow) {
      assert.equal(Object.hasOwn(model, "contextWindow"), false);
    } else {
      assert.ok(Number.isNaN(model.contextWindow));
    }
    await command.handler("status", ctx);
    assert.match(
      notifications.at(-1).message,
      model === virtualModel ? /virtual selection/ : /unknown/,
    );
  }
});

test("context-cap restores the previous active model across selection and branch boundaries", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const modelSelect = getHandler(harness, "model_select");
  const sessionTree = getHandler(harness, "session_tree");
  const sessionShutdown = getHandler(harness, "session_shutdown");
  const first = { provider: "anthropic", id: "first", contextWindow: 500_000 };
  const second = { provider: "openai", id: "second", contextWindow: 600_000 };
  const firstCtx = createContextCapContext({ model: first }).ctx;
  const secondCtx = createContextCapContext({ model: second }).ctx;

  await sessionStart({}, firstCtx);
  assert.equal(first.contextWindow, CAPPED);
  await modelSelect({ model: second, previousModel: first }, secondCtx);
  assert.equal(first.contextWindow, 500_000);
  assert.equal(second.contextWindow, CAPPED);

  await sessionTree({}, secondCtx);
  assert.equal(second.contextWindow, CAPPED);
  await sessionShutdown({}, secondCtx);
  assert.equal(second.contextWindow, 600_000);
});

test("context-cap restores on reload and can be enabled again without stale original metadata", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const sessionShutdown = getHandler(harness, "session_shutdown");
  const command = getCommand(harness, "context-cap");
  const model = { provider: "anthropic", id: "reloadable", contextWindow: 500_000 };
  const { ctx } = createContextCapContext({ model });

  await sessionStart({}, ctx);
  assert.equal(model.contextWindow, CAPPED);
  await sessionShutdown({ reason: "reload" }, ctx);
  assert.equal(model.contextWindow, 500_000);
  await sessionStart({ reason: "reload" }, ctx);
  assert.equal(model.contextWindow, CAPPED);
  await command.handler("off", ctx);
  assert.equal(model.contextWindow, 500_000);
  await command.handler("on", ctx);
  assert.equal(model.contextWindow, CAPPED);
});

test("context-cap coordinates separately loaded instances process-wide and restores after either shutdown order", async () => {
  for (const [firstShutdown, secondShutdown] of [
    [0, 1],
    [1, 0],
  ]) {
    const firstExtension = await loadContextCapCopy(
      `shutdown-${firstShutdown}-${secondShutdown}-a`,
    );
    const secondExtension = await loadContextCapCopy(
      `shutdown-${firstShutdown}-${secondShutdown}-b`,
    );
    const firstHarness = createContextCapHarness();
    const secondHarness = createContextCapHarness();
    firstExtension(firstHarness.pi);
    secondExtension(secondHarness.pi);

    const firstStart = getHandler(firstHarness, "session_start");
    const firstShutdownHandler = getHandler(firstHarness, "session_shutdown");
    const secondStart = getHandler(secondHarness, "session_start");
    const secondShutdownHandler = getHandler(secondHarness, "session_shutdown");
    const sharedPhysical = {
      provider: "anthropic",
      id: `shared-${firstShutdown}-${secondShutdown}`,
      contextWindow: 500_000,
    };
    const firstContext = createContextCapContext({ model: sharedPhysical }).ctx;
    const secondContext = createContextCapContext({ model: sharedPhysical }).ctx;

    await firstStart({}, firstContext);
    await secondStart({}, secondContext);
    assert.equal(sharedPhysical.contextWindow, CAPPED);

    const shutdownHandlers = [firstShutdownHandler, secondShutdownHandler];
    const shutdownContexts = [firstContext, secondContext];
    await shutdownHandlers[firstShutdown]({}, shutdownContexts[firstShutdown]);
    assert.equal(
      sharedPhysical.contextWindow,
      CAPPED,
      "the remaining process-wide holder keeps the cap active",
    );
    await shutdownHandlers[secondShutdown]({}, shutdownContexts[secondShutdown]);
    assert.equal(
      sharedPhysical.contextWindow,
      500_000,
      "the final holder restores the first original window",
    );
  }
});

test("context-cap keeps the shared cap while one factory instance is disabled and reports other holders", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const firstHarness = createContextCapHarness();
  const secondHarness = createContextCapHarness();
  contextCapExtension(firstHarness.pi);
  contextCapExtension(secondHarness.pi);

  const firstStart = getHandler(firstHarness, "session_start");
  const secondStart = getHandler(secondHarness, "session_start");
  const firstShutdown = getHandler(firstHarness, "session_shutdown");
  const secondShutdown = getHandler(secondHarness, "session_shutdown");
  const firstCommand = getCommand(firstHarness, "context-cap");
  const sharedPhysical = { provider: "anthropic", id: "factory-shared", contextWindow: 500_000 };
  const firstContextState = createContextCapContext({ model: sharedPhysical });
  const secondContextState = createContextCapContext({ model: sharedPhysical });

  await firstStart({}, firstContextState.ctx);
  await secondStart({}, secondContextState.ctx);
  await firstCommand.handler("status", firstContextState.ctx);
  assert.match(firstContextState.notifications.at(-1).message, /416k\/500k effective\/original/);
  assert.match(firstContextState.notifications.at(-1).message, /compacts it above 400k tokens/);
  assert.match(
    firstContextState.notifications.at(-1).message,
    /1 other holder still holds the cap/,
  );

  await firstCommand.handler("off", firstContextState.ctx);
  assert.equal(sharedPhysical.contextWindow, CAPPED);
  await firstShutdown({}, firstContextState.ctx);
  assert.equal(sharedPhysical.contextWindow, CAPPED);
  await secondShutdown({}, secondContextState.ctx);
  assert.equal(sharedPhysical.contextWindow, 500_000);
});

test("context-cap switches one holder without releasing another instance or its model", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const firstHarness = createContextCapHarness();
  const secondHarness = createContextCapHarness();
  contextCapExtension(firstHarness.pi);
  contextCapExtension(secondHarness.pi);

  const firstStart = getHandler(firstHarness, "session_start");
  const firstModelSelect = getHandler(firstHarness, "model_select");
  const firstShutdown = getHandler(firstHarness, "session_shutdown");
  const secondStart = getHandler(secondHarness, "session_start");
  const secondShutdown = getHandler(secondHarness, "session_shutdown");
  const sharedPhysical = { provider: "anthropic", id: "switch-shared", contextWindow: 500_000 };
  const replacement = { provider: "openai", id: "replacement", contextWindow: 600_000 };
  const firstContext = createContextCapContext({ model: sharedPhysical }).ctx;
  const secondContext = createContextCapContext({ model: sharedPhysical }).ctx;
  const replacementContext = createContextCapContext({ model: replacement }).ctx;

  await secondStart({}, secondContext);
  await firstStart({}, firstContext);
  await firstModelSelect({ model: replacement, previousModel: sharedPhysical }, replacementContext);
  assert.equal(
    sharedPhysical.contextWindow,
    CAPPED,
    "the second instance still holds the shared model",
  );
  assert.equal(replacement.contextWindow, CAPPED);

  await firstShutdown({}, replacementContext);
  assert.equal(replacement.contextWindow, 600_000);
  await secondShutdown({}, secondContext);
  assert.equal(sharedPhysical.contextWindow, 500_000);
});

test("context-cap leaves an outside write alone and duplicate releases are idempotent", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createContextCapHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const sessionShutdown = getHandler(harness, "session_shutdown");
  const model = { provider: "anthropic", id: "external-write", contextWindow: 500_000 };
  const { ctx } = createContextCapContext({ model });

  await sessionStart({}, ctx);
  assert.equal(model.contextWindow, CAPPED);
  model.contextWindow = 175_000;
  await sessionShutdown({}, ctx);
  assert.equal(model.contextWindow, 175_000);
  await sessionShutdown({}, ctx);
  assert.equal(model.contextWindow, 175_000);

  const secondModel = { provider: "anthropic", id: "duplicate-release", contextWindow: 500_000 };
  const secondContext = createContextCapContext({ model: secondModel }).ctx;
  await sessionStart({}, secondContext);
  await sessionShutdown({}, secondContext);
  await sessionShutdown({}, secondContext);
  assert.equal(secondModel.contextWindow, 500_000);
});

test("context-cap branch restoration releases only this instance hold", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const firstHarness = createContextCapHarness();
  const secondHarness = createContextCapHarness();
  contextCapExtension(firstHarness.pi);
  contextCapExtension(secondHarness.pi);

  const firstStart = getHandler(firstHarness, "session_start");
  const firstTree = getHandler(firstHarness, "session_tree");
  const firstShutdown = getHandler(firstHarness, "session_shutdown");
  const secondStart = getHandler(secondHarness, "session_start");
  const secondShutdown = getHandler(secondHarness, "session_shutdown");
  const sharedPhysical = { provider: "anthropic", id: "tree-shared", contextWindow: 500_000 };
  const firstContext = createContextCapContext({ model: sharedPhysical }).ctx;
  const secondContext = createContextCapContext({ model: sharedPhysical }).ctx;

  await secondStart({}, secondContext);
  await firstStart({}, firstContext);
  await firstTree({}, firstContext);
  assert.equal(sharedPhysical.contextWindow, CAPPED);
  await firstShutdown({}, firstContext);
  assert.equal(sharedPhysical.contextWindow, CAPPED);
  await secondShutdown({}, secondContext);
  assert.equal(sharedPhysical.contextWindow, 500_000);
});

test("context-cap leaves 400,000 tokens to the conversation whatever the reserve", async () => {
  const register = await loadExtension("extensions/context-cap/index.ts");
  for (const [reserveTokens, native, window] of [
    [undefined, 1_000_000, 416_384],
    [0, 1_000_000, 400_000],
    [100_000, 1_000_000, 500_000],
    [450_000, 1_000_000, 850_000],
    // Pi compacts these at 400,000 tokens or earlier by itself.
    [undefined, 416_384, 416_384],
    [undefined, 410_000, 410_000],
    [undefined, 400_000, 400_000],
    [undefined, 128_000, 128_000],
    [100_000, 500_000, 500_000],
    [350_000, 500_000, 500_000],
  ]) {
    const harness = createContextCapHarness({ compaction: { reserveTokens } });
    register(harness.pi);
    const model = { provider: "anthropic", id: "reserve", contextWindow: native };
    const { ctx, statuses, notifications } = createContextCapContext({ model });
    await getHandler(harness, "model_select")({ model }, ctx);
    assert.equal(model.contextWindow, window, `${native} with a reserve of ${reserveTokens}`);
    const capped = window !== native;
    assert.equal(
      statuses.at(-1).value,
      capped ? `ctx cap 400k/${native / 1000}k` : undefined,
      `${native} with a reserve of ${reserveTokens}`,
    );
    await getCommand(harness, "context-cap").handler("on", ctx);
    assert.equal(statuses.at(-1).value, capped ? "ctx cap 400k" : "ctx cap ceiling 400k");
    assert.match(notifications.at(-1).message, /Context cap enabled/);
    await getHandler(harness, "session_shutdown")({}, ctx);
    assert.equal(model.contextWindow, native);
  }
});

test("context-cap shares one window between sessions with different reserves", async () => {
  const register = await loadExtension("extensions/context-cap/index.ts");
  for (const [native, both] of [
    [1_000_000, 850_000],
    // The larger reserve needs no cap here, and the smaller one's would leave it nothing.
    [500_000, 500_000],
  ]) {
    for (const start of [
      [0, 1],
      [1, 0],
    ]) {
      for (const release of [
        [0, 1],
        [1, 0],
      ]) {
        const label = `${native}, start ${start}, release ${release}`;
        const model = { provider: "anthropic", id: "mixed", contextWindow: native };
        const reserves = [16_384, 450_000];
        const sessions = reserves.map((reserveTokens) => {
          const harness = createContextCapHarness({ compaction: { reserveTokens } });
          register(harness.pi);
          return { harness, ...createContextCapContext({ model }) };
        });
        for (const at of start)
          await getHandler(sessions[at].harness, "session_start")({}, sessions[at].ctx);
        assert.equal(model.contextWindow, both, label);
        for (const reserve of reserves) assert.ok(model.contextWindow - reserve > 0, label);

        await getCommand(sessions[0].harness, "context-cap").handler("status", sessions[0].ctx);
        const threshold = `${Math.round((both - 16_384) / 1000)}k`;
        assert.match(
          sessions[0].notifications.at(-1).message,
          new RegExp(`compacts it above ${threshold} tokens`),
        );

        const [first, last] = release;
        await getHandler(sessions[first].harness, "session_shutdown")({}, sessions[first].ctx);
        const alone = Math.min(native, 400_000 + reserves[last]);
        assert.equal(model.contextWindow, alone, `${label}: the other's own window`);
        await getHandler(sessions[last].harness, "session_shutdown")({}, sessions[last].ctx);
        assert.equal(model.contextWindow, native, label);
      }
    }
  }
});

test("context-cap takes a reserve changed since into account", async () => {
  const register = await loadExtension("extensions/context-cap/index.ts");
  const settings = { compaction: { reserveTokens: 16_384 } };
  const harness = createContextCapHarness(settings);
  register(harness.pi);
  const model = { provider: "anthropic", id: "changed-reserve", contextWindow: 1_000_000 };
  const { ctx } = createContextCapContext({ model });
  await getHandler(harness, "session_start")({}, ctx);
  settings.compaction.reserveTokens = 100_000;
  await getCommand(harness, "context-cap").handler("on", ctx);
  assert.equal(model.contextWindow, 500_000);
  await getHandler(harness, "session_shutdown")({}, ctx);
  assert.equal(model.contextWindow, 1_000_000);
});

test("context-cap joins the hold of an older copy, whose cap was 350,000", async () => {
  const register = await loadExtension("extensions/context-cap/index.ts");
  const holds = globalThis[Symbol.for("pi-extensions.context-cap.model-holds.v1")];
  for (const [reserveTokens, window] of [
    [16_384, 416_384],
    [450_000, 850_000],
  ]) {
    for (const oldLeavesFirst of [true, false]) {
      const model = { provider: "anthropic", id: "older-copy", contextWindow: 350_000 };
      // What version 0.1.20 keeps, and how it lets go.
      const token = {};
      holds.set(model, { original: 1_000_000, cap: 350_000, holders: new Set([token]) });
      const oldCopyLeaves = () => {
        const hold = holds.get(model);
        hold.holders.delete(token);
        if (hold.holders.size > 0) return;
        holds.delete(model);
        if (model.contextWindow === hold.cap) model.contextWindow = hold.original;
      };
      const harness = createContextCapHarness({ compaction: { reserveTokens } });
      register(harness.pi);
      const { ctx } = createContextCapContext({ model });
      await getHandler(harness, "session_start")({}, ctx);
      assert.equal(model.contextWindow, window);

      const leaves = [oldCopyLeaves, () => getHandler(harness, "session_shutdown")({}, ctx)];
      if (!oldLeavesFirst) leaves.reverse();
      await leaves[0]();
      assert.equal(model.contextWindow, window);
      await leaves[1]();
      assert.equal(model.contextWindow, 1_000_000);
    }
  }
});

test("context-cap leaves a model with an explicit compaction override alone", async () => {
  const overriddenModel = { provider: "anthropic", id: "override-guard", contextWindow: 500_000 };
  const overrideHarness = createContextCapHarness({
    compaction: {
      reserveTokens: 16_384,
      modelOverrides: { "anthropic/override-guard": { keepRecentTokens: 20_000 } },
    },
  });
  const overrideExtension = await loadExtension("extensions/context-cap/index.ts");
  overrideExtension(overrideHarness.pi);
  const overrideStart = getHandler(overrideHarness, "session_start");
  const overrideCommand = getCommand(overrideHarness, "context-cap");
  const overrideContextState = createContextCapContext({ model: overriddenModel });
  await overrideStart({}, overrideContextState.ctx);
  assert.equal(overriddenModel.contextWindow, 500_000);
  await overrideCommand.handler("status", overrideContextState.ctx);
  assert.match(overrideContextState.notifications.at(-1).message, /modelOverrides/);
});

test("context-cap status, off, on, and toggle commands report and mutate the session model window", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "context-cap");
  const model = { provider: "anthropic", id: "claude-opus-4-8", contextWindow: 600_000 };
  const { ctx, notifications, statuses } = createContextCapContext({
    model,
    registryModels: [model],
  });

  await sessionStart({}, ctx);
  await command.handler("status", ctx);
  assert.match(notifications.at(-1).message, /Context cap is enabled\./);
  assert.match(notifications.at(-1).message, /anthropic\/claude-opus-4-8/);
  assert.match(notifications.at(-1).message, /416k\/600k effective\/original/);

  await command.handler("off", ctx);
  assert.equal(model.contextWindow, 600_000);
  assert.deepEqual(statuses.at(-1), { key: "context-cap", value: undefined });
  assert.match(
    notifications.at(-1).message,
    /Context cap disabled for this extension session \(1 active model window\(s\) restored\)\./,
  );

  await command.handler("on", ctx);
  assert.equal(model.contextWindow, CAPPED);
  assert.deepEqual(statuses.at(-1), { key: "context-cap", value: "ctx cap 400k" });
  assert.match(
    notifications.at(-1).message,
    /Context cap enabled \(1 active model window\(s\) capped\/restored\)\./,
  );

  await command.handler("toggle", ctx);
  assert.equal(model.contextWindow, 600_000);
  assert.deepEqual(statuses.at(-1), { key: "context-cap", value: undefined });
  assert.match(
    notifications.at(-1).message,
    /Context cap disabled for this extension session \(1 active model window\(s\) restored\)\./,
  );
});

test("context-cap offers completions, supports aliases, and warns on invalid usage", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "context-cap");
  const model = { provider: "anthropic", id: "claude-opus-4-8", contextWindow: 600_000 };
  const { ctx, notifications, statuses } = createContextCapContext({
    model,
    registryModels: [model],
  });

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), [
    "on",
    "off",
    "toggle",
    "status",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("  o")), ["on", "off"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("t")), ["toggle"]);

  await sessionStart({}, ctx);
  await command.handler("disable", ctx);
  assert.equal(model.contextWindow, 600_000);
  assert.deepEqual(statuses.at(-1), { key: "context-cap", value: undefined });
  assert.match(
    notifications.at(-1).message,
    /Context cap disabled for this extension session \(1 active model window\(s\) restored\)\./,
  );

  await command.handler("enable", ctx);
  assert.equal(model.contextWindow, CAPPED);
  assert.deepEqual(statuses.at(-1), { key: "context-cap", value: "ctx cap 400k" });
  assert.match(
    notifications.at(-1).message,
    /Context cap enabled \(1 active model window\(s\) capped\/restored\)\./,
  );

  await command.handler("bogus", ctx);
  assert.deepEqual(notifications.at(-1), {
    message: "Usage: /context-cap on | off | toggle | status",
    level: "warning",
  });
});

test("context-cap tolerates registry failures, reports no-model status, and skips UI updates for silent model selection", async () => {
  const contextCapExtension = await loadExtension("extensions/context-cap/index.ts");
  const harness = createExtensionHarness();
  contextCapExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const modelSelect = getHandler(harness, "model_select");
  const command = getCommand(harness, "context-cap");

  const activeModel = { provider: "openai", id: "gpt-5.5", contextWindow: 600_000 };
  const registryFailureNotifications = [];
  await sessionStart(
    {},
    {
      model: activeModel,
      hasUI: true,
      ui: {
        setStatus() {},
        notify(message, level) {
          registryFailureNotifications.push({ message, level });
        },
      },
      modelRegistry: {
        getAll() {
          throw new Error("registry unavailable");
        },
      },
    },
  );
  assert.equal(activeModel.contextWindow, CAPPED);
  assert.deepEqual(registryFailureNotifications, []);

  const noModelNotifications = [];
  await command.handler("status", {
    model: undefined,
    hasUI: true,
    ui: {
      setStatus() {},
      notify(message, level) {
        noModelNotifications.push({ message, level });
      },
    },
    modelRegistry: {
      getAll() {
        throw new Error("registry unavailable");
      },
    },
  });
  assert.deepEqual(noModelNotifications, [
    { message: "Context cap is enabled. No model selected.", level: "info" },
  ]);

  const selectedModel = { provider: "anthropic", id: "claude-opus-4-8", contextWindow: 500_000 };
  const modelSelectStatuses = [];
  await modelSelect(
    { model: selectedModel },
    {
      model: selectedModel,
      hasUI: false,
      ui: {
        setStatus(key, value) {
          modelSelectStatuses.push({ key, value });
        },
        notify() {},
      },
      modelRegistry: {
        getAll() {
          return [];
        },
      },
    },
  );
  assert.equal(selectedModel.contextWindow, CAPPED);
  assert.deepEqual(modelSelectStatuses, []);
});

test("context-cap selection and enable report the live shared window in either release order", async () => {
  const register = await loadExtension("extensions/context-cap/index.ts");
  for (const [live, window, usable] of [
    [175_000, "175k", "159k"],
    [CAPPED, "416k", "400k"],
    [450_000, "450k", "434k"],
  ]) {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      const holders = [createContextCapHarness(), createContextCapHarness()];
      for (const holder of holders) register(holder.pi);
      const model = { provider: "anthropic", id: "shared", contextWindow: 500_000 };
      const a = createContextCapContext({ model });
      const b = createContextCapContext({ model });
      await getHandler(holders[0], "session_start")({}, a.ctx);
      if (live !== CAPPED) model.contextWindow = live;
      await getHandler(holders[1], "model_select")({ model }, b.ctx);
      assert.equal(b.statuses.at(-1).value, "ctx cap " + usable + "/500k");
      const command = getCommand(holders[1], "context-cap");
      await command.handler("status", b.ctx);
      assert.ok(b.notifications.at(-1).message.includes(window + "/500k effective/original"));
      await command.handler("on", b.ctx);
      assert.equal(b.statuses.at(-1).value, "ctx cap " + usable);
      assert.equal(model.contextWindow, live);
      const contexts = [a.ctx, b.ctx];
      await getHandler(holders[order[0]], "session_shutdown")({}, contexts[order[0]]);
      assert.equal(model.contextWindow, live);
      await getHandler(holders[order[1]], "session_shutdown")({}, contexts[order[1]]);
      assert.equal(model.contextWindow, live === CAPPED ? 500_000 : live);
    }
  }
});

test("a host window change survives both holders releasing the same model", async () => {
  const cap = await loadExtension("extensions/context-cap/index.ts");
  const model = { provider: "test", id: "host-change", contextWindow: 500000 };
  const holders = [createContextCapHarness(), createContextCapHarness()];
  const { ctx } = createContextCapContext({ model });
  for (const h of holders) {
    cap(h.pi);
    await getHandler(h, "session_start")({}, ctx);
  }
  assert.equal(model.contextWindow, CAPPED);
  model.contextWindow = 175000;
  for (const h of holders) {
    await getHandler(h, "session_shutdown")({}, ctx);
    assert.equal(model.contextWindow, 175000);
  }
});
