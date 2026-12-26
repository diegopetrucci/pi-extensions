import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  composeAnnotateLastMessagePrompt,
  hasAnnotateLastMessageFeedback,
} from "../extensions/annotate-last-message/prompt.ts";
import { findLastAssistantMessage } from "../extensions/annotate-last-message/session.ts";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const moduleCache = new Map();

async function importTsModule(relativePath) {
  const absolutePath = path.join(repoRoot, relativePath);
  const cached = moduleCache.get(absolutePath);
  if (cached) return cached;

  const sourceText = await readFile(absolutePath, "utf8");
  const transpiled = ts.transpileModule(sourceText, {
    fileName: absolutePath,
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  const diagnostics = transpiled.diagnostics ?? [];
  assert.equal(
    diagnostics.length,
    0,
    diagnostics
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"))
      .join("\n"),
  );

  const moduleUrl = `data:text/javascript;base64,${Buffer.from(transpiled.outputText, "utf8").toString("base64")}`;
  const loaded = await import(moduleUrl);
  moduleCache.set(absolutePath, loaded);
  return loaded;
}

const {
  __testing: clipboardTesting,
  readSystemClipboard,
  writeSystemClipboard,
} = await importTsModule("extensions/annotate-git-diff/clipboard.ts");
const { __testing: gitTesting, getCommitFiles } = await importTsModule(
  "extensions/annotate-git-diff/git.ts",
);
const { composeReviewPrompt } = await importTsModule("extensions/annotate-git-diff/prompt.ts");
const { __testing: watchTesting } = await importTsModule("extensions/annotate-git-diff/watch.ts");

const { clipboardReadCommands, clipboardWriteCommands } = clipboardTesting;
const { parseNameStatusZ, parseStatusPorcelainZ, shouldNormalizeBranchChanges } = gitTesting;
const { isIgnoredWatchPath } = watchTesting;

function createAssistantEntry({ stopReason = "stop", content = [] } = {}) {
  return {
    id: "reply-a",
    type: "message",
    message: {
      role: "assistant",
      stopReason,
      content,
    },
  };
}

test("annotate-git-diff clipboard helpers choose commands, fall back, and surface failures", async (t) => {
  await t.test("readSystemClipboard falls back through linux clipboard commands", () => {
    const calls = [];
    const runner = (command, args, options) => {
      calls.push({ command, args, options });
      if (command === "wl-paste") {
        return { status: 1, stderr: "wayland unavailable" };
      }
      if (command === "xclip") {
        return { status: 0, stdout: "copied from xclip" };
      }
      return { status: 1, stderr: "should not reach xsel" };
    };

    const result = readSystemClipboard({ platform: "linux", runner });

    assert.equal(result, "copied from xclip");
    assert.deepEqual(
      calls.map(({ command, args }) => ({ command, args })),
      [
        { command: "wl-paste", args: ["--type", "text/plain"] },
        { command: "xclip", args: ["-selection", "clipboard", "-out"] },
      ],
    );
    assert.equal(calls[0].options.encoding, "utf8");
    assert.equal(calls[0].options.input, undefined);
    for (const call of calls) assert.equal("stdio" in call.options, false);
  });

  await t.test(
    "writeSystemClipboard uses the platform command and passes editor text to stdin",
    () => {
      const calls = [];
      const runner = (command, args, options) => {
        calls.push({ command, args, options });
        return { status: 0, stdout: "" };
      };

      writeSystemClipboard("annotated text", { platform: "darwin", runner });

      assert.deepEqual(calls, [
        {
          command: "pbcopy",
          args: [],
          options: {
            encoding: "utf8",
            input: "annotated text",
            maxBuffer: 16 * 1024 * 1024,
            stdio: ["pipe", "ignore", "ignore"],
          },
        },
      ]);
    },
  );

  await t.test("writeSystemClipboard ignores output pipes for every linux write command", () => {
    const calls = [];
    const runner = (command, args, options) => {
      calls.push({ command, options });
      return { status: 1, stderr: "nope" };
    };

    assert.throws(() => writeSystemClipboard("text", { platform: "linux", runner }));

    assert.deepEqual(
      calls.map((call) => call.command),
      ["wl-copy", "xclip", "xsel"],
    );
    for (const call of calls) {
      assert.deepEqual(call.options.stdio, ["pipe", "ignore", "ignore"]);
    }
  });

  await t.test("unsupported platforms fail before invoking any clipboard command", (t) => {
    const platform = process.platform === "freebsd" ? "openbsd" : "freebsd";
    const runner = t.mock.fn();
    const expected = { message: `System clipboard is unsupported on ${platform}.` };
    assert.equal(clipboardReadCommands(platform).length, 0);
    assert.equal(clipboardWriteCommands(platform).length, 0);
    assert.throws(() => readSystemClipboard({ platform, runner }), expected);
    assert.throws(() => writeSystemClipboard("text", { platform, runner }), expected);
    assert.equal(runner.mock.callCount(), 0);
  });

  await t.test("clipboard failures include the attempted commands and stderr output", () => {
    const runner = (command) => ({ status: 1, stderr: `${command} missing` });

    assert.throws(
      () => readSystemClipboard({ platform: "linux", runner }),
      (error) => {
        assert.match(error.message, /^No system clipboard command succeeded\./);
        assert.match(
          error.message,
          /wl-paste --type text\/plain: wl-paste --type text\/plain exited with 1: wl-paste missing/,
        );
        assert.match(
          error.message,
          /xclip -selection clipboard -out: xclip -selection clipboard -out exited with 1: xclip missing/,
        );
        assert.match(
          error.message,
          /xsel --clipboard --output: xsel --clipboard --output exited with 1: xsel missing/,
        );
        return true;
      },
    );
  });
});

test("annotate-git-diff watch helper ignores generated and editor-temporary paths", () => {
  assert.equal(isIgnoredWatchPath(".git/index.lock"), true);
  assert.equal(isIgnoredWatchPath(Buffer.from("src/node_modules/pkg/index.js")), true);
  assert.equal(isIgnoredWatchPath("dist/app.js"), true);
  assert.equal(isIgnoredWatchPath("notes.md~"), true);
  assert.equal(isIgnoredWatchPath(".DS_Store"), true);
  assert.equal(isIgnoredWatchPath("src/components/app.ts"), false);
  assert.equal(isIgnoredWatchPath(null), false);
});

test("annotate-git-diff git helpers parse change outputs and decide when branch diffs need normalization", async (t) => {
  await t.test("parseNameStatusZ parses NUL-delimited output without trimming path bytes", () => {
    const parsed = parseNameStatusZ(
      "M\0src/app.ts\0A\0src/new.ts\0D\0src/old.ts\0R100\0src/before.ts\0src/after.ts\0X\0src/ignored.ts\0",
    );

    assert.deepEqual(parsed, [
      { status: "modified", oldPath: "src/app.ts", newPath: "src/app.ts" },
      { status: "added", oldPath: null, newPath: "src/new.ts" },
      { status: "deleted", oldPath: "src/old.ts", newPath: null },
      { status: "renamed", oldPath: "src/before.ts", newPath: "src/after.ts" },
    ]);
  });

  await t.test("parseNameStatusZ preserves non-ASCII paths and trailing spaces", () => {
    const parsed = parseNameStatusZ("M\0caf\u00e9.txt\0M\0trail .txt \0");

    assert.deepEqual(parsed, [
      { status: "modified", oldPath: "caf\u00e9.txt", newPath: "caf\u00e9.txt" },
      { status: "modified", oldPath: "trail .txt ", newPath: "trail .txt " },
    ]);
  });

  await t.test("parseNameStatusZ handles copy status the same as rename", () => {
    const parsed = parseNameStatusZ("C75\0src/original.ts\0src/copy.ts\0");

    assert.deepEqual(parsed, [
      { status: "renamed", oldPath: "src/original.ts", newPath: "src/copy.ts" },
    ]);
  });

  await t.test(
    "parseNameStatusZ keeps type changes and stays aligned after unknown records",
    () => {
      const parsed = parseNameStatusZ("X\0Missing\0T\0Makefile\0M\0b.txt\0");

      assert.deepEqual(parsed, [
        { status: "type-changed", oldPath: "Makefile", newPath: "Makefile" },
        { status: "modified", oldPath: "b.txt", newPath: "b.txt" },
      ]);
    },
  );

  await t.test("parseStatusPorcelainZ tracks reviewable untracked files and renames", () => {
    const status = parseStatusPorcelainZ(
      "?? src/new.ts\0R  src/old.ts\0src/renamed.ts\0 D src/removed.ts\0!! .gitignore\0",
    );

    assert.deepEqual(status, {
      hasReviewableChanges: true,
      hasUntracked: true,
      hasRenames: true,
      untrackedPaths: ["src/new.ts"],
    });
  });

  await t.test(
    "shouldNormalizeBranchChanges only switches to snapshot normalization when needed",
    () => {
      const trackedChanges = [{ status: "deleted", oldPath: "src/old.ts", newPath: null }];
      const baseStatus = {
        hasReviewableChanges: true,
        hasUntracked: false,
        hasRenames: false,
        untrackedPaths: [],
      };

      assert.equal(shouldNormalizeBranchChanges(trackedChanges, baseStatus), false);
      assert.equal(
        shouldNormalizeBranchChanges(trackedChanges, { ...baseStatus, hasUntracked: true }),
        true,
      );
      assert.equal(
        shouldNormalizeBranchChanges(
          [{ status: "modified", oldPath: "src/app.ts", newPath: "src/app.ts" }],
          { ...baseStatus, hasRenames: true },
        ),
        true,
      );
    },
  );
});

test("annotate-git-diff prompt helper composes scoped review feedback for branch, commit, and all-files comments", () => {
  const files = [
    {
      id: "branch-file",
      path: "src/app.ts",
      worktreeStatus: "modified",
      hasWorkingTreeFile: true,
      inGitDiff: true,
      gitDiff: {
        status: "modified",
        oldPath: "src/app.ts",
        newPath: "src/app.ts",
        displayPath: "src/app.ts",
        hasOriginal: true,
        hasModified: true,
      },
      kind: "text",
      mimeType: null,
    },
    {
      id: "rename-file",
      path: "src/new.ts",
      worktreeStatus: "renamed",
      hasWorkingTreeFile: true,
      inGitDiff: true,
      gitDiff: {
        status: "renamed",
        oldPath: "src/old.ts",
        newPath: "src/new.ts",
        displayPath: "src/old.ts -> src/new.ts",
        hasOriginal: true,
        hasModified: true,
      },
      kind: "text",
      mimeType: null,
    },
  ];

  const prompt = composeReviewPrompt(files, {
    type: "submit",
    overallComment: "  Tighten the error handling.  ",
    comments: [
      {
        id: "comment-1",
        fileId: "branch-file",
        scope: "branch",
        side: "modified",
        startLine: 7,
        endLine: 9,
        body: "  Update this branch diff block. ",
      },
      {
        id: "comment-2",
        fileId: "rename-file",
        scope: "commits",
        commitSha: "__tlh_working_tree__",
        commitShort: "WT",
        commitKind: "working-tree",
        side: "original",
        startLine: 3,
        endLine: 3,
        body: " Check the renamed source. ",
      },
      {
        id: "comment-3",
        fileId: "missing-file",
        scope: "all",
        side: "file",
        startLine: null,
        endLine: null,
        body: " Add context for the removed file. ",
      },
    ],
  });

  assert.equal(
    prompt,
    [
      "Please address the following feedback",
      "",
      "Tighten the error handling.",
      "",
      "1. [branch diff] src/app.ts:7-9 (new)",
      "   Update this branch diff block.",
      "",
      "2. [working tree changes] src/old.ts -> src/new.ts:3 (old)",
      "   Check the renamed source.",
      "",
      "3. [all files] (unknown file)",
      "   Add context for the removed file.",
    ].join("\n"),
  );
});

test("annotate-git-diff prompt helper skips blank comments while preserving numbering for meaningful feedback", () => {
  const files = [
    {
      id: "branch-file",
      path: "src/app.ts",
      worktreeStatus: "modified",
      hasWorkingTreeFile: true,
      inGitDiff: true,
      gitDiff: {
        status: "modified",
        oldPath: "src/app.ts",
        newPath: "src/app.ts",
        displayPath: "src/app.ts",
        hasOriginal: true,
        hasModified: true,
      },
      kind: "text",
      mimeType: null,
    },
  ];

  const prompt = composeReviewPrompt(files, {
    type: "submit",
    overallComment: "  Keep the scope tight.  ",
    comments: [
      {
        id: "comment-blank",
        fileId: "branch-file",
        scope: "branch",
        side: "modified",
        startLine: 4,
        endLine: 4,
        body: "   ",
      },
      {
        id: "comment-real",
        fileId: "branch-file",
        scope: "all",
        side: "file",
        startLine: null,
        endLine: null,
        body: "  Mention the unaffected file context. ",
      },
    ],
  });

  assert.equal(
    prompt,
    [
      "Please address the following feedback",
      "",
      "Keep the scope tight.",
      "",
      "1. [all files] src/app.ts",
      "   Mention the unaffected file context.",
    ].join("\n"),
  );
});

test("review feedback distinguishes literal arrows and the two ends of a rename", async () => {
  const changes = [
    ["A", "a -> b"],
    ["A", '"a -> b"'],
    ["R100", "a", "b"],
    ["R100", "x -> y", "z"],
    ["R100", "x", "y -> z"],
    ["R100", "left::middle", "right"],
    ["R100", "left", "middle::right"],
  ];
  const pi = {
    async exec(_command, [op]) {
      return {
        code: 0,
        stdout: op === "rev-parse" ? "parent\n" : changes.flat().join("\0") + "\0",
      };
    },
  };
  const files = await getCommitFiles(pi, "/repo", "abc123");
  const comments = ["a -> b", "b", "z", "y -> z"].map((path) => ({
    fileId: files.find((file) => file.path === path).id,
    scope: "commits",
    commitShort: "abc123",
    side: "file",
    body: "Check " + path,
  }));
  const prompt = composeReviewPrompt(files, { overallComment: "", comments });
  assert.deepEqual(
    prompt.split("\n").filter((line) => line.includes("[commit ")),
    [
      '1. [commit abc123] "a -> b"',
      "2. [commit abc123] a -> b",
      '3. [commit abc123] "x -> y" -> z',
      '4. [commit abc123] x -> "y -> z"',
    ],
  );
  assert.equal(new Set(files.map((file) => file.gitDiff.displayPath)).size, changes.length);
  const otherCommit = await getCommitFiles(pi, "/repo", "def456");
  assert.equal(new Set([...files, ...otherCommit].map((file) => file.id)).size, 2 * changes.length);
});

test("All Files feedback uses the current filename when a rename matches an unchanged path", () => {
  const files = [
    { id: "literal", path: "a -> b", gitDiff: null },
    { id: "rename", path: "b", gitDiff: { displayPath: "a -> b" } },
  ];
  const comments = files.map((file) => ({
    fileId: file.id,
    scope: "all",
    side: "file",
    body: "Check " + file.path,
  }));
  const prompt = composeReviewPrompt(files, { overallComment: "", comments });
  assert.match(prompt, /^1\. \[all files\] a -> b$/m);
  assert.match(prompt, /^2\. \[all files\] b$/m);
});

test("annotate-git-diff commit file helper sorts files and preserves rename metadata", async () => {
  const execCalls = [];
  const pi = {
    async exec(command, args, options) {
      execCalls.push({ command, args, options });
      assert.equal(command, "git");
      assert.deepEqual(options, { cwd: "/repo", timeout: 30000 });
      if (args[0] === "rev-parse") {
        assert.deepEqual(args, ["rev-parse", "--verify", "--end-of-options", "abc123^1"]);
        return { code: 1, stdout: "", stderr: "" };
      }
      assert.deepEqual(args, [
        "diff-tree",
        "--root",
        "--find-renames",
        "-M",
        "--name-status",
        "-z",
        "--no-commit-id",
        "-r",
        "--end-of-options",
        "abc123",
      ]);
      return {
        code: 0,
        stdout:
          "D\0src/z-last.ts\0R100\0src/old-name.ts\0src/new-name.ts\0A\0src/a-first.ts\0X\0ignored.ts\0",
      };
    },
  };

  const files = await getCommitFiles(pi, "/repo", "abc123");

  const metadata = files.map(({ id, ...file }) => {
    assert.ok(typeof id === "string" && id.length > 0);
    return file;
  });
  assert.deepEqual(metadata, [
    {
      path: "src/a-first.ts",
      worktreeStatus: null,
      hasWorkingTreeFile: false,
      inGitDiff: true,
      gitDiff: {
        status: "added",
        oldPath: null,
        newPath: "src/a-first.ts",
        displayPath: "src/a-first.ts",
        hasOriginal: false,
        hasModified: true,
      },
      kind: "text",
      mimeType: null,
    },
    {
      path: "src/new-name.ts",
      worktreeStatus: null,
      hasWorkingTreeFile: false,
      inGitDiff: true,
      gitDiff: {
        status: "renamed",
        oldPath: "src/old-name.ts",
        newPath: "src/new-name.ts",
        displayPath: "src/old-name.ts -> src/new-name.ts",
        hasOriginal: true,
        hasModified: true,
      },
      kind: "text",
      mimeType: null,
    },
    {
      path: "src/z-last.ts",
      worktreeStatus: null,
      hasWorkingTreeFile: false,
      inGitDiff: true,
      gitDiff: {
        status: "deleted",
        oldPath: "src/z-last.ts",
        newPath: null,
        displayPath: "src/z-last.ts",
        hasOriginal: true,
        hasModified: false,
      },
      kind: "text",
      mimeType: null,
    },
  ]);
  assert.equal(execCalls.length, 2);
});

test("annotate-last-message session helper reports missing, incomplete, empty, and successful assistant lookups", async (t) => {
  await t.test("returns missing when no assistant message exists on the branch", () => {
    const result = findLastAssistantMessage([{ type: "message", message: { role: "user" } }]);

    assert.deepEqual(result, {
      ok: false,
      code: "missing",
      message: "No assistant messages found on the current session branch.",
    });
  });

  await t.test("surfaces incomplete latest assistant messages before older completed ones", () => {
    const result = findLastAssistantMessage([
      createAssistantEntry({ content: [{ type: "text", text: "Earlier complete reply" }] }),
      createAssistantEntry({
        stopReason: "max_tokens",
        content: [{ type: "text", text: "Still streaming" }],
      }),
    ]);

    assert.deepEqual(result, {
      ok: false,
      code: "incomplete",
      message:
        "Latest assistant message is incomplete (max_tokens). Wait for it to finish, then try again.",
    });
  });

  await t.test(
    "returns empty when the latest assistant message has no text parts to annotate",
    () => {
      const result = findLastAssistantMessage([
        createAssistantEntry({
          content: [
            { type: "image", source: "ignored" },
            { type: "text", text: "   " },
          ],
        }),
      ]);

      assert.deepEqual(result, {
        ok: false,
        code: "empty",
        message: "Latest assistant message has no text to annotate.",
      });
    },
  );

  await t.test(
    "normalizes line endings and builds per-section metadata for the latest completed assistant message",
    () => {
      const result = findLastAssistantMessage([
        { type: "tool_call", name: "noop" },
        createAssistantEntry({
          content: [
            { type: "text", text: "First line\r\n\r\nSecond line" },
            { type: "tool_result", text: "ignored non-text part" },
          ],
        }),
      ]);

      assert.deepEqual(result, {
        ok: true,
        entryId: "reply-a",
        data: {
          lines: [
            { number: 1, text: "First line" },
            { number: 2, text: "" },
            { number: 3, text: "Second line" },
          ],
          sections: [
            {
              id: "section-1",
              index: 1,
              startLine: 1,
              endLine: 1,
              preview: "First line",
            },
            {
              id: "section-2",
              index: 2,
              startLine: 3,
              endLine: 3,
              preview: "Second line",
            },
          ],
        },
      });
    },
  );

  await t.test("joins multiple text parts and truncates long section previews", () => {
    const longFirstLine = "A".repeat(120);
    const result = findLastAssistantMessage([
      createAssistantEntry({
        content: [
          { type: "text", text: `${longFirstLine}\nContinuation` },
          { type: "text", text: "Trailing part" },
        ],
      }),
    ]);

    assert.deepEqual(result, {
      ok: true,
      entryId: "reply-a",
      data: {
        lines: [
          { number: 1, text: longFirstLine },
          { number: 2, text: "Continuation" },
          { number: 3, text: "Trailing part" },
        ],
        sections: [
          {
            id: "section-1",
            index: 1,
            startLine: 1,
            endLine: 3,
            preview: `${"A".repeat(95)}…`,
          },
        ],
      },
    });
  });
});

test("annotation excerpts stop before split emoji and combining sequences", () => {
  for (const [kind, limit] of [
    ["section", 96],
    ["inline", 120],
  ]) {
    for (const grapheme of ["😀", "e\u0301", "👩‍💻"]) {
      const prefix = "a".repeat(limit - 2);
      const text = prefix + grapheme + "rest";
      const { data } = findLastAssistantMessage([
        createAssistantEntry({ content: [{ type: "text", text }] }),
      ]);
      const prompt = composeAnnotateLastMessagePrompt(data, {
        overallComment: "",
        inlineComments: kind === "inline" ? [{ line: 1, body: "test" }] : [],
        sectionComments: kind === "section" ? [{ sectionId: "section-1", body: "test" }] : [],
      });
      assert.equal(data.lines[0].text, text);
      assert.ok(prompt.includes(`“${prefix}…”`), `${kind} split ${grapheme}`);
      assert.ok(prompt.isWellFormed());
    }
  }
});

test("annotate-last-message prompt helper filters blank feedback and composes sorted section and inline notes", () => {
  const message = {
    lines: [
      { number: 1, text: "Intro paragraph" },
      { number: 2, text: "" },
      { number: 3, text: "Implementation details go here" },
    ],
    sections: [
      {
        id: "section-1",
        index: 1,
        startLine: 1,
        endLine: 1,
        preview: "Intro paragraph",
      },
      {
        id: "section-2",
        index: 2,
        startLine: 3,
        endLine: 3,
        preview: "Implementation details go here",
      },
    ],
  };

  const payload = {
    type: "submit",
    overallComment: "  Reframe the plan. ",
    inlineComments: [
      { line: 3, body: "  Be more specific. " },
      { line: 2, body: " Mention the omitted step. " },
      { line: 1, body: "   " },
    ],
    sectionComments: [
      { sectionId: "section-2", body: " Expand the detail. " },
      { sectionId: "section-1", body: " Lead with the goal. " },
      { sectionId: "section-2", body: "   " },
    ],
  };

  assert.equal(hasAnnotateLastMessageFeedback(payload), true);
  assert.equal(
    composeAnnotateLastMessagePrompt(message, payload),
    [
      "Please revise the following assistant reply using my feedback. The quoted text is the source, even if newer replies have arrived.",
      "",
      "> Intro paragraph",
      "> ",
      "> Implementation details go here",
      "",
      "Treat this as planning-oriented feedback:",
      "- update your explanation, plan, or proposed approach in chat;",
      "- do not assume any code or file changes have already been applied;",
      "- do not auto-apply anything outside the normal response flow.",
      "",
      "## Overall guidance",
      "Reframe the plan.",
      "",
      "## Section comments",
      "1. Section 1 (line 1) — “Intro paragraph”",
      "   Lead with the goal.",
      "",
      "2. Section 2 (line 3) — “Implementation details go here”",
      "   Expand the detail.",
      "",
      "## Inline comments",
      "1. line 2 — “(blank line)”",
      "   Mention the omitted step.",
      "",
      "2. line 3 — “Implementation details go here”",
      "   Be more specific.",
      "",
      "Please respond by revising the quoted reply or its plan in chat, incorporating the feedback above.",
    ].join("\n"),
  );
  assert.equal(
    hasAnnotateLastMessageFeedback({
      type: "submit",
      overallComment: "   ",
      inlineComments: [{ line: 1, body: "   " }],
      sectionComments: [{ sectionId: "section-1", body: "   " }],
    }),
    false,
  );
});
