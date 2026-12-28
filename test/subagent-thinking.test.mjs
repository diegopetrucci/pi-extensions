import assert from "node:assert/strict";
import test from "node:test";

import {
  THINKING_LEVELS,
  applyModelAttemptDetails,
  clampThinkingLevel,
  normalizeThinkingLevel,
  parseModelPreference,
  preferenceParser,
  parseThinkingLevel,
  resolveThinking,
  resolveThinkingWithNote,
  selectionThinking,
  withThinking,
} from "../shared/subagent-thinking/subagent-thinking.ts";

test("config and CLI suffixes agree on thinking levels and leave auto to preferences", () => {
  const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  assert.deepEqual(THINKING_LEVELS, levels);
  for (const level of levels) {
    const ref = "provider/model:" + level.toUpperCase();
    assert.equal(parseThinkingLevel(" " + level.toUpperCase() + " "), level);
    assert.deepEqual(parseModelPreference(ref), { model: "provider/model", thinkingLevel: level });
    assert.equal(withThinking(ref, "low"), ref);
    assert.equal(withThinking("provider/model", level), "provider/model:" + level);
  }
  assert.equal(normalizeThinkingLevel(" HIGH "), undefined);
  assert.equal(parseThinkingLevel("auto"), undefined);
  assert.deepEqual(parseModelPreference("model:auto"), { model: "model:auto" });
  assert.equal(withThinking("p/model:batch:high", "low"), "p/model:batch:high");
  assert.equal(withThinking("p/model:batch", "high"), "p/model:batch:high");
  assert.deepEqual(parseModelPreference("p/model:batch:high"), {
    model: "p/model:batch",
    thinkingLevel: "high",
  });
});

test("clamping prefers a supported higher level, then lower, with explicit support above high", () => {
  const model = { reasoning: true };
  assert.equal(clampThinkingLevel({}, "max"), "off");
  assert.equal(clampThinkingLevel(model, "medium"), "medium");
  assert.equal(clampThinkingLevel(model, "max"), "high");
  assert.equal(
    clampThinkingLevel({ ...model, thinkingLevelMap: { medium: null } }, "medium"),
    "high",
  );
  assert.equal(
    clampThinkingLevel({ ...model, thinkingLevelMap: { high: null, xhigh: null } }, "high"),
    "medium",
  );
  assert.equal(
    clampThinkingLevel({ ...model, thinkingLevelMap: { xhigh: null, max: "max" } }, "xhigh"),
    "max",
  );
  assert.equal(
    clampThinkingLevel({ ...model, thinkingLevelMap: { xhigh: "extra" } }, "max"),
    "xhigh",
  );
  assert.equal(
    clampThinkingLevel({ ...model, thinkingLevelMap: Object.create({ max: "max" }) }, "max"),
    "high",
  );
  assert.equal(resolveThinking(undefined, "xhigh", "medium").effective, "xhigh");
});

test("a later model attempt replaces the clamp flag and note together", () => {
  const model = { provider: "test", id: "model", reasoning: true };
  const details = {};
  const clamped = resolveThinkingWithNote(model, "max", "medium");
  applyModelAttemptDetails(details, model, clamped);
  assert.equal(details.thinkingLevelClamped, true);
  assert.match(details.thinkingLevelNote, /requested max.*clamped to high/);
  assert.deepEqual(selectionThinking(clamped), {
    thinkingLevel: "high",
    requestedThinkingLevel: "max",
    thinkingLevelClamped: true,
  });
  const next = resolveThinkingWithNote(model, undefined, "medium");
  applyModelAttemptDetails(details, model, next);
  assert.equal(details.thinkingLevelClamped, undefined);
  assert.equal(details.thinkingLevelNote, "defaulted to medium");
  assert.deepEqual(selectionThinking(next), { thinkingLevel: "medium" });
});

test("literal model IDs ending in thinking levels survive selection and CLI serialization", async () => {
  const parse = await preferenceParser(
    { modelRegistry: { getAvailable: () => [{ provider: "p", id: "m:high" }] } },
    "p/m:high",
  );
  assert.deepEqual(parse("p/m:high"), { model: "p/m:high" });
  assert.deepEqual(parse("p/m:low"), { model: "p/m", thinkingLevel: "low" });
  assert.equal(withThinking("p/m:high", "low", true), "p/m:high:low");
});
