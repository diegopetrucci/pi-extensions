import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { createExtensionHarness } from "./extension-test-helpers.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const contextInspectorModule = await import(
  pathToFileURL(path.join(repoRoot, "extensions/context-inspector/index.ts")).href
);
const contextInspectorExtension = contextInspectorModule.default;
const keptReportsPattern = new RegExp(
  `\\${path.sep}${CONFIG_DIR_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\${path.sep}context-reports\\${path.sep}`,
);

function createBranchEntries() {
  return [
    {
      type: "message",
      id: "user-1",
      timestamp: "2024-01-01T00:00:00.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
        content: [{ type: "text", text: "Need repo status" }],
      },
    },
    {
      type: "message",
      id: "assistant-1",
      timestamp: "2024-01-01T00:00:01.000Z",
      message: {
        role: "assistant",
        timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
        content: [
          {
            type: "toolCall",
            name: "bash",
            id: "call-1",
            arguments: {
              path: "/tmp/secret.txt",
              command: "git status --short",
            },
          },
          { type: "text", text: "Running it now." },
        ],
      },
    },
  ];
}

function createCommandContext(
  t,
  { cwd, branchEntries = createBranchEntries(), currentEntries = branchEntries } = {},
) {
  const notifications = [];
  let waitForIdleCalls = 0;
  const rootDir = cwd ?? mkdtempSync(path.join(os.tmpdir(), "context-inspector-command-test-"));

  t.after(() => rmSync(rootDir, { recursive: true, force: true }));

  return {
    cwd: rootDir,
    notifications,
    get waitForIdleCalls() {
      return waitForIdleCalls;
    },
    ctx: {
      cwd: rootDir,
      model: {
        provider: "anthropic",
        id: "claude-opus-4-8",
        contextWindow: 100,
      },
      hasUI: true,
      ui: {
        notify(message, level) {
          notifications.push({ message, level });
        },
        setStatus() {},
        setWidget() {},
      },
      getSystemPrompt() {
        return "Follow repo rules.";
      },
      getContextUsage() {
        return { tokens: 24, contextWindow: 100 };
      },
      sessionManager: {
        getBranch() {
          return branchEntries;
        },
        buildContextEntries() {
          return currentEntries;
        },
        getSessionId() {
          return "session-123";
        },
        getSessionName() {
          return "main";
        },
        getSessionFile() {
          return path.join(rootDir, CONFIG_DIR_NAME, "sessions", "main.json");
        },
      },
      async waitForIdle() {
        waitForIdleCalls += 1;
      },
    },
  };
}

function getCommand(harness, name) {
  const command = harness.commands.get(name);
  assert.ok(command, `expected ${name} command to be registered`);
  return command;
}

function completionValues(result) {
  return result?.map((entry) => entry.value) ?? [];
}

function extractReportPath(message) {
  const match = message.match(/: (.+?)(?:\n|$)/);
  assert.ok(match, `expected report path in message: ${message}`);
  return match[1];
}

function expectedOpenCommand() {
  if (process.platform === "darwin") return "open";
  if (process.platform === "win32") return "rundll32.exe";
  return "xdg-open";
}

test("buildOpenReportCommand uses absolute shell-free rundll32 on win32 and keeps other platforms", () => {
  const { buildOpenReportCommand } = contextInspectorModule.__testing;
  const url = pathToFileURL("C:\\Work\\R&D 100%\\a^b|c.html").href;
  const system32 = "D:\\Win\\System32";
  const win = buildOpenReportCommand("win32", url, { SystemRoot: "D:\\Win" });
  assert.deepEqual(win, {
    command: `${system32}\\rundll32.exe`,
    args: ["url.dll,FileProtocolHandler", url],
    cwd: system32,
  });
  assert.equal(
    buildOpenReportCommand("win32", url, {}).command,
    "C:\\Windows\\System32\\rundll32.exe",
  );
  assert.doesNotMatch(win.command, /^(rundll32|cmd)(\.exe)?$/i);
  assert.deepEqual(buildOpenReportCommand("darwin", url), { command: "open", args: [url] });
  assert.deepEqual(buildOpenReportCommand("linux", url), { command: "xdg-open", args: [url] });
});

test("context command offers flag completions and shows help without generating a report", async (t) => {
  const harness = createExtensionHarness();
  contextInspectorExtension(harness.pi);

  const command = getCommand(harness, "context");
  const commandContext = createCommandContext(t);

  assert.deepEqual(completionValues(command.getArgumentCompletions("")), [
    "--no-open",
    "--keep",
    "--redact",
    "--full",
    "--current",
    "--help",
  ]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("--r")), ["--redact"]);
  assert.deepEqual(completionValues(command.getArgumentCompletions("--no-open --k")), ["--keep"]);
  assert.equal(command.getArgumentCompletions("notes only"), null);

  await command.handler("--help", commandContext.ctx);

  assert.equal(commandContext.waitForIdleCalls, 0);
  assert.equal(commandContext.notifications.at(-1).level, "info");
  assert.match(
    commandContext.notifications.at(-1).message,
    /^Usage: \/context \[--no-open\] \[--keep\] \[--redact\] \[--full\]/,
  );
  assert.match(
    commandContext.notifications.at(-1).message,
    /--no-open   Write the report but do not open a browser\./,
  );
  assert.match(
    commandContext.notifications.at(-1).message,
    new RegExp(
      `--keep\\s+Save under ${CONFIG_DIR_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\/context-reports\\/ instead of the OS temp directory\\.`,
    ),
  );
  assert.deepEqual(harness.execCalls, []);
});

for (const unknownFlags of ["--redct", "--redact=1", "-r", "--redct --redact=1"]) {
  test(`context command rejects ${unknownFlags} without writing or opening a report`, async (t) => {
    const harness = createExtensionHarness();
    contextInspectorExtension(harness.pi);

    const command = getCommand(harness, "context");
    const commandContext = createCommandContext(t);

    await command.handler(`--keep ${unknownFlags}`, commandContext.ctx);

    assert.equal(commandContext.waitForIdleCalls, 0);
    assert.equal(commandContext.notifications.length, 1);
    const notification = commandContext.notifications[0];
    assert.equal(notification.level, "error");
    for (const flag of unknownFlags.split(" ")) {
      assert.ok(notification.message.includes(flag));
    }
    assert.match(notification.message, /Usage: \/context /);
    assert.deepEqual(readdirSync(commandContext.cwd), []);
    assert.deepEqual(harness.execCalls, []);
  });
}

test("context command writes a kept redacted report with --no-open and ignores non-flag words", async (t) => {
  const harness = createExtensionHarness();
  contextInspectorExtension(harness.pi);

  const command = getCommand(harness, "context");
  const commandContext = createCommandContext(t);

  await command.handler("notes --no-open --keep --redact only", commandContext.ctx);

  assert.equal(commandContext.waitForIdleCalls, 1);
  assert.equal(commandContext.notifications.at(-1).level, "info");
  assert.match(commandContext.notifications.at(-1).message, /^Context report written: /);
  assert.deepEqual(harness.execCalls, []);

  const reportPath = extractReportPath(commandContext.notifications.at(-1).message);
  assert.match(reportPath, keptReportsPattern);
  assert.match(path.basename(reportPath), /^pi-context-redacted-\d+\.html$/);

  const reportHtml = readFileSync(reportPath, "utf8");
  assert.match(reportHtml, /\[redacted cwd\]/);
  assert.match(reportHtml, /\[redacted session\]/);
  assert.match(reportHtml, /\[redacted path\]/);
  assert.doesNotMatch(reportHtml, /session-123/);
  assert.doesNotMatch(reportHtml, /\/tmp\/secret\.txt/);
});

test("context command warns when browser open fails and still writes the report", async (t) => {
  const harness = createExtensionHarness({
    execImpl: async () => ({ code: 1, stderr: "browser unavailable" }),
  });
  contextInspectorExtension(harness.pi);

  const command = getCommand(harness, "context");
  const commandContext = createCommandContext(t);

  await command.handler("--keep", commandContext.ctx);

  assert.equal(commandContext.waitForIdleCalls, 1);
  assert.equal(harness.execCalls.length, 1);
  assert.equal(
    process.platform === "win32"
      ? path.win32.basename(harness.execCalls[0][0]).toLowerCase()
      : harness.execCalls[0][0],
    expectedOpenCommand(),
  );
  assert.match(String(harness.execCalls[0][1].at(-1)), /^file:/);

  assert.equal(commandContext.notifications.at(-1).level, "warning");
  assert.match(
    commandContext.notifications.at(-1).message,
    /^Context report written, but browser open failed: /,
  );
  assert.match(commandContext.notifications.at(-1).message, /browser unavailable/);

  const reportPath = extractReportPath(commandContext.notifications.at(-1).message);
  assert.match(reportPath, keptReportsPattern);
  assert.match(path.basename(reportPath), /^pi-context-session-123-\d+\.html$/);
  assert.match(readFileSync(reportPath, "utf8"), /Need repo status/);
});

test("openReport on win32 execs absolute System32 rundll32 with & and % path, never cmd", async () => {
  const { openReport } = contextInspectorModule.__testing;
  const target = "C:\\Work\\R&D 100%\\report.html";
  const calls = [];
  const pi = {
    exec: async (command, args, options) => {
      calls.push({ command, args, cwd: options?.cwd });
      return { code: 0, stderr: "", killed: false };
    },
  };
  const result = await openReport(pi, target, "win32", { SystemRoot: "D:\\Win" });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "D:\\Win\\System32\\rundll32.exe");
  assert.equal(calls[0].cwd, "D:\\Win\\System32");
  assert.equal(calls[0].args.length, 2);
  assert.equal(calls[0].args[0], "url.dll,FileProtocolHandler");
  assert.equal(calls[0].args[1], pathToFileURL(target).href);
  assert.doesNotMatch(calls[0].command, /cmd/i);
});

test("openReport reports output-limit truncation separately from timeout", async () => {
  const { openReport } = contextInspectorModule.__testing;
  const make = (r) => ({ exec: async () => r });
  const trunc = await openReport(make({ code: 1, killed: true, truncated: true }), "/tmp/r.html");
  assert.match(trunc.error, /output limit/);
  const timeout = await openReport(
    make({ code: 1, killed: true, truncated: false }),
    "/tmp/r.html",
  );
  assert.match(timeout.error, /timed out/);
});
