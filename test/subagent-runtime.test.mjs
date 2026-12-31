import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { AgentSession, DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { createRuntimeFixture, tools } from "./support/subagent-runtime.mjs";

test("SDK roles mark only their own failed tool results as errors", async (t) => {
  const { load } = await createRuntimeFixture(t);
  for (const role of tools) {
    const { tool, toolResult, shutdown } = await load(role);
    t.after(shutdown);
    const toolName = tool.name;
    const details = { status: "error" };
    assert.deepEqual(await toolResult({ toolName, details }), { isError: true }, role);
    assert.equal(await toolResult({ toolName: "unrelated", details }), undefined, role);
    assert.equal(await toolResult({ toolName }), undefined, role);
    for (const status of ["running", "done", "aborted"])
      assert.equal(await toolResult({ toolName, details: { status } }), undefined, role);
  }
});

const singleModelRoles = sharedConsumers("shared/subagent-runtime/single-model.ts").map(
  ({ name }) => name,
);

test("single-model roles reject truncated text but account for its usage once", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const bind = AgentSession.prototype.bindExtensions;
  const replies = [];
  t.mock.method(AgentSession.prototype, "bindExtensions", async function (...args) {
    await bind.apply(this, args);
    this.subscribe((event) => {
      if (event.type === "message_end" && event.message.role === "assistant")
        replies.push(event.message.usage);
    });
  });
  for (const role of singleModelRoles) {
    replies.length = 0;
    faux.setResponses([() => fauxAssistantMessage("partial answer", { stopReason: "length" })]);
    const result = await run(role);
    assert.equal(result.details.status, "error", role);
    assert.doesNotMatch(result.content[0].text, /partial answer/, role);
    assert.equal(replies.length, 1, role);
    assert.ok(replies[0].output > 0, role);
    assert.deepEqual(result.usage, replies[0], role);
  }
});

test("single-model roles dispose a session exactly once when extension binding fails", async (t) => {
  const { run } = await createRuntimeFixture(t);
  const bind = AgentSession.prototype.bindExtensions;
  t.mock.method(AgentSession.prototype, "bindExtensions", async function (...args) {
    await bind.apply(this, args);
    throw new Error("failed after binding");
  });
  const dispose = t.mock.method(AgentSession.prototype, "dispose");
  const prompt = t.mock.method(AgentSession.prototype, "prompt");
  for (const role of singleModelRoles) {
    const before = dispose.mock.callCount();
    const result = await run(role);
    assert.equal(result.details.status, "error", role);
    assert.match(result.content[0].text, /failed after binding/, role);
    assert.equal(prompt.mock.callCount(), 0, role);
    assert.equal(dispose.mock.callCount(), before + 1, role);
  }
});

test("cancelling during Pi prompt preflight prevents the first provider call and tool execution", async (t) => {
  const { run, faux, marker } = await createRuntimeFixture(t);
  let controller;
  const validate = AgentSession.prototype._validateModelAndAuth;
  t.mock.method(AgentSession.prototype, "_validateModelAndAuth", function (...args) {
    const pending = validate.apply(this, args);
    controller?.abort();
    return pending;
  });
  for (const role of tools) {
    controller = new AbortController();
    let requests = 0;
    faux.setResponses([
      () => {
        requests++;
        return role === "developer"
          ? fauxAssistantMessage(fauxToolCall("write", { path: marker, content: "late" }), {
              stopReason: "toolUse",
            })
          : fauxAssistantMessage("unexpected");
      },
      () => fauxAssistantMessage("unexpected"),
    ]);
    await run(role, controller);
    assert.ok(controller.signal.aborted, role);
    assert.equal(requests, 0, role);
    assert.equal(existsSync(marker), false);
  }
  controller = undefined;
  faux.setResponses([
    () =>
      fauxAssistantMessage(fauxToolCall("write", { path: marker, content: "control" }), {
        stopReason: "toolUse",
      }),
    () => fauxAssistantMessage("completed"),
  ]);
  assert.equal((await run("developer", new AbortController())).details.status, "done");
  assert.equal(existsSync(marker), true);
});

test("a prompt released after timeout stays guarded until a single disposal", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const release = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const disposed = Promise.withResolvers();
  const validate = AgentSession.prototype._validateModelAndAuth;
  t.mock.method(AgentSession.prototype, "_validateModelAndAuth", async function (...args) {
    await validate.apply(this, args);
    entered.resolve();
    await release.promise;
  });
  const dispose = AgentSession.prototype.dispose;
  const calls = t.mock.method(AgentSession.prototype, "dispose", function () {
    disposed.resolve();
    return dispose.call(this);
  });
  const timer = globalThis.setTimeout;
  let expire;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => {
    if (ms > 1700000 && ms <= 1800000) {
      expire = fn;
      return;
    }
    return timer(fn, ms, ...args);
  });
  let requests = 0;
  faux.setResponses([
    () => {
      requests++;
      return fauxAssistantMessage("unexpected");
    },
  ]);
  const result = run("developer", new AbortController());
  await entered.promise;
  expire();
  assert.match((await result).details.error, /timed out/);
  assert.equal(calls.mock.callCount(), 0);
  release.resolve();
  await disposed.promise;
  assert.equal(requests, 0);
  assert.equal(calls.mock.callCount(), 1);
});

test("pre-cancelled roles skip loading and cancellation in reload prevents binding", async (t) => {
  const { run } = await createRuntimeFixture(t);
  const reload = DefaultResourceLoader.prototype.reload;
  let controller;
  const loads = t.mock.method(DefaultResourceLoader.prototype, "reload", function (...args) {
    controller.abort();
    return reload.apply(this, args);
  });
  const binds = t.mock.method(AgentSession.prototype, "bindExtensions");
  for (const role of [...tools, "agent-workflow-audit"]) {
    controller = new AbortController();
    controller.abort();
    const before = loads.mock.callCount();
    const pre = await run(role, controller);
    assert.equal(pre.details.status, "aborted", role);
    assert.equal(loads.mock.callCount(), before, role);
    controller = new AbortController();
    const result = await run(role, controller);
    assert.equal(result.details.status, "aborted", role);
    assert.equal(loads.mock.callCount(), before + 1, role);
    assert.equal(binds.mock.callCount(), 0, role);
  }
});

test("Code Reviewer shuts down and disposes a failed bind without prompting", async (t) => {
  const { run } = await createRuntimeFixture(t);
  const events = [];
  const bind = AgentSession.prototype.bindExtensions;
  t.mock.method(AgentSession.prototype, "bindExtensions", async function (...args) {
    await bind.apply(this, args);
    const runner = this.extensionRunner;
    t.mock.method(runner, "hasHandlers", (name) => name === "session_shutdown");
    t.mock.method(runner, "emit", async (event) => {
      events.push(event.type);
    });
    throw new Error("failed after binding");
  });
  const dispose = AgentSession.prototype.dispose;
  t.mock.method(AgentSession.prototype, "dispose", function () {
    events.push("dispose");
    return dispose.call(this);
  });
  const prompt = t.mock.method(AgentSession.prototype, "prompt");
  const result = await run("code-reviewer");
  assert.equal(result.details.status, "error");
  assert.match(result.content[0].text, /failed after binding/);
  assert.equal(prompt.mock.callCount(), 0);
  assert.deepEqual(events, ["session_shutdown", "dispose"]);
});

test("cancelled Code Reviewer does not bind a fallback after an unavailable model", async (t) => {
  const { run } = await createRuntimeFixture(t, { fallback: true });
  let controller;
  const binds = t.mock.method(AgentSession.prototype, "bindExtensions");
  t.mock.method(AgentSession.prototype, "prompt", async function () {
    controller?.abort();
    throw new Error("model not found");
  });
  assert.equal((await run("code-reviewer")).details.status, "error");
  assert.equal(binds.mock.callCount(), 2);
  controller = new AbortController();
  assert.equal((await run("code-reviewer", controller)).details.status, "aborted");
  assert.equal(binds.mock.callCount(), 3);
});

test("caller cancellation wins at turn_end even with a complete answer", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const bind = AgentSession.prototype.bindExtensions;
  let controller;
  t.mock.method(AgentSession.prototype, "bindExtensions", async function (...args) {
    await bind.apply(this, args);
    this.subscribe((event) => {
      if (event.type === "turn_end" && event.message.stopReason === "stop") controller.abort();
    });
  });
  for (const role of tools) {
    controller = new AbortController();
    const updates = [];
    faux.setResponses([() => fauxAssistantMessage("late final")]);
    const result = await run(role, controller, updates);
    assert.ok(controller.signal.aborted, role);
    assert.equal(result.details.status, "aborted", role);
    assert.doesNotMatch(result.content[0].text, /late final/, role);
    const stopped = updates.findIndex(([status]) => status === "aborted");
    assert.notEqual(stopped, -1, role);
    for (const [status, text] of updates.slice(stopped)) {
      assert.equal(status, "aborted", role);
      assert.doesNotMatch(text, /late final/, role);
    }
  }
});

for (const projectTrusted of [false, true]) {
  test(`isolated sessions preserve projectTrusted=${projectTrusted} and reuse settings across fresh transcripts`, async () => {
    const { isolatedSession } = await import("../shared/subagent-runtime/isolated-session.ts");
    const { sessionOptions } = isolatedSession({}, process.cwd(), projectTrusted, {
      extensionFactories: [],
      systemPromptOverride: () => "test",
    });
    const a = sessionOptions(),
      b = sessionOptions();
    assert.equal(a.settingsManager.isProjectTrusted(), projectTrusted);
    assert.equal(a.settingsManager.getCacheWarmingMode(), "streaming");
    assert.equal(a.resourceLoader, b.resourceLoader);
    assert.equal(a.settingsManager, b.settingsManager);
    assert.notEqual(a.sessionManager, b.sessionManager);
  });
}
