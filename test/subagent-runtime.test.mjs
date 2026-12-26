import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { AgentSession } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createRuntimeFixture, tools } from "./support/subagent-runtime.mjs";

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
    if (ms === 1800000) {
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
