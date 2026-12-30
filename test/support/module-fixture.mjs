import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import path from "node:path";
import { after } from "node:test";

// Generated modules must resolve the checkout's dependencies. Node won't strip
// TypeScript inside node_modules, so keep them alongside it, outside source trees.
const root = path.resolve(import.meta.dirname, "../../.test-tmp");
const shared = [];

// Register at file scope even when a shared module is first loaded inside a test.
after(async () => {
  await Promise.all(shared.map((fixture) => fixture.remove()));
});

/** Pass a test context for a single-test fixture. Otherwise keep it for the file. */
export async function createModuleFixture(name, t) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const fixture = await mkdtempDisposable(path.join(root, name + "-"));
  if (t) t.after(fixture.remove);
  else shared.push(fixture);
  // Match the extensions' ESM package boundary for copied .ts and .js siblings.
  await writeFile(path.join(fixture.path, "package.json"), '{"type":"module"}\n');
  return fixture.path;
}
