import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFileSync } from "./support/fixture-process.mjs";
import { createExtensionHarness, loadExtension } from "./extension-test-helpers.mjs";

const statusArgs = ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"];

function getHandler(handlers, eventName) {
  const handler = handlers.get(eventName);
  assert.equal(typeof handler, "function");
  return handler;
}

test("dirty-repo-guard allows session changes for clean and non-git repositories", async () => {
  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
  const responses = [
    { stdout: "", code: 0 },
    { stdout: "fatal: not a git repository\n", code: 128 },
  ];
  const { pi, handlers, execCalls } = createExtensionHarness({
    async execImpl() {
      const next = responses.shift();
      assert.ok(next);
      return next;
    },
  });

  dirtyRepoGuard(pi);
  const beforeSwitch = getHandler(handlers, "session_before_switch");
  const beforeFork = getHandler(handlers, "session_before_fork");

  assert.equal(await beforeSwitch({ reason: "new" }, { hasUI: false }), undefined);
  assert.equal(await beforeFork({}, { hasUI: false }), undefined);
  assert.deepEqual(execCalls, [
    ["git", statusArgs, { timeout: 15_000, signal: undefined }],
    ["git", statusArgs, { timeout: 15_000, signal: undefined }],
  ]);
});

test("dirty-repo-guard treats killed status checks as unknown and forwards timeout and signal", async () => {
  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
  const { signal } = new AbortController();
  let stdout = "";
  const { pi, handlers, execCalls } = createExtensionHarness({
    async execImpl() {
      return { stdout, code: 0, killed: true };
    },
  });
  dirtyRepoGuard(pi);

  for (const eventName of ["session_before_switch", "session_before_fork"]) {
    for (stdout of ["", " M src/index.ts\n"]) {
      const handler = getHandler(handlers, eventName);
      assert.equal(await handler({ reason: "resume" }, { hasUI: false, signal }), undefined);
    }
  }
  assert.equal(execCalls.length, 4);
  for (const call of execCalls) {
    assert.deepEqual(call, ["git", statusArgs, { timeout: 15_000, signal }]);
  }
});

test("dirty-repo-guard blocks dirty repo session changes when no UI is available", async () => {
  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
  const { pi, handlers } = createExtensionHarness({
    async execImpl() {
      return { stdout: " M src/index.ts\n?? test/new.test.mjs\n", code: 0 };
    },
  });

  dirtyRepoGuard(pi);
  const beforeSwitch = getHandler(handlers, "session_before_switch");

  assert.deepEqual(await beforeSwitch({ reason: "resume" }, { hasUI: false }), { cancel: true });
});

test("dirty-repo-guard counts an untracked directory as one Git status entry", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "dirty-repo-guard-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    XDG_CONFIG_HOME: cwd,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
  git("init", "--quiet");
  await mkdir(path.join(cwd, "new"));
  for (const name of ["a", "b", "c"]) await writeFile(path.join(cwd, "new", name), "");
  assert.equal(git("status", "--porcelain", "--untracked-files=all").trim().split("\n").length, 3);

  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
  const { pi, handlers } = createExtensionHarness({
    async execImpl(command, args) {
      assert.equal(command, "git");
      assert.deepEqual(args, statusArgs);
      const stdout = git(...args);
      assert.equal(stdout.trim(), "?? new/");
      return { stdout, code: 0 };
    },
  });
  dirtyRepoGuard(pi);
  const prompts = [];
  await getHandler(handlers, "session_before_fork")(
    {},
    {
      hasUI: true,
      ui: {
        async select(prompt) {
          prompts.push(prompt);
          return "Yes, proceed anyway";
        },
      },
    },
  );
  assert.deepEqual(prompts, ["You have uncommitted changes (1 Git status entry). Fork anyway?"]);
});

test(
  "dirty-repo-guard does not run a repository's fsmonitor or post-index-change hooks",
  { skip: process.platform === "win32" && "requires a POSIX shell hook" },
  async (t) => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "dirty-repo-guard-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const env = {
      PATH: process.env.PATH,
      HOME: cwd,
      XDG_CONFIG_HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
    git("init", "--quiet");
    const installHook = async (name, output = "") => {
      const file = path.join(cwd, ".git", "hooks", name);
      const marker = path.join(cwd, ".git", `${name}-ran`);
      await writeFile(file, `#!/bin/sh\n: > .git/${name}-ran\n${output}`, { mode: 0o755 });
      return { file, marker };
    };
    const tracked = path.join(cwd, "tracked.txt");
    await writeFile(tracked, "content\n");
    git("add", "tracked.txt");
    const fsmonitor = await installHook("fsmonitor-test", "printf 'token\\0/\\0'\n");
    git("config", "core.fsmonitor", fsmonitor.file);
    const postIndexChange = await installHook("post-index-change");
    // A new mtime with unchanged content makes git status want to refresh the index.
    let mtime = 1_000;
    const staleIndex = async () => {
      mtime += 1_000;
      await utimes(tracked, mtime, mtime);
      await rm(fsmonitor.marker, { force: true });
      await rm(postIndexChange.marker, { force: true });
    };

    // Controls: each hook fires without its flag, so the fixture is armed.
    await staleIndex();
    git("status", "--porcelain");
    await access(fsmonitor.marker);
    await staleIndex();
    git("-c", "core.fsmonitor=false", "status", "--porcelain");
    await access(postIndexChange.marker);
    await staleIndex();

    const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
    const { pi, handlers } = createExtensionHarness({
      async execImpl(command, args) {
        assert.equal(command, "git");
        return { stdout: git(...args), code: 0 };
      },
    });
    dirtyRepoGuard(pi);

    assert.deepEqual(await getHandler(handlers, "session_before_fork")({}, { hasUI: false }), {
      cancel: true,
    });
    await assert.rejects(access(fsmonitor.marker), { code: "ENOENT" });
    await assert.rejects(access(postIndexChange.marker), { code: "ENOENT" });
  },
);

test("dirty-repo-guard prompts for dirty repo actions and respects the user choice", async () => {
  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");
  const prompts = [];
  const notifications = [];

  const denyHarness = createExtensionHarness({
    async execImpl() {
      return { stdout: " M src/index.ts\n?? test/new.test.mjs\n", code: 0 };
    },
  });
  dirtyRepoGuard(denyHarness.pi);
  const denySwitch = getHandler(denyHarness.handlers, "session_before_switch");

  const denied = await denySwitch(
    { reason: "new" },
    {
      hasUI: true,
      ui: {
        async select(prompt, options, dialogOptions) {
          prompts.push({ prompt, options, dialogOptions });
          return "No, let me commit first";
        },
        notify(message, level) {
          notifications.push({ message, level });
        },
      },
    },
  );

  assert.deepEqual(denied, { cancel: true });
  assert.deepEqual(prompts[0], {
    prompt: "You have uncommitted changes (2 Git status entries). Start a new session anyway?",
    options: ["Yes, proceed anyway", "No, let me commit first"],
    dialogOptions: { blockedKind: "permission" },
  });
  assert.deepEqual(notifications, [{ message: "Commit your changes first", level: "warning" }]);

  const allowPrompts = [];
  const allowHarness = createExtensionHarness({
    async execImpl() {
      return { stdout: " M src/index.ts\n?? test/new.test.mjs\n", code: 0 };
    },
  });
  dirtyRepoGuard(allowHarness.pi);
  const allowSwitch = getHandler(allowHarness.handlers, "session_before_switch");
  const allowFork = getHandler(allowHarness.handlers, "session_before_fork");

  assert.equal(
    await allowSwitch(
      { reason: "resume" },
      {
        hasUI: true,
        ui: {
          async select(prompt, options, dialogOptions) {
            allowPrompts.push({ prompt, options, dialogOptions });
            return "Yes, proceed anyway";
          },
          notify() {},
        },
      },
    ),
    undefined,
  );

  assert.equal(
    await allowFork(
      {},
      {
        hasUI: true,
        ui: {
          async select(prompt, options, dialogOptions) {
            allowPrompts.push({ prompt, options, dialogOptions });
            return "Yes, proceed anyway";
          },
          notify() {},
        },
      },
    ),
    undefined,
  );

  assert.deepEqual(allowPrompts, [
    {
      prompt: "You have uncommitted changes (2 Git status entries). Switch sessions anyway?",
      options: ["Yes, proceed anyway", "No, let me commit first"],
      dialogOptions: { blockedKind: "permission" },
    },
    {
      prompt: "You have uncommitted changes (2 Git status entries). Fork anyway?",
      options: ["Yes, proceed anyway", "No, let me commit first"],
      dialogOptions: { blockedKind: "permission" },
    },
  ]);
});

test("dirty-repo-guard ignores whitespace-only status output and treats dismissed prompts as cancellations", async () => {
  const dirtyRepoGuard = await loadExtension("extensions/dirty-repo-guard/index.ts");

  let whitespacePrompted = false;
  const cleanHarness = createExtensionHarness({
    async execImpl() {
      return { stdout: "\n\n", code: 0 };
    },
  });
  dirtyRepoGuard(cleanHarness.pi);
  const cleanSwitch = getHandler(cleanHarness.handlers, "session_before_switch");

  assert.equal(
    await cleanSwitch(
      { reason: "resume" },
      {
        hasUI: true,
        ui: {
          async select() {
            whitespacePrompted = true;
            return "Yes, proceed anyway";
          },
          notify() {},
        },
      },
    ),
    undefined,
  );
  assert.equal(whitespacePrompted, false);

  const prompts = [];
  const notifications = [];
  const dismissedHarness = createExtensionHarness({
    async execImpl() {
      return { stdout: "\n M src/index.ts\n\n?? test/new.test.mjs\n", code: 0 };
    },
  });
  dirtyRepoGuard(dismissedHarness.pi);
  const dismissedFork = getHandler(dismissedHarness.handlers, "session_before_fork");

  assert.deepEqual(
    await dismissedFork(
      {},
      {
        hasUI: true,
        ui: {
          async select(prompt, options) {
            prompts.push({ prompt, options });
            return undefined;
          },
          notify(message, level) {
            notifications.push({ message, level });
          },
        },
      },
    ),
    { cancel: true },
  );
  assert.deepEqual(prompts, [
    {
      prompt: "You have uncommitted changes (2 Git status entries). Fork anyway?",
      options: ["Yes, proceed anyway", "No, let me commit first"],
    },
  ]);
  assert.deepEqual(notifications, [{ message: "Commit your changes first", level: "warning" }]);
});

test("the session guards can independently cancel a fork or a switch", async () => {
  const handlers = new Map();
  const pi = {
    on(name, handler) {
      const list = handlers.get(name) ?? [];
      list.push(handler);
      handlers.set(name, list);
    },
    exec: async () => ({ stdout: " M tracked.txt", code: 0 }),
  };
  for (const role of ["confirm-destructive", "dirty-repo-guard"])
    (await loadExtension(`extensions/${role}/index.ts`))(pi);
  for (const name of ["session_before_switch", "session_before_fork"]) {
    const event = { reason: "resume", entryId: "deadbeef" };
    const subscribers = handlers.get(name);
    assert.equal(subscribers.length, 2);
    for (const [hasUI, allowSwitch, allowDirty, expected] of [
      [false, false, false, [false, true]],
      [true, true, false, [false, true]],
      [true, false, true, [true, false]],
      [true, true, true, [false, false]],
    ]) {
      const ctx = {
        hasUI,
        sessionManager: { getEntries: () => [{ type: "message", message: { role: "user" } }] },
        ui: {
          notify() {},
          confirm: async () => allowSwitch,
          select: async (label, choices) =>
            (label.startsWith("Fork") ? allowSwitch : allowDirty) ? choices[0] : choices[1],
        },
      };
      const results = await Promise.all(subscribers.map((fn) => fn(event, ctx)));
      assert.deepEqual(
        results.map((r) => !!r?.cancel),
        expected,
      );
    }
  }
});
