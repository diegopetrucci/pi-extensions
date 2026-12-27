import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverPackages } from "./release-workspace.mjs";

const standalone = new Set([
  "extensions/claude-fast",
  "extensions/openai-fast",
  "extensions/git-footer",
]);
export function collectionEntries(packages) {
  const entries = { extensions: [], skills: [] };
  for (const { relative, manifest, umbrella } of packages) {
    if (umbrella || standalone.has(relative)) continue;
    for (const key of Object.keys(entries)) {
      for (const entry of manifest.pi?.[key] ?? [])
        entries[key].push("./" + path.posix.join(relative, entry));
    }
  }
  return entries;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const packages = await discoverPackages(root);
  const manifest = packages.find((pkg) => pkg.umbrella).manifest;
  Object.assign(manifest.pi, collectionEntries(packages));
  await writeFile(path.join(root, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
}
