import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./support/fixture-process.mjs";

const script = fileURLToPath(new URL("../scripts/check-install-state.mjs", import.meta.url));

test("install preflight requires workspace links to resolve to their lockfile targets", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "install-state-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const check = () => spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
  const manifest = { name: "@example/a", version: "1.0.0" };
  const link = path.join(root, "node_modules/@example/a");
  const source = path.join(root, "packages/a");
  const copy = path.join(root, "packages/copy");
  await mkdir(path.dirname(link), { recursive: true });
  for (const dir of [source, copy]) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "package.json"), JSON.stringify(manifest));
  }
  await writeFile(
    path.join(root, "package-lock.json"),
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "packages/a": manifest,
        "node_modules/@example/a": { link: true, resolved: "packages/a" },
        "node_modules/optional": { link: true, resolved: "packages/optional", optional: true },
      },
    }),
  );
  for (const target of [null, copy, path.join(root, "missing")]) {
    if (target) await symlink(target, link, "junction");
    const result = check();
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /@example\/a.*packages\/a/);
    if (target) await rm(link);
  }
  await symlink(source, link, "junction");
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 workspace link/);
  assert.match(result.stdout, /1 optional package/);
});
