import assert from "node:assert/strict";
import test from "node:test";
import { toolNames, createRuntimeFixture } from "./support/subagent-runtime.mjs";
test("subagent packages register the expected public tool with a schema and description", async (t) => {
  const fixture = await createRuntimeFixture(t);
  for (const [role, name] of Object.entries(toolNames)) {
    const { tool, shutdown } = await fixture.load(role);
    t.after(shutdown);
    assert.equal(tool?.name, name, role);
    assert.ok(tool.description.trim(), role);
    assert.equal(tool.parameters.type, "object", role);
  }
});
