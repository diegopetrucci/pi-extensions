import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AgentSession } from "@earendil-works/pi-coding-agent";
import { createRuntimeFixture } from "./support/subagent-runtime.mjs";
import { accumulateAssistantMessages } from "./support/usage-accumulator.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function loadTriageTestUtils() {
  const moduleUrl = pathToFileURL(path.join(repoRoot, "extensions/triage-comments/index.ts")).href;
  const extensionModule = await import(moduleUrl);
  return extensionModule.__test__;
}

function createGuardHandlers(factory) {
  const handlers = new Map();
  factory({
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
  });
  return handlers;
}

test("triage-comments aggregates usage across assistant and compaction session events", async () => {
  const { createEmptyUsage, addSessionEventUsage } = await loadTriageTestUtils();

  assert.deepEqual(
    accumulateAssistantMessages(createEmptyUsage, addSessionEventUsage, [
      {
        role: "assistant",
        usage: {
          input: 3,
          output: 4,
          cacheRead: 1,
          cacheWrite: 2,
          reasoning: 1,
          totalTokens: 7,
          cost: { input: 0.1, output: 0.2, cacheRead: 0.01, cacheWrite: 0.02, total: 0.33 },
        },
      },
      { role: "user", usage: { input: 500 } },
      {
        role: "assistant",
        usage: {
          input: 5,
          output: 6,
          cacheRead: 7,
          cacheWrite: 8,
          cacheWrite1h: 2,
          totalTokens: 11,
          cost: { input: 0.5, output: 0.6, cacheRead: 0.7, cacheWrite: 0.8, total: 2.6 },
        },
      },
    ]),
    {
      input: 8,
      output: 10,
      cacheRead: 8,
      cacheWrite: 10,
      cacheWrite1h: 2,
      reasoning: 1,
      totalTokens: 18,
      cost: {
        input: 0.6,
        output: 0.8,
        cacheRead: 0.71,
        cacheWrite: 0.8200000000000001,
        total: 2.93,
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

test("triage-comments classifies final assistant outcomes", async () => {
  const { inspectFinalAssistant } = await loadTriageTestUtils();

  assert.deepEqual(inspectFinalAssistant([]), {
    ok: false,
    reason: "triage_comments subagent produced no assistant message",
  });
  assert.deepEqual(
    inspectFinalAssistant([
      {
        role: "assistant",
        stopReason: "error",
        errorMessage: "provider unavailable",
        content: [{ type: "text", text: "partial" }],
      },
    ]),
    {
      ok: false,
      reason: "triage_comments subagent error: provider unavailable",
      stopReason: "error",
      errorMessage: "provider unavailable",
    },
  );
  assert.deepEqual(
    inspectFinalAssistant([
      { role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "partial" }] },
    ]),
    {
      ok: false,
      reason: "triage_comments subagent aborted before producing a usable answer",
      stopReason: "aborted",
    },
  );
  assert.deepEqual(
    inspectFinalAssistant([{ role: "assistant", stopReason: "stop", content: [] }]),
    {
      ok: false,
      reason: "triage_comments subagent produced no final assistant text (stopReason: stop)",
      stopReason: "stop",
      errorMessage: undefined,
    },
  );
  assert.deepEqual(
    inspectFinalAssistant([
      { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }] },
    ]),
    {
      ok: true,
      answer: "ok",
      stopReason: "stop",
    },
  );
});

test("triage-comments distinguishes caller aborts from internal timeouts", async () => {
  const { classifyRunFailure } = await loadTriageTestUtils();

  assert.deepEqual(
    classifyRunFailure(new Error("triage_comments timed out after 480 seconds."), false),
    {
      status: "error",
      message: "triage_comments timed out after 480 seconds.",
      error: "triage_comments timed out after 480 seconds.",
    },
  );
  assert.deepEqual(
    classifyRunFailure(
      new Error("triage_comments subagent aborted before producing a usable answer"),
      false,
    ),
    {
      status: "error",
      message: "triage_comments subagent aborted before producing a usable answer",
      error: "triage_comments subagent aborted before producing a usable answer",
    },
  );
  assert.deepEqual(
    classifyRunFailure(Object.assign(new Error("unexpected abort"), { name: "AbortError" }), false),
    {
      status: "error",
      message: "unexpected abort",
      error: "unexpected abort",
    },
  );
  assert.deepEqual(classifyRunFailure(new Error("provider error after caller abort"), true), {
    status: "aborted",
    message: "Aborted",
    error: undefined,
  });
});

async function timeOutTriage(t, onAbort) {
  const { run } = await createRuntimeFixture(t);
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const prompt = Promise.withResolvers();
  const disposed = t.mock.method(AgentSession.prototype, "dispose");
  t.mock.method(AgentSession.prototype, "prompt", function () {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    started.resolve(this);
    return prompt.promise;
  });
  const abort = t.mock.method(AgentSession.prototype, "abort", function () {
    return onAbort(this, prompt);
  });
  const running = run("triage-comments", controller);
  const session = await started.promise;
  t.mock.timers.tick(480_000);
  return { running, controller, session, prompt, abort, disposed };
}

test("triage_comments returns final usage when a timed-out child aborts asynchronously", async (t) => {
  const { running, abort, disposed } = await timeOutTriage(t, async (session, prompt) => {
    // Prompt settlement alone must not end the usage wait while abort is pending.
    prompt.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    session._emit({
      type: "message_end",
      message: { role: "assistant", stopReason: "aborted", usage: { input: 7, totalTokens: 7 } },
    });
    throw new Error("shutdown failed after final usage");
  });
  const result = await running;
  assert.equal(result.details.status, "error");
  assert.match(result.details.error, /timed out/);
  assert.equal(result.usage.input, 7);
  assert.equal(abort.mock.callCount(), 1);
  assert.equal(disposed.mock.callCount(), 1);
});

test("triage_comments bounds a hung abort and retires a late prompt exactly once", async (t) => {
  const { running, controller, session, prompt, abort, disposed } = await timeOutTriage(
    t,
    () => new Promise(() => {}),
  );
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  t.mock.timers.tick(1000);
  const result = await running;
  assert.equal(result.details.status, "error");
  assert.match(result.details.error, /timed out/);
  assert.equal(abort.mock.callCount(), 1);
  assert.equal(disposed.mock.callCount(), 0);

  session._emit({ type: "message_end", message: { role: "assistant", usage: { input: 9 } } });
  prompt.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(result.usage.input, 0);
  assert.equal(disposed.mock.callCount(), 1);
});

test("triage_comments tool_result marks only terminal failures as errors", async () => {
  const extensionModule = await import(
    pathToFileURL(path.join(repoRoot, "extensions/triage-comments/index.ts")).href
  );
  const handlers = new Map();
  extensionModule.default({
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
    registerCommand() {},
    registerTool() {},
  });

  const toolResult = handlers.get("tool_result");
  assert.equal(typeof toolResult, "function");
  assert.deepEqual(
    await toolResult({ toolName: "triage_comments", details: { status: "error" } }),
    { isError: true },
  );
  assert.equal(
    await toolResult({ toolName: "triage_comments", details: { status: "aborted" } }),
    undefined,
  );
  assert.equal(
    await toolResult({ toolName: "triage_comments", details: { status: "done" } }),
    undefined,
  );
  assert.equal(await toolResult({ toolName: "bash", details: { status: "error" } }), undefined);
});

test("triage-comments parses paste, PR, URL, and help command forms", async () => {
  const { parseTriageCommandArgs } = await loadTriageTestUtils();

  assert.deepEqual(parseTriageCommandArgs(""), {});
  assert.deepEqual(parseTriageCommandArgs("--help"), { help: true });
  assert.deepEqual(parseTriageCommandArgs("paste reconsider naming"), {
    mode: "paste",
    pastePrefill: "reconsider naming",
  });
  assert.deepEqual(parseTriageCommandArgs("pr #42"), {
    mode: "pr",
    target: "#42",
  });
  assert.deepEqual(parseTriageCommandArgs("https://github.com/acme/widgets/pull/7"), {
    mode: "pr",
    target: "https://github.com/acme/widgets/pull/7",
  });
  assert.match(parseTriageCommandArgs("bogus").error, /Unknown \/triage-comments option: bogus/);
  assert.match(parseTriageCommandArgs("manual").error, /Unknown \/triage-comments option: manual/);
  assert.match(parseTriageCommandArgs("pull #42").error, /Unknown \/triage-comments option: pull/);
  assert.match(
    parseTriageCommandArgs("pull-request 7").error,
    /Unknown \/triage-comments option: pull-request/,
  );
});

test("triage-comments prepares aliases and normalizes GitHub-like comment input", async () => {
  const { normalizeInput, prepareArguments } = await loadTriageTestUtils();
  const prepared = prepareArguments({
    selectedComments: [
      {
        databaseId: 42,
        body: "  tighten the null check  ",
        user: { login: "octocat" },
        path: "src/index.ts",
        line: "7",
        diff_hunk: "@@ -1,1 +1,1 @@",
      },
      "  second comment  ",
    ],
    prContext: { number: 18, url: "https://github.com/acme/widgets/pull/18" },
    baseContext: { branch: "main" },
    diffContext: "  diff summary  ",
    extraContext: "  caller context  ",
  });

  assert.deepEqual(prepared.comments, [
    {
      databaseId: 42,
      body: "  tighten the null check  ",
      user: { login: "octocat" },
      path: "src/index.ts",
      line: "7",
      diff_hunk: "@@ -1,1 +1,1 @@",
    },
    "  second comment  ",
  ]);
  assert.deepEqual(prepared.pr, { number: 18, url: "https://github.com/acme/widgets/pull/18" });
  assert.deepEqual(prepared.base, { branch: "main" });
  assert.equal(prepared.diff, "  diff summary  ");

  const normalized = normalizeInput(prepared);
  assert.equal(normalized.comments.length, 2);
  assert.deepEqual(normalized.comments[0], {
    index: 1,
    id: "42",
    body: "tighten the null check",
    path: "src/index.ts",
    line: 7,
    startLine: undefined,
    side: undefined,
    diffHunk: "@@ -1,1 +1,1 @@",
    author: "octocat",
    url: undefined,
    createdAt: undefined,
    context: undefined,
    metadata: undefined,
  });
  assert.deepEqual(normalized.comments[1], {
    index: 2,
    body: "second comment",
  });
  assert.deepEqual(normalized.pr, { number: 18, url: "https://github.com/acme/widgets/pull/18" });
  assert.deepEqual(normalized.base, { branch: "main" });
  assert.equal(normalized.diff, "diff summary");
  assert.equal(normalized.context, "caller context");
});

test("triage-comments normalization rejects empty comment payloads", async () => {
  const { normalizeInput } = await loadTriageTestUtils();

  assert.throws(
    () => normalizeInput({ comments: ["   ", { body: " " }] }),
    /expected comments to include at least one non-empty comment body/,
  );
});

test("triage-comments path sandbox rejects symlink escapes outside the checkout", async (t) => {
  const { assertToolPathInsideCwd } = await loadTriageTestUtils();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "triage-guard-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "triage-guard-outside-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });

  await fs.writeFile(path.join(root, "README.md"), "ok\n");
  await fs.symlink(outside, path.join(root, "escape"));

  assert.equal(await assertToolPathInsideCwd(root, "README.md", "read"), undefined);
  assert.match(
    await assertToolPathInsideCwd(root, "escape", "read"),
    /read is limited to the local checkout:/,
  );
});

test("triage-comments bash guard allows read-only inspection commands and blocks mutating shells", async () => {
  const { getBlockedBashReason } = await loadTriageTestUtils();

  for (const command of [
    "git status --short",
    "git branch --show-current",
    "git branch --contains abc123def",
    "git remote",
    "git remote -v",
    "git remote --verbose",
    "git remote get-url origin",
    "gh pr view 18",
    "gh pr list --search -label:wontfix",
    "gh api repos/acme/widgets/pulls/18",
    "pwd -P",
  ]) {
    assert.equal(getBlockedBashReason(command), undefined, command);
  }

  const blockedCases = [
    ["git checkout main", /blocks git checkout/],
    ["git remote show origin", /git remote only for read-only list or get-url queries/],
    ["git remote show -n origin", /git remote only for read-only list or get-url queries/],
    ["gh pr view 123 --web", /gh --web/],
    ["gh repo view -w", /gh --web/],
    ["gh pr view 123 -cw", /gh --web/],
    ["gh pr view 123 -cw=true", /gh --web/],
    ["gh repo view -wb", /gh --web/],
    ["gh pr view 123 --web=true", /gh --web/],
    ["gh repo view -w=true", /gh --web/],
    ["gh api repos/o/r --cache 1h", /gh api --cache/],
    ["gh api repos/o/r --cache=1h", /gh api --cache/],
    ["gh pr review 18", /blocks mutating gh commands/],
    ["gh api graphql", /blocks gh api graphql/],
    [
      "gh api repos/acme/widgets/pulls/18 -f q=1",
      /allows read-only gh api calls only; request fields and input files are blocked/,
    ],
    ["node script.js", /blocks node/],
    ["pwd src", /allows pwd only with no arguments or -P\/-L/],
    ["git -C .. status", /only allows git -C \./],
    ["git diff | cat", /allows one git, gh, or pwd invocation only/],
  ];

  for (const [command, pattern] of blockedCases) {
    assert.match(getBlockedBashReason(command), pattern, command);
  }
});

test("triage-comments bash guard blocks helper-executing git flags and local-file options", async () => {
  const { getBlockedBashReason } = await loadTriageTestUtils();
  const blockedCases = [
    ["git blame --contents=.git/config src/index.ts", /--contents/],
    ["git blame --con=.git/config src/index.ts", /--contents/],
    ["git show --pathspec-from-file=.gitmodules HEAD", /--pathspec-from-file/],
    ["git show --pathspec-from-f=.gitmodules HEAD", /--pathspec-from-file/],
    ["git blame --ignore-revs-file=.git-blame-ignore-revs src/index.ts", /--ignore-revs-file/],
    ["git blame --ignore-rev=.git-blame-ignore-revs src/index.ts", /--ignore-revs-file/],
    ["git blame -S .git-blame-ignore-revs src/index.ts", /git blame -S/],
    ["git blame -S.git-blame-ignore-revs src/index.ts", /git blame -S/],
    ["git ls-files -X .git/info/exclude", /git ls-files -X\/--exclude-from/],
    ["git ls-files --exclude-from=.git/info/exclude", /git ls-files -X\/--exclude-from/],
    ["git ls-files --exclude-f=.git/info/exclude", /git ls-files -X\/--exclude-from/],
    ["git cat-file --filters HEAD:README.md", /--filters/],
    ["git diff --ext-diff", /--ext-diff/],
    ["git show --show-signature HEAD", /signature verification flags/],
    ["git log --show-signat HEAD", /signature verification flags/],
    ["git log '--pretty=format:%G?' HEAD", /signature format atoms/],
    ["git for-each-ref '--format=%(signature)' refs/heads", /signature format atoms/],
    ["git show --help", /git help output/],
    ["git help show", /git help/],
  ];

  for (const [command, pattern] of blockedCases) {
    assert.match(getBlockedBashReason(command) ?? "", pattern, command);
  }
});

test("triage-comments rewrites allowed git commands with safe pager and config overrides", async () => {
  const { buildSafeGitCommand, getBlockedBashReason } = await loadTriageTestUtils();
  const safePrefix =
    "'git' '--no-pager' '--no-optional-locks' '-c' 'core.pager=cat' '-c' 'core.fsmonitor=false' '-c' 'diff.external=' '-c' 'log.showSignature=false' '-c' 'diff.submodule=short' '-c' 'status.submoduleSummary=false'";

  assert.equal(getBlockedBashReason("git diff HEAD~1 -- README.md"), undefined);
  assert.equal(getBlockedBashReason("git branch --contains abc123def"), undefined);
  assert.equal(
    buildSafeGitCommand(["git", "diff", "HEAD~1", "--", "README.md"]),
    `${safePrefix} 'diff' '--no-ext-diff' '--no-textconv' '--ignore-submodules=dirty' 'HEAD~1' '--' 'README.md'`,
  );
  assert.equal(
    buildSafeGitCommand(["git", "show", "--stat", "foo bar.ts"]),
    `${safePrefix} 'show' '--no-ext-diff' '--no-textconv' '--ignore-submodules=dirty' '--stat' 'foo bar.ts'`,
  );
  assert.equal(
    buildSafeGitCommand(["git", "status", "a'b"]),
    `${safePrefix} 'status' '--ignore-submodules=dirty' 'a'"'"'b'`,
  );
  assert.equal(
    buildSafeGitCommand(["git", "blame", "README.md"]),
    `${safePrefix} 'blame' '--no-textconv' 'README.md'`,
  );
  assert.match(
    buildSafeGitCommand(["git", "log", "HEAD"]),
    /'-c' 'log.showSignature=false' '-c' 'diff.submodule=short' '-c' 'status.submoduleSummary=false' 'log'/,
  );
  assert.match(
    buildSafeGitCommand(["git", "whatchanged", "HEAD"]),
    /'-c' 'log.showSignature=false' '-c' 'diff.submodule=short' '-c' 'status.submoduleSummary=false' 'whatchanged'/,
  );
});

test("triage-comments runtime guard enforces read-only tools, default timeout, and final-turn blocking", async (t) => {
  const { createTriageRuntimeGuardExtension } = await loadTriageTestUtils();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "triage-runtime-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const handlers = createGuardHandlers(
    createTriageRuntimeGuardExtension({ cwd: root, maxTurns: 3 }),
  );
  const turnStart = handlers.get("turn_start");
  const toolCall = handlers.get("tool_call");
  const toolResult = handlers.get("tool_result");

  assert.equal(typeof turnStart, "function");
  assert.equal(typeof toolCall, "function");
  assert.equal(typeof toolResult, "function");

  assert.deepEqual(await toolCall({ toolName: "write", input: { path: "x" } }), {
    block: true,
    reason: "triage_comments exposes read-only built-in tools and MCP tools; write is not allowed.",
  });

  await turnStart({ turnIndex: 0 });
  const bashInput = { command: "gh pr view 18", timeout: "bad" };
  assert.equal(await toolCall({ toolName: "bash", input: bashInput }), undefined);
  assert.equal(bashInput.timeout, 30);

  const gitInput = { command: "git diff HEAD~1 -- README.md" };
  assert.equal(await toolCall({ toolName: "bash", input: gitInput }), undefined);
  assert.match(gitInput.command, /^GIT_NO_LAZY_FETCH='1' .*GIT_CONFIG_KEY_\d+='gpg.program' /);
  assert.equal(
    gitInput.command.slice(gitInput.command.indexOf("'git' ")),
    "'git' '--no-pager' '--no-optional-locks' '-c' 'core.pager=cat' '-c' 'core.fsmonitor=false' '-c' 'diff.external=' '-c' 'log.showSignature=false' '-c' 'diff.submodule=short' '-c' 'status.submoduleSummary=false' 'diff' '--no-ext-diff' '--no-textconv' '--ignore-submodules=dirty' 'HEAD~1' '--' 'README.md'",
  );

  assert.deepEqual(await toolResult({ content: [{ type: "text", text: "ok" }] }), {
    content: [
      { type: "text", text: "ok" },
      { type: "text", text: "\n\n[triage_comments turn budget] turn 1/3" },
    ],
  });

  await turnStart({ turnIndex: 2 });
  assert.deepEqual(await toolCall({ toolName: "read", input: { path: "README.md" } }), {
    block: true,
    reason:
      "Tool use is disabled on final triage_comments turn 3/3. Answer now with the evidence already gathered.",
  });
});

test("triage-comments git branch guard uses a strict read-only flag allowlist", async () => {
  const { getBlockedBashReason } = await loadTriageTestUtils();
  for (const command of [
    "git branch -v -dv x",
    "git branch -dv x",
    "git branch --del x",
    "git branch -Mv a b",
    "git branch --mov a b",
  ]) {
    assert.notEqual(getBlockedBashReason(command), undefined, command);
  }
  for (const command of [
    "git branch",
    "git branch -a",
    "git branch -vv",
    "git branch --show-current",
    "git branch --contains HEAD",
    "git branch --list 'feat/*'",
  ]) {
    assert.equal(getBlockedBashReason(command), undefined, command);
  }
});

test("triage accepts enterprise hosts and # references but rejects invalid PR numbers", async () => {
  const { parseTriageCommandArgs: parse } = await loadTriageTestUtils();
  for (const target of ["#7", "https://git.example/acme/app/pull/42"])
    assert.equal(parse(target).mode, "pr");
  for (const target of ["#0", "9007199254740992", "https://git.example/acme/app/pull/1e3"])
    assert.ok(parse(target).error);
});
