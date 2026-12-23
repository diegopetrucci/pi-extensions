import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";

const source = "shared/windows-report-open/windows-report-open.ts";
const consumers = sharedConsumers(source);
const TARGET = "C:\\Work\\R&D 100%\\a^b|c.html";
const ENV_CASES = [
  { name: "SystemRoot", env: { SystemRoot: "D:\\Win" }, root: "D:\\Win" },
  { name: "windir", env: { windir: "E:\\Windows" }, root: "E:\\Windows" },
];

async function loadCanonical() {
  return import(pathToFileURL(path.join(repoRoot, source)).href);
}

async function loadConsumerBuilders() {
  const inspector = await import(
    pathToFileURL(path.join(repoRoot, "extensions/context-inspector/index.ts")).href
  );
  const tokens = await import(
    pathToFileURL(path.join(repoRoot, "extensions/token-report/report.ts")).href
  );
  return [
    {
      name: "context-inspector",
      win32: (target, env) => inspector.__testing.buildOpenReportCommand("win32", target, env),
    },
    {
      name: "token-report",
      win32: (target, env) => tokens.__testing.buildOpenReportCommands(target, "win32", env)[0],
    },
  ];
}

function stripComments(sourceText) {
  return sourceText.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function findCmdStartOpeners(relativePath, sourceText) {
  const matches = [];
  const scanned = stripComments(sourceText);
  const patterns = [/["']\/c["']\s*,\s*["']start["']/gi, /\bcmd(?:\.exe)?\s+\/c\s+start\b/gi];
  for (const pattern of patterns) {
    for (const match of scanned.matchAll(pattern)) {
      const line = scanned.slice(0, match.index).split(/\r?\n/).length;
      matches.push(`${relativePath}:${line}`);
    }
  }
  return matches;
}

async function listTypeScriptFiles(relativeRoot) {
  const files = [];
  async function walk(relativeDir) {
    const entries = await readdir(path.join(repoRoot, relativeDir), { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(relativePath);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".ts")) files.push(relativePath);
    }
  }
  await walk(relativeRoot);
  return files;
}

test("Windows report openers share one rundll32 command across copied consumers", async () => {
  const canonical = await loadCanonical();
  for (const envCase of ENV_CASES) {
    const expected = canonical.windowsReportOpenCommand(TARGET, envCase.env);
    assert.equal(expected.command, `${envCase.root}\\System32\\rundll32.exe`, envCase.name);
    assert.deepEqual(expected.args, ["url.dll,FileProtocolHandler", TARGET]);
    assert.equal(expected.cwd, `${envCase.root}\\System32`);

    for (const { name, destination } of consumers) {
      const generated = await import(pathToFileURL(path.join(repoRoot, destination)).href);
      assert.deepEqual(
        generated.windowsReportOpenCommand(TARGET, envCase.env),
        expected,
        `${name} generated copy drifted from the canonical Windows opener (${envCase.name})`,
      );
    }

    for (const consumer of await loadConsumerBuilders()) {
      assert.deepEqual(
        consumer.win32(TARGET, envCase.env),
        expected,
        `${consumer.name} drifted from the shared Windows opener (${envCase.name})`,
      );
      assert.doesNotMatch(consumer.win32(TARGET, envCase.env).command, /^(rundll32|cmd)(\.exe)?$/i);
    }
  }
});

test("report packages do not reopen HTML reports through cmd /c start", async () => {
  const roots = [
    "extensions/context-inspector",
    "extensions/token-report",
    "shared/windows-report-open",
  ];
  const requiredFiles = [
    "extensions/context-inspector/index.ts",
    "extensions/token-report/report.ts",
    "shared/windows-report-open/windows-report-open.ts",
  ];
  const scanned = [];
  const offenders = [];
  for (const root of roots) {
    for (const relativePath of await listTypeScriptFiles(root)) {
      scanned.push(relativePath);
      const text = await readFile(path.join(repoRoot, relativePath), "utf8");
      offenders.push(...findCmdStartOpeners(relativePath, text));
    }
  }
  for (const required of requiredFiles) {
    assert.ok(scanned.includes(required), `scanner skipped ${required}`);
  }
  assert.deepEqual(
    offenders,
    [],
    `cmd /c start report opener reintroduced: ${offenders.join(", ")}`,
  );
});

test("cmd /c start scanner catches the pre-#261 context-inspector opener", () => {
  const historical = `
    if (process.platform === "win32") {
      result = await pi.exec("cmd", ["/c", "start", "", url], { timeout: 5000 });
    }
  `;
  assert.deepEqual(findCmdStartOpeners("extensions/context-inspector/index.ts", historical), [
    "extensions/context-inspector/index.ts:3",
  ]);
  assert.deepEqual(
    findCmdStartOpeners(
      "extensions/context-inspector/index.ts",
      `result = await pi.exec("cmd", ["/C", "start", "", url], { timeout: 5000 });`,
    ),
    ["extensions/context-inspector/index.ts:1"],
  );
  assert.deepEqual(
    findCmdStartOpeners(
      "extensions/token-report/report.ts",
      `await exec("cmd.exe /c start \\"\\" report.html");`,
    ),
    ["extensions/token-report/report.ts:1"],
  );
  assert.deepEqual(
    findCmdStartOpeners(
      "shared/windows-report-open/windows-report-open.ts",
      "/** `cmd /c start` would let metacharacters through. */\nexport const ok = true;\n",
    ),
    [],
  );
});
