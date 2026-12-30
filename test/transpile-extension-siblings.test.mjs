import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { createModuleFixture } from "./support/module-fixture.mjs";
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

test("module fixtures use unique directories and clean up independently", async (t) => {
  const root = path.join(repoRoot, ".test-tmp");
  const outer = await createModuleFixture("same-name", t);
  assert.equal(path.dirname(outer), root);
  let inner;
  await t.test("a nested test can use the same fixture name", async (child) => {
    inner = await createModuleFixture("same-name", child);
    assert.equal(path.dirname(inner), root);
    assert.notEqual(inner, outer);
    await writeFile(path.join(inner, "index.ts"), "export {};");
  });
  await assert.rejects(readdir(inner), { code: "ENOENT" });
  const manifest = JSON.parse(await readFile(path.join(outer, "package.json"), "utf8"));
  assert.equal(manifest.type, "module");
});

test("copyExtensionSiblingRuntimeFiles copies only sibling runtime TypeScript files", async (t) => {
  const sourceDir = await createModuleFixture("sibling-copy", t);
  const destDir = path.join(sourceDir, "output");
  await mkdir(destDir);
  await mkdir(path.join(sourceDir, "directory.ts"));
  const sourcePath = path.join(sourceDir, "entry.ts");
  await writeFile(sourcePath, "export {};");
  await writeFile(path.join(sourceDir, "types.d.ts"), "declare const value: number;");
  await writeFile(path.join(sourceDir, "README.md"), "Notes");
  const siblings = {
    "first.ts": "export const first = 1;",
    "second.ts": "export const second = 2;",
  };
  for (const [name, content] of Object.entries(siblings)) {
    await writeFile(path.join(sourceDir, name), content);
  }

  const copied = await copyExtensionSiblingRuntimeFiles(sourcePath, destDir);
  assert.deepEqual(copied.sort(), Object.keys(siblings));
  assert.deepEqual((await readdir(destDir)).sort(), Object.keys(siblings));
  for (const [name, content] of Object.entries(siblings)) {
    assert.equal(await readFile(path.join(destDir, name), "utf8"), content);
  }
});

test("transpiled extension loaders fail without sibling runtime files and succeed with the shared helper", async (t) => {
  const missingDir = await createModuleFixture("sibling-missing", t);
  const copiedDir = await createModuleFixture("sibling-present", t);
  const missing = await transpileIndex("code-reviewer", missingDir);
  await assert.rejects(
    () => import(pathToFileURL(missing.compiledPath).href),
    (error) => {
      assert.equal(error.code, "ERR_MODULE_NOT_FOUND");
      const missingPath = fileURLToPath(error.url);
      assert.equal(path.dirname(missingPath), missingDir);
      assert.equal(path.extname(missingPath), ".ts");
      return true;
    },
  );

  const copied = await transpileIndex("code-reviewer", copiedDir);
  await copyExtensionSiblingRuntimeFiles(copied.sourcePath, copiedDir);
  const loaded = await import(pathToFileURL(copied.compiledPath).href);
  assert.equal(typeof loaded.__test__?.getBlockedBashReason, "function");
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
