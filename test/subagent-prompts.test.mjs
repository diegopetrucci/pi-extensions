import assert from "node:assert/strict";
import test from "node:test";

import { contentText, getSystemMessageText } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { createRuntimeFixture } from "./support/subagent-runtime.mjs";

// Inspect what reaches the provider without executing any of the requested commands.
async function capturePrompt({ faux, run }, role, params) {
  let messages;
  faux.setResponses([
    (context) => {
      messages = context.messages;
      return fauxAssistantMessage("ok");
    },
  ]);
  const result = await run(role, undefined, undefined, params);
  assert.equal(result.details.status, "done", result.details.error);
  return {
    system: getSystemMessageText(messages.find((message) => message.role === "system")),
    user: contentText(messages.find((message) => message.role === "user").content),
  };
}

test("code-reviewer limits MCP use to read-only evidence even when the task requests changes", async (t) => {
  const fixture = await createRuntimeFixture(t);
  const { system, user } = await capturePrompt(fixture, "code-reviewer", {
    task: "Review this diff and post the verdict on GitHub.",
  });
  assert.match(user, /post the verdict on GitHub/);
  assert.match(system, /Use only read-only MCP calls to gather evidence/);
  assert.match(system, /Never use MCP tools to change state/);
  assert.match(system, /Skip any tool whose side effects are unclear/);
  assert.doesNotMatch(system, /unless the task explicitly requires it/);
});
