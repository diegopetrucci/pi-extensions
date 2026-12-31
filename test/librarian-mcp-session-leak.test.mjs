import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import ts from "typescript";

import { createExtensionHarness } from "./extension-test-helpers.mjs";
import { createModuleFixture } from "./support/module-fixture.mjs";
import { copyExtensionSiblingRuntimeFiles } from "./support/transpile-extension.mjs";
import { setAgentDirEnv, setEnv } from "./support/environment.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadLibrarianWithSessionHook(t) {
  const root = await createModuleFixture("librarian-mcp-leak", t);

  const mockPath = path.join(root, "pi-coding-agent-mock.mjs");
  const mockHref = pathToFileURL(mockPath).href;
  await writeFile(
    mockPath,
    `import {
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  getAgentDir,
  getMarkdownTheme,
} from "@earendil-works/pi-coding-agent";

export {
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  getAgentDir,
  getMarkdownTheme,
};

let createAgentSessionImpl;

export function setCreateAgentSession(impl) {
  createAgentSessionImpl = impl;
}

export async function createAgentSession(options) {
  if (!createAgentSessionImpl) {
    throw new Error("createAgentSession test hook is not set");
  }
  return createAgentSessionImpl(options);
}
`,
    "utf8",
  );

  const sourcePath = path.join(repoRoot, "extensions/librarian/index.ts");
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts
    .transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
      },
    })
    .outputText.replaceAll(
      'from "@earendil-works/pi-coding-agent"',
      `from ${JSON.stringify(mockHref)}`,
    );
  const compiledPath = path.join(root, "librarian.mjs");
  await writeFile(compiledPath, compiled, "utf8");
  await copyExtensionSiblingRuntimeFiles(sourcePath, path.dirname(compiledPath));

  const [librarian, sessionMock] = await Promise.all([
    import(pathToFileURL(compiledPath).href),
    import(mockHref),
  ]);
  return { librarian, sessionMock };
}

test("librarian disposes a bind-failed session before the next model attempt", async (t) => {
  const agentDir = await mkdtemp(path.join(os.tmpdir(), "librarian-mcp-leak-agent-"));
  await mkdir(path.join(agentDir, "extensions"), { recursive: true });
  t.after(() => rm(agentDir, { recursive: true, force: true }));
  setAgentDirEnv(t, agentDir);
  for (const key of ["TMPDIR", "TMP", "TEMP"]) setEnv(t, key, agentDir);

  const { librarian, sessionMock } = await loadLibrarianWithSessionHook(t);
  const order = [];
  const shutdowns = [1, 2].map((id) => ({
    id,
    entered: Promise.withResolvers(),
    release: Promise.withResolvers(),
  }));
  let created = 0;
  sessionMock.setCreateAgentSession(async () => {
    created += 1;
    const id = created;
    order.push(`create:${id}`);
    const session = {
      state: { messages: [] },
      extensionRunner: {
        hasHandlers: (name) => name === "session_shutdown",
        async emit(event) {
          const { entered, release } = shutdowns[id - 1];
          entered.resolve(event.type);
          await release.promise;
          order.push(`shutdown-complete:${id}`);
        },
      },
      async bindExtensions() {
        order.push(`bind:${id}`);
        if (id === 1) throw new Error("sh: mcp-server: command not found");
      },
      subscribe() {
        order.push(`subscribe:${id}`);
        return () => {
          order.push(`unsubscribe:${id}`);
        };
      },
      async prompt() {
        order.push(`prompt:${id}`);
        session.state.messages.push({
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "## Summary\nok" }],
        });
      },
      abort() {
        order.push(`abort:${id}`);
      },
      dispose() {
        order.push(`dispose:${id}`);
      },
    };
    return { session };
  });

  const harness = createExtensionHarness();
  librarian.default(harness.pi);
  const tool = harness.tools.get("librarian");
  assert.ok(tool, "expected librarian tool to be registered");

  const firstModel = { provider: "openai", id: "gpt-5-mini" };
  const fallbackModel = { provider: "anthropic", id: "claude-haiku-4-5" };
  const running = tool.execute(
    "call-1",
    { query: "where is the session disposed" },
    undefined,
    undefined,
    {
      cwd: agentDir,
      isProjectTrusted: () => false,
      model: fallbackModel,
      modelRegistry: {
        async getAvailable() {
          return [firstModel, fallbackModel];
        },
      },
    },
  );

  let result;
  try {
    for (const { id, entered, release } of shutdowns) {
      assert.equal(await Promise.race([entered.promise, running]), "session_shutdown");
      assert.equal(
        order.includes(`dispose:${id}`),
        false,
        `session ${id} disposed during shutdown`,
      );
      assert.equal(created, id, "another attempt started during shutdown");
      release.resolve();
    }
  } finally {
    for (const { release } of shutdowns) release.resolve();
    result = await running;
  }

  assert.deepEqual(
    order.filter((event) => /^(create|bind|shutdown-complete|dispose):/.test(event)),
    [
      "create:1",
      "bind:1",
      "shutdown-complete:1",
      "dispose:1",
      "create:2",
      "bind:2",
      "shutdown-complete:2",
      "dispose:2",
    ],
  );
  assert.equal(result.details.status, "done");
  assert.ok(existsSync(result.details.workspace));
  await harness.handlers.get("session_shutdown")({ type: "session_shutdown", reason: "quit" });
  assert.equal(existsSync(result.details.workspace), false);
});

async function createRunFixture(t, cacheEnabled = true) {
  const root = await mkdtemp(path.join(os.tmpdir(), "librarian-run-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agentDir = path.join(root, "agent");
  const cacheRoot = path.join(root, "cache");
  await mkdir(path.join(agentDir, "extensions"), { recursive: true });
  await writeFile(
    path.join(agentDir, "extensions/librarian.json"),
    JSON.stringify({ cacheEnabled }),
  );
  for (const key of ["TMPDIR", "TMP", "TEMP"]) setEnv(t, key, root);
  setAgentDirEnv(t, agentDir);
  setEnv(t, "PI_LIBRARIAN_CACHE_ROOT", cacheRoot);

  const { librarian, sessionMock } = await loadLibrarianWithSessionHook(t);
  const { pi, tools, handlers } = createExtensionHarness();
  librarian.default(pi);
  await handlers.get("session_start")();
  const model = { provider: "test", id: "fake" };
  const ctx = {
    cwd: root,
    isProjectTrusted: () => false,
    modelRegistry: { getAvailable: () => [model] },
  };

  function run({ prompt, shutdown, signal, onUpdate, currentModel, params = {} } = {}) {
    sessionMock.setCreateAgentSession((options) => {
      const messages = [];
      const agent = {};
      let emit;
      return {
        session: {
          agent,
          state: { messages },
          subscribe(listener) {
            emit = listener;
            return () => {
              emit = undefined;
            };
          },
          async prompt(input) {
            await agent.transformContext(messages);
            await prompt?.(options, input, emit);
            messages.push({
              role: "assistant",
              stopReason: "stop",
              content: [{ type: "text", text: "done" }],
            });
          },
          async abort() {},
          extensionRunner: { hasHandlers: () => true, emit: async () => shutdown?.(options) },
          dispose() {},
        },
      };
    });
    return tools
      .get("librarian")
      .execute("fixture", { query: "sample", ...params }, signal, onUpdate, {
        ...ctx,
        model: currentModel,
      });
  }
  return { root, cacheRoot, lock: path.join(cacheRoot, ".cleanup.lock"), run, handlers, ctx };
}

test("librarian explicit auto bypasses an out-of-scope saved model only for this call", async (t) => {
  const { root, run, handlers, ctx } = await createRunFixture(t, false);
  const saved = { provider: "test", id: "saved", reasoning: true };
  const scoped = { provider: "test", id: "scoped", reasoning: true };
  ctx.modelRegistry.getAvailable = () => [saved, scoped];
  ctx.scopedModels = [{ model: scoped }];
  await writeFile(
    path.join(root, "agent/extensions/librarian.json"),
    JSON.stringify({ model: "test/saved", thinkingLevel: "high" }),
  );
  await handlers.get("session_start")();

  const attempts = [];
  for (const params of [
    { model: "auto" },
    { model: " AUTO:medium " },
    { model: "auto:low", thinkingLevel: "medium" },
    {},
  ]) {
    const result = await run({
      params,
      prompt({ model, thinkingLevel }) {
        attempts.push([model.id, thinkingLevel]);
      },
    });
    assert.equal(result.details.status, "done");
  }
  assert.deepEqual(attempts, [
    ["scoped", "high"],
    ["scoped", "medium"],
    ["scoped", "medium"],
    ["saved", "high"],
  ]);
  await handlers.get("session_shutdown")();
});

test("librarian keeps the count and history together when a model throws after making calls", async (t) => {
  const { run } = await createRunFixture(t, false);
  const fallbackCounts = [];
  const { details } = await run({
    currentModel: { provider: "test", id: "fallback" },
    prompt({ model }, _input, emit) {
      const first = model.id === "fake";
      for (let i = 0; i < (first ? 3 : 1); i++) {
        emit({
          type: "tool_execution_start",
          toolCallId: `${model.id}-${i}`,
          toolName: "read",
          args: {},
        });
      }
      emit({ type: "turn_end" });
      if (first) throw new Error("404 model unavailable");
    },
    onUpdate({ details }) {
      if (details.model.modelId === "fallback") fallbackCounts.push(details.toolCallCount);
    },
  });
  assert.equal(details.status, "done");
  assert.equal(details.model.modelId, "fallback");
  assert.equal(details.turns, 2);
  assert.deepEqual(
    details.toolCalls.map((call) => call.id),
    ["fake-0", "fake-1", "fake-2", "fallback-0"],
  );
  assert.equal(details.toolCallCount, 4);
  assert.equal(fallbackCounts[0], 3);
});

test("librarian protects active checkouts through research and child shutdown", async (t) => {
  const { cacheRoot, lock, run } = await createRunFixture(t);
  const repo = path.join(cacheRoot, "github.com", "acme", "demo");
  const marker = path.join(repo, ".pi-librarian-cache-used");
  const file = path.join(repo, "file");
  await mkdir(path.join(repo, ".git"), { recursive: true });
  await writeFile(marker, "");
  await writeFile(file, "proof");

  let during, closing, promptText, after;
  const first = await run({
    async prompt() {
      assert.equal(await readFile(file, "utf8"), "proof");
      // Make the marker expire between reads without racing a real clock.
      await utimes(marker, new Date(0), new Date(0));
      during = await run({
        prompt({ resourceLoader }) {
          promptText = resourceLoader.getSystemPrompt();
        },
      });
      after = await readFile(file, "utf8");
    },
    async shutdown() {
      closing = await run();
    },
  });
  assert.equal(first.details.status, "done", first.content[0].text);
  assert.equal(first.details.cache.mode, "enabled");
  assert.equal(after, "proof");
  assert.match(promptText, /cache is DISABLED/);
  for (const call of [during, closing]) {
    assert.equal(call.details.status, "done");
    assert.equal(call.details.cache.mode, "disabled");
    assert.match(call.details.cache.decisionReason, /busy/);
    assert.equal(call.details.cache.cleanupDeleted, 0);
  }
  assert.equal(existsSync(lock), false);
  const later = await run();
  assert.equal(later.details.cache.mode, "enabled");
  assert.equal(later.details.cache.cleanupDeleted, 1);
  assert.equal(existsSync(repo), false);
});

test("librarian releases cache access after errors and caller cancellation", async (t) => {
  const { run, lock } = await createRunFixture(t);
  for (const mode of ["error", "aborted"]) {
    const controller = new AbortController();
    let held;
    const result = await run({
      signal: controller.signal,
      prompt() {
        held = existsSync(lock);
        if (mode === "error") throw Error("synthetic failure");
        controller.abort();
      },
    });
    assert.equal(result.details.status, mode);
    assert.equal(held, true);
    assert.equal(existsSync(lock), false);
    assert.equal(existsSync(result.details.workspace), false);
  }
});

test("librarian timeout keeps the checkout leased until the child prompt settles", async (t) => {
  const { run, lock } = await createRunFixture(t);
  const pending = Promise.withResolvers();
  const timer = globalThis.setTimeout;
  let expire;
  const clock = t.mock.method(globalThis, "setTimeout", (fn, delay, ...args) => {
    if (delay > 500_000 && delay <= 600_000) {
      expire = fn;
      return;
    }
    return timer(fn, delay, ...args);
  });
  const entered = Promise.withResolvers();
  const running = run({
    prompt: () => {
      entered.resolve();
      return pending.promise;
    },
  });
  await entered.promise;
  expire();
  const result = await running;
  clock.mock.restore();
  assert.match(result.details.error, /timed out/);
  assert.ok(existsSync(result.details.workspace));
  const concurrent = await run();
  pending.reject(Error("late child shutdown"));
  assert.equal(concurrent.details.cache.mode, "disabled");
  for (let i = 0; i < 100 && (existsSync(lock) || existsSync(result.details.workspace)); i++)
    await new Promise((resolve) => timer(resolve, 10));
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(result.details.workspace), false);
  assert.equal((await run()).details.cache.mode, "enabled");
});

test("librarian retains successful proofs only through their parent session", async (t) => {
  const { run, handlers, cacheRoot } = await createRunFixture(t, false);
  const proof = (cwd) => path.join(cwd, "repos", "proof.txt");
  const success = await run({ prompt: ({ cwd }) => writeFile(proof(cwd), "evidence") });
  assert.equal(success.details.status, "done");
  assert.equal(await readFile(proof(success.details.workspace), "utf8"), "evidence");
  assert.equal(existsSync(cacheRoot), false);

  const replaced = (await run()).details.workspace;
  await rename(replaced, replaced + ".moved");
  await mkdir(replaced);
  await writeFile(path.join(replaced, "unrelated"), "keep");
  // The OS may reuse the same inode after removing a directory. Simulate
  // that identity match deterministically by replacing all its contents.
  const reused = (await run()).details.workspace;
  for (const entry of await readdir(reused))
    await rm(path.join(reused, entry), { recursive: true });
  await writeFile(path.join(reused, "unrelated"), "keep");
  const shutdown = handlers.get("session_shutdown");
  await shutdown({ type: "session_shutdown", reason: "reload" });
  await shutdown({ type: "session_shutdown", reason: "quit" });
  assert.equal(existsSync(success.details.workspace), false);
  assert.equal(await readFile(path.join(replaced, "unrelated"), "utf8"), "keep");
  assert.equal(await readFile(path.join(reused, "unrelated"), "utf8"), "keep");
});

test("librarian defers retirement of a workspace still in use at parent shutdown", async (t) => {
  const { run, handlers, cacheRoot } = await createRunFixture(t);
  const result = await run({
    async prompt({ cwd }) {
      await handlers.get("session_shutdown")({ type: "session_shutdown", reason: "quit" });
      await writeFile(path.join(cwd, "repos", "last"), "still running");
    },
  });
  assert.equal(result.details.status, "done", result.content[0].text);
  assert.equal(existsSync(result.details.workspace), false);
  assert.ok(existsSync(cacheRoot));
});

for (const cacheEnabled of [false, true]) {
  test(
    "librarian streams tree paths without workspace-root files, cache enabled=" + cacheEnabled,
    async (t) => {
      const { run, cacheRoot } = await createRunFixture(t, cacheEnabled);
      let example;
      const result = await run({
        prompt({ resourceLoader }) {
          example = resourceLoader
            .getSystemPrompt()
            .split("\n")
            .find((line) => line.startsWith("- gh api ") && line.includes("/git/trees/"))
            ?.slice(2);
        },
      });
      assert.equal(result.details.status, "done", result.content[0].text);
      assert.equal(result.details.cache.mode, cacheEnabled ? "enabled" : "disabled");
      assert.ok(example, "expected a rendered tree example");
      assert.doesNotMatch(example, /\s>/);
      assert.match(example, /--jq '\.tree\[\]\.path'/);

      const { pi, handlers } = createExtensionHarness();
      const { __test__ } = await import("../extensions/librarian/index.ts");
      __test__.createLibrarianRuntimeGuardExtension({
        maxTurns: 5,
        workspace: result.details.workspace,
        cacheRoot,
        cacheEnabled,
      })(pi);
      const check = handlers.get("tool_call");
      assert.equal(await check({ toolName: "bash", input: { command: example } }), undefined);
    },
  );
}

test("pre-cancelled research leaves expired cache entries alone", async (t) => {
  const { cacheRoot, lock, run } = await createRunFixture(t);
  const repo = path.join(cacheRoot, "github.com", "acme", "expired");
  const marker = path.join(repo, ".pi-librarian-cache-used");
  await mkdir(path.join(repo, ".git"), { recursive: true });
  await writeFile(marker, "");
  await utimes(marker, new Date(0), new Date(0));
  const result = await run({ signal: AbortSignal.abort() });
  assert.equal(result.details.status, "aborted");
  assert.ok(existsSync(repo));
  assert.equal(existsSync(lock), false);
  assert.equal((await run()).details.cache.cleanupDeleted, 1);
  assert.equal(existsSync(repo), false);
});
