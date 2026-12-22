import { copyFile, readdir } from "node:fs/promises";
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
