import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRuntimeFixture } from "./support/subagent-runtime.mjs";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { DefaultResourceLoader, initTheme } from "@earendil-works/pi-coding-agent";
import { createExtensionHarness, getCommand, completionValues } from "./extension-test-helpers.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const triageCommentsModule = await import(
  pathToFileURL(path.join(repoRoot, "extensions/triage-comments/index.ts")).href
);
const triageCommentsExtension = triageCommentsModule.default;

initTheme("dark");

const plainTheme = {
  fg(_kind, text) {
    return text;
  },
  bold(text) {
    return text;
  },
};

function createTriageHarness() {
  const harness = createExtensionHarness();
  const sentUserMessages = [];

  harness.pi.sendUserMessage = (message, options) => {
    sentUserMessages.push({ message, options });
  };
  harness.pi.getThinkingLevel = () => "low";

  return { ...harness, sentUserMessages };
}

function createCommandContext({
  hasUI = true,
  selectResult = "Cancel",
  editorResult,
  isIdle = true,
} = {}) {
  const notifications = [];
  let selectCalls = 0;
  let editorCalls = 0;
  let inputCalls = 0;

  return {
    notifications,
    get selectCalls() {
      return selectCalls;
    },
    get editorCalls() {
      return editorCalls;
    },
    get inputCalls() {
      return inputCalls;
    },
    ctx: {
      cwd: repoRoot,
      hasUI,
      signal: undefined,
      isIdle() {
        return isIdle;
      },
      ui: {
        notify(message, level) {
          notifications.push({ message, level });
        },
        async select() {
          selectCalls += 1;
          return selectResult;
        },
        async editor() {
          editorCalls += 1;
          return editorResult;
        },
        async input() {
          inputCalls += 1;
          return undefined;
        },
        setStatus() {},
      },
    },
  };
}

function getTool(harness, name) {
  const tool = harness.tools.get(name);
  assert.ok(tool, `expected ${name} tool to be registered`);
  return tool;
}

function renderLines(component, width = 200) {
  return component.render(width).map((line) => line.trimEnd());
}

function stripAnsi(text) {
  return text.replace(/\x1B\[[0-9;]*m/g, "");
}

test("triage-comments command completes arguments and handles help, no-UI, and cancel flows without starting triage", async (t) => {
  const harness = createTriageHarness();
  triageCommentsExtension(harness.pi);

  const command = getCommand(harness, "triage-comments");

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), ["paste", "pr", "help"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("P")), ["paste", "pr"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("pr")), ["pr"]);
  assert.equal(command.getArgumentCompletions("manual"), null);
  assert.equal(command.getArgumentCompletions("pull"), null);
  assert.equal(command.getArgumentCompletions("pull-request"), null);
  assert.deepEqual(completionValues(command.getArgumentCompletions("he")), ["help"]);
  assert.equal(command.getArgumentCompletions("paste feedback"), null);

  const helpContext = createCommandContext();
  await command.handler("help", helpContext.ctx);
  assert.equal(helpContext.notifications.at(-1).level, "info");
  assert.match(
    helpContext.notifications.at(-1).message,
    /^Usage: \/triage-comments \[paste \| pr \[<PR URL or number>] \| <PR URL or number>]$/m,
  );

  const noUiMessages = [];
  const originalConsoleLog = console.log;
  console.log = (message) => {
    noUiMessages.push(String(message));
  };
  t.after(() => {
    console.log = originalConsoleLog;
  });

  await command.handler("", { cwd: repoRoot, hasUI: false });
  assert.match(
    noUiMessages.at(-1),
    /This intake flow requires the \/triage-comments interactive UI/,
  );

  const cancelSelectionContext = createCommandContext({ selectResult: "Cancel" });
  await command.handler("", cancelSelectionContext.ctx);
  assert.equal(cancelSelectionContext.selectCalls, 1);
  assert.equal(cancelSelectionContext.editorCalls, 0);
  assert.equal(cancelSelectionContext.inputCalls, 0);
  assert.deepEqual(cancelSelectionContext.notifications, []);

  const pasteCancelContext = createCommandContext({ editorResult: "   " });
  await command.handler("paste", pasteCancelContext.ctx);
  assert.equal(pasteCancelContext.selectCalls, 0);
  assert.equal(pasteCancelContext.editorCalls, 1);
  assert.equal(pasteCancelContext.notifications.at(-1).level, "warning");
  assert.match(pasteCancelContext.notifications.at(-1).message, /No feedback was provided/);

  const pasteIdleContext = createCommandContext({ editorResult: "Use <details> for the summary." });
  await command.handler("paste", pasteIdleContext.ctx);
  assert.equal(pasteIdleContext.notifications.at(-1).level, "info");
  assert.match(
    pasteIdleContext.notifications.at(-1).message,
    /Sent 1 selected comment\(s\) to the main agent/,
  );
  assert.match(
    harness.sentUserMessages[0].message,
    /Task: start read-only review-feedback triage for 1 selected item\(s\)\./,
  );
  assert.match(harness.sentUserMessages[0].message, /"body": "Use <details> for the summary\."/);
  assert.equal(harness.sentUserMessages[0].options, undefined);

  const pasteFollowUpContext = createCommandContext({ editorResult: "Second pass", isIdle: false });
  await command.handler("paste", pasteFollowUpContext.ctx);
  assert.equal(pasteFollowUpContext.notifications.at(-1).level, "info");
  assert.equal(harness.sentUserMessages[1].options?.deliverAs, "followUp");

  assert.deepEqual(harness.execCalls, []);
});

for (const [truncated, reason] of [
  [true, "exceeded its output limit"],
  [false, "timed out or was cancelled"],
]) {
  test(`triage-comments reports when fetching review comments ${reason}`, async () => {
    const harness = createExtensionHarness({
      execImpl(command, args) {
        if (command === "gh" && args[0] === "api") {
          return { code: 143, stdout: "[[", stderr: "", killed: true, truncated };
        }
        const stdout =
          args[0] === "pr"
            ? JSON.stringify({ number: 7, url: "https://github.com/acme/widgets/pull/7" })
            : "";
        return { code: 0, stdout, stderr: "" };
      },
    });
    triageCommentsExtension(harness.pi);
    const { ctx, notifications } = createCommandContext();
    await getCommand(harness, "triage-comments").handler("pr 7", ctx);

    assert.deepEqual(notifications.at(-1), {
      message: `Fetching review comments with gh ${reason}.`,
      level: "error",
    });
    assert.deepEqual(harness.sentUserMessages, []);
  });
}

test("triage-comments filters late REST replies by thread and keeps unmatched replies visible", async () => {
  const firstPage = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1,
    body: "Resolved thread",
    in_reply_to_id: i ? 1 : undefined,
  }));
  const secondPage = [
    { id: 101, body: "Late resolved reply", in_reply_to_id: 1 },
    { id: 102, body: "Missing thread", in_reply_to_id: 999 },
    { id: 103, body: "Late outdated reply", in_reply_to_id: 104 },
    { id: 104, body: "Outdated thread", node_id: "root-node" },
  ];
  const reviewThreads = {
    nodes: [
      {
        isResolved: true,
        isOutdated: false,
        comments: { nodes: firstPage.map(({ id }) => ({ databaseId: id })) },
      },
      {
        isResolved: false,
        isOutdated: true,
        comments: { nodes: [{ id: "root-node", databaseId: null }] },
      },
    ],
  };
  const ok = (data) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
  const harness = createExtensionHarness({
    execImpl(command, args) {
      if (command === "git" || args[0] === "--version" || args[0] === "auth") return ok("");
      if (args[0] === "pr") return ok({ number: 7, url: "https://github.com/acme/widgets/pull/7" });
      if (args.includes("graphql"))
        return ok({ data: { repository: { pullRequest: { reviewThreads } } } });
      if (args.at(-1).includes("pulls/7/comments")) return ok([firstPage, secondPage]);
      return ok([]);
    },
  });
  triageCommentsExtension(harness.pi);
  const { ctx } = createCommandContext();
  ctx.ui.select = async (_prompt, options) =>
    options.includes("Show all fetched comments")
      ? "Hide resolved and outdated inline review comments"
      : "Investigate all displayed comments";
  await getCommand(harness, "triage-comments").handler("pr 7", ctx);

  assert.equal(harness.sentUserMessages.length, 1);
  const { message } = harness.sentUserMessages[0];
  assert.match(message, /Hidden 103 inline review comment\(s\) \(101 resolved, 2 outdated\)/);
  assert.match(message, /"body": "Missing thread"/);
  assert.match(message, /Inline comments kept without thread metadata: 1/);
  assert.doesNotMatch(message, /Late resolved reply|Late outdated reply/);

  secondPage.push({ id: 105, body: "Second visible reply" });
  ctx.ui.select = async (_prompt, options) =>
    options.includes("Show all fetched comments")
      ? "Hide resolved and outdated inline review comments"
      : "Choose a subset";
  ctx.ui.input = async (prompt) => {
    assert.match(prompt, /Missing thread/);
    assert.match(prompt, /Second visible reply/);
    return "2";
  };
  await getCommand(harness, "triage-comments").handler("pr 7", ctx);
  assert.equal(harness.sentUserMessages.length, 2);
  const subset = harness.sentUserMessages[1].message;
  assert.match(subset, /1 selected item\(s\) out of 2 displayed/);
  const payload = JSON.parse(subset.match(/```json\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(
    payload.comments.map(({ id }) => id),
    ["github-review-comment:105"],
  );
});

test("triage_comments tool rejects missing model and invalid input before launching triage work", async (t) => {
  const { run, faux } = await createRuntimeFixture(t);
  const reload = t.mock.method(DefaultResourceLoader.prototype, "reload");
  const harness = createTriageHarness();
  triageCommentsExtension(harness.pi);

  const tool = getTool(harness, "triage_comments");

  await assert.rejects(
    tool.execute("triage-comments-1", { comments: ["ready to triage"] }, undefined, undefined, {
      cwd: repoRoot,
    }),
    /needs an active model/,
  );

  await assert.rejects(
    tool.execute("triage-comments-2", { comments: ["   ", { body: " " }] }, undefined, undefined, {
      cwd: repoRoot,
      model: {},
    }),
    /expected comments to include at least one non-empty comment body/,
  );

  assert.equal(reload.mock.callCount(), 0);
  faux.setResponses([() => fauxAssistantMessage("triaged")]);
  assert.equal((await run("triage-comments")).details.status, "done");
  assert.ok(reload.mock.callCount() > 0);
});

test("triage_comments renderCall summarizes selected comments and PR context", async () => {
  const harness = createTriageHarness();
  triageCommentsExtension(harness.pi);

  const tool = getTool(harness, "triage_comments");

  assert.deepEqual(
    renderLines(
      tool.renderCall({ comments: ["  First comment body  "], pr: { number: 42 } }, plainTheme, {}),
    ),
    ["1 comments • PR #42 · First comment body"],
  );
  assert.deepEqual(
    renderLines(
      tool.renderCall(
        { comments: [{ body: "  Object body  " }], pr: { url: "https://example.test/pr/42" } },
        plainTheme,
        {},
      ),
    ),
    ["1 comments • PR context · Object body"],
  );
  assert.deepEqual(renderLines(tool.renderCall({ comments: [] }, plainTheme, {})), [
    "0 comments • no PR context ·",
  ]);
});

test("triage_comments renderResult covers fallback, partial, collapsed, and expanded branches", async () => {
  const harness = createTriageHarness();
  triageCommentsExtension(harness.pi);

  const tool = getTool(harness, "triage_comments");
  const baseDetails = {
    cwd: "/repo",
    commentCount: 2,
    turns: 3,
    startedAt: 0,
    toolCalls: [
      { id: "1", name: "read", args: { path: "README.md", offset: 2, limit: 3 }, startedAt: 0 },
      {
        id: "2",
        name: "bash",
        args: { command: "git status --short" },
        startedAt: 0,
        isError: true,
      },
      { id: "3", name: "ls", args: { path: "src" }, startedAt: 0 },
      { id: "4", name: "grep", args: { pattern: "needle", path: "lib" }, startedAt: 0 },
      { id: "5", name: "find", args: { pattern: "*.ts", path: "extensions" }, startedAt: 0 },
      { id: "6", name: "read", args: { path: "a" }, startedAt: 0 },
      { id: "7", name: "read", args: { path: "b" }, startedAt: 0 },
    ],
  };

  assert.deepEqual(
    renderLines(
      tool.renderResult(
        { content: [{ type: "text", text: "raw fallback" }] },
        { expanded: false, isPartial: false },
        plainTheme,
        {},
      ),
    ),
    ["raw fallback"],
  );

  const errorFallback = renderLines(
    tool.renderResult(
      {
        content: [{ type: "toolCall", id: "call-1", name: "triage_comments", arguments: {} }],
        details: { ...baseDetails, status: "error", error: "Bad input" },
      },
      { expanded: false, isPartial: false },
      plainTheme,
      {},
    ),
  ).join("\n");
  assert.match(errorFallback, /✗ triage_comments 2 comments • 3 turns • 7 tools/);
  assert.match(errorFallback, /Bad input/);

  const partial = renderLines(
    tool.renderResult(
      {
        content: [{ type: "toolCall", id: "call-2", name: "triage_comments", arguments: {} }],
        details: { ...baseDetails, status: "done", error: "should be hidden while partial" },
      },
      { expanded: false, isPartial: true },
      plainTheme,
      {},
    ),
  ).join("\n");
  assert.match(partial, /⏳ triage_comments 2 comments • 3 turns • 7 tools/);
  assert.match(partial, /Triaging comments…/);
  assert.doesNotMatch(partial, /should be hidden while partial/);

  const collapsed = renderLines(
    tool.renderResult(
      {
        content: [
          {
            type: "text",
            text: Array.from({ length: 20 }, (_value, index) => `line ${index + 1}`).join("\n"),
          },
        ],
        details: { ...baseDetails, status: "done" },
      },
      { expanded: false, isPartial: false },
      plainTheme,
      {},
    ),
  ).join("\n");
  assert.match(collapsed, /✓ triage_comments 2 comments • 3 turns • 7 tools/);
  assert.match(collapsed, /line 18/);
  assert.doesNotMatch(collapsed, /line 19/);
  assert.match(collapsed, /\(Ctrl\+O to expand\)/);
  assert.match(collapsed, /Read-only checks:/);
  assert.match(collapsed, /\n…\n✗ bash git status --short/);

  const expanded = stripAnsi(
    renderLines(
      tool.renderResult(
        {
          content: [{ type: "text", text: "## Heading\n\nBody paragraph" }],
          details: { ...baseDetails, status: "aborted" },
        },
        { expanded: true, isPartial: false },
        plainTheme,
        {},
      ),
    ).join("\n"),
  );
  assert.match(expanded, /◼ triage_comments 2 comments • 3 turns • 7 tools/);
  assert.match(expanded, /→ read README\.md:2-4/);
  assert.match(expanded, /Heading/);
  assert.match(expanded, /Body paragraph/);
});

test("triage_comments collapsed result uses host keyHint when provided", async () => {
  const harness = createTriageHarness();
  triageCommentsExtension(harness.pi);
  const tool = getTool(harness, "triage_comments");
  const output = renderLines(
    tool.renderResult(
      {
        content: [
          { type: "text", text: Array.from({ length: 20 }, (_v, i) => `line ${i + 1}`).join("\n") },
        ],
        details: {
          cwd: "/repo",
          commentCount: 1,
          turns: 1,
          startedAt: 0,
          toolCalls: [],
          status: "done",
        },
      },
      { expanded: false, isPartial: false },
      plainTheme,
      { keyHint: (binding, description) => `[${binding}|CUSTOM+X ${description}]` },
    ),
  ).join("\n");
  assert.match(output, /\(\[app\.tools\.expand\|CUSTOM\+X to expand\]\)/);
  assert.doesNotMatch(output, /Ctrl\+O/);
});

test("triage rejects a different PR number or host before requesting comments", async () => {
  for (const [target, number, url] of [
    ["7", 8, "https://github.com/acme/widgets/pull/8"],
    ["https://github.com/acme/widgets/pull/7", 8, "https://github.com/acme/widgets/pull/8"],
    ["https://github.com/acme/widgets/pull/7", 7, "https://ghe.example.com/acme/widgets/pull/7"],
  ]) {
    let apiCalls = 0;
    const harness = createExtensionHarness({
      execImpl(command, args) {
        if (args[0] === "api") apiCalls++;
        return {
          code: 0,
          stderr: "",
          stdout: args[0] === "pr" ? JSON.stringify({ number, url }) : "",
        };
      },
    });
    triageCommentsExtension(harness.pi);
    const { ctx, notifications } = createCommandContext();
    await getCommand(harness, "triage-comments").handler("pr " + target, ctx);
    assert.equal(apiCalls, 0);
    assert.match(notifications.at(-1).message, /does not match/);
  }
});

test("triage accepts a renamed repository and requests comments under its new name", async () => {
  const ok = (data) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
  const apiCalls = [];
  const harness = createExtensionHarness({
    execImpl(command, args) {
      if (command === "git" || args[0] === "--version" || args[0] === "auth") return ok("");
      if (args[0] === "pr")
        return ok({ number: 14090, url: "https://github.com/jestjs/jest/pull/14090" });
      apiCalls.push(args);
      if (args.includes("graphql"))
        return ok({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } });
      if (args.at(-1).includes("/pulls/14090/comments")) return ok([{ id: 1, body: "Inline" }]);
      return ok([]);
    },
  });
  triageCommentsExtension(harness.pi);
  const { ctx } = createCommandContext();
  ctx.ui.select = async (_prompt, options) =>
    options.includes("Show all fetched comments")
      ? "Show all fetched comments"
      : "Investigate all displayed comments";
  await getCommand(harness, "triage-comments").handler(
    "pr https://github.com/facebook/jest/pull/14090",
    ctx,
  );

  const restEndpoints = apiCalls
    .filter((args) => !args.includes("graphql"))
    .map((args) => args.at(-1));
  assert.deepEqual(restEndpoints, [
    "repos/jestjs/jest/pulls/14090/comments?per_page=100",
    "repos/jestjs/jest/issues/14090/comments?per_page=100",
    "repos/jestjs/jest/pulls/14090/reviews?per_page=100",
  ]);
  const graphql = apiCalls.find((args) => args.includes("graphql"));
  assert.ok(graphql.includes("owner=jestjs"));
  assert.ok(graphql.includes("name=jest"));
  assert.equal(harness.sentUserMessages.length, 1);
  assert.match(harness.sentUserMessages[0].message, /jestjs\/jest/);
});
