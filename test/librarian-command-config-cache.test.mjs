import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { accumulateAssistantMessages } from "./support/usage-accumulator.mjs";
import { setEnv, setupAgentDir } from "./support/environment.mjs";
import {
  createExtensionHarness,
  getCommand,
  getHandler,
  completionValues,
  loadFreshExtension,
  createGuardHandlers,
} from "./extension-test-helpers.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadFreshLibrarianExtension() {
  return loadFreshExtension("extensions/librarian/index.ts");
}

function setupLibrarianEnv(t, options) {
  const { rootDir, agentDir, configPath } = setupAgentDir(t, "librarian", options);
  const cacheRoot = path.join(rootDir, "cache");
  setEnv(t, "PI_LIBRARIAN_CACHE_ROOT", cacheRoot);
  return { agentDir, cacheRoot, configPath };
}

function createCommandContext() {
  const notifications = [];
  return {
    notifications,
    ctx: {
      hasUI: true,
      ui: {
        notify(message, level) {
          notifications.push({ message, level });
        },
      },
    },
  };
}

async function createLibrarianToolCall(cacheEnabled = false) {
  const { createLibrarianRuntimeGuardExtension } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const handlers = createGuardHandlers(
    createLibrarianRuntimeGuardExtension({
      maxTurns: 5,
      workspace: "/tmp/librarian-workspace",
      cacheRoot: "/tmp/librarian-cache",
      cacheEnabled,
    }),
  );
  return handlers.get("tool_call");
}

test("librarian bash blocks command substitution and unsafe command spellings", async () => {
  const toolCall = await createLibrarianToolCall();

  for (const command of [
    "gh search code q `rm -rf /tmp/x`",
    "gh search code q $(rm -rf /tmp/x)",
    "gh search code q `curl https://example.com`",
    "gh search code q $(curl https://example.com)",
    "gh search code '`literal`'",
    "gh search code '$(literal)'",
  ]) {
    assert.deepEqual(
      await toolCall({ toolName: "bash", input: { command } }),
      { block: true, reason: "Librarian bash blocks command substitution." },
      command,
    );
  }

  for (const action of ["-delete", "-exec", "-execdir", "-ok", "-okdir"]) {
    const args = action === "-delete" ? action : `${action} rm {} \\;`;
    const findCommand = `find . -name '*.ts' ${args}`;
    for (const command of [
      findCommand,
      `find ${args}`,
      `ls .; ${findCommand}`,
      `ls .\n${findCommand}`,
      `ls . && ${findCommand}`,
      `ls . | ${findCommand}`,
      `(${findCommand})`,
      `FOO=1 ${findCommand}`,
      `command ${findCommand}`,
      `builtin ${findCommand}`,
      `FOO=1 command builtin ${findCommand}`,
    ]) {
      assert.deepEqual(
        await toolCall({ toolName: "bash", input: { command } }),
        {
          block: true,
          reason: "Librarian bash blocks find actions that delete files or execute commands.",
        },
        command,
      );
    }
  }

  for (const command of [
    'find . -name x "-delete"',
    'find . -name "a;b" -delete',
    "find . '-exec' rm {} +",
    'find . -name x -"delete"',
    "find . -name x \\\n-delete",
    "find . -name x -de\\\nlete",
  ]) {
    assert.deepEqual(
      await toolCall({ toolName: "bash", input: { command } }),
      {
        block: true,
        reason: "Librarian bash blocks find actions that delete files or execute commands.",
      },
      command,
    );
  }

  for (const command of ['cat "/etc/my file"', 'ls "$HOME/a b"']) {
    assert.deepEqual(
      await toolCall({ toolName: "bash", input: { command } }),
      {
        block: true,
        reason: "Librarian bash may only access its workspace and approved cache root.",
      },
      command,
    );
  }

  for (const executable of [
    "rm -rf x",
    "rm x",
    "eval true",
    "exec ls",
    "curl https://example.com",
    "bash ./x.sh",
    "/bin/ls",
    "source ./x.sh",
    ". ./x.sh",
    "printenv",
  ]) {
    for (const prefix of ["", "FOO=1 ", "command ", "builtin ", "FOO=1 BAR=2 command builtin "]) {
      for (const boundary of ["", "ls . && ", "ls .\n", "ls . | "]) {
        const command = `${boundary}${prefix}${executable}`;
        assert.equal(
          (await toolCall({ toolName: "bash", input: { command } }))?.block,
          true,
          command,
        );
      }
    }
  }

  for (const command of [
    "gh api -iXDELETE repos/o/r",
    "gh api -iX DELETE repos/o/r",
    "gh api -iX=DELETE repos/o/r",
    "gh api --method=DELETE repos/o/r",
    "gh -XDELETE api repos/o/r",
    "gh --method DELETE api repos/o/r",
    "gh -p search api -XDELETE repos/o/r",
    "gh api>out -XDELETE repos/o/r",
    "gh >out api -XDELETE repos/o/r",
    "gh api repos/o/r 2>&1 -XDELETE",
    "gh api repos/o/r | cat; gh api -XDELETE repos/o/r",
    "gh api -if a=b repos/o/r",
    "gh api -iF a=b repos/o/r",
    "gh api -ifa=b repos/o/r",
    "gh api -fa=b repos/o/r",
    'gh api repos/o/r -if "a b=c"',
    "gh api repos/o/r -if a\\ b=c",
  ]) {
    assert.deepEqual(
      await toolCall({ toolName: "bash", input: { command } }),
      { block: true, reason: "Librarian bash allows read-only GitHub API calls only." },
      command,
    );
  }

  for (const command of [
    "gh api -i repos/o/r",
    "gh api 'repos/o/my-file/commits?per_page=5'",
    "gh api repos/o/r/contents | cut -d, -f1",
    "gh api repos/o/r/contents | grep -iF readme",
    "gh api repos/o/r/contents 2>/dev/null | head -5",
    "gh api repos/o/r/contents | grep -iF 'name=value'",
    "gh search code api -- -f",
    "find . -name '*.ts'",
    "gh search code 'createSession' --limit 5",
    'gh search code "rm -rf"',
    'gh search code "foo; rm -rf x"',
    "jq '(. // [])' result.json",
    `jq 'map(. + {repo: "owner/repo"})' result.json`,
    "git add .",
    "ls .",
    'grep -r "find -delete" .',
    "FOO=1 command ls .",
    "command find . -name '*.ts'",
  ]) {
    assert.equal(await toolCall({ toolName: "bash", input: { command } }), undefined, command);
  }
});

test("librarian distinguishes quoted clone searches from checkouts", async () => {
  for (const cacheEnabled of [false, true]) {
    const toolCall = await createLibrarianToolCall(cacheEnabled);
    const bash = (command) => toolCall({ toolName: "bash", input: { command } });
    for (const command of [
      "gh search code 'git status' --limit 5",
      "gh search code 'git clone' --limit 5",
      "gh search code 'git clone' --limit 5\n",
      "gh search code 'git' 'clone'",
      "gh search code git 'clone'",
      'gh search code "gh repo clone"',
      'gh issue list --search "how to git clone"',
      "rg -F 'gh repo clone' repos",
      'grep "git clone" repos/proof',
    ]) {
      assert.equal(await bash(command), undefined, command);
    }
    for (const command of [
      "git clone owner/repo",
      "gh repo clone owner/repo",
      'command git "clone" owner/repo',
      "X=1 'gh' repo clone owner/repo",
      "gh search code 'git clone' && git clone owner/repo",
      "gh search code 'x' | gh repo clone owner/repo",
      "ls .\ngit cl\\\none owner/repo",
    ]) {
      const result = await bash(command);
      if (cacheEnabled) assert.equal(result, undefined, command);
      else assert.match(result?.reason, /cache is disabled/, command);
    }
    for (const command of [
      'gh search code "$(git clone owner/repo)"',
      "gh search code 'git clone' && rm file",
      "sh -c 'git clone owner/repo'",
      "gh search code 'git clone' /etc/passwd",
    ]) {
      assert.equal((await bash(command))?.block, true, command);
    }
  }
});

test("librarian bash defaults and clamps timeouts", async () => {
  const toolCall = await createLibrarianToolCall();

  for (const [timeout, expected] of [
    [undefined, 60],
    ["30", 60],
    [null, 60],
    [0, 1],
    [-10, 1],
    [0.5, 1],
    [12.9, 12],
    [60, 60],
    [300, 300],
    [301, 300],
    [Number.MAX_VALUE, 300],
    [Infinity, 300],
    [-Infinity, 1],
  ]) {
    const input = { command: "ls .", timeout };
    assert.equal(await toolCall({ toolName: "bash", input }), undefined);
    assert.equal(input.timeout, expected, `timeout ${timeout}`);
  }
});

test("librarian aggregates usage across assistant and compaction session events", async () => {
  const { createEmptyUsage, addSessionEventUsage } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;

  assert.deepEqual(
    accumulateAssistantMessages(createEmptyUsage, addSessionEventUsage, [
      {
        role: "assistant",
        usage: {
          input: 2,
          output: 3,
          cacheRead: 4,
          cacheWrite: 5,
          reasoning: 1,
          totalTokens: 5,
          cost: { input: 0.2, output: 0.3, cacheRead: 0.4, cacheWrite: 0.5, total: 1.4 },
        },
      },
      {
        role: "assistant",
        usage: {
          input: 7,
          output: 11,
          cacheRead: 13,
          cacheWrite: 17,
          cacheWrite1h: 19,
          totalTokens: 18,
          cost: { input: 0.7, output: 1.1, cacheRead: 1.3, cacheWrite: 1.7, total: 4.8 },
        },
      },
    ]),
    {
      input: 9,
      output: 14,
      cacheRead: 17,
      cacheWrite: 22,
      cacheWrite1h: 19,
      reasoning: 1,
      totalTokens: 23,
      cost: {
        input: 0.8999999999999999,
        output: 1.4000000000000001,
        cacheRead: 1.7000000000000002,
        cacheWrite: 2.2,
        total: 6.199999999999999,
      },
    },
  );
  const explicitZeros = accumulateAssistantMessages(createEmptyUsage, addSessionEventUsage, [
    {
      role: "assistant",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        cacheWrite1h: 0,
        reasoning: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  ]);
  assert.equal(explicitZeros.cacheWrite1h, 0);
  assert.equal(explicitZeros.reasoning, 0);
  const unreported = createEmptyUsage();
  assert.equal("cacheWrite1h" in unreported, false);
  assert.equal("reasoning" in unreported, false);

  const eventTotal = createEmptyUsage();
  addSessionEventUsage(eventTotal, {
    type: "compaction_end",
    result: {
      usage: {
        input: 1,
        output: 2,
        cacheRead: 3,
        cacheWrite: 4,
        cacheWrite1h: 5,
        reasoning: 6,
        totalTokens: 7,
        cost: { input: 0.1, output: 0.2, cacheRead: 0.3, cacheWrite: 0.4, total: 1 },
      },
    },
  });
  addSessionEventUsage(eventTotal, {
    type: "message_end",
    message: {
      role: "assistant",
      usage: {
        input: 8,
        output: 9,
        cacheRead: 10,
        cacheWrite: 11,
        totalTokens: 12,
        cost: { input: 0.8, output: 0.9, cacheRead: 1, cacheWrite: 1.1, total: 3.8 },
      },
    },
  });
  assert.deepEqual(eventTotal, {
    input: 9,
    output: 11,
    cacheRead: 13,
    cacheWrite: 15,
    cacheWrite1h: 5,
    reasoning: 6,
    totalTokens: 19,
    cost: { input: 0.9, output: 1.1, cacheRead: 1.3, cacheWrite: 1.5, total: 4.8 },
  });
});

test("librarian classifies timeout cleanup separately from caller cancellation", async () => {
  const { classifyRunFailure, createLibrarianAbortController } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  let childAborts = 0;
  let callerNotifications = 0;
  const controller = createLibrarianAbortController(
    () => {
      childAborts += 1;
    },
    () => {
      callerNotifications += 1;
    },
  );

  controller.abortForCleanup();
  assert.equal(childAborts, 1);
  assert.equal(callerNotifications, 0);
  assert.equal(controller.callerAborted, false);
  assert.deepEqual(
    classifyRunFailure(
      new Error("Librarian timed out after 480 seconds."),
      controller.callerAborted,
    ),
    {
      status: "error",
      message: "Librarian timed out after 480 seconds.",
      error: "Librarian timed out after 480 seconds.",
    },
  );

  controller.abortFromCaller();
  assert.equal(childAborts, 2);
  assert.equal(callerNotifications, 1);
  assert.equal(controller.callerAborted, true);
  assert.deepEqual(
    classifyRunFailure(new Error("provider failure after abort"), controller.callerAborted),
    {
      status: "aborted",
      message: "Aborted",
      error: undefined,
    },
  );
});

test("librarian treats non-caller AbortError as a terminal error", async () => {
  const { classifyRunFailure } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const abortError = Object.assign(new Error("provider aborted unexpectedly"), {
    name: "AbortError",
  });
  assert.deepEqual(classifyRunFailure(abortError, false), {
    status: "error",
    message: "provider aborted unexpectedly",
    error: "provider aborted unexpectedly",
  });
});

test("librarian rejects partial error text, lets caller abort win partial text, and accepts successful text", async () => {
  const { inspectFinalAssistant, resolveLibrarianTerminalOutcome } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const partialError = inspectFinalAssistant([
    {
      role: "assistant",
      stopReason: "error",
      errorMessage: "provider unavailable",
      content: [{ type: "text", text: "partial answer" }],
    },
  ]);
  assert.deepEqual(partialError, {
    ok: false,
    reason: "the internal subagent stopped with an error: provider unavailable",
    message: {
      role: "assistant",
      stopReason: "error",
      errorMessage: "provider unavailable",
      content: [{ type: "text", text: "partial answer" }],
    },
    stopReason: "error",
    errorMessage: "provider unavailable",
  });
  assert.deepEqual(resolveLibrarianTerminalOutcome(partialError, false, 1), {
    status: "error",
    reason: "the internal subagent stopped with an error: provider unavailable",
  });

  const partialBeforeCallerAbort = inspectFinalAssistant([
    {
      role: "assistant",
      stopReason: "stop",
      content: [{ type: "text", text: "partial before caller abort" }],
    },
  ]);
  assert.deepEqual(resolveLibrarianTerminalOutcome(partialBeforeCallerAbort, true, 1), {
    status: "aborted",
    content: "Aborted",
  });

  const success = inspectFinalAssistant([
    {
      role: "assistant",
      stopReason: "stop",
      content: [{ type: "text", text: "final answer" }],
    },
  ]);
  assert.deepEqual(resolveLibrarianTerminalOutcome(success, false, 1), {
    status: "done",
    content: "final answer",
  });
});

test("librarian rejects a cache resolving to a filesystem root before locking", async (t) => {
  const { cleanupExpiredCache } = (await import("../extensions/librarian/index.ts")).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  const volume = path.parse(cacheRoot).root;
  const resolve = t.mock.method(fsPromises, "realpath", async () => volume);
  const open = t.mock.method(fsPromises, "open", () => assert.fail("unexpected cache lock"));
  syncBuiltinESMExports();
  try {
    await assert.rejects(cleanupExpiredCache(cacheRoot), /filesystem root/);
    assert.equal(open.mock.callCount(), 0);
  } finally {
    open.mock.restore();
    resolve.mock.restore();
    syncBuiltinESMExports();
  }
});

test("librarian prepares a missing cache directory and releases its cleanup lock", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  assert.equal(existsSync(cacheRoot), false);
  assert.deepEqual(await cleanupExpiredCache(cacheRoot), { deleted: 0, errors: [] });
  assert.ok(statSync(cacheRoot).isDirectory());
  assert.equal(existsSync(path.join(cacheRoot, CLEANUP_LOCK_FILE)), false);
});

test("librarian cleanup expires checkouts only after seven days since the newest usage evidence", async (t) => {
  const { cleanupExpiredRepos, tryAcquireCleanupLock, releaseCleanupLock } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const owner = path.join(root, "github.com", "acme");
  const now = Date.UTC(2026, 0, 15);
  const day = 24 * 60 * 60 * 1000;
  const expired = now - 8 * day;
  const recent = now - day;
  const cases = [
    { name: "fresh-marker", metadata: { lastUsedAt: expired }, marker: recent },
    { name: "fresh-metadata", metadata: { lastUsedAt: recent }, marker: expired },
    {
      name: "fresh-update",
      metadata: { lastUsedAt: expired, updatedAt: new Date(recent).toISOString() },
    },
    { name: "at-boundary", metadata: { createdAt: expired }, marker: now - 7 * day },
    { name: "no-valid-time", metadata: { lastUsedAt: " " } },
    { name: "unmanaged" },
    { name: "both-expired", metadata: { lastUsedAt: expired }, marker: expired, remove: true },
    { name: "metadata-only", metadata: { createdAt: String(expired) }, remove: true },
    { name: "marker-only", marker: expired, remove: true },
  ];
  for (const { name, metadata, marker } of cases) {
    const repo = path.join(owner, name);
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    if (metadata)
      writeFileSync(path.join(repo, ".pi-librarian-cache.json"), JSON.stringify(metadata));
    if (marker !== undefined) {
      const file = path.join(repo, ".pi-librarian-cache-used");
      writeFileSync(file, "");
      utimesSync(file, new Date(marker), new Date(marker));
    }
  }

  const lock = await tryAcquireCleanupLock(root);
  assert.ok(lock);
  try {
    const result = await cleanupExpiredRepos(root, now, lock);
    for (const { name, remove } of cases) {
      assert.equal(existsSync(path.join(owner, name)), !remove, name);
    }
    assert.deepEqual(result, { deleted: cases.filter((entry) => entry.remove).length, errors: [] });
  } finally {
    await releaseCleanupLock(lock);
  }
});

test("librarian cleanup skips a checkout when metadata cannot be read alongside an expired marker", async (t) => {
  const { cleanupExpiredCache } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  mkdirSync(path.join(repo, ".pi-librarian-cache.json"));
  const marker = path.join(repo, ".pi-librarian-cache-used");
  writeFileSync(marker, "");
  utimesSync(marker, new Date(0), new Date(0));

  const result = await cleanupExpiredCache(root);
  assert.equal(result.deleted, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(existsSync(repo), true);
});

test("Librarian refuses cache deletion after its own absolute lease expires", async (t) => {
  const {
    tryAcquireCleanupLock,
    releaseCleanupLock,
    cleanupExpiredRepos,
    CLEANUP_LOCK_MAX_LEASE_MS,
  } = (await import("../extensions/librarian/index.ts")).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-expired-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "github.com", "acme", "widget");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  writeFileSync(path.join(repo, ".pi-librarian-cache.json"), JSON.stringify({ lastUsedAt: 1 }));
  const lock = await tryAcquireCleanupLock(root);
  assert.ok(lock);
  try {
    const acquired = Date.parse(lock.owner.acquiredAt);
    t.mock.method(Date, "now", () => acquired + CLEANUP_LOCK_MAX_LEASE_MS + 1);
    const result = await cleanupExpiredRepos(root, Date.now(), lock);
    assert.equal(result.deleted, 0);
    assert.match(result.errors[0], /lease expired before cache scan/);
    assert.ok(existsSync(repo));
  } finally {
    await releaseCleanupLock(lock);
  }
});

test("librarian cleanup preserves recent live owners despite delayed heartbeats", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE, CLEANUP_LOCK_STALE_MS } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  const repoDir = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  const markerPath = path.join(repoDir, ".pi-librarian-cache-used");
  writeFileSync(markerPath, "used\n");
  const expired = Date.now() - 8 * 24 * 60 * 60 * 1000;
  const oldDate = new Date(expired);
  utimesSync(markerPath, oldDate, oldDate);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  const liveOwner = JSON.stringify({
    pid: process.pid,
    hostname: os.hostname(),
    token: "live-owner",
    acquiredAt: new Date().toISOString(),
  });
  writeFileSync(lockPath, liveOwner);
  const delayedHeartbeat = new Date(Date.now() - CLEANUP_LOCK_STALE_MS - 1_000);
  utimesSync(lockPath, delayedHeartbeat, delayedHeartbeat);

  const activeResult = await cleanupExpiredCache(root);
  assert.deepEqual(activeResult, { deleted: 0, errors: [] });
  assert.equal(readFileSync(lockPath, "utf8"), liveOwner);
  assert.equal(readFileSync(markerPath, "utf8"), "used\n");
});

test("librarian cleanup reclaims live-pid locks once their absolute owner lease expires", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE, CLEANUP_LOCK_MAX_LEASE_MS } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  const repoDir = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  const markerPath = path.join(repoDir, ".pi-librarian-cache-used");
  writeFileSync(markerPath, "used\n");
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(markerPath, oldDate, oldDate);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  const expiredOwner = JSON.stringify({
    pid: process.pid,
    hostname: os.hostname(),
    token: "expired-live-owner",
    acquiredAt: new Date(Date.now() - CLEANUP_LOCK_MAX_LEASE_MS - 1_000).toISOString(),
  });
  writeFileSync(lockPath, expiredOwner);

  const staleResult = await cleanupExpiredCache(root);
  assert.deepEqual(staleResult, { deleted: 1, errors: [] });
  assert.equal(existsSync(repoDir), false);
  assert.equal(existsSync(lockPath), false);
});

test("librarian serializes reclamation of the same abandoned lock", async (t) => {
  const { tryAcquireCleanupLock, releaseCleanupLock, CLEANUP_LOCK_FILE } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  mkdirSync(cacheRoot, { recursive: true });
  const file = path.join(cacheRoot, CLEANUP_LOCK_FILE);
  writeFileSync(file, "");
  utimesSync(file, new Date(0), new Date(0));

  // Schedule a second reclaimer just before the first moves the stale lock.
  const rename = fsPromises.rename;
  let competing,
    first,
    contended = false;
  const hook = t.mock.method(fsPromises, "rename", async (from, to) => {
    if (from === file && !contended) {
      contended = true;
      competing = await tryAcquireCleanupLock(cacheRoot);
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    first = await tryAcquireCleanupLock(cacheRoot);
    assert.ok(contended);
    assert.equal(competing?.owner.token, undefined);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).token, first.owner.token);
    assert.equal(await tryAcquireCleanupLock(cacheRoot), undefined);
  } finally {
    hook.mock.restore();
    syncBuiltinESMExports();
    if (first) await releaseCleanupLock(first);
    if (competing) await releaseCleanupLock(competing);
  }
});

test("librarian retries transient cache release failures and reports persistent errors", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  const rename = fsPromises.rename;
  let failures = 1;
  const hook = t.mock.method(fsPromises, "rename", async (from, to) => {
    if (path.basename(from) === CLEANUP_LOCK_FILE && failures-- > 0) {
      throw Object.assign(new Error("locked by OS"), { code: "EBUSY" });
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await cleanupExpiredCache(cacheRoot), { deleted: 0, errors: [] });
    assert.equal(existsSync(path.join(cacheRoot, CLEANUP_LOCK_FILE)), false);
    assert.ok(failures <= 0, "transient release failure was not injected");
    failures = Infinity;
    const result = await cleanupExpiredCache(cacheRoot);
    assert.match(result.errors[0], /release.*locked by OS/);
  } finally {
    hook.mock.restore();
    syncBuiltinESMExports();
  }
});

test("librarian cleanup reclaims stale locks from dead owners before lease expiry", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE, CLEANUP_LOCK_STALE_MS } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  const repoDir = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  const markerPath = path.join(repoDir, ".pi-librarian-cache-used");
  writeFileSync(markerPath, "used\n");
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(markerPath, oldDate, oldDate);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  const abandonedOwner = JSON.stringify({
    pid: 2_147_483_647,
    hostname: os.hostname(),
    token: "abandoned-owner",
    acquiredAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  });
  writeFileSync(lockPath, abandonedOwner);
  const delayedHeartbeat = new Date(Date.now() - CLEANUP_LOCK_STALE_MS - 1_000);
  utimesSync(lockPath, delayedHeartbeat, delayedHeartbeat);

  const staleResult = await cleanupExpiredCache(root);
  assert.deepEqual(staleResult, { deleted: 1, errors: [] });
  assert.equal(existsSync(repoDir), false);
  assert.equal(existsSync(lockPath), false);
});

test("librarian cleanup treats fresh empty lock files as active until they go stale", async (t) => {
  const { cleanupExpiredCache, CLEANUP_LOCK_FILE, CLEANUP_LOCK_STALE_MS } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-cleanup-test-"));
  const repoDir = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  const markerPath = path.join(repoDir, ".pi-librarian-cache-used");
  writeFileSync(markerPath, "used\n");
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(markerPath, oldDate, oldDate);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  writeFileSync(lockPath, "");

  const freshResult = await cleanupExpiredCache(root);
  assert.deepEqual(freshResult, { deleted: 0, errors: [] });
  assert.equal(existsSync(repoDir), true);
  assert.equal(readFileSync(lockPath, "utf8"), "");

  const staleDate = new Date(Date.now() - CLEANUP_LOCK_STALE_MS - 1_000);
  utimesSync(lockPath, staleDate, staleDate);
  const reclaimedResult = await cleanupExpiredCache(root);
  assert.deepEqual(reclaimedResult, { deleted: 1, errors: [] });
  assert.equal(existsSync(repoDir), false);
  assert.equal(existsSync(lockPath), false);
});

test("librarian cleanup stops if a displaced owner loses canonical lock ownership before deletion", async (t) => {
  const { cleanupExpiredRepos, tryAcquireCleanupLock, CLEANUP_LOCK_FILE } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-lock-race-test-"));
  const repoDir = path.join(root, "github.com", "acme", "widgets");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  const markerPath = path.join(repoDir, ".pi-librarian-cache-used");
  writeFileSync(markerPath, "used\n");
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(markerPath, oldDate, oldDate);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const oldLock = await tryAcquireCleanupLock(root);
  assert.ok(oldLock);
  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  const displacedPath = `${lockPath}.displaced`;
  renameSync(lockPath, displacedPath);
  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      hostname: os.hostname(),
      token: "replacement",
      acquiredAt: new Date().toISOString(),
    }),
  );

  const result = await cleanupExpiredRepos(root, Date.now(), oldLock);
  assert.equal(result.deleted, 0);
  assert.deepEqual(result.errors, [
    "cleanup lock ownership lost before cache scan; stopping cleanup.",
  ]);
  assert.equal(existsSync(repoDir), true);
  assert.equal(readFileSync(lockPath, "utf8").includes("replacement"), true);
  rmSync(displacedPath, { force: true });
  await oldLock.handle.close().catch(() => undefined);
});

test("librarian rechecks the cleanup lock after reading expired checkout metadata", async (t) => {
  const { cleanupExpiredRepos, tryAcquireCleanupLock, releaseCleanupLock, CLEANUP_LOCK_FILE } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  const repo = path.join(cacheRoot, "github.com", "acme", "widgets");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  const metadata = path.join(repo, ".pi-librarian-cache.json");
  const expired = JSON.stringify({ lastUsedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
  writeFileSync(metadata, expired);

  const lock = await tryAcquireCleanupLock(cacheRoot);
  assert.ok(lock);
  const file = path.join(cacheRoot, CLEANUP_LOCK_FILE);
  const replacement = JSON.stringify({ ...lock.owner, token: "replacement" });
  const read = fsPromises.readFile;
  const hook = t.mock.method(fsPromises, "readFile", async (name, ...args) => {
    const data = await read(name, ...args);
    if (name === metadata) {
      renameSync(file, file + ".displaced");
      writeFileSync(file, replacement);
    }
    return data;
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await cleanupExpiredRepos(cacheRoot, Date.now(), lock), {
      deleted: 0,
      errors: [`cleanup lock ownership lost before deleting ${repo}; stopping cleanup.`],
    });
  } finally {
    hook.mock.restore();
    syncBuiltinESMExports();
    await releaseCleanupLock(lock);
  }
  assert.equal(readFileSync(metadata, "utf8"), expired);
  assert.equal(readFileSync(file, "utf8"), replacement);
});

test("librarian old lock handles cannot heartbeat or release a replacement lock", async (t) => {
  const { tryAcquireCleanupLock, heartbeatCleanupLock, releaseCleanupLock, CLEANUP_LOCK_FILE } = (
    await import(pathToFileURL(path.join(repoRoot, "extensions/librarian/index.ts")).href)
  ).__test__;
  const root = mkdtempSync(path.join(os.tmpdir(), "librarian-lock-race-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const oldLock = await tryAcquireCleanupLock(root);
  assert.ok(oldLock);
  const lockPath = path.join(root, CLEANUP_LOCK_FILE);
  const displacedPath = `${lockPath}.displaced`;
  renameSync(lockPath, displacedPath);
  const replacement = JSON.stringify({
    pid: process.pid,
    hostname: os.hostname(),
    token: "replacement",
    acquiredAt: new Date().toISOString(),
  });
  writeFileSync(lockPath, replacement);
  const past = new Date(Date.now() - 60_000);
  for (const file of [displacedPath, lockPath]) utimesSync(file, past, past);
  const displacedBefore = statSync(displacedPath).mtimeMs;
  const replacementBefore = statSync(lockPath).mtimeMs;

  await heartbeatCleanupLock(oldLock);
  assert.ok(statSync(displacedPath).mtimeMs > displacedBefore);
  assert.equal(readFileSync(lockPath, "utf8"), replacement);
  assert.equal(statSync(lockPath).mtimeMs, replacementBefore);

  await releaseCleanupLock(oldLock);
  assert.equal(statSync(lockPath).mtimeMs, replacementBefore);
  assert.equal(readFileSync(lockPath, "utf8"), replacement);
  rmSync(displacedPath, { force: true });
});

test("librarian-config reports status, mutates defaults, offers completions, and persists preferences in a temp agent dir", async (t) => {
  const { configPath } = setupLibrarianEnv(t);
  const librarianExtension = await loadFreshLibrarianExtension();
  const harness = createExtensionHarness();
  librarianExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "librarian-config");
  const { ctx, notifications } = createCommandContext();

  await sessionStart({}, ctx);

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), [
    "status",
    "model",
    "thinking",
    "clear",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thi")), ["thinking"]);
  const levels = command.getArgumentCompletions("thinking ");
  assert.equal(levels.at(-1).value, "thinking auto");
  assert.ok(levels.some(({ label, value }) => label === "medium" && value === "thinking medium"));
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking m")), [
    "thinking minimal",
    "thinking medium",
    "thinking max",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking max")), [
    "thinking max",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("clear ")), [
    "clear all",
    "clear model",
    "clear thinking",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("  CLEAR  t")), [
    "clear thinking",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("model ")), ["model auto"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("thinking low ")), []);

  await command.handler("status", ctx);
  assert.match(
    notifications.at(-1).message,
    /Librarian defaults: cache=off, model=auto, thinkingLevel=low\./,
  );
  assert.match(
    notifications.at(-1).message,
    new RegExp(configPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );

  await command.handler("model anthropic/claude-haiku-4-5:high", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assert.match(notifications.at(-1).message, /Librarian model default updated\./);
  assert.match(notifications.at(-1).message, /model=anthropic\/claude-haiku-4-5/);
  assert.match(notifications.at(-1).message, /thinkingLevel=high/);

  await command.handler("clear model", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assert.match(notifications.at(-1).message, /Librarian defaults cleared \(model\)\./);
  assert.match(notifications.at(-1).message, /model=auto/);
  assert.match(notifications.at(-1).message, /thinkingLevel=high/);

  await command.handler("thinking medium", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assert.match(notifications.at(-1).message, /Librarian thinking default set to medium\./);

  const savedPreferences = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(savedPreferences.cacheMode, "disabled");
  assert.equal(savedPreferences.cacheEnabled, false);
  assert.equal(savedPreferences.thinkingLevel, "medium");
  assert.equal(savedPreferences.model, undefined);
  assert.equal(typeof savedPreferences.updatedAt, "string");

  const reloadedExtension = await loadFreshLibrarianExtension();
  const reloadedHarness = createExtensionHarness();
  reloadedExtension(reloadedHarness.pi);

  const reloadedSessionStart = getHandler(reloadedHarness, "session_start");
  const reloadedCommand = getCommand(reloadedHarness, "librarian-config");
  const reloadedContext = createCommandContext();

  await reloadedSessionStart({}, reloadedContext.ctx);
  await reloadedCommand.handler("status", reloadedContext.ctx);
  assert.match(
    reloadedContext.notifications.at(-1).message,
    /cache=off, model=auto, thinkingLevel=medium\./,
  );
});

test("librarian-cache reports status, toggles cache, offers completions, and persists cache mode in a temp agent dir", async (t) => {
  const { cacheRoot, configPath } = setupLibrarianEnv(t);
  const librarianExtension = await loadFreshLibrarianExtension();
  const harness = createExtensionHarness();
  librarianExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "librarian-cache");
  const { ctx, notifications } = createCommandContext();

  await sessionStart({}, ctx);

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), [
    "on",
    "off",
    "toggle",
    "status",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("t")), ["toggle"]);

  await command.handler("status", ctx);
  assert.match(notifications.at(-1).message, /Librarian cache is off\./);
  assert.match(
    notifications.at(-1).message,
    new RegExp(cacheRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  assert.match(
    notifications.at(-1).message,
    new RegExp(configPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );

  await command.handler("on", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assert.match(notifications.at(-1).message, /Librarian cache enabled\./);
  assert.match(
    notifications.at(-1).message,
    new RegExp(cacheRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );

  await command.handler("toggle", ctx);
  assert.equal(notifications.at(-1).level, "info");
  assert.match(notifications.at(-1).message, /Librarian cache disabled\./);

  const savedPreferences = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(savedPreferences.cacheMode, "disabled");
  assert.equal(savedPreferences.cacheEnabled, false);
  assert.equal(savedPreferences.thinkingLevel, "low");
  assert.equal(savedPreferences.model, undefined);
  assert.equal(typeof savedPreferences.updatedAt, "string");

  const reloadedExtension = await loadFreshLibrarianExtension();
  const reloadedHarness = createExtensionHarness();
  reloadedExtension(reloadedHarness.pi);

  const reloadedSessionStart = getHandler(reloadedHarness, "session_start");
  const reloadedCommand = getCommand(reloadedHarness, "librarian-cache");
  const reloadedContext = createCommandContext();

  await reloadedSessionStart({}, reloadedContext.ctx);
  await reloadedCommand.handler("status", reloadedContext.ctx);
  assert.match(reloadedContext.notifications.at(-1).message, /Librarian cache is off\./);
});

test("librarian-cache honors cacheMode alone on startup and toggle", async (t) => {
  const { configPath } = setupLibrarianEnv(t);
  writeFileSync(configPath, JSON.stringify({ cacheMode: "enabled" }));
  const harness = createExtensionHarness();
  (await loadFreshLibrarianExtension())(harness.pi);
  const { ctx, notifications } = createCommandContext();
  await getHandler(harness, "session_start")({}, ctx);
  const command = getCommand(harness, "librarian-cache");
  await command.handler("status", ctx);
  assert.match(notifications.at(-1).message, /Librarian cache is on/);
  await command.handler("toggle", ctx);
  assert.match(notifications.at(-1).message, /Librarian cache disabled/);
  assert.equal(JSON.parse(readFileSync(configPath, "utf8")).cacheMode, "disabled");
});

test("librarian-config warns when preferences cannot be saved but still updates the current process state", async (t) => {
  const { configPath } = setupLibrarianEnv(t, { extensionPathConflict: true });
  const librarianExtension = await loadFreshLibrarianExtension();
  const harness = createExtensionHarness();
  librarianExtension(harness.pi);

  const sessionStart = getHandler(harness, "session_start");
  const command = getCommand(harness, "librarian-config");
  const { ctx, notifications } = createCommandContext();

  await sessionStart({}, ctx);
  await command.handler("thinking high", ctx);

  assert.equal(notifications.at(-1).level, "warning");
  assert.match(
    notifications.at(-1).message,
    /Preference changed for this process, but could not save/,
  );
  assert.match(
    notifications.at(-1).message,
    new RegExp(configPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );

  await command.handler("status", ctx);
  assert.match(notifications.at(-1).message, /thinkingLevel=high\./);
});

test("librarian-cache persists in-memory defaults after a failed config save", async (t) => {
  const { agentDir, configPath } = setupLibrarianEnv(t);
  const diskPreferences = {
    cacheMode: "disabled",
    model: "anthropic/claude-haiku-4-5",
    thinkingLevel: "low",
  };
  writeFileSync(configPath, JSON.stringify(diskPreferences));

  const librarianExtension = await loadFreshLibrarianExtension();
  const harness = createExtensionHarness();
  librarianExtension(harness.pi);
  const { ctx, notifications } = createCommandContext();
  await getHandler(harness, "session_start")({}, ctx);

  const extensionsPath = path.join(agentDir, "extensions");
  const displacedPath = `${extensionsPath}.displaced`;
  renameSync(extensionsPath, displacedPath);
  writeFileSync(extensionsPath, "conflict\n");

  await getCommand(harness, "librarian-config").handler("model openai/gpt-5:high", ctx);
  assert.equal(notifications.at(-1).level, "warning");
  assert.match(
    notifications.at(-1).message,
    /Preference changed for this process, but could not save/,
  );
  assert.deepEqual(
    JSON.parse(readFileSync(path.join(displacedPath, "librarian.json"), "utf8")),
    diskPreferences,
  );

  rmSync(extensionsPath);
  renameSync(displacedPath, extensionsPath);
  await getCommand(harness, "librarian-cache").handler("toggle", ctx);
  assert.equal(notifications.at(-1).level, "info");

  const savedPreferences = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(savedPreferences.model, "openai/gpt-5");
  assert.equal(savedPreferences.thinkingLevel, "high");
  assert.equal(savedPreferences.cacheMode, "enabled");
  assert.equal(savedPreferences.cacheEnabled, true);
});

test("librarian tool_result marks error results without flagging successful or unrelated tool events", async () => {
  const librarianExtension = await loadFreshLibrarianExtension();
  const harness = createExtensionHarness();
  librarianExtension(harness.pi);

  const toolResult = getHandler(harness, "tool_result");

  assert.deepEqual(await toolResult({ toolName: "librarian", details: { status: "error" } }, {}), {
    isError: true,
  });
  assert.equal(
    await toolResult({ toolName: "librarian", details: { status: "done" } }, {}),
    undefined,
  );
  assert.equal(await toolResult({ toolName: "bash", details: { status: "error" } }, {}), undefined);
});

test("librarian closes a failed lock setup and never removes an unidentified or replacement lock", async (t) => {
  const { tryAcquireCleanupLock, CLEANUP_LOCK_FILE } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { cacheRoot } = setupLibrarianEnv(t);
  const originalOpen = fsPromises.open;
  for (const fault of ["stat", "persistent", "replacement", "writeFile", "sync"]) {
    const root = path.join(cacheRoot, fault);
    mkdirSync(root, { recursive: true });
    const file = path.join(root, CLEANUP_LOCK_FILE);
    const error = Object.assign(new Error(fault), { code: "EIO" });
    let handle;
    const open = t.mock.method(fsPromises, "open", async (target, flags, ...args) => {
      const current = await originalOpen(target, flags, ...args);
      if (target !== file || flags !== "wx") return current;
      handle = current;
      const method = fault === "writeFile" || fault === "sync" ? fault : "stat";
      const original = current[method];
      current[method] = async () => {
        if (fault !== "persistent") current[method] = original;
        if (fault === "replacement") {
          renameSync(file, file + ".old");
          writeFileSync(file, "new owner");
        }
        throw error;
      };
      return current;
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(tryAcquireCleanupLock(root), (err) => err === error);
      assert.equal(handle.fd, -1, fault);
      if (fault === "replacement") assert.equal(readFileSync(file, "utf8"), "new owner");
      else if (fault === "persistent") assert.equal(statSync(file).size, 0);
      else assert.equal(existsSync(file), false, fault);
    } finally {
      open.mock.restore();
      syncBuiltinESMExports();
      await handle?.close();
    }
  }
});

test("partial usage falls back to components without claiming a provider cost", async () => {
  const { createEmptyUsage, addSessionEventUsage } = (
    await import("../extensions/librarian/index.ts")
  ).__test__;
  const { normalizeUsage } = await import("../extensions/token-report/tokens-analyzer.ts");
  const raw = {
    input: 2,
    output: 3,
    cacheRead: 4,
    cacheWrite: 1,
    reasoning: 2,
    cacheWrite1h: 1,
    cost: { input: 1, output: 2, totalFromProvider: true },
  };
  const accumulate = (usage) =>
    accumulateAssistantMessages(createEmptyUsage, addSessionEventUsage, [
      { role: "assistant", usage },
    ]);
  const partial = accumulate(raw);
  assert.equal(partial.totalTokens, 10);
  assert.equal(partial.cost.total, 3);
  assert.equal(partial.cost.totalFromProvider, undefined);
  assert.equal(normalizeUsage(raw).costUsd, partial.cost.total);
  const reported = { ...raw, totalTokens: 99, cost: { ...raw.cost, total: 0 } };
  assert.equal(accumulate(reported).totalTokens, 99);
  assert.equal(normalizeUsage(reported).totalTokens, 10);
  assert.equal(accumulate(reported).cost.total, 0);
  assert.equal(accumulate(reported).cost.totalFromProvider, true);
});
