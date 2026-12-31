import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import register, * as dcp from "../extensions/dynamic-context-pruning/index.ts";
import { setAgentDirEnv } from "./support/environment.mjs";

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
const configured = new WeakSet();
function configureSession(t) {
  if (configured.has(t)) return;
  configured.add(t);
  const agentDir = mkdtempSync(path.join(os.tmpdir(), "pruning-"));
  setAgentDirEnv(t, agentDir);
  t.after(() => rmSync(agentDir, { recursive: true, force: true }));
}
async function session(t, branch, projected = branch) {
  configureSession(t);
  const agentDir = process.env.PI_CODING_AGENT_DIR;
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
    reload: () => events.session_start({}, ctx),
    command: (args) => commands["context-pruning"](args, ctx),
    async stats() {
      await commands["context-pruning"]("stats", ctx);
      return notices.at(-1).message;
    },
    async pick(index = 0, confirm = () => true) {
      let picked = false;
      ctx.ui.select = async (_, options) => {
        selections.push(options);
        if (picked) return "Done";
        picked = true;
        return options[index];
      };
      ctx.ui.confirm = confirm;
      await commands.prune("", ctx);
    },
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

test("mismatched and backwards results are never prune targets or proof of duplicates", async (t) => {
  const [call, result] = tool("x");
  for (const invalid of [
    [tool("x", "todo")[0], result],
    [call, { ...result, toolName: "different" }],
    [result, call],
  ]) {
    const messages = [user(), ...invalid, ...tool("y"), ...age()];
    const config = dcp.defaultConfig();
    assert.deepEqual(dcp.findToolCallPairIndices(messages, "x"), {});
    assert.equal(dcp.estimateDecisionSavings(messages, decision("x")), undefined);
    assert.deepEqual(dcp.dedupeStrategy.propose({ messages, config }), []);
    assert.deepEqual(
      dcp.dedupeStrategy.propose({ messages: [...tool("y"), ...invalid], config }),
      [],
    );
    const branch = [...entries(messages), custom("decision", decision("x"))];
    const s = await session(t, branch);
    assert.deepEqual(await s.context(), messages);
    await s.prune();
    assert.equal(s.selections[0].length, 2);
    assert.match(s.selections[0][0], /lookup.*not pruned/);
    assert.deepEqual(writes(branch), ["decision"]);
  }

  // Parallel calls may return out of order. Name matching follows tool protections.
  const [other, otherResult] = tool("y");
  const parallel = [
    { ...call, content: [...call.content, ...other.content] },
    otherResult,
    { ...result, toolName: " LOOKUP " },
  ];
  assert.equal(dcp.collectCompletedToolCallOccurrences(parallel).length, 2);
  assert.equal(dcp.applyPruneDecision(parallel, decision("x")).applied, true);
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

function failOnce(s, kind, afterWrite = false) {
  const write = s.pi.appendEntry;
  s.pi.appendEntry = (type, data) => {
    if (type !== "dynamic-context-pruning:" + kind) return write(type, data);
    s.pi.appendEntry = write;
    if (afterWrite) write(type, data);
    throw new Error(afterWrite ? "subscriber threw" : "write failed");
  };
}
const writes = (branch) =>
  branch.filter((e) => e.customType).map((e) => e.customType.split(":").at(-1));
const automatic = () => entries([user(), ...tool("x"), ...tool("y"), ...age()]);

test("an automatic decision write retries without orphan credit even when the tail grows", async (t) => {
  const branch = automatic();
  const s = await session(t, branch);
  failOnce(s, "decision");
  assert.match((await s.context())[2].content[0].text, /pruned by/);
  assert.deepEqual(writes(branch), []);
  assert.match(await s.stats(), /0 across 0/);
  assert.ok(s.notices.some((n) => n.level === "warning"));
  branch.push(...entries([{ role: "user", content: "t".repeat(9000) }], "extra"));
  for (let i = 0; i < 3; i++) {
    assert.match((await s.context())[2].content[0].text, /pruned by/);
    await s.reload();
    assert.match(await s.stats(), /across 1 prune/);
  }
  assert.deepEqual(writes(branch), ["decision", "stats"]);
});

test("unsaved decisions stay on their original branch", async (t) => {
  const branch = automatic();
  const s = await session(t, branch);
  failOnce(s, "decision");
  await s.context();
  branch.splice(0, branch.length, ...entries([user(), ...tool("x", "other"), ...age()]));
  await s.tree();
  assert.equal((await s.context())[2].content[0].text, "a".repeat(1200));
  assert.deepEqual(writes(branch), []);
});

test("missing automatic stats recover on actual replay, including after reload", async (t) => {
  for (const reload of [false, true]) {
    const branch = automatic();
    const s = await session(t, branch);
    failOnce(s, "stats");
    await s.context();
    assert.deepEqual(writes(branch), ["decision"]);
    assert.match(await s.stats(), /0 across 0/);
    assert.ok(s.notices.some((n) => n.level === "warning"));
    if (reload) await s.reload();
    assert.match((await s.context())[2].content[0].text, /pruned by/);
    await s.context();
    assert.deepEqual(writes(branch), ["decision", "stats"]);
    assert.match(await s.stats(), /across 1 prune/);
  }
});

test("manual decision and restore failures preserve the previous state and allow retry", async (t) => {
  const branch = entries([user(), ...tool("x"), ...age()]);
  const s = await session(t, branch);
  failOnce(s, "decision");
  await s.pick();
  assert.deepEqual(writes(branch), []);
  assert.equal((await s.context())[2].content[0].text, "a".repeat(1200));
  await s.pick();
  assert.match((await s.context())[2].content[0].text, /pruned by/);
  failOnce(s, "restore");
  await s.pick();
  assert.match((await s.context())[2].content[0].text, /pruned by/);
  await s.pick();
  assert.equal((await s.context())[2].content[0].text, "a".repeat(1200));
  await s.pick();
  await s.context();
  assert.deepEqual(writes(branch), ["decision", "stats", "restore", "decision"]);
  assert.match(await s.stats(), /across 1 prune/);
  assert.equal(s.notices.filter((n) => n.level === "warning").length, 2);
});

test("manual decision remains live on a stats failure and restore stops missing credit", async (t) => {
  const branch = entries([user(), ...tool("x"), ...age()]);
  const s = await session(t, branch);
  failOnce(s, "stats");
  await s.pick();
  assert.match((await s.context())[2].content[0].text, /pruned by/);
  assert.match(s.selections.at(-1)[0], /manual/);
  assert.deepEqual(writes(branch), ["decision"]);
  assert.match(await s.stats(), /0 across 0/);
  assert.ok(s.notices.some((n) => n.level === "warning"));
  await s.pick();
  await s.context();
  assert.deepEqual(writes(branch), ["decision", "restore"]);
  await s.pick();
  await s.context();
  assert.deepEqual(writes(branch), ["decision", "restore", "decision", "stats"]);
});

test("exceptions after a durable append reconcile without duplicating decisions, stats or restores", async (t) => {
  for (const kind of ["decision", "stats", "restore"]) {
    const branch = entries([user(), ...tool("x"), ...age()]);
    const s = await session(t, branch);
    failOnce(s, kind, true);
    await s.pick();
    assert.match((await s.context())[2].content[0].text, /pruned by/);
    await s.pick();
    assert.equal((await s.context())[2].content[0].text, "a".repeat(1200));
    await s.reload();
    assert.match(await s.stats(), /across 1 prune/);
    assert.deepEqual(writes(branch), ["decision", "stats", "restore"]);
  }
});

test("the prune picker saves the second of two identical eligible rows", async (t) => {
  const branch = entries([user(), ...tool("dup1"), ...tool("dup2"), ...age()]);
  const s = await session(t, branch);
  await s.pick(1);
  const saved = branch.filter((entry) => entry.customType === "dynamic-context-pruning:decision");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].data.source, "manual");
  assert.equal(saved[0].data.correlation.toolCallId, "dup2");
});

test("both picker modes explain tool, path and recency protections and disallow new saves", async (t) => {
  const branch = entries([
    user(),
    ...tool("x", "todo"),
    ...tool("y", "read", { path: "demo/fixture.key" }),
    ...age(4),
    ...tool("z"),
  ]);
  const s = await session(t, branch);
  for (const i of [0, 1, 2]) {
    await s.pick(i, () => assert.fail("blocked result should not be confirmed"));
  }
  const errors = t.mock.method(console, "error", () => {});
  s.ctx.hasUI = false;
  await s.prune();
  for (const output of [errors.mock.calls[0].arguments[0], s.selections[0].join("\n")]) {
    assert.match(output, /protected tool/);
    assert.match(output, /protected path/);
    assert.match(output, /recent/);
  }
  assert.deepEqual(writes(branch), []);
});

test("in-place edits during selection invalidate a prune or restore before confirmation", async (t) => {
  for (const restore of [false, true]) {
    for (const edit of [
      (branch) => (branch[1].message.content[0].arguments.tail = "changed"),
      (branch) => (branch[2].message.content[0].text = "b".repeat(1200)),
    ]) {
      // Both edits preserve the truncated args digest and estimated token count.
      const args = { prefix: "p".repeat(100), tail: "initial" };
      const branch = entries([user(), ...tool("x", "lookup", args), ...age()]);
      if (restore) branch.push(custom("decision", decision("x")));
      const s = await session(t, branch);
      let picked = false;
      s.ctx.ui.select = async (_, options) => {
        if (picked) return "Done";
        picked = true;
        edit(branch);
        return options[0];
      };
      s.ctx.ui.confirm = () => assert.fail("stale selection was offered for confirmation");
      await s.prune();
      assert.deepEqual(writes(branch), restore ? ["decision"] : []);
      assert.ok(s.notices.some((n) => n.level === "warning"));
    }
  }
});

test("manual picker rechecks eligibility and target identity after the confirmation", async (t) => {
  for (const change of [
    (_, p) => p.splice(2, 1),
    (_, p) => (p[2].message.content[0].text = "b".repeat(1200)),
    (_, p) => (p[2].message.content[0].text = "tiny"),
    (_, p) => (p[1].message.content[0].arguments = { path: "ok.txt" }),
    (_, p) => p.pop(),
    (_, p) => p.push(...entries(tool("x"), "other")),
    (s) => s.tree(),
    (s) => s.command("off"),
  ]) {
    const branch = entries([user(), ...tool("x"), ...age()]);
    const projected = structuredClone(branch);
    const s = await session(t, branch, projected);
    await s.pick(0, async () => {
      await change(s, projected);
      return true;
    });
    assert.deepEqual(writes(branch), []);
    assert.ok(s.notices.some((n) => n.level === "warning"));
  }
});

test("manual pruning bypasses gate and size floor, credits the first application once and preserves restores when off", async (t) => {
  const branch = entries([user(), ...tool("x", "lookup", {}, "a".repeat(160)), ...age(3)]);
  const s = await session(t, branch);
  await s.pick();
  assert.deepEqual(writes(branch), []);
  branch.push(...entries([{ role: "user", content: "t".repeat(9000) }], "extra"));
  await s.pick(0, () => false);
  assert.deepEqual(writes(branch), []);
  await s.pick();
  assert.deepEqual(writes(branch), ["decision"]);
  assert.match(await s.stats(), /0 across 0/);
  await s.reload();
  await s.command("off");
  await s.prune();
  assert.match(s.selections.at(-1)[0], /pending.*disabled/);
  await s.context();
  assert.deepEqual(writes(branch), ["decision"]);
  await s.command("on");
  await s.context([user()]);
  assert.deepEqual(writes(branch), ["decision"]);
  const effective = await s.context();
  assert.match(effective[2].content[0].text, /pruned by/);
  const { tokensSavedThisCall } = dcp.computeContextSizeSnapshot(
    dcp.sessionEntriesToMessages(branch),
    effective,
  );
  assert.ok(tokensSavedThisCall > 0);
  assert.equal(branch.at(-1).data.tokensRemoved, tokensSavedThisCall);
  await s.command("off");
  await s.pick();
  await s.pick();
  assert.deepEqual(writes(branch), ["decision", "stats", "restore"]);
  await s.command("on");
  assert.equal((await s.context())[2].content[0].text, "a".repeat(160));
});

test("a saved prune remains pending under protection and can be restored while blocked", async (t) => {
  const branch = [
    ...entries([user(), ...tool("x", "todo"), ...age()]),
    custom("decision", decision("x")),
  ];
  const s = await session(t, branch);
  await s.pick();
  assert.match(s.selections[0][0], /pending.*protected tool/);
  await s.context();
  assert.deepEqual(writes(branch), ["decision", "restore"]);
});

test("dedupe and picker digests preserve own JSON __proto__ keys, including nested values", () => {
  const values = ["1", "2", "null", '{"p":1}', '[{"k":true}]'];
  const args = values.map((value) => JSON.parse('{"nested":[{"__proto__":' + value + "}]}"));
  args.push({ nested: [{}] });
  const messages = args.flatMap((arg, i) => tool("x" + i, "lookup", arg));
  const items = dcp.buildPrunableItems(messages, new Map(), new Set());
  assert.deepEqual(
    items.map((item) => JSON.parse(item.argsDigest)),
    args,
  );
  assert.deepEqual(dcp.dedupeStrategy.propose({ messages, config: dcp.defaultConfig() }), []);
  const a = JSON.parse('{"__proto__":{"b":1,"a":2},"constructor":3}');
  const b = JSON.parse('{"constructor":3,"__proto__":{"a":2,"b":1}}');
  assert.equal(dcp.buildDedupeKey("lookup", a), dcp.buildDedupeKey("lookup", b));
  assert.deepEqual(dcp.canonicalizeArguments(a), b);
  assert.equal(Object.getPrototypeOf(dcp.canonicalizeArguments(a)), Object.prototype);
});

test("replay verifies possible old __proto__ collisions, preserving manual decisions and verified matches", async (t) => {
  const proto = JSON.parse('{"__proto__":1}');
  const different = JSON.parse('{"__proto__":2}');
  const saved = dcp.proposalToDecisionRecord({
    strategyId: "dedupe",
    kind: "tool_result_content",
    toolCallId: "x",
    reason: "old duplicate",
  });
  for (const [a, b, source, applies, hideLater] of [
    [proto, different, "auto", false],
    [proto, {}, undefined, false],
    [{}, proto, undefined, false],
    [{}, proto, "auto", false, true],
    [proto, proto, undefined, true],
    [proto, different, "manual", true],
    [{ q: 1 }, different, undefined, false],
  ]) {
    const visible = entries([
      user(),
      ...tool("x", "lookup", a),
      ...tool("y", "lookup", b),
      ...age(),
    ]);
    const branch = [...visible, custom("decision", { ...saved, source })];
    if (hideLater) visible.splice(3, 2);
    const s = await session(t, branch, visible);
    await s.command("strategy dedupe off");
    await s.reload();
    const effective = await s.context();
    assert.equal(effective[2].content[0].text.includes("pruned by"), applies);
    if (!applies) {
      assert.deepEqual(writes(branch), ["decision"]);
      await s.prune();
      assert.doesNotMatch(s.selections[0][0], /pruned by/);
    }
  }
});

function legacyCollision() {
  const saved = dcp.proposalToDecisionRecord({
    strategyId: "dedupe",
    kind: "tool_result_content",
    toolCallId: "x",
    reason: "old duplicate of y",
  });
  return [
    ...entries([
      user(),
      ...tool("x"),
      ...tool("y", "lookup", JSON.parse('{"__proto__":1}')),
      ...age(),
    ]),
    custom("decision", saved),
  ];
}

test("reusing the later ID cannot erase a legacy collision or verify an exact match", async (t) => {
  for (const name of ["other", "lookup"]) {
    const branch = legacyCollision();
    const visible = branch.filter((e) => !["m3", "m4"].includes(e.id));
    const s = await session(t, branch, visible);
    assert.doesNotMatch((await s.context())[2].content[0].text, /pruned by/);
    const reuse = entries(tool("y", name), "more");
    branch.push(...reuse);
    visible.push(...reuse);
    for (const refresh of [s.tree, s.reload]) {
      await refresh();
      for (const view of [visible, branch]) {
        const messages = dcp.sessionEntriesToMessages(view);
        assert.deepEqual(await s.context(messages), messages);
      }
      await s.prune();
      assert.match(s.selections.at(-1)[0], /not pruned/);
      assert.deepEqual(writes(branch), ["decision"]);
    }
  }
});

test("a restore wins when an older rejected dedupe later gains a valid match", async (t) => {
  const branch = legacyCollision();
  const s = await session(t, branch);
  await s.pick();
  await s.pick();
  assert.deepEqual(writes(branch), ["decision", "decision", "restore"]);

  branch.push(...entries(tool("z"), "more"));
  for (const refresh of [() => {}, s.tree, s.reload]) {
    await refresh();
    assert.doesNotMatch((await s.context())[2].content[0].text, /pruned by/);
    await s.prune();
    assert.match(s.selections.at(-1)[0], /restored/);
  }
  assert.deepEqual(writes(branch), ["decision", "decision", "restore"]);

  await s.pick();
  await s.reload();
  assert.match((await s.context())[2].content[0].text, /manual prune/);
  assert.equal(branch.at(-1).data.strategyId, "manual");
  await s.pick();
  assert.doesNotMatch((await s.context())[2].content[0].text, /pruned by/);
});

test("deep JSON cannot break replay, verify a legacy match or hide healthy pairs", async (t) => {
  const branch = legacyCollision();
  const deep = JSON.parse('{"a":'.repeat(12000) + '"secret/.env"' + "}".repeat(12000));
  branch[3].message.content[0].arguments = { ["__proto__"]: deep };
  const arrays = JSON.parse('{"a":' + "[".repeat(3000) + "0" + "]".repeat(3000) + "}");
  branch.push(
    ...entries(
      [
        ...tool("a", "deep", arrays),
        ...tool("b", "deep", arrays),
        ...tool("u", "normal"),
        ...tool("v", "normal"),
        ...age(),
      ],
      "extra",
    ),
  );
  const s = await session(t, branch);
  await s.command("gate off");
  for (const refresh of [s.tree, s.reload]) {
    await refresh();
    const messages = await s.context();
    const results = messages.filter((m) => m.role === "toolResult");
    const pruned = results.filter((m) => m.content[0].text.includes("pruned by"));
    assert.deepEqual(
      pruned.map((m) => m.toolCallId),
      ["u"],
    );
    await s.prune();
    const options = s.selections.at(-1);
    assert.match(options[0], /lookup.*not pruned/);
    assert.match(options[1], /normal.*pruned by dedupe/);
    assert.equal(options.length, 4);
    assert.ok(Number.isFinite(dcp.estimateTailTokens(messages, 0)));
  }
  assert.deepEqual(writes(branch), ["decision", "decision", "stats"]);
});

test("malformed projected content skips unusable pairs without losing valid siblings or reviving omissions", async (t) => {
  const branch = entries([
    user(),
    ...tool("omit", "hidden"),
    ...tool("valid", "kept"),
    ...tool("broken"),
    ...age(),
  ]);
  const projected = structuredClone(branch.filter((e) => !["m1", "m2"].includes(e.id)));
  projected[2].message.content = [{ type: "text", text: "abcd" }];
  const s = await session(t, branch, projected);
  const errors = t.mock.method(console, "error", () => {});
  for (const index of [3, 4]) {
    const original = projected[index].message.content;
    for (const content of [
      undefined,
      null,
      {},
      [],
      [null],
      [{ type: "text", text: 42 }],
      [{ type: "image" }],
      [{ type: "toolCall", id: "broken", name: {}, arguments: {} }],
    ]) {
      projected[index].message.content = content;
      s.ctx.hasUI = true;
      await s.prune();
      const options = s.selections.at(-1);
      assert.equal(options.length, 2);
      assert.match(options[0], /kept.*~1 tok/);
      s.ctx.hasUI = false;
      await s.prune();
      assert.doesNotMatch(errors.mock.calls.at(-1).arguments[0], /hidden|lookup/);
      const messages = dcp.sessionEntriesToMessages(projected);
      const output = dcp.runDynamicContextPruningPipeline({
        messages,
        config: dcp.defaultConfig(),
        persistedDecisions: [decision("broken")],
        knownIdempotencyKeys: new Set(),
      });
      assert.deepEqual(output.messages, messages);
      assert.deepEqual(output.newlyAppliedStats, []);
      assert.equal(dcp.estimateDecisionSavings(messages, decision("broken")), undefined);
      assert.ok(Number.isFinite(output.contextSizeSnapshot.rawTokens));
    }
    projected[index].message.content = original;
  }
  assert.deepEqual(writes(branch), []);
});

test("picker refresh rejects malformed projections and broken results at confirmation", async (t) => {
  const branch = entries([user(), ...tool("omit", "hidden"), ...tool("valid", "kept"), ...age()]);
  const projected = structuredClone(branch.filter((e) => !["m1", "m2"].includes(e.id)));
  const s = await session(t, branch, projected);
  await s.pick(0, () => {
    projected[2].message.content = [null];
    return true;
  });
  assert.deepEqual(writes(branch), []);
  const count = s.selections.length;
  s.ctx.sessionManager.buildSessionProjection = () => ({
    entries: [{ sourceEntry: branch[0], messages: [null] }],
  });
  await s.prune();
  assert.equal(s.selections.length, count);
  delete s.ctx.sessionManager.buildSessionProjection;
  await s.prune();
  assert.equal(s.selections.at(-1).length, 3);
});

test("malformed blocks cannot abort live accounting or introduce a bogus dedupe match", async (t) => {
  const [call] = tool("x");
  call.content.unshift(null);
  const messages = [
    { role: "user", content: [null, { type: "text", text: 4 }] },
    { role: "assistant", content: [null, { type: "thinking", thinking: 2 }] },
    { role: "assistant", content: {} },
    call,
    tool("x")[1],
    ...tool("other", "different"),
    ...age(),
  ];
  const branch = entries(messages);
  const s = await session(t, branch);
  assert.deepEqual(await s.context(), messages);
  assert.deepEqual(writes(branch), []);
  await s.prune();
  assert.ok(s.selections[0].some((o) => o.includes("different")));
});

test("stats replay accepts own strategy labels and skips invalid savings before claiming a key", async (t) => {
  const branch = [];
  const labels = ["constructor", "toString", "__proto__", "hasOwnProperty", "custom"];
  for (const [i, strategyId] of labels.entries()) {
    for (const tokensRemoved of [-50, NaN, Infinity, -Infinity, i, 99]) {
      branch.push(
        custom("stats", { idempotencyKey: "key-" + i, strategyId, tokensRemoved, appliedAt: "t" }),
      );
    }
  }
  const s = await session(t, branch);
  for (const refresh of [s.tree, s.reload]) {
    await refresh();
    const report = await s.stats();
    assert.match(report, /Total tokens saved: 10 across 5 prune/);
    const { stats, seenKeys } = dcp.rebuildStatsStateFromEntries(branch);
    assert.equal(seenKeys.size, labels.length);
    for (const [i, label] of labels.entries()) {
      assert.equal(Object.hasOwn(stats.byStrategy, label), true);
      assert.deepEqual(stats.byStrategy[label], { tokensRemoved: i, pruneCount: 1 });
      assert.ok(report.includes(label + ": " + i + " tok saved across 1 prune"));
    }
  }
});

const file = { path: "a.txt" };
const fileRead = (id, args = file) => tool(id, "read", args);
// Append calls (followed by enough turns to leave the recency window) and
// return the request's version of the first read result.
async function extend(s, branch, ...messages) {
  branch.push(...entries([...messages, ...age()], "n" + branch.length + "-"));
  return (await s.context())[2].content;
}

test("a sent placeholder stays byte-identical when a third duplicate arrives", async (t) => {
  for (const [name, args] of [
    ["read", file],
    ["bash", { command: "npm test" }],
  ]) {
    const branch = entries([user()]);
    const s = await session(t, branch);
    const sent = await extend(s, branch, ...tool("a", name, args), ...tool("b", name, args));
    assert.match(sent[0].text, /call b\)/);
    assert.deepEqual(await extend(s, branch, ...tool("c", name, args)), sent);
  }
});

test("a named call id containing parentheses is recognised as still present", async (t) => {
  const branch = entries([user()]);
  const s = await session(t, branch);
  const id = "b (call 1)";
  const sent = await extend(s, branch, ...fileRead("a"), ...fileRead(id));
  assert.ok(sent[0].text.endsWith(`(call ${id})]`));
  assert.deepEqual(await extend(s, branch, ...fileRead("c")), sent);
});

test("a sent placeholder survives an edit after the superseding read", async (t) => {
  for (const first of [file, { ...file, limit: 5 }]) {
    const branch = entries([user()]);
    const s = await session(t, branch);
    const sent = await extend(s, branch, ...fileRead("a", first), ...fileRead("b"));
    assert.match(sent[0].text, /call b\)/);
    assert.deepEqual(await extend(s, branch, ...tool("e", "edit", file)), sent);
  }
});

test("a failed or shorter third read keeps the first read pruned", async (t) => {
  const failed = fileRead("c");
  failed[1].isError = true;
  const shorter = fileRead("c");
  shorter[1].details = { truncation: { truncated: true, outputLines: 1 } };
  for (const third of [failed, shorter]) {
    // Both with the prune already sent and with all three reads arriving at once.
    for (const sentEarlier of [true, false]) {
      const branch = entries([user()]);
      const s = await session(t, branch);
      await s.command("gate off");
      const reads = [...fileRead("a"), ...fileRead("b")];
      // The delivered range of the earlier reads must exceed the shorter third one.
      for (const message of reads)
        if (message.role === "toolResult")
          message.details = { truncation: { truncated: true, outputLines: 2 } };
      const sent = sentEarlier ? await extend(s, branch, ...reads) : undefined;
      const output = await extend(s, branch, ...(sentEarlier ? [] : reads), ...third);
      assert.match(output[0].text, /duplicate read call result; .*\(call b\)/);
      if (sent) assert.deepEqual(output, sent);
    }
  }
});

test("a placeholder is rebuilt once when its named call leaves the context", async (t) => {
  for (const [failure, name, args] of [
    [false, "read", file],
    [true, "read", file],
    [false, "bash", { command: "npm test" }],
  ]) {
    const branch = entries([user()]);
    const s = await session(t, branch);
    await extend(s, branch, ...tool("a", name, args), ...tool("b", name, args));
    await extend(s, branch, ...tool("c", name, args));
    // Compaction or a context edit drops b from the request.
    const dropped = branch.findIndex((e) => e.message?.toolCallId === "b");
    branch.splice(dropped - 1, 2);
    if (failure) failOnce(s, "decision");
    const rebuilt = (await s.context())[2].content;
    assert.match(rebuilt[0].text, /call c\)/);
    assert.deepEqual(await extend(s, branch, ...tool("d", name, args)), rebuilt);
    if (name === "read")
      assert.deepEqual(await extend(s, branch, ...tool("e", "edit", file)), rebuilt);
    await s.reload();
    assert.deepEqual((await s.context())[2].content, rebuilt);
    // The rebuilt record is saved once and savings are not counted again.
    const saved = branch.filter(
      (e) =>
        e.customType === "dynamic-context-pruning:decision" &&
        e.data.correlation.toolCallId === "a",
    );
    assert.equal(saved.length, 2);
    const credited = branch.filter(
      (e) =>
        e.customType === "dynamic-context-pruning:stats" &&
        e.data.idempotencyKey === saved[0].data.idempotencyKey,
    );
    assert.equal(credited.length, 1);
  }
});
