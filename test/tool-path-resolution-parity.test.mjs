/**
 * Module-level parity and unit tests for pi-tool-paths: the canonical module and every
 * synced copy must agree with the installed Pi's path-utils.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

const pi = await import(
  pathToFileURL(
    path.join(
      repoRoot,
      "node_modules/@earendil-works/pi-coding-agent/dist/core/tools/path-utils.js",
    ),
  ).href
);

const EXTENSIONS = [
  "agent-workflow-audit",
  "code-reviewer",
  "developer",
  "diff-summarizer",
  "librarian",
  "permission-gate",
  "repo-scout",
  "test-runner",
  "triage-comments",
  "web-scout",
];

const modules = {
  canonical: await import(
    pathToFileURL(path.join(repoRoot, "shared/pi-tool-paths/pi-tool-paths.ts")).href
  ),
};
for (const ext of EXTENSIONS) {
  modules[ext] = await import(
    pathToFileURL(path.join(repoRoot, "extensions", ext, "pi-tool-paths.ts")).href
  );
}

const CWD = "/some/project";

const resolveCorpus = [
  ["plain relative", "foo.txt", CWD],
  ["nested", "a/b/c.ts", CWD],
  ["absolute", "/tmp/foo.txt", CWD],
  ["absolute at root", "/etc/hosts", CWD],
  ["@ relative", "@.env", CWD],
  ["@ absolute", "@/tmp/.env", CWD],
  ["tilde", "~", CWD],
  ["tilde slash", "~/.env", CWD],
  ["tilde nested", "~/project/src/index.ts", CWD],
  ["file plain", "file:///tmp/safe.txt", CWD],
  ["file nested", "file:///home/user/docs/readme.md", CWD],
  ["file %2E", "file:///tmp/%2Eenv", CWD],
  ["file encoded .env", `file:///tmp/${encodeURIComponent(".env")}`, CWD],
  ["file ..", "file:///tmp/../tmp/safe.txt", CWD],
  ["NBSP absolute", "/tmp/my\u00A0file.txt", CWD],
  ["em-space absolute", "/tmp/my\u2003file.txt", CWD],
  ["U+3000 relative", "my\u3000docs/note.txt", CWD],
  ["NBSP relative", "my\u00A0docs/note.txt", CWD],
  ["dot-relative", "./src/index.ts", CWD],
  ["empty", "", CWD],
  ["trailing-slash cwd", "foo.txt", "/project/"],
  ["../x", "../x", CWD],
  ["a/../../x", "a/../../x", CWD],
  ["../../x", "../../x", CWD],
  ["absolute with ..", "/some/project/../other/x.txt", CWD],
];

const throwingCorpus = [
  ["non-local host", "file://notlocalhost/.env", CWD],
  ["encoded slash", "file:///tmp/a%2Fb", CWD],
  ["malformed escape", "file:///tmp/%E0%A4%A", CWD],
];

const candidateCorpus = [
  ["plain", "foo.txt", CWD],
  ["apostrophe cwd", "foo.txt", "/Users/Bob's repo"],
  ["NFC accent cwd", "foo.txt", "/Users/caf\u00E9/proj"],
  ["screenshot", "Screenshot 1.02.03 PM.png", CWD],
  ["apostrophe name", "don't.txt", CWD],
  ["NFC name", "caf\u00E9", CWD],
  ["NBSP name", "my\u00A0file", CWD],
  ["U+3000 name", "my\u3000file", CWD],
  ["U+202F name", "Screenshot 1.02.03\u202FPM.png", CWD],
  ["absolute apostrophe", "/tmp/it's here/Screenshot 9.9.9 AM.png", CWD],
  ["tilde apostrophe", "~/x'y", CWD],
  ["file encoded space", "file:///tmp/my%20file%20PM.png", CWD],
  ["file apostrophe", "file:///tmp/don't.txt", CWD],
  ["file apostrophe encoded", "file:///tmp/don%27t.txt", CWD],
  ["file accent", "file:///tmp/caf%C3%A9.txt", CWD],
  ["file NBSP", "file:///tmp/my%C2%A0file", CWD],
  ["@ name", "@don't.txt", CWD],
];

for (const [label, mod] of Object.entries(modules)) {
  test(`${label}: resolveToCwd matches Pi`, () => {
    for (const [desc, raw, cwd] of resolveCorpus) {
      assert.equal(mod.resolveToCwd(raw, cwd), pi.resolveToCwd(raw, cwd), desc);
    }
    for (const [desc, raw, cwd] of throwingCorpus) {
      assert.throws(() => pi.resolveToCwd(raw, cwd), undefined, `pi ${desc}`);
      assert.throws(() => mod.resolveToCwd(raw, cwd), undefined, desc);
    }
  });

  test(`${label}: readCandidates matches Pi`, () => {
    for (const [desc, raw, cwd] of [...candidateCorpus, ...resolveCorpus]) {
      assert.deepEqual(
        mod.readCandidates(raw, cwd),
        pi.readCandidates(raw, cwd).map((c) => c.absolutePath),
        desc,
      );
    }
    for (const [desc, raw, cwd] of throwingCorpus) {
      assert.throws(() => mod.readCandidates(raw, cwd), undefined, desc);
    }
  });

  test(`${label}: legacyResolutions`, () => {
    const home = os.homedir();
    const has = (raw, expected) =>
      assert.ok(
        mod.legacyResolutions(raw, CWD).includes(expected),
        `${raw} -> ${expected}: ${mod.legacyResolutions(raw, CWD)}`,
      );
    has("@.env", path.resolve(CWD, ".env"));
    has("@.env", path.resolve(CWD, "@.env"));
    has("@/tmp/.env", "/tmp/.env");
    has("@~/x", path.join(home, "x"));
    has("@file:///tmp/x", "/tmp/x");
    has("my\u00A0file", path.resolve(CWD, "my file"));
    has("my\u00A0file", path.resolve(CWD, "my\u00A0file"));
    has("@link\u00A0/x", path.resolve(CWD, "link /x"));
    has("@link\u00A0/x", path.resolve(CWD, "link /x"));
    assert.deepEqual(mod.legacyResolutions("plain", CWD), [path.resolve(CWD, "plain")]);
  });

  test(`${label}: legacyReadVariants`, () => {
    const v = mod.legacyReadVariants("/tmp/it's caf\u00E9 1 PM.png");
    assert.ok(v.includes("/tmp/it's caf\u00E9 1\u202FPM.png"));
    assert.ok(v.includes("/tmp/it\u2019s caf\u00E9 1 PM.png"));
    assert.ok(v.includes("/tmp/it's cafe\u0301 1 PM.png"));
    assert.ok(v.includes("/tmp/it\u2019s cafe\u0301 1 PM.png"));
    assert.equal(new Set(v).size, v.length);
    assert.deepEqual(mod.legacyReadVariants("/tmp/plain.txt"), []);
  });

  test(`${label}: toolPathCandidates per tool`, () => {
    const raw = "don't.txt";
    const rc = mod.readCandidates(raw, CWD);
    const base = [path.resolve(CWD, raw)];
    for (const tool of ["read", "edit", "ls", "grep", "find"]) {
      const { strict, fallbacks } = mod.toolPathCandidates(tool, raw, CWD);
      for (const c of rc)
        assert.ok(strict.includes(c) || fallbacks.includes(c), `${tool} has ${c}`);
      for (const c of fallbacks)
        assert.ok(!strict.includes(c), `${tool} fallback ${c} not in strict`);
      assert.equal(new Set(fallbacks).size, fallbacks.length);
    }
    const write = mod.toolPathCandidates("write", raw, CWD);
    assert.deepEqual(write.strict, base);
    assert.deepEqual(write.fallbacks, []);
    // Only `read` adds legacy variants of the legacy resolutions.
    const probe = "@Screenshot 1 PM.png";
    const read = mod.toolPathCandidates("read", probe, CWD);
    assert.ok(read.strict.includes(path.resolve(CWD, "Screenshot 1 PM.png")));
    assert.ok(read.fallbacks.includes(path.resolve(CWD, "Screenshot 1\u202FPM.png")));
    assert.ok(
      !mod
        .toolPathCandidates("ls", probe, CWD)
        .fallbacks.includes(path.resolve(CWD, "Screenshot 1\u202FPM.png")),
    );
    assert.equal(new Set(read.strict).size, read.strict.length);
    // write keeps legacy @/space resolutions but not readCandidates variants
    const w2 = mod.toolPathCandidates("write", "@a\u00A0b", CWD).strict;
    assert.ok(w2.includes(path.resolve(CWD, "a b")));
    assert.ok(w2.includes(path.resolve(CWD, "@a\u00A0b")));
  });
}

test("filesystem helpers (canonical)", async (t) => {
  const mod = modules.canonical;
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-tool-paths-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));

  await t.test("resolveThroughSymlinks: dangling link followed", async () => {
    const outside = path.join(tmp, "outside");
    await mkdir(outside);
    await symlink(path.join(outside, "new.txt"), path.join(tmp, "dangling"));
    assert.equal(
      await mod.resolveThroughSymlinks(path.join(tmp, "dangling")),
      path.join(outside, "new.txt"),
    );
  });

  await t.test("resolveThroughSymlinks: missing leaf under symlinked dir", async () => {
    const real = path.join(tmp, "real");
    await mkdir(real);
    await symlink(real, path.join(tmp, "linkdir"));
    assert.equal(
      await mod.resolveThroughSymlinks(path.join(tmp, "linkdir", "a", "b.txt")),
      path.join(real, "a", "b.txt"),
    );
  });

  await t.test("resolveThroughSymlinks: dangling target resolved against real parent", async () => {
    const outer = path.join(tmp, "outer");
    const repo = path.join(outer, "repo");
    await mkdir(path.join(repo, "a", "b"), { recursive: true });
    await symlink("../../..", path.join(repo, "a", "b", "s"));
    await symlink("../../ESCAPED", path.join(repo, "dangle"));
    assert.equal(
      await mod.resolveThroughSymlinks(path.join(repo, "a", "b", "s", "repo", "dangle")),
      path.join(path.dirname(outer), "ESCAPED"),
    );
  });

  await t.test("resolveThroughSymlinks: symlink loop terminates", async () => {
    await symlink(path.join(tmp, "loop2"), path.join(tmp, "loop1"));
    await symlink(path.join(tmp, "loop1"), path.join(tmp, "loop2"));
    assert.equal(typeof (await mod.resolveThroughSymlinks(path.join(tmp, "loop1"))), "string");
  });

  await t.test("resolveExistingDirectory", async () => {
    await mkdir(path.join(tmp, "@scope"));
    await mkdir(path.join(tmp, "my\u3000dir"));
    await mkdir(path.join(tmp, "plain dir"));
    await mkdir(path.join(tmp, "atplain"));
    await writeFile(path.join(tmp, "file.txt"), "x");
    assert.equal(await mod.resolveExistingDirectory("@scope", tmp), path.join(tmp, "@scope"));
    assert.equal(
      await mod.resolveExistingDirectory("my\u3000dir", tmp),
      path.join(tmp, "my\u3000dir"),
    );
    // legacy fallbacks: Unicode space mapped, leading @ stripped
    assert.equal(
      await mod.resolveExistingDirectory("plain\u00A0dir", tmp),
      path.join(tmp, "plain dir"),
    );
    assert.equal(await mod.resolveExistingDirectory("@atplain", tmp), path.join(tmp, "atplain"));
    assert.equal(await mod.resolveExistingDirectory("file.txt", tmp), undefined);
    assert.equal(await mod.resolveExistingDirectory("missing", tmp), undefined);
  });
});
