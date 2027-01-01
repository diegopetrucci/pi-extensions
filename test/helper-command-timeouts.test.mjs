import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { findHelperCommandsMissingTimeout } from "./support/helper-command-timeouts.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const extensionsDir = path.join(repoRoot, "extensions");

async function listExtensionSources(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listExtensionSources(fullPath)));
      continue;
    }
    if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) files.push(fullPath);
  }
  return files;
}

test("extension helper commands pass an explicit timeout", async () => {
  const files = await listExtensionSources(extensionsDir);
  const missing = [];
  let helperCalls = 0;

  for (const filePath of files) {
    const sourceText = await readFile(filePath, "utf8");
    const relativePath = path.relative(repoRoot, filePath);
    missing.push(
      ...findHelperCommandsMissingTimeout(relativePath, sourceText, () => helperCalls++),
    );
  }

  assert.ok(helperCalls >= 20, `expected to scan helper command calls, found ${helperCalls}`);
  assert.deepEqual(
    missing,
    [],
    missing
      .map((entry) => `${entry.filePath}:${entry.line} is missing timeout: ${entry.call}`)
      .join("\n"),
  );
});

test("timeout scanner catches helper calls that omit timeout", () => {
  let helperCalls = 0;
  const missing = findHelperCommandsMissingTimeout(
    "fixture.ts",
    `
      await pi.exec("git", ["status", "--porcelain"]);
      const run = promisify(execFile);
      await run("ok", args, { timeout: 500 });
      await run("missing", args);
      execFile(command, args, (error) => resolve(!error));
      spawnSync(command, args, options);
      execFile("tool", args, (error) => console.error("timeout", error));
    `,
    () => helperCalls++,
  );
  assert.equal(helperCalls, 6);
  assert.equal(missing.length, 5);
  assert.ok(missing.some(({ call }) => call === 'run("missing", args)'));
});
