import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { createSubagentRun } from "../shared/subagent-runtime/subagent-runtime.ts";
import { AgentSession, DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createRuntimeFixture, tools } from "./support/subagent-runtime.mjs";

test("a loader that consumed the entire budget cannot start a child", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const reload = DefaultResourceLoader.prototype.reload;
  const now = performance.now.bind(performance);
  let elapsed = 0;
  t.mock.method(performance, "now", () => now() + elapsed);
  t.mock.method(DefaultResourceLoader.prototype, "reload", async function (...args) {
    await reload.apply(this, args);
    elapsed += 3600001;
  });
  const binds = t.mock.method(AgentSession.prototype, "bindExtensions");
  for (const role of [...tools, "agent-workflow-audit"]) {
    faux.setResponses([fauxAssistantMessage("too late")]);
    const result = await run(role);
    assert.equal(result.details.status, "error", role);
    assert.match(result.details.error ?? result.report, /timed out/, role);
    assert.equal(binds.mock.callCount(), 0, role);
  }
});

for (const role of ["code-reviewer", "librarian"]) {
  test(role + " shares a deadline across models", async (t) => {
    const { run, faux } = await createRuntimeFixture(t, { fallback: true });
    const now = performance.now.bind(performance);
    const amount = role === "librarian" ? 600000 : 480000;
    let elapsed = 0;
    t.mock.method(performance, "now", () => now() + elapsed);
    for (const fraction of [0.25, 0.75]) {
      faux.setResponses([
        () => {
          elapsed += amount * fraction;
          return fauxAssistantMessage("", {
            stopReason: "error",
            errorMessage: "404 model not found",
          });
        },
        () => {
          elapsed += amount * fraction;
          return fauxAssistantMessage("second candidate");
        },
      ]);
      const result = await run(role);
      assert.equal(result.details.status, fraction < 0.5 ? "done" : "error");
      if (fraction > 0.5) assert.match(result.details.error ?? result.report, /timed out/);
    }
  });
}

test("late creation is retired exactly once without binding or starting a retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const guard = createSubagentRun("child", 100);
  const created = Promise.withResolvers();
  const released = Promise.withResolvers();
  const events = [];
  const starting = guard.step(
    () => created.promise,
    async (value) => {
      events.push(value);
    },
  );
  t.mock.timers.tick(100);
  await assert.rejects(starting, /timed out/);
  await guard.cleanup(async () => {
    events.push("release");
    released.resolve();
  });
  await assert.rejects(
    guard.step(async () => events.push("retry")),
    /timed out/,
  );
  assert.deepEqual(events, []);
  created.resolve("dispose");
  await released.promise;
  assert.deepEqual(events, ["dispose", "release"]);
});

test("binding that outlives the deadline releases resources only after shutdown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const guard = createSubagentRun("child", 100);
  const bound = Promise.withResolvers();
  const shutdown = Promise.withResolvers();
  const released = Promise.withResolvers();
  const events = [];
  const binding = guard.bind({
    bindExtensions: () => bound.promise,
    abort: async () => {
      events.push("stop");
      throw Error("already closed");
    },
  });
  t.mock.timers.tick(100);
  await assert.rejects(binding, /timed out/);
  await guard.cleanup(async () => {
    events.push("shutdown");
    await shutdown.promise;
    events.push("dispose");
  });
  await guard.cleanup(async () => {
    events.push("release");
    released.resolve();
  });
  assert.deepEqual(events, ["stop"]);
  bound.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["stop", "shutdown"]);
  shutdown.resolve();
  await released.promise;
  assert.deepEqual(events, ["stop", "shutdown", "dispose", "release"]);
});

test("slow shutdown returns control at a bounded wait but retains ownership", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const limit of [100, 60000]) {
    const guard = createSubagentRun("child", limit);
    const shutdown = Promise.withResolvers();
    const events = [];
    const closing = guard.cleanup(async () => {
      await shutdown.promise;
      events.push("disposed");
    });
    t.mock.timers.tick(Math.min(limit, 10000));
    await closing;
    await guard.cleanup(async () => {
      events.push("released");
    });
    assert.deepEqual(events, []);
    shutdown.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["disposed", "released"]);
  }
});

test("a prompt can reserve final usage time without exceeding a short run deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(performance, "now", () => Date.now());
  const guard = createSubagentRun("child", 100);
  const prompt = Promise.withResolvers();
  const events = [];
  const child = {
    abort() {
      events.push("abort");
      throw new Error("already closed");
    },
  };
  const running = assert
    .rejects(
      guard.prompt(child, () => prompt.promise, 1000),
      /timed out/,
    )
    .then(() => events.push("returned"));
  t.mock.timers.tick(49);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, []);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["abort"]);
  t.mock.timers.tick(50);
  await running;
  await guard.cleanup(async () => events.push("dispose"));
  assert.deepEqual(events, ["abort", "returned"]);
  prompt.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["abort", "returned", "dispose"]);
});

test("completing exactly at the deadline loses to expiry", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const guard = createSubagentRun("child", 100);
  await guard.step(async () => {
    now = 99;
  });
  await assert.rejects(
    guard.step(async () => {
      now = 100;
    }),
    /timed out/,
  );
});

test("preflight cannot launch a model request after expiry before the timer callback", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const validate = AgentSession.prototype._validateModelAndAuth;
  t.mock.method(AgentSession.prototype, "_validateModelAndAuth", async function (...args) {
    await validate.apply(this, args);
    now += 3600001;
  });
  for (const role of ["developer", "agent-workflow-audit"]) {
    faux.setResponses([fauxAssistantMessage("too late")]);
    const result = await run(role);
    assert.match(result.details.error ?? result.report, /timed out/);
    assert.equal(faux.state.callCount, 0);
  }
});

test("a late tool request cannot start a write or another turn", async (t) => {
  const { run, faux, marker } = await createRuntimeFixture(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  faux.setResponses([
    () => {
      now += 3600001;
      return fauxAssistantMessage(fauxToolCall("write", { path: marker, content: "late" }), {
        stopReason: "toolUse",
      });
    },
    fauxAssistantMessage("too late"),
  ]);
  const result = await run("developer");
  assert.match(result.details.error, /timed out/);
  assert.equal(existsSync(marker), false);
  assert.equal(faux.state.callCount, 1);
});

test("a rejecting child abort cannot allow work after caller cancellation", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const controller = new AbortController();
  const validate = AgentSession.prototype._validateModelAndAuth;
  t.mock.method(AgentSession.prototype, "_validateModelAndAuth", async function (...args) {
    await validate.apply(this, args);
    controller.abort();
  });
  t.mock.method(AgentSession.prototype, "abort", async () => {
    throw Error("child abort failed");
  });
  faux.setResponses([fauxAssistantMessage("too late")]);
  const result = await run("developer", controller);
  assert.equal(result.details.status, "aborted");
  assert.equal(faux.state.callCount, 0);
});

test("Librarian reports cancellation or expiry during model selection without creating a workspace", async (t) => {
  const { load } = await createRuntimeFixture(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const status of ["error", "aborted"]) {
    const controller = new AbortController();
    const { ctx, tool, params, shutdown } = await load("librarian", controller.signal);
    try {
      ctx.modelRegistry.getAvailable = async () => {
        if (status === "aborted") controller.abort();
        else now += 600001;
        throw Error("model not found");
      };
      const result = await tool.execute("id", params, controller.signal, undefined, ctx);
      assert.equal(result.details.status, status);
      assert.equal(result.details.workspace, undefined);
      if (status === "error") assert.match(result.details.error, /timed out/);
    } finally {
      await shutdown();
    }
  }
});

test("cancelled preflight has a bounded wait even if Pi never settles its abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const guard = createSubagentRun("child", 60000);
  const release = Promise.withResolvers();
  const disposed = Promise.withResolvers();
  const child = { abort: () => new Promise(() => {}) };
  const active = guard.prompt(child, () => release.promise);
  guard.stop(child);
  t.mock.timers.tick(1000);
  await assert.rejects(active, /Aborted/);
  await guard.cleanup(async () => disposed.resolve());
  release.resolve();
  await disposed.promise;
});
