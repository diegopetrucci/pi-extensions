import assert from "node:assert/strict";
import { createExtensionHarness } from "./extension-test-helpers.mjs";
import { getEventListeners } from "node:events";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadUtils() {
  const mod = await import(
    pathToFileURL(path.join(repoRoot, "extensions/agent-workflow-audit/index.ts")).href
  );
  return mod.__test__;
}

const usage = (input) => ({
  input,
  output: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + 5,
  cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0, total: 0.02 },
});

const zeroUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const assistant = (text, extra = {}) => ({
  role: "assistant",
  content: [{ type: "text", text }],
  stopReason: "stop",
  provider: "prov",
  model: "requested",
  usage: usage(10),
  ...extra,
});

function createCtx() {
  const ui = new Proxy({}, { get: () => () => undefined });
  return {
    cwd: os.tmpdir(),
    model: { provider: "prov", id: "requested" },
    ui,
    hasUI: false,
  };
}

function fakeSession({ onPrompt, onAbort }) {
  const listeners = new Set();
  let markStarted;
  const started = new Promise((resolve) => (markStarted = resolve));
  const session = {
    started,
    state: { messages: [] },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(event) {
      for (const fn of [...listeners]) fn(event);
    },
    listenerCount: () => listeners.size,
    prompt: () => {
      markStarted();
      return onPrompt(session);
    },
    abort: () => onAbort?.(session) ?? Promise.resolve(),
    disposed: 0,
    dispose() {
      session.disposed += 1;
      listeners.clear();
    },
  };
  return session;
}

async function run(session, { maxRunMs, ctx = createCtx(), settleWaitMs = 500 } = {}) {
  const utils = await loadUtils();
  const calls = [];
  const pi = { getThinkingLevel: () => "off", appendUsage: (r) => calls.push(r) };
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  let childModel;
  runtimeOverrides.createAgentSession = async (options) => {
    childModel = options.model;
    return { session };
  };
  if (maxRunMs) runtimeOverrides.maxRunMs = maxRunMs;
  runtimeOverrides.settleWaitMs = settleWaitMs;
  try {
    const result = await utils.runAudit(pi, ctx, { planOnly: true });
    return { calls, result, childModel };
  } finally {
    Object.assign(runtimeOverrides, saved);
  }
}

test("lifecycle: normal completion records final aggregate once, by responseModel", async () => {
  const session = fakeSession({
    onPrompt: async (s) => {
      const m = assistant("report", { responseModel: "concrete" });
      s.emit({ type: "message_end", message: m });
      s.emit({ type: "message_end", message: assistant("more", { responseModel: "concrete" }) });
      s.emit({ type: "message_end", message: assistant("req-only") });
      s.emit({
        type: "entry_appended",
        entry: {
          type: "usage",
          kind: "cache_warm",
          provider: "prov",
          model: "warm",
          usage: usage(1),
        },
      });
      s.state.messages = [m];
    },
  });
  const { calls, result } = await run(session);
  assert.equal(result.details.status, "done");
  assert.equal(calls.length, 3);
  const byModel = Object.fromEntries(calls.map((c) => [c.model, c]));
  assert.equal(byModel.concrete.usage.input, 20);
  assert.equal(byModel.requested.usage.input, 10);
  assert.equal(byModel.warm.usage.input, 1);
  assert.ok(calls.every((c) => c.kind === "subagent" && c.note === "agent-workflow-audit"));
});

test("lifecycle: compaction usage falls back to the selected model bucket", async () => {
  const session = fakeSession({
    onPrompt: async (s) => {
      s.emit({ type: "compaction_end", result: { usage: usage(7) }, aborted: false });
      s.state.messages = [assistant("ok", { usage: zeroUsage })];
    },
  });
  const { calls } = await run(session);
  assert.equal(calls.length, 1);
  assert.deepEqual(
    [calls[0].provider, calls[0].model, calls[0].usage.input],
    ["prov", "requested", 7],
  );
});

test("lifecycle: early and deferred compactions use the child model across a parent switch", async () => {
  const ctx = createCtx();
  const selected = ctx.model;
  const controller = new AbortController();
  ctx.signal = controller.signal;
  let finish;
  const session = fakeSession({
    onPrompt: async (s) => {
      s.emit({ type: "compaction_end", result: { usage: usage(3) } });
      ctx.model = { provider: "other", id: "switched" };
      controller.abort();
      await new Promise((resolve) => (finish = resolve));
      s.emit({ type: "compaction_end", result: { usage: usage(7) } });
    },
  });
  const { calls, childModel, result } = await run(session, { ctx, settleWaitMs: 1 });
  assert.equal(result.details.status, "aborted");
  assert.equal(childModel, selected);
  assert.equal(calls.length, 1);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    calls.map(({ provider, model, usage }) => [provider, model, usage.input]),
    [
      ["prov", "requested", 3],
      ["prov", "requested", 7],
    ],
  );
  assert.equal(session.disposed, 1);
});

test("lifecycle: cleanup uses the original abort signal after the parent expires", async () => {
  for (const signal of [new AbortController().signal, undefined]) {
    let expired = false;
    const ctx = {
      ...createCtx(),
      get signal() {
        if (expired) throw new Error("stale context");
        return signal;
      },
    };
    const session = fakeSession({
      onPrompt: async (s) => {
        if (signal) assert.equal(getEventListeners(signal, "abort").length, 1);
        const message = assistant("report");
        s.emit({ type: "message_end", message });
        s.state.messages = [message];
        expired = true;
      },
    });
    const { calls, result } = await run(session, { ctx });
    assert.equal(result.report, "report");
    assert.equal(calls.length, 1);
    assert.equal(session.disposed, 1);
    if (signal) assert.equal(getEventListeners(signal, "abort").length, 0);
  }
});

test("lifecycle: prompt failure still records incurred usage once", async () => {
  const session = fakeSession({
    onPrompt: async (s) => {
      s.emit({ type: "message_end", message: assistant("partial") });
      throw new Error("provider exploded");
    },
  });
  const { calls, result } = await run(session);
  assert.equal(result.details.status, "error");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 10);
});

const abortDelayMs = 30;

async function timeOutPrompt(t, session) {
  const maxRunMs = 100;
  const settleWaitMs = 500;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(performance, "now", () => Date.now());
  const pending = run(session, { maxRunMs, settleWaitMs });
  await Promise.race([session.started, pending]);
  for (const ms of [maxRunMs, abortDelayMs, settleWaitMs - abortDelayMs]) {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return pending;
}

test("lifecycle: timeout waits for abort so the final message_end is recorded once", async (t) => {
  let unsubscribedBeforeFinal = false;
  let settlePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (settlePrompt = resolve)),
    onAbort: async (s) => {
      s.emit({ type: "message_end", message: assistant("early") });
      await new Promise((r) => setTimeout(r, abortDelayMs));
      unsubscribedBeforeFinal = s.listenerCount() === 0;
      s.emit({ type: "message_end", message: assistant("aborted", { stopReason: "aborted" }) });
      settlePrompt();
    },
  });
  const { calls, result } = await timeOutPrompt(t, session);
  assert.equal(unsubscribedBeforeFinal, false);
  assert.equal(result.details.status, "error");
  assert.match(result.report, /timed out/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 20);
});

test("lifecycle: a hung abort cannot hang the command and flush still happens", async (t) => {
  const { deferredTeardowns } = await loadUtils();
  const before = deferredTeardowns.size;
  const prompt = Promise.withResolvers();
  const session = fakeSession({
    onPrompt: () => prompt.promise,
    onAbort: (s) => {
      s.emit({ type: "message_end", message: assistant("x") });
      return new Promise(() => {});
    },
  });
  try {
    const { calls, result } = await timeOutPrompt(t, session);
    assert.match(result.report, /timed out/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].usage.input, 10);
    assert.equal(session.disposed, 0);
    assert.equal(deferredTeardowns.size, before + 1);
  } finally {
    prompt.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(session.disposed, 1);
  assert.equal(deferredTeardowns.size, before);
});

test("lifecycle: late events after the timeout outcome are recorded but do not change the report", async (t) => {
  let settlePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (settlePrompt = resolve)),
    onAbort: async (s) => {
      await new Promise((r) => setTimeout(r, abortDelayMs));
      s.emit({ type: "turn_end" });
      s.emit({ type: "message_end", message: assistant("late", { stopReason: "aborted" }) });
      settlePrompt();
    },
  });
  const { calls, result } = await timeOutPrompt(t, session);
  assert.equal(result.details.turns, 0);
  assert.match(result.report, /timed out/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 10);
});

test("lifecycle: usage is flushed once before slow session disposal completes", async (t) => {
  const utils = await loadUtils();
  const calls = [];
  const pi = { getThinkingLevel: () => "off", appendUsage: (record) => calls.push(record) };
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const session = fakeSession({
    onPrompt: async (s) => {
      s.emit({ type: "message_end", message: assistant("report") });
      s.state.messages = [assistant("report")];
    },
  });
  session.extensionRunner = {
    hasHandlers: (name) => name === "session_shutdown",
    async emit() {
      entered.resolve(calls.length);
      await release.promise;
    },
  };
  t.mock.method(utils.runtimeOverrides, "createAgentSession", async () => ({ session }));
  const pending = utils.runAudit(pi, createCtx(), { planOnly: true });
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("child shutdown did not start")), 5000);
    });
    assert.equal(await Promise.race([entered.promise, timeout]), 1);
    const finished = await Promise.race([
      pending.then(() => true),
      new Promise((resolve) => setImmediate(() => resolve(false))),
    ]);
    assert.equal(finished, false, "audit must wait for child shutdown");
    assert.equal(session.disposed, 0);
    assert.equal(calls[0].usage.input, 10);
  } finally {
    clearTimeout(timer);
    release.resolve();
    await pending;
  }
  assert.equal(calls.length, 1);
  assert.equal(session.disposed, 1);
});

test("lifecycle: child settings use streaming cache warming", async () => {
  const utils = await loadUtils();
  const session = fakeSession({ onPrompt: async () => {} });
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  let settingsManager;
  runtimeOverrides.createAgentSession = async (options) => {
    settingsManager = options.settingsManager;
    return { session };
  };
  try {
    await utils.runAudit({ getThinkingLevel: () => "off", appendUsage() {} }, createCtx(), {
      planOnly: true,
    });
    assert.equal(settingsManager.getCacheWarmingMode(), "streaming");
  } finally {
    Object.assign(runtimeOverrides, saved);
  }
});

// --- Esc cancel ---
async function runWithUi({ ui, hasUI = true, isIdle, session, mode, maxRunMs = 3000 }) {
  const utils = await loadUtils();
  const calls = [];
  const pi = { getThinkingLevel: () => "off", appendUsage: (r) => calls.push(r) };
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  runtimeOverrides.createAgentSession = async () => ({ session });
  runtimeOverrides.settleWaitMs = 200;
  runtimeOverrides.maxRunMs = maxRunMs;
  const ctx = { ...createCtx(), ui, hasUI, isIdle };
  if (mode !== undefined) ctx.mode = mode;
  const promise = utils
    .runAudit(pi, ctx, { planOnly: true })
    .finally(() => Object.assign(runtimeOverrides, saved));
  return { calls, promise };
}

function fakeUi() {
  const handlers = new Set();
  return {
    handlers,
    theme: { fg: (_c, t) => t },
    setStatus() {},
    setWidget() {},
    onTerminalInput(h) {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    press: (data) => {
      for (const h of [...handlers]) {
        const r = h(data);
        if (r?.consume) return r;
      }
      return undefined;
    },
  };
}

test("esc: aborts the child, consumes input, records usage once, removes listener", async () => {
  let settlePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (settlePrompt = resolve)),
    onAbort: async (s) => {
      s.emit({ type: "message_end", message: assistant("x", { stopReason: "aborted" }) });
      settlePrompt();
    },
  });
  const ui = fakeUi();
  const { calls, promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  assert.equal(ui.handlers.size, 1);
  assert.equal(ui.press("a"), undefined);
  assert.equal(ui.press("\x1b"), undefined);
  assert.deepEqual(ui.press("\x1b"), { consume: true });
  const result = await promise;
  assert.equal(result.details.status, "aborted");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 10);
  assert.equal(ui.handlers.size, 0);
  assert.equal(ui.press("\x1b"), undefined);
});

test("esc: single press passes through; presses beyond the window only re-arm", async () => {
  let settlePrompt;
  let aborted = false;
  const session = fakeSession({
    onPrompt: (s) =>
      new Promise((resolve) => {
        settlePrompt = () => {
          s.state.messages = [assistant("done")];
          resolve();
        };
      }),
    onAbort: () => {
      aborted = true;
      return Promise.resolve();
    },
  });
  const ui = fakeUi();
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  try {
    const { promise } = await runWithUi({ ui, session, isIdle: () => true });
    await session.started;
    assert.equal(ui.press("\x1b"), undefined);
    assert.equal(aborted, false);
    offset += 5000;
    assert.equal(ui.press("\x1b"), undefined);
    assert.equal(aborted, false);
    settlePrompt();
    const result = await promise;
    assert.equal(result.details.status, "done");
  } finally {
    Date.now = realNow;
  }
});

test("esc: parentDetails sent to the session has no cancelHint", async () => {
  const utils = await loadUtils();
  const session = fakeSession({
    onPrompt: async (s) => {
      s.state.messages = [assistant("ok")];
    },
  });
  const { promise } = await runWithUi({ ui: fakeUi(), session, isIdle: () => true });
  const { details } = await promise;
  assert.equal(details.cancelHint, true);
  assert.equal(utils.toParentDetails(details).cancelHint, undefined);
});

test("plan-only command sends a summary without child history, raw status or cancel hints", async (t) => {
  const { default: register, __test__: utils } =
    await import("../extensions/agent-workflow-audit/index.ts");
  const session = fakeSession({
    async onPrompt(s) {
      s.emit({
        type: "tool_execution_start",
        toolCallId: "1",
        toolName: "read",
        args: { path: "private-tool-path" },
      });
      s.emit({ type: "tool_execution_end", toolCallId: "1", isError: false });
      s.state.messages = [assistant("audit report")];
    },
  });
  t.mock.method(utils.runtimeOverrides, "createAgentSession", async () => ({ session }));
  const harness = createExtensionHarness({
    execImpl: async () => ({ code: 0, stdout: " M private-git-path\n", stderr: "" }),
  });
  const messages = [];
  Object.assign(harness.pi, {
    registerMessageRenderer() {},
    getThinkingLevel: () => "off",
    appendUsage() {},
    sendMessage: (message) => messages.push(message),
  });
  register(harness.pi);
  await harness.commands.get("agent-workflow-audit").handler("--plan-only", {
    ...createCtx(),
    ui: fakeUi(),
    hasUI: true,
    isIdle: () => true,
    async waitForIdle() {},
  });
  assert.equal(messages.length, 1);
  const [{ content, details }] = messages;
  assert.match(content, /audit report/);
  assert.match(content, /1 dirty item\(s\) before, 1 dirty item\(s\) after/);
  assert.equal(details.toolCallCount, 1);
  assert.deepEqual(details.toolCalls, []);
  assert.equal(details.initialGitStatus, undefined);
  assert.equal(details.finalGitStatus, undefined);
  assert.equal(details.cancelHint, undefined);
  assert.doesNotMatch(JSON.stringify(messages), /private-tool-path|private-git-path/);
});

test("esc: ignored while the parent agent is streaming", async () => {
  let settlePrompt;
  let aborted = false;
  const session = fakeSession({
    onPrompt: (s) =>
      new Promise((resolve) => {
        settlePrompt = () => {
          s.state.messages = [assistant("done")];
          resolve();
        };
      }),
    onAbort: () => {
      aborted = true;
      return Promise.resolve();
    },
  });
  const ui = fakeUi();
  const { promise } = await runWithUi({ ui, session, isIdle: () => false });
  await session.started;
  assert.equal(ui.press("\x1b"), undefined);
  assert.equal(ui.press("\x1b"), undefined);
  assert.equal(aborted, false);
  settlePrompt();
  const result = await promise;
  assert.equal(result.details.status, "done");
  assert.equal(ui.handlers.size, 0);
});

test("esc: no subscription without UI or without onTerminalInput", async () => {
  for (const variant of ["noUi", "noApi"]) {
    const ui = fakeUi();
    let subscribed = false;
    const hooked =
      variant === "noUi"
        ? { ...ui, onTerminalInput: () => ((subscribed = true), () => {}) }
        : { theme: ui.theme, setStatus() {}, setWidget() {} };
    const session = fakeSession({
      onPrompt: async (s) => {
        s.state.messages = [assistant("ok")];
      },
    });
    const { promise } = await runWithUi({
      ui: hooked,
      hasUI: variant !== "noUi",
      session,
      isIdle: () => true,
    });
    const result = await promise;
    assert.equal(result.details.status, "done");
    assert.equal(result.details.cancelHint, undefined, variant);
    assert.equal(subscribed, false);
  }
});

const KITTY_PRESS = "\x1b[27;1:1u";
const KITTY_RELEASE = "\x1b[27;1:3u";

test("esc: Kitty press+release is one Esc; two presses abort", async () => {
  let settlePrompt;
  let aborted = false;
  const session = fakeSession({
    onPrompt: (s) =>
      new Promise((resolve) => {
        settlePrompt = () => {
          s.state.messages = [assistant("done")];
          resolve();
        };
      }),
    onAbort: () => {
      aborted = true;
      settlePrompt();
      return Promise.resolve();
    },
  });
  const ui = fakeUi();
  const { promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  assert.equal(ui.press(KITTY_PRESS), undefined);
  assert.equal(ui.press(KITTY_RELEASE), undefined);
  assert.equal(aborted, false);
  assert.deepEqual(ui.press(KITTY_PRESS), { consume: true });
  assert.equal(ui.press(KITTY_RELEASE), undefined);
  const result = await promise;
  assert.equal(aborted, true);
  assert.equal(result.details.status, "aborted");
});

test("esc: stuck prompt cancelled by double Esc resolves promptly with late usage", async () => {
  let releasePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (releasePrompt = resolve)),
    onAbort: async (s) => {
      await new Promise((r) => setTimeout(r, 20));
      s.emit({ type: "message_end", message: assistant("x", { stopReason: "aborted" }) });
    },
  });
  const ui = fakeUi();
  // Huge maxRunMs: only cancellation can resolve the stuck prompt.
  const { calls, promise } = await runWithUi({
    ui,
    session,
    isIdle: () => true,
    maxRunMs: 10 * 60 * 1000,
  });
  await session.started;
  ui.press("\x1b");
  ui.press("\x1b");
  let watchdog;
  try {
    // Fail fast if the cancel race regresses (otherwise this waits for maxRunMs).
    const result = await Promise.race([
      promise,
      new Promise((_, reject) => {
        watchdog = setTimeout(() => reject(new Error("audit did not resolve after Esc")), 3000);
      }),
    ]);
    assert.equal(result.details.status, "aborted");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].usage.input, 10);
  } finally {
    clearTimeout(watchdog);
    releasePrompt();
  }
});

test("esc: aborted wins over a final assistant text that settles after cancel", async () => {
  const session = fakeSession({
    onPrompt: (s) =>
      new Promise((resolve) => {
        s.state.messages = [assistant("final text")];
        s.finish = resolve;
      }),
    onAbort: async (s) => s.finish(),
  });
  const ui = fakeUi();
  const { promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  ui.press("\x1b");
  ui.press("\x1b");
  const result = await promise;
  assert.equal(result.details.status, "aborted");
});

test("esc: error before child creation removes the listener", async () => {
  const utils = await loadUtils();
  const ui = fakeUi();
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  let handlersInFactory;
  runtimeOverrides.createAgentSession = async () => {
    handlersInFactory = ui.handlers.size;
    throw new Error("boom");
  };
  try {
    const pi = { getThinkingLevel: () => "off", appendUsage() {} };
    const ctx = { ...createCtx(), ui, hasUI: true, isIdle: () => true };
    const result = await utils.runAudit(pi, ctx, { planOnly: true });
    assert.equal(handlersInFactory, 1);
    assert.equal(result.details.status, "error");
    assert.equal(ui.handlers.size, 0);
  } finally {
    Object.assign(runtimeOverrides, saved);
  }
});

test("esc: rpc mode does not subscribe or show the hint", async () => {
  const ui = fakeUi();
  let subscribed = false;
  ui.onTerminalInput = () => ((subscribed = true), () => {});
  const session = fakeSession({
    onPrompt: async (s) => {
      s.state.messages = [assistant("ok")];
    },
  });
  const { promise } = await runWithUi({ ui, session, isIdle: () => true, mode: "rpc" });
  const result = await promise;
  assert.equal(result.details.status, "done");
  assert.equal(subscribed, false);
  assert.notEqual(result.details.cancelHint, true);
});

test("esc: cancel during prompt startup re-aborts once the run starts", async () => {
  let releasePreflight;
  let abortCalls = 0;
  let started = false;
  let abortedAfterStart = false;
  const session = fakeSession({
    onPrompt: async (s) => {
      await new Promise((resolve) => (releasePreflight = resolve));
      started = true;
      s.emit({ type: "agent_start" });
      if (abortedAfterStart) return;
      // Would be a model request: usage must not be produced.
      s.emit({ type: "message_end", message: assistant("late") });
    },
    onAbort: async () => {
      abortCalls += 1;
      if (started) abortedAfterStart = true;
    },
  });
  const ui = fakeUi();
  const { calls, promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  ui.press("\x1b");
  ui.press("\x1b");
  // Preflight completes inside the settle window, after the audit is marked aborted.
  releasePreflight();
  const result = await promise;
  assert.equal(result.details.status, "aborted");
  assert.equal(abortedAfterStart, true);
  assert.equal(abortCalls, 2);
  // No model request ran, so there is no usage to record.
  assert.equal(calls.length, 0);
});

test("esc: preflight released after the settle window is aborted at start, then disposed", async () => {
  let releasePreflight;
  let abortCalls = 0;
  let modelRequests = 0;
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  const order = [];
  const session = fakeSession({
    onPrompt: async (s) => {
      await new Promise((resolve) => (releasePreflight = resolve));
      s.emit({ type: "agent_start" });
      if (abortCalls >= 2) return;
      modelRequests += 1;
      s.emit({ type: "message_end", message: assistant("late") });
    },
    onAbort: async () => {
      abortCalls += 1;
    },
  });
  session.extensionRunner = {
    hasHandlers: () => true,
    emit: async () => order.push("shutdown"),
  };
  const origDispose = session.dispose;
  session.dispose = () => (order.push("dispose"), origDispose());
  const ui = fakeUi();
  try {
    const { calls, promise } = await runWithUi({ ui, session, isIdle: () => true });
    await session.started;
    ui.press("\x1b");
    ui.press("\x1b");
    // settleWaitMs is 200: the command returns while preflight is still pending.
    const result = await promise;
    assert.equal(result.details.status, "aborted");
    assert.equal(session.disposed, 0, "disposal deferred while prompt is pending");
    assert.equal(session.listenerCount() > 0, true, "guard stays subscribed");
    // Usage emitted after runAudit returned is recorded once by the late recorder.
    session.emit({ type: "message_end", message: assistant("post", { usage: usage(77) }) });
    releasePreflight();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(abortCalls, 2);
    assert.equal(modelRequests, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].usage.input, 77);
    assert.deepEqual(order, ["shutdown", "dispose"]);
    assert.equal(session.disposed, 1);
    assert.equal(session.listenerCount(), 0);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("esc: parent session_shutdown tears down a deferred child exactly once", async () => {
  let releasePreflight;
  const order = [];
  const session = fakeSession({
    onPrompt: async () => {
      await new Promise((resolve) => (releasePreflight = resolve));
    },
  });
  session.extensionRunner = {
    hasHandlers: () => true,
    emit: async () => order.push("shutdown"),
  };
  const origDispose = session.dispose;
  session.dispose = () => (order.push("dispose"), origDispose());
  const ui = fakeUi();
  const { promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  ui.press("\x1b");
  ui.press("\x1b");
  const result = await promise;
  assert.equal(result.details.status, "aborted");
  assert.equal(session.disposed, 0);

  const mod = await import(
    pathToFileURL(path.join(repoRoot, "extensions/agent-workflow-audit/index.ts")).href
  );
  const handlers = {};
  const pi = new Proxy(
    { on: (name, fn) => (handlers[name] = fn) },
    { get: (target, key) => target[key] ?? (() => undefined) },
  );
  mod.default(pi);
  await handlers.session_shutdown({ type: "session_shutdown", reason: "quit" });
  assert.deepEqual(order, ["shutdown", "dispose"]);

  releasePreflight();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(order, ["shutdown", "dispose"]);
  assert.equal(session.disposed, 1);
});

test("esc: parent session_shutdown awaits an in-flight deferred teardown after the prompt settles", async () => {
  let releasePreflight;
  let releaseShutdown;
  const order = [];
  const session = fakeSession({
    onPrompt: async () => {
      await new Promise((resolve) => (releasePreflight = resolve));
    },
  });
  session.extensionRunner = {
    hasHandlers: () => true,
    emit: async () => {
      order.push("shutdown-start");
      await new Promise((resolve) => (releaseShutdown = resolve));
      order.push("shutdown-end");
    },
  };
  const origDispose = session.dispose;
  session.dispose = () => (order.push("dispose"), origDispose());
  const ui = fakeUi();
  const { promise } = await runWithUi({ ui, session, isIdle: () => true });
  await session.started;
  ui.press("\x1b");
  ui.press("\x1b");
  await promise;

  const mod = await import(
    pathToFileURL(path.join(repoRoot, "extensions/agent-workflow-audit/index.ts")).href
  );
  const handlers = {};
  const pi = new Proxy(
    { on: (name, fn) => (handlers[name] = fn) },
    { get: (target, key) => target[key] ?? (() => undefined) },
  );
  mod.default(pi);

  releasePreflight();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(order, ["shutdown-start"], "child shutdown is pending");

  let parentResolved = false;
  const parent = handlers
    .session_shutdown({ type: "session_shutdown", reason: "quit" })
    .then(() => (parentResolved = true));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(parentResolved, false, "parent waits for in-flight child teardown");

  releaseShutdown();
  await parent;
  assert.deepEqual(order, ["shutdown-start", "shutdown-end", "dispose"]);
  assert.equal(session.disposed, 1);
});

test("the audit reports every tool start even after its recent history fills", async () => {
  const session = fakeSession({
    onPrompt: async (s) => {
      for (let i = 0; i < 121; i++) {
        const toolCallId = String(i);
        s.emit({ type: "tool_execution_start", toolCallId, toolName: "read", args: {} });
        s.emit({ type: "tool_execution_end", toolCallId, isError: false });
      }
      s.state.messages = [assistant("ok")];
    },
  });
  const {
    result: { details, report },
  } = await run(session);
  const utils = await loadUtils();
  assert.equal(details.toolCallCount, 121);
  assert.equal(details.toolCalls.length, 120);
  assert.equal(details.toolCalls[0].id, "1");
  assert.equal(details.toolCalls.at(-1).id, "120");
  assert.match(utils.appendRunBoundary(report, details), /121 tool call/);
  const saved = utils.toParentDetails(details);
  assert.equal(saved.toolCallCount, 121);
  assert.deepEqual(saved.toolCalls, []);
});
