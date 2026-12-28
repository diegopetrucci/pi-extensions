import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { createExtensionHarness } from "../extension-test-helpers.mjs";

const sdkToolRoles = [
  "developer",
  "code-reviewer",
  "librarian",
  "triage-comments",
  "diff-summarizer",
  "repo-scout",
  "test-runner",
  "web-scout",
];

export const toolNames = Object.fromEntries(
  [...sdkToolRoles, "oracle", "contrarian"].map((role) => [role, role.replaceAll("-", "_")]),
);
export const tools = sdkToolRoles;
export async function createRuntimeFixture(
  t,
  { fallback = false, tokenSize, tokensPerSecond } = {},
) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "pi-child-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = cwd;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  });
  const runtime = await ModelRuntime.create({
    authPath: path.join(cwd, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const faux = fauxProvider({
    provider: "fixture",
    tokenSize,
    tokensPerSecond,
    api: "faux",
    models: fallback
      ? [
          { id: "fixture", name: "fixture" },
          { id: "fallback", name: "fallback" },
        ]
      : [{ id: "fixture", name: "fixture" }],
  });
  runtime.registerNativeProvider(faux.provider);
  const model = faux.getModel();
  const marker = path.join(cwd, "marker.txt");

  async function load(role, signal, paramsOverride = {}) {
    const { default: register, __test__ } = await import(`../../extensions/${role}/index.ts`);
    const { pi, tools, handlers } = createExtensionHarness();
    Object.assign(pi, {
      getThinkingLevel: () => "off",
      registerMessageRenderer() {},
      appendUsage() {},
      sendMessage() {},
    });
    register(pi);
    const ctx = {
      cwd,
      hasUI: false,
      mode: "json",
      model,
      signal,
      modelRegistry: {
        runtime,
        async getAvailable() {
          return faux.models;
        },
      },
      isProjectTrusted: () => false,
    };
    const params = {
      task: "fixture",
      query: "fixture",
      comments: ["sample"],
      steps: ["true"],
      diff: "sample",
      ...paramsOverride,
    };
    return {
      pi,
      ctx,
      params,
      tool: tools.get(toolNames[role]),
      toolResult: handlers.get("tool_result"),
      utils: __test__,
      shutdown: () =>
        handlers.get("session_shutdown")?.({ type: "session_shutdown", reason: "quit" }, ctx),
    };
  }
  async function run(role, controller = new AbortController(), updates = [], paramsOverride = {}) {
    const { pi, ctx, params, tool, utils, shutdown } = await load(
      role,
      controller.signal,
      paramsOverride,
    );
    try {
      if (role === "agent-workflow-audit")
        return await utils.runAudit(pi, ctx, { planOnly: true, initialGitStatus: "clean" });
      return await tool.execute(
        "id",
        params,
        controller.signal,
        (u) => updates.push([u.details.status, u.content[0].text]),
        ctx,
      );
    } finally {
      await shutdown();
    }
  }
  return { load, run, faux, marker, cwd, model, runtime };
}
