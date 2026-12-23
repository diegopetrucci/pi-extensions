import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { copyExtensionSiblingRuntimeFiles } from "./support/transpile-extension.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function transpileIndex(extensionName, destDir) {
  const sourcePath = path.join(repoRoot, "extensions", extensionName, "index.ts");
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledPath = path.join(destDir, "index.mjs");
  await writeFile(compiledPath, compiled, "utf8");
  return { sourcePath, compiledPath };
}

test("copyExtensionSiblingRuntimeFiles copies local sibling TypeScript modules", async () => {
  const destDir = await mkdtemp(path.join(testDir, ".tmp-sibling-copy-"));
  try {
    const sourcePath = path.join(repoRoot, "extensions/code-reviewer/index.ts");
    const copied = await copyExtensionSiblingRuntimeFiles(sourcePath, destDir);
    assert.deepEqual(copied.sort(), [
      "pi-tool-paths.ts",
      "read-only-bash.ts",
      "subagent-project-trust.ts",
    ]);
    assert.deepEqual((await readdir(destDir)).sort(), [
      "pi-tool-paths.ts",
      "read-only-bash.ts",
      "subagent-project-trust.ts",
    ]);
  } finally {
    await rm(destDir, { recursive: true, force: true });
  }
});

test("transpiled extension loaders fail without sibling runtime files and succeed with the shared helper", async () => {
  const missingDir = await mkdtemp(path.join(testDir, ".tmp-sibling-missing-"));
  const copiedDir = await mkdtemp(path.join(testDir, ".tmp-sibling-present-"));
  try {
    const missing = await transpileIndex("code-reviewer", missingDir);
    await assert.rejects(
      () => import(pathToFileURL(missing.compiledPath).href),
      (error) => {
        assert.match(String(error), /pi-tool-paths\.ts|read-only-bash\.ts/);
        return true;
      },
    );

    const copied = await transpileIndex("code-reviewer", copiedDir);
    await copyExtensionSiblingRuntimeFiles(copied.sourcePath, copiedDir);
    const loaded = await import(pathToFileURL(copied.compiledPath).href);
    assert.equal(typeof loaded.__test__?.getBlockedBashReason, "function");
  } finally {
    await rm(missingDir, { recursive: true, force: true });
    await rm(copiedDir, { recursive: true, force: true });
  }
});

test("transpile loaders copy extension siblings through the shared helper", async () => {
  const files = (await readdir(testDir)).filter((name) => name.endsWith(".test.mjs"));
  const offenders = [];

  for (const name of files) {
    const text = await readFile(path.join(testDir, name), "utf8");
    if (!text.includes("transpileModule")) continue;
    if (/await copyFile\([\s\S]{0,240}\.ts/.test(text)) {
      offenders.push(name);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `transpile loaders must copy sibling .ts files with copyExtensionSiblingRuntimeFiles: ${offenders.join(", ")}`,
  );
});
