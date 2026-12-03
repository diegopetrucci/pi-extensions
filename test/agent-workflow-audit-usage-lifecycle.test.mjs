import assert from "node:assert/strict";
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

// Fake child session: `script(session, emit)` drives prompt/abort behavior.
function fakeSession({ onPrompt, onAbort }) {
  const listeners = new Set();
  const session = {
    state: { messages: [] },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(event) {
      for (const fn of [...listeners]) fn(event);
    },
    listenerCount: () => listeners.size,
    prompt: () => onPrompt(session),
    abort: () => onAbort?.(session) ?? Promise.resolve(),
    dispose() {},
  };
  return session;
}

async function run(session, { maxRunMs } = {}) {
  const utils = await loadUtils();
  const calls = [];
  const pi = { getThinkingLevel: () => "off", appendUsage: (r) => calls.push(r) };
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  runtimeOverrides.createAgentSession = async () => ({ session });
  if (maxRunMs) runtimeOverrides.maxRunMs = maxRunMs;
  runtimeOverrides.settleWaitMs = 500;
  try {
    const result = await utils.runAudit(pi, createCtx(), { planOnly: true });
    return { calls, result };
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

test("lifecycle: timeout waits for abort so the final message_end is recorded once", async () => {
  let unsubscribedBeforeFinal = false;
  let settlePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (settlePrompt = resolve)),
    onAbort: async (s) => {
      s.emit({ type: "message_end", message: assistant("early") });
      await new Promise((r) => setTimeout(r, 30));
      unsubscribedBeforeFinal = s.listenerCount() === 0;
      s.emit({ type: "message_end", message: assistant("aborted", { stopReason: "aborted" }) });
      settlePrompt();
    },
  });
  const { calls, result } = await run(session, { maxRunMs: 20 });
  assert.equal(unsubscribedBeforeFinal, false);
  assert.equal(result.details.status, "error");
  assert.match(result.report, /timed out/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 20);
});

test("lifecycle: a hung abort cannot hang the command and flush still happens", async () => {
  const session = fakeSession({
    onPrompt: () => new Promise(() => {}),
    onAbort: (s) => {
      s.emit({ type: "message_end", message: assistant("x") });
      return new Promise(() => {});
    },
  });
  const { calls } = await run(session, { maxRunMs: 10 });
  assert.equal(calls.length, 1);
});

test("lifecycle: late events after the timeout outcome are recorded but do not change the report", async () => {
  let settlePrompt;
  const session = fakeSession({
    onPrompt: () => new Promise((resolve) => (settlePrompt = resolve)),
    onAbort: async (s) => {
      await new Promise((r) => setTimeout(r, 30));
      s.emit({ type: "turn_end" });
      s.emit({ type: "message_end", message: assistant("late", { stopReason: "aborted" }) });
      settlePrompt();
    },
  });
  const { calls, result } = await run(session, { maxRunMs: 20 });
  assert.equal(result.details.turns, 0);
  assert.match(result.report, /timed out/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usage.input, 10);
});

test("lifecycle: usage is flushed once before slow session disposal completes", async () => {
  const utils = await loadUtils();
  const calls = [];
  let markAppended;
  const appended = new Promise((resolve) => (markAppended = resolve));
  const pi = {
    getThinkingLevel: () => "off",
    appendUsage: (r) => {
      calls.push(r);
      markAppended();
    },
  };
  const session = fakeSession({
    onPrompt: async (s) => {
      s.emit({ type: "message_end", message: assistant("report") });
      s.state.messages = [assistant("report")];
    },
  });
  session.extensionRunner = { hasHandlers: () => true, emit: () => new Promise(() => {}) };
  const { runtimeOverrides } = utils;
  const saved = { ...runtimeOverrides };
  runtimeOverrides.createAgentSession = async () => ({ session });
  try {
    const pending = utils.runAudit(pi, createCtx(), { planOnly: true });
    let finished = false;
    pending.then(() => (finished = true));
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("appendUsage was not called within 5s before disposal")),
        5000,
      );
    });
    try {
      await Promise.race([appended, timeout]);
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setImmediate(r));
    assert.equal(finished, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].usage.input, 10);
  } finally {
    Object.assign(runtimeOverrides, saved);
  }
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
