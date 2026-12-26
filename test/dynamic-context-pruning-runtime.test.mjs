import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import register, * as dcp from "../extensions/dynamic-context-pruning/index.ts";

const user = () => ({ role: "user", content: "next" });
const age = (n = 4) => Array.from({ length: n }, user);
const tool = (id, name = "lookup", args = {}, text = "a".repeat(1200)) => [
  { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] },
  {
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    content: [{ type: "text", text }],
    isError: false,
  },
];
const entries = (messages, prefix = "m") =>
  messages.map((message, i) => ({
    type: "message",
    id: prefix + i,
    message,
  }));
const custom = (kind, data) => ({
  type: "custom",
  customType: "dynamic-context-pruning:" + kind,
  data,
});
const decision = (id) => dcp.proposalToDecisionRecord(dcp.buildManualPruneProposal(id));

// Exercise the registered handlers with an isolated config and branch. Keep
// branch, canonical projection and actual request independently controllable.
async function session(t, branch, projected = branch) {
  const agentDir = mkdtempSync(path.join(os.tmpdir(), "pruning-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(agentDir, { recursive: true, force: true });
  });
  const commands = {},
    events = {},
    notices = [],
    selections = [];
  const ctx = {
    hasUI: true,
    sessionManager: {
      getBranch: () => branch,
      getCwd: () => agentDir,
      buildSessionProjection: () => ({
        entries: projected
          .filter((e) => e.message)
          .map((sourceEntry) => ({ sourceEntry, messages: [sourceEntry.message] })),
      }),
    },
    ui: {
      notify: (message, level) => notices.push({ message, level }),
      select: async (_, options) => {
        selections.push(options);
        return "Done";
      },
    },
  };
  const pi = {
    on: (name, handler) => (events[name] = handler),
    registerCommand: (name, { handler }) => (commands[name] = handler),
    appendEntry: (customType, data) => branch.push({ type: "custom", customType, data }),
  };
  register(pi);
  await events.session_start({}, ctx);
  return {
    ctx,
    notices,
    selections,
    pi,
    tree: () => events.session_tree({}, ctx),
    prune: () => commands.prune("", ctx),
    context: async (messages = dcp.sessionEntriesToMessages(projected)) =>
      (await events.context({ messages }, ctx))?.messages ?? messages,
  };
}

test("repeated calls or results are never paired, previewed, proposed, credited or applied", () => {
  const [call, result] = tool("x", "read", { path: "a", extra: "a".repeat(800) });
  const saved = decision("x");
  for (const messages of [
    [call, result, call, result],
    [{ ...call, content: [...call.content, ...call.content] }, result],
    [call, result, result],
    [call, result, call], // in flight
    [call, { ...result, isError: true }, ...age(5), ...tool("x", "other")],
  ]) {
    const index = dcp.buildToolCallPairIndex(messages);
    for (const lookup of [undefined, index]) {
      assert.deepEqual(dcp.findToolCallPairIndices(messages, "x", lookup), {});
      assert.equal(dcp.estimateDecisionSavings(messages, saved, undefined, lookup), undefined);
      assert.equal(dcp.applyPruneDecision(messages.slice(), saved, lookup).applied, false);
    }
    assert.deepEqual(dcp.buildPrunableItems(messages, new Map(), new Set()), []);
    const input = {
      messages: [...messages, ...age(5)],
      config: dcp.defaultConfig(),
      persistedDecisions: [saved],
      knownIdempotencyKeys: new Set(),
    };
    for (const strategy of dcp.STRATEGIES) assert.deepEqual(strategy.propose(input), []);
    const output = dcp.runDynamicContextPruningPipeline(input);
    assert.deepEqual(output.messages, input.messages);
    assert.deepEqual(output.newlyAppliedStats, []);
  }
});

test("hidden ID reuse cannot redirect a saved prune or restore, including after a branch switch", async (t) => {
  const saved = decision("x");
  const visible = entries([user(), ...tool("x", "other"), ...age()]);
  const branch = [...entries(tool("x"), "old"), custom("decision", saved), ...visible];
  const s = await session(t, branch, visible);
  assert.deepEqual(await s.context(), dcp.sessionEntriesToMessages(visible));
  await s.prune();
  assert.equal(s.selections.length, 0);
  branch.push(custom("restore", dcp.buildRestoreRecord(saved.idempotencyKey)));
  await s.tree();
  await s.prune();
  assert.equal(s.selections.length, 0);

  branch.splice(0, branch.length, ...visible, custom("decision", saved));
  await s.tree();
  assert.match((await s.context())[2].content[0].text, /pruned by/);
  await s.prune();
  assert.match(s.selections[0][0], /pruned by manual/);
});

test("duplicate IDs in the request or projection alone suppress replay and automatic proposals", async (t) => {
  const raw = entries([user(), ...tool("x"), ...tool("y"), ...age()]);
  const branch = [...raw, custom("decision", decision("x"))];
  const projected = raw.slice();
  const s = await session(t, branch, projected);
  const request = dcp.sessionEntriesToMessages(raw);
  const extra = tool("x")[0];
  assert.deepEqual(await s.context([...request, extra]), [...request, extra]);
  projected.push(...entries([extra], "more"));
  assert.deepEqual(await s.context(request), request);
  await s.prune();
  assert.equal(s.selections[0].length, 2);
  assert.match(s.selections[0][0], /not pruned/);
  assert.equal(branch.length, raw.length + 1);
});

test("nested path arguments protect all automatic strategies, replay and both halves in simulations", async () => {
  const { computeSimulatedRangeExclusions } =
    await import("../extensions/dynamic-context-pruning/scripts/benchmark.mjs");
  const config = dcp.defaultConfig();
  config.gate.mode = "off";
  config.protections.pathGlobs.push("**/private-?");
  const args = { path: "a", edits: [{ oldText: "/repo/.env" }], text: "x".repeat(900) };
  const [call, result] = tool("x", "read", args);
  const messages = [
    user(),
    call,
    { ...result, isError: true },
    ...tool("y", "read", args),
    ...tool("z", "lookup", { nested: [[[{ path: "folder/private-1" }]]] }),
    ...tool("ordinary"),
    ...age(5),
  ];
  const input = { messages, config, persistedDecisions: [], knownIdempotencyKeys: new Set() };
  for (const strategy of dcp.STRATEGIES) assert.ok(strategy.propose(input).length);
  assert.deepEqual(dcp.runDynamicContextPruningPipeline(input).messages, messages);
  const replay = dcp.runDynamicContextPruningPipeline({
    ...input,
    persistedDecisions: [decision("x"), decision("z")],
  });
  assert.deepEqual(replay.messages, messages);
  assert.deepEqual(replay.newlyAppliedStats, []);
  const excluded = computeSimulatedRangeExclusions(
    messages,
    dcp.buildToolCallPairIndex(messages),
    config.protections,
  );
  assert.deepEqual(excluded.slice(1, 9), [true, true, true, true, true, true, false, false]);
});
