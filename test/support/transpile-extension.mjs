import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { copyFile, readdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function copyExtensionSiblingRuntimeFiles(sourcePath, destDir) {
  const sourceDir = path.dirname(sourcePath);
  const entryName = path.basename(sourcePath);
  const entries = await readdir(sourceDir, { withFileTypes: true });
  const copied = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".ts") || entry.name.endsWith(".d.ts")) continue;
    if (entry.name === entryName) continue;
    await copyFile(path.join(sourceDir, entry.name), path.join(destDir, entry.name));
    copied.push(entry.name);
  }

  return copied;
}

/** Each suite gets its own compiled entry point and package-local helpers. */
export function extensionRuntimeLoader(role) {
  const testDir = fileURLToPath(new URL("../", import.meta.url));
  const sourcePath = path.resolve(testDir, "..", "extensions", role, "index.ts");
  let pending;
  let tempDir;
  after(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });
  async function load() {
    const source = await readFile(sourcePath, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    tempDir = await mkdtemp(path.join(testDir, ".tmp-" + role + "-"));
    const entry = path.join(tempDir, "index.mjs");
    await writeFile(entry, compiled, "utf8");
    await copyExtensionSiblingRuntimeFiles(sourcePath, tempDir);
    return import(pathToFileURL(entry).href);
  }
  return () => (pending ??= load());
}
