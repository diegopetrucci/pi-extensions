import assert from "node:assert/strict";
import test from "node:test";

import {
  createModelSelectionContext,
  loadRoleTestUtils,
} from "./support/provider-policy-contract-support.mjs";

async function loadLibrarianTestUtils() {
  return loadRoleTestUtils("librarian");
}

test("librarian model preference parsing treats auto/current as auto while keeping thinking overrides", async () => {
  const { parseModelPreference } = await loadLibrarianTestUtils();

  assert.deepEqual(parseModelPreference(" auto "), {});
  assert.deepEqual(parseModelPreference(" current "), {});
  assert.deepEqual(parseModelPreference(" auto:medium "), { thinkingLevel: "medium" });
  assert.deepEqual(parseModelPreference(" current:high "), { thinkingLevel: "high" });
  assert.deepEqual(parseModelPreference(" auto:max "), { thinkingLevel: "max" });
  assert.deepEqual(parseModelPreference(" anthropic/claude-haiku-4-5:low "), {
    model: "anthropic/claude-haiku-4-5",
    thinkingLevel: "low",
  });
});

test("Librarian ranks preferred families once and preserves provider exclusions and ties", async () => {
  const { buildLibrarianCandidates } = await loadLibrarianTestUtils();
  const ids = async (available) =>
    (
      await buildLibrarianCandidates(createModelSelectionContext({ available }), undefined, "low")
    ).map((candidate) => candidate.model.id);
  const heavyProvider = { provider: "example-pro", id: "gpt-5-mini" };
  const a = { provider: "a", id: "gemini-flash" };
  const b = { provider: "b", id: "gemini-flash-lite" };
  assert.deepEqual(await ids([a, heavyProvider, b, { provider: "c", id: "gpt-5.5-nano" }]), [
    "gpt-5.5-nano",
    a.id,
    b.id,
  ]);
  assert.deepEqual(await ids([{ provider: "plain", id: "standard" }, heavyProvider]), [
    heavyProvider.id,
    "standard",
  ]);
});
