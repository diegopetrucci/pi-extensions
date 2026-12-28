/**
 * Module-level parity and unit tests for pi-tool-paths: the canonical module and every
 * synced copy must agree with the installed Pi's path-utils.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { assertSharedHelperImports } from "./support/shared-helper-imports.mjs";

const pi = await import(
  pathToFileURL(
    path.join(
      repoRoot,
      "node_modules/@earendil-works/pi-coding-agent/dist/core/tools/path-utils.js",
    ),
  ).href
);

const source = "shared/pi-tool-paths/pi-tool-paths.ts";
const modules = {
  canonical: await import(pathToFileURL(path.join(repoRoot, source)).href),
};
for (const { name, destination } of sharedConsumers(source)) {
  modules[name] = await import(pathToFileURL(path.join(repoRoot, destination)).href);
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
    has("@link\u00A0/x", path.resolve(CWD, "@link\u00A0/x"));
    has("@link\u00A0/x", path.resolve(CWD, "@link /x"));
    has("@link\u00A0/x", path.resolve(CWD, "link\u00A0/x"));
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
    assert.ok(w2.includes(path.resolve(CWD, "@a\u00A0b")));
    assert.ok(w2.includes(path.resolve(CWD, "@a b")));
    assert.ok(w2.includes(path.resolve(CWD, "a\u00A0b")));
    assert.ok(w2.includes(path.resolve(CWD, "a b")));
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

  await t.test("resolveThroughSymlinks: symlink loop rejects", async () => {
    await symlink(path.join(tmp, "loop2"), path.join(tmp, "loop1"));
    await symlink(path.join(tmp, "loop1"), path.join(tmp, "loop2"));
    await assert.rejects(mod.resolveThroughSymlinks(path.join(tmp, "loop1")), { code: "ELOOP" });
    await symlink("self", path.join(tmp, "self"));
    await assert.rejects(mod.resolveThroughSymlinks(path.join(tmp, "self", "x")), {
      code: "ELOOP",
    });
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

for (const [name, mod] of Object.entries(modules)) {
  test(`resolveExistingDirectory ambiguity (${name})`, async (t) => {
    const mk = async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "pi-ambiguous-"));
      t.after(() => rm(dir, { recursive: true, force: true }));
      return dir;
    };

    await t.test("two distinct directories throw", async () => {
      const tmp = await mk();
      await mkdir(path.join(tmp, "@amb"));
      await mkdir(path.join(tmp, "amb"));
      await assert.rejects(mod.resolveExistingDirectory("@amb", tmp), (error) => {
        assert.match(error.message, /cwd "@amb" is ambiguous: it matches /);
        assert.ok(error.message.includes(path.join(tmp, "@amb")));
        assert.ok(error.message.includes(path.join(tmp, "amb")));
        assert.match(error.message, /; refusing to guess$/);
        return true;
      });
    });

    await t.test("same realpath is not ambiguous", async () => {
      const tmp = await mk();
      await mkdir(path.join(tmp, "target"));
      await symlink("target", path.join(tmp, "@target"));
      assert.equal(await mod.resolveExistingDirectory("@target", tmp), path.join(tmp, "@target"));
      await symlink("target", path.join(tmp, "target2"));
      assert.equal(await mod.resolveExistingDirectory("@target2", tmp), path.join(tmp, "target2"));
    });

    await t.test("only one existing is returned", async () => {
      const tmp = await mk();
      await mkdir(path.join(tmp, "only"));
      assert.equal(await mod.resolveExistingDirectory("@only", tmp), path.join(tmp, "only"));
      assert.equal(await mod.resolveExistingDirectory("missing", tmp), undefined);
    });
  });
}

// Ground truth: resolveThroughSymlinks(p) must equal the realpath of where writeFile(p) lands.
const groundTruthLayouts = {
  "CodeRabbit repro (alias/link -> ../pivot/../new.txt)": async (repo, root) => {
    await mkdir(path.join(repo, "deep"), { recursive: true });
    await mkdir(path.join(root, "outside", "deep"), { recursive: true });
    await symlink("deep", path.join(repo, "alias"));
    await symlink("../pivot/../new.txt", path.join(repo, "deep", "link"));
    await symlink("../outside/deep", path.join(repo, "pivot"));
    return path.join(repo, "alias", "link");
  },
  "symlinked-parent dangling": async (repo, root) => {
    await mkdir(path.join(repo, "a", "b"), { recursive: true });
    await symlink("../../..", path.join(repo, "a", "b", "s"));
    await symlink("../../ESCAPED", path.join(repo, "dangle"));
    return path.join(repo, "a", "b", "s", path.basename(repo), "dangle");
  },
  "absolute dangling target": async (repo, root) => {
    await mkdir(path.join(root, "elsewhere"));
    await symlink(path.join(root, "elsewhere", "new.txt"), path.join(repo, "abs"));
    return path.join(repo, "abs");
  },
  "chain of two dangling links": async (repo, root) => {
    await mkdir(path.join(root, "elsewhere"));
    await symlink("second", path.join(repo, "first"));
    await symlink(path.join(root, "elsewhere", "chain.txt"), path.join(repo, "second"));
    return path.join(repo, "first");
  },
  "internal dangling link to missing file": async (repo) => {
    await symlink("missing.txt", path.join(repo, "internal"));
    return path.join(repo, "internal");
  },
  "plain missing leaf under real dir": async (repo) => {
    await mkdir(path.join(repo, "dir"));
    return path.join(repo, "dir", "leaf.txt");
  },
};

for (const [name, mod] of Object.entries(modules)) {
  test(`resolveThroughSymlinks matches where writeFile lands (${name})`, async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "pi-ground-truth-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    let i = 0;
    for (const [layout, build] of Object.entries(groundTruthLayouts)) {
      const repo = path.join(root, `case${i++}`, "repo");
      await mkdir(repo, { recursive: true });
      const target = await build(repo, path.dirname(repo));
      const resolved = await mod.resolveThroughSymlinks(target);
      await writeFile(target, "x");
      assert.equal(resolved, await realpath(target), layout);
    }
  });
}

for (const [name, mod] of Object.entries(modules)) {
  test(`resolveThroughSymlinks fails closed on '..' after a missing component (${name})`, async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "pi-missing-dotdot-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const repo = path.join(root, "repo");
    await mkdir(path.join(root, "outside"), { recursive: true });
    await mkdir(repo);
    await symlink("missing/../pivot/f.txt", path.join(repo, "L"));
    await symlink("../outside", path.join(repo, "pivot"));
    await symlink("missing/x.txt", path.join(repo, "L2"));
    const L = path.join(repo, "L");

    // Resolve, then another call in the batch creates `missing`, then the write runs.
    let resolved;
    try {
      resolved = await mod.resolveThroughSymlinks(L);
    } catch {
      resolved = undefined;
    }
    await mkdir(path.join(repo, "missing"));
    await writeFile(L, "x");
    if (resolved !== undefined) assert.equal(resolved, await realpath(L));
    assert.equal(resolved, undefined, "must reject");

    // No `..`: lexical append stays exact once `missing` exists.
    const L2 = path.join(repo, "L2");
    const resolved2 = await mod.resolveThroughSymlinks(L2);
    await writeFile(L2, "y");
    assert.equal(resolved2, await realpath(L2));
  });
}

const RUN_CWD_CONSUMERS = new Set([
  "developer",
  "diff-summarizer",
  "repo-scout",
  "test-runner",
  "web-scout",
]);

test("resolveRunCwd copies share one fail-closed cwd policy", async (t) => {
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-run-cwd-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  await mkdir(path.join(tmp, "@scope"));
  await mkdir(path.join(tmp, "a\u3000b"));
  await mkdir(path.join(tmp, "legacy"));

  for (const [name, mod] of Object.entries(modules)) {
    assert.equal(await mod.resolveRunCwd(tmp, undefined), tmp, `${name}: missing cwd`);
    assert.equal(
      await mod.resolveRunCwd(tmp, "@scope"),
      path.join(tmp, "@scope"),
      `${name}: @scope`,
    );
    assert.equal(
      await mod.resolveRunCwd(tmp, "a\u3000b"),
      path.join(tmp, "a\u3000b"),
      `${name}: U+3000`,
    );
    assert.equal(
      await mod.resolveRunCwd(tmp, "@legacy"),
      path.join(tmp, "legacy"),
      `${name}: legacy @`,
    );
    await assert.rejects(mod.resolveRunCwd(tmp, "@missing"), (error) => {
      assert.match(error.message, /^Invalid parameters: cwd is not an existing directory: /);
      assert.ok(error.message.includes(path.join(tmp, "@missing")));
      return true;
    });
    await assert.rejects(
      mod.resolveRunCwd(tmp, ""),
      /^Error: Invalid parameters: expected cwd to be a non-empty string when provided\.$/,
    );
  }
});

test("resolveRunCwd copies wrap ambiguous directories as Invalid parameters", async (t) => {
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-run-cwd-amb-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  await mkdir(path.join(tmp, "@amb"));
  await mkdir(path.join(tmp, "amb"));

  for (const [name, mod] of Object.entries(modules)) {
    await assert.rejects(mod.resolveRunCwd(tmp, "@amb"), (error) => {
      assert.match(
        error.message,
        /^Invalid parameters: cwd "@amb" is ambiguous: it matches .*@amb, .*amb; refusing to guess$/,
        name,
      );
      return true;
    });
  }
});

test("subagent entry points import resolveRunCwd instead of redefining it", () => {
  const consumers = sharedConsumers(source).filter(({ name }) => RUN_CWD_CONSUMERS.has(name));
  assert.equal(consumers.length, RUN_CWD_CONSUMERS.size);
  assertSharedHelperImports(consumers, "resolveRunCwd");
});

test("an unwrapped resolveExistingDirectory throw is rejected by the shared corpus", async (t) => {
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-run-cwd-drift-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  await mkdir(path.join(tmp, "@amb"));
  await mkdir(path.join(tmp, "amb"));

  const drifted = async (baseCwd, requested) => {
    const base = path.resolve(baseCwd);
    if (requested === undefined) return base;
    return modules.canonical.resolveExistingDirectory(requested, base);
  };
  await assert.rejects(drifted(tmp, "@amb"), (error) => {
    assert.match(error.message, /^cwd "@amb" is ambiguous:/);
    assert.equal(error.message.startsWith("Invalid parameters:"), false);
    return true;
  });
  await assert.rejects(modules.canonical.resolveRunCwd(tmp, "@amb"), (error) => {
    assert.match(error.message, /^Invalid parameters: cwd "@amb" is ambiguous:/);
    return true;
  });
});
