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
const ENV = { SystemRoot: "D:\\Win" };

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

function findCmdStartOpeners(relativePath, sourceText) {
  const matches = [];
  const pattern = /["']\/c["']\s*,\s*["']start["']/g;
  for (const match of sourceText.matchAll(pattern)) {
    const line = sourceText.slice(0, match.index).split(/\r?\n/).length;
    matches.push(`${relativePath}:${line}`);
  }
  return matches;
}

test("Windows report openers share one rundll32 command across copied consumers", async () => {
  const canonical = await loadCanonical();
  const expected = canonical.windowsReportOpenCommand(TARGET, ENV);
  assert.equal(expected.command, "D:\\Win\\System32\\rundll32.exe");
  assert.deepEqual(expected.args, ["url.dll,FileProtocolHandler", TARGET]);
  assert.equal(expected.cwd, "D:\\Win\\System32");

  for (const { name, destination } of consumers) {
    const generated = await import(pathToFileURL(path.join(repoRoot, destination)).href);
    assert.deepEqual(
      generated.windowsReportOpenCommand(TARGET, ENV),
      expected,
      `${name} generated copy drifted from the canonical Windows opener`,
    );
  }

  for (const consumer of await loadConsumerBuilders()) {
    assert.deepEqual(
      consumer.win32(TARGET, ENV),
      expected,
      `${consumer.name} drifted from the shared Windows opener`,
    );
    assert.doesNotMatch(consumer.win32(TARGET, ENV).command, /^(rundll32|cmd)(\.exe)?$/i);
  }
});

test("report packages do not reopen HTML reports through cmd /c start", async () => {
  const roots = [
    "extensions/context-inspector",
    "extensions/token-report",
    "shared/windows-report-open",
  ];
  const offenders = [];
  for (const root of roots) {
    const entries = await readdir(path.join(repoRoot, root), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const relativePath = `${root}/${entry.name}`;
      const text = await readFile(path.join(repoRoot, relativePath), "utf8");
      offenders.push(...findCmdStartOpeners(relativePath, text));
    }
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
});
