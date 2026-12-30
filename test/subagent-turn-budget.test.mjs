import assert from "node:assert/strict";
import test from "node:test";
import { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage as reply,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { createSubagentTurnBudget } from "../shared/subagent-runtime/subagent-runtime.ts";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { createRuntimeFixture } from "./support/subagent-runtime.mjs";

const roles = sharedConsumers("shared/subagent-runtime/subagent-runtime.ts")
  .map(({ name }) => name)
  .sort();
const limits = {
  "agent-workflow-audit": 12,
  "code-reviewer": 8,
  developer: 40,
  "diff-summarizer": 8,
  librarian: 10,
  "repo-scout": 8,
  "test-runner": 60,
  "triage-comments": 8,
  "web-scout": 8,
};

test("turn budget limits cover every SDK runtime consumer", () => {
  assert.deepEqual(
    Object.keys(limits).sort(),
    roles,
    "Update limits in test/subagent-turn-budget.test.mjs to match the registered SDK runtime consumers",
  );
});

async function run(t, role, responses) {
  const { run: execute, faux } = await createRuntimeFixture(t, { fallback: true });
  faux.setResponses(responses);
  const sessions = [];
  const bind = AgentSession.prototype.bindExtensions;
  t.mock.method(AgentSession.prototype, "bindExtensions", async function (...args) {
    sessions.push(this);
    return bind.apply(this, args);
  });

  const result = await execute(role);
  return {
    ...result,
    text: result.report ?? result.content[0].text,
    requests: faux.state.callCount,
    sessions,
  };
}

// A malformed request exercises Pi's automatic continuation without running any tool.
const requests = (count) =>
  Array.from({ length: count }, () => reply(fauxToolCall("read", {}), { stopReason: "toolUse" }));
const mixed = () =>
  reply(
    [
      fauxText("unfinished"),
      fauxToolCall("read", { path: "fixture.txt" }),
      fauxToolCall("read", {}),
    ],
    { stopReason: "toolUse" },
  );
const unavailable = () => reply("", { stopReason: "error", errorMessage: "404 model not found" });

function assertExhausted(result, limit) {
  assert.equal(result.requests, limit);
  assert.equal(result.details.turns, limit);
  assert.equal(result.details.status, "error");
  assert.match(result.text, new RegExp(`${limit}-turn budget`));
  assert.doesNotMatch(result.text, /late answer/);
}

for (const role of roles) {
  if (!Object.hasOwn(limits, role)) continue; // The coverage test reports missing limits.
  const limit = limits[role];
  test(`${role} accepts a final answer on turn ${limit}`, async (t) => {
    const result = await run(t, role, [...requests(limit - 1), reply("in time")]);
    assert.equal(result.requests, limit);
    assert.equal(result.details.status, "done");
    assert.match(result.text, /in time/);
  });
  test(`${role} never requests turn ${limit + 1} after invalid calls`, async (t) => {
    assertExhausted(await run(t, role, [...requests(limit), reply("late answer")]), limit);
  });
}

test("a valid answer one turn before the limit ends normally", async (t) => {
  const result = await run(t, "code-reviewer", [...requests(6), reply("early")]);
  assert.equal(result.requests, 7);
  assert.equal(result.details.status, "done");
});

test("a truncated final tool call retains its length diagnostic", async (t) => {
  const truncated = reply(fauxToolCall("read", { path: "fixture.txt" }), { stopReason: "length" });
  const result = await run(t, "code-reviewer", [...requests(7), truncated, reply("late answer")]);
  assertExhausted(result, 8);
  assert.match(result.text, /output token limit/);
});

for (const role of ["code-reviewer", "librarian"]) {
  const limit = limits[role];
  test(`${role} carries its budget and final tool guard across model fallback`, async (t) => {
    const result = await run(t, role, [
      ...requests(limit - 2),
      unavailable(),
      mixed(),
      reply("late answer"),
    ]);
    assert.equal(result.sessions.length, 2);
    assertExhausted(result, limit);
    const results = result.sessions[1].state.messages.filter((m) => m.role === "toolResult");
    assert.match(results[0].content[0].text, /disabled on final/);
  });
  test(`${role} cannot retry after the last turn`, async (t) => {
    const result = await run(t, role, [
      ...requests(limit - 1),
      unavailable(),
      reply("late answer"),
    ]);
    assert.equal(result.sessions.length, 1);
    assertExhausted(result, limit);
    assert.match(result.text, /404 model not found/);
  });
}

test("Pi cannot retry a transient error after the last turn", async (t) => {
  const transient = reply("", { stopReason: "error", errorMessage: "503 service unavailable" });
  const result = await run(t, "repo-scout", [...requests(7), transient, reply("late answer")]);
  assertExhausted(result, 8);
  assert.match(result.text, /503 service unavailable/);
});

test("the turn limit preserves Pi hooks and only overrides continuation at the limit", async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const agent = {
    async transformContext(messages, received) {
      assert.equal(received, signal);
      return [...messages, "projected"];
    },
    async finishTurn(turn, received) {
      assert.equal(this, agent);
      assert.equal(received, signal);
      calls.push(turn);
      return turn;
    },
  };
  const turns = createSubagentTurnBudget(3);
  turns.bind({ agent });
  for (const action of ["continue", "end", "continue"]) {
    assert.deepEqual(await agent.transformContext([], signal), ["projected"]);
    const turn = { action };
    const decision = await agent.finishTurn(turn, signal);
    assert.equal(calls.at(-1), turn);
    if (calls.length < 3) assert.equal(decision, turn);
    else assert.deepEqual(decision, { action: "end" });
  }
  await assert.rejects(() => agent.transformContext([], signal), /3-turn budget/);
  assert.equal(turns.used(), 3);
});

test("Pi before 0.87 keeps its stop predicate and stops at the limit", async () => {
  const agent = { shouldStopAfterTurn: (stop) => stop };
  createSubagentTurnBudget(2).bind({ agent });
  await agent.transformContext([]);
  assert.equal(agent.shouldStopAfterTurn(true), true);
  assert.equal(agent.shouldStopAfterTurn(false), false);
  await agent.transformContext([]);
  assert.equal(agent.shouldStopAfterTurn(false), true);
});
