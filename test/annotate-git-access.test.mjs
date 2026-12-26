import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import fsPromises, { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ts from "typescript";

const execFileAsync = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function importGitModule() {
  const sourcePath = path.join(repoRoot, "extensions/annotate-git-diff/git.ts");
  const sourceText = await readFile(sourcePath, "utf8");
  const transpiled = ts.transpileModule(sourceText, {
    fileName: sourcePath,
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  assert.deepEqual(transpiled.diagnostics ?? [], []);
  return import(
    `data:text/javascript;base64,${Buffer.from(transpiled.outputText, "utf8").toString("base64")}`
  );
}

const { getCommitFiles, getReviewWindowData, loadReviewFileContents } = await importGitModule();

async function createRealGitPi() {
  return {
    async exec(command, args, options) {
      assert.ok(options?.timeout > 0);
      try {
        const result = await execFileAsync(command, args, {
          cwd: options?.cwd,
          encoding: "utf8",
          maxBuffer: 16 * 1024 * 1024,
        });
        return { code: 0, stdout: result.stdout, stderr: result.stderr };
      } catch (error) {
        return {
          code: typeof error?.code === "number" ? error.code : 1,
          stdout: typeof error?.stdout === "string" ? error.stdout : "",
          stderr: typeof error?.stderr === "string" ? error.stderr : "",
        };
      }
    },
  };
}

function createReviewFile(kind) {
  return {
    id: `${kind}-file`,
    path: "package.json",
    worktreeStatus: "modified",
    hasWorkingTreeFile: false,
    inGitDiff: true,
    gitDiff: {
      status: "modified",
      oldPath: "package.json",
      newPath: "package.json",
      displayPath: "package.json",
      hasOriginal: true,
      hasModified: true,
    },
    kind,
    mimeType: kind === "image" ? "image/png" : null,
  };
}

async function assertSentinelUnchanged(tempRoot, sentinelPath) {
  assert.equal(await readFile(sentinelPath, "utf8"), "sentinel contents\n");
  assert.deepEqual(await readdir(tempRoot), ["sentinel"]);
}

test("annotate-git-diff terminates Git revision parsing before diff-tree and text/binary reads", async (t) => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-git-access-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const sentinelPath = path.join(tempRoot, "sentinel");
  await writeFile(sentinelPath, "sentinel contents\n", "utf8");
  const maliciousSha = `--output=${sentinelPath}`;
  const pi = await createRealGitPi();

  assert.deepEqual(await getCommitFiles(pi, repoRoot, maliciousSha), []);
  await assertSentinelUnchanged(tempRoot, sentinelPath);

  await assert.rejects(
    loadReviewFileContents(pi, repoRoot, createReviewFile("text"), "commits", maliciousSha),
    /git show exited with/,
  );
  await assertSentinelUnchanged(tempRoot, sentinelPath);

  await assert.rejects(
    loadReviewFileContents(pi, repoRoot, createReviewFile("image"), "commits", maliciousSha),
    /git ls-tree exited with/,
  );
  await assertSentinelUnchanged(tempRoot, sentinelPath);

  const binary = await loadReviewFileContents(
    pi,
    repoRoot,
    createReviewFile("binary"),
    "commits",
    maliciousSha,
  );
  assert.equal(binary.modifiedExists, false);
  await assertSentinelUnchanged(tempRoot, sentinelPath);
});

test("getCommitFiles stops before diff-tree when first-parent lookup times out", async () => {
  const pi = {
    async exec(command, args) {
      assert.equal(command, "git");
      assert.equal(args[0], "rev-parse");
      return { code: 0, stdout: "", stderr: "", killed: true };
    },
  };

  await assert.rejects(
    getCommitFiles(pi, repoRoot, "abc123"),
    /git rev-parse .* timed out after 30s/,
  );
});

test("getCommitFiles rejects timed-out diffs but allows genuine nonzero exits", async () => {
  for (const code of [0, 1]) {
    const pi = {
      async exec(command, args) {
        assert.equal(command, "git");
        if (args[0] === "rev-parse") return { code: 0, stdout: "parent\n", stderr: "" };
        assert.equal(args[0], "diff-tree");
        return { code, stdout: "", stderr: "", killed: true };
      },
    };

    await assert.rejects(
      getCommitFiles(pi, repoRoot, "abc123"),
      /git diff-tree .* timed out after 30s/,
    );
  }

  const pi = {
    async exec(command, args) {
      return { code: args[0] === "rev-parse" ? 0 : 1, stdout: "", stderr: "" };
    },
  };
  assert.deepEqual(await getCommitFiles(pi, repoRoot, "abc123"), []);
});

test("repository lookup distinguishes timeouts from non-repository failures", async () => {
  for (const code of [0, 1]) {
    const pi = {
      async exec(command, args) {
        assert.equal(command, "git");
        assert.deepEqual(args, ["rev-parse", "--show-toplevel"]);
        return { code, stdout: "", stderr: "", killed: true };
      },
    };

    await assert.rejects(
      getReviewWindowData(pi, repoRoot),
      /git rev-parse --show-toplevel timed out after 30s/,
    );
  }

  const pi = {
    async exec() {
      return { code: 1, stdout: "", stderr: "" };
    },
  };
  await assert.rejects(getReviewWindowData(pi, repoRoot), /Not inside a git repository\./);
});

for (const probe of ["rev-parse --verify HEAD", "branch --show-current"]) {
  test(`review stops when git ${probe} times out`, async () => {
    const pi = {
      async exec(command, args) {
        assert.equal(command, "git");
        const request = args.join(" ");
        if (request === probe) return { code: 143, stdout: "", stderr: "", killed: true };
        if (request === "rev-parse --show-toplevel") return { code: 0, stdout: repoRoot };
        if (request === "rev-parse --verify HEAD") return { code: 0, stdout: "head\n" };
        assert.fail(`Unexpected follow-up command: ${request}`);
      },
    };
    await assert.rejects(getReviewWindowData(pi, repoRoot), {
      message: `git ${probe} timed out after 30s`,
    });
  });
}

test("a truncated diff cannot produce a partial file list or a timeout error", async () => {
  const pi = {
    async exec(command, args) {
      assert.equal(command, "git");
      if (args[0] === "rev-parse") return { code: 0, stdout: "parent\n" };
      assert.equal(args[0], "diff-tree");
      return { code: 1, stdout: "M\0a.ts\0M\0b", stderr: "", killed: true, truncated: true };
    },
  };
  await assert.rejects(
    getCommitFiles(pi, repoRoot, "abc123"),
    /git diff-tree .*output was truncated/,
  );
});

test("working-tree snapshot rejects timeouts and cleans its index on signals", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-snapshot-signals-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  let script;
  const pi = {
    async exec(command, args) {
      if (command === "git") {
        assert.deepEqual(args, ["rev-parse", "--verify", "HEAD"]);
        return { code: 0, stdout: "head\n", stderr: "" };
      }
      assert.equal(command, "bash");
      assert.equal(args[0], "-lc");
      script = args[1];
      return { code: 0, stdout: "", stderr: "", killed: true };
    },
  };

  await assert.rejects(
    getCommitFiles(pi, repoRoot, "__tlh_working_tree__"),
    /bash .* timed out after 30s/,
  );
  for (const signal of ["TERM", "INT", "HUP"]) {
    const setup = [
      'mktemp() { touch "$PWD/index"; echo "$PWD/index"; }',
      `git() { kill -s ${signal} "$$"; }`,
    ].join("\n");
    await assert.rejects(
      execFileAsync("bash", ["--noprofile", "--norc", "-c", `${setup}\n${script}`], {
        cwd: scratchDir,
        encoding: "utf8",
      }),
      (error) => error.code === 1,
    );
    assert.deepEqual(await readdir(scratchDir), []);
  }
});

async function createIsolatedGitFixture(scratchDir) {
  const configPath = path.join(scratchDir, "empty-gitconfig");
  const templatePath = path.join(scratchDir, "git-template");
  await writeFile(configPath, "");
  await mkdir(templatePath);
  // Let git init install the fixture settings in one pass.
  await writeFile(
    path.join(templatePath, "config"),
    `[user]
  name = Diagnostic
  email = diagnostic@example.invalid
[commit]
  gpgsign = false
[tag]
  gpgsign = false
[core]
  quotePath = true
  autocrlf = false
`,
  );

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") && key !== "BASH_ENV"),
  );
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: configPath,
    GIT_ATTR_NOSYSTEM: "1",
    BASH_ENV: configPath,
  });

  const pi = {
    async exec(command, args, options) {
      assert.ok(options?.timeout > 0);
      const effectiveArgs =
        command === "bash" && args[0] === "-lc" ? ["--noprofile", "--norc", "-c", args[1]] : args;
      try {
        const result = await execFileAsync(command, effectiveArgs, {
          cwd: options?.cwd,
          env,
          encoding: "utf8",
          maxBuffer: 16 * 1024 * 1024,
        });
        return { code: 0, stdout: result.stdout, stderr: result.stderr };
      } catch (error) {
        return {
          code: typeof error?.code === "number" ? error.code : 1,
          stdout: typeof error?.stdout === "string" ? error.stdout : "",
          stderr: typeof error?.stderr === "string" ? error.stderr : "",
        };
      }
    },
  };

  function git(dir, ...args) {
    try {
      return execFileSync("git", args, { cwd: dir, env, encoding: "utf8" }).trimEnd();
    } catch (error) {
      throw new Error(`git ${args.join(" ")} in ${dir}: ${error.stderr ?? error.message}`);
    }
  }

  return { pi, git, templatePath };
}

async function createRepo(scratchDir) {
  const { pi, git, templatePath } = await createIsolatedGitFixture(scratchDir);
  const repoDir = path.join(scratchDir, "repo");
  await mkdir(repoDir);
  git(repoDir, "init", "-b", "main", `--template=${templatePath}`);
  return { pi, git, repoDir };
}

function sortedPaths(files) {
  return files.map((file) => file.path).sort((a, b) => a.localeCompare(b));
}

test("branch review skips only an upstream with the same full branch name", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-upstream-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  git(repoDir, "commit", "--allow-empty", "-m", "base");
  git(repoDir, "switch", "-qc", "releases/foo");
  await writeFile(path.join(repoDir, "release.txt"), "shared\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "release");
  git(repoDir, "switch", "-qc", "foo");
  await writeFile(path.join(repoDir, "topic.txt"), "topic\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "topic");

  for (const remote of ["origin", "team/fork"]) {
    git(repoDir, "remote", "add", remote, repoDir);
    git(repoDir, "update-ref", `refs/remotes/${remote}/foo`, "releases/foo");
    git(repoDir, "update-ref", `refs/remotes/${remote}/releases/foo`, "releases/foo");
  }
  git(repoDir, "update-ref", "refs/remotes/origin/main", "main");
  for (const [upstream, sameName] of [
    ["origin/releases/foo", false],
    ["team/fork/releases/foo", false],
    ["releases/foo", false],
    ["origin/foo", true],
    ["team/fork/foo", true],
  ]) {
    git(repoDir, "branch", "--set-upstream-to", upstream);
    const expected = sameName ? "origin/main" : upstream;
    const data = await getReviewWindowData(pi, repoDir);
    assert.equal(data.branchBaseRef, expected, upstream);
    assert.equal(data.branchMergeBaseSha, git(repoDir, "merge-base", "HEAD", expected));
    assert.deepEqual(
      sortedPaths(data.files.filter((file) => file.inGitDiff)),
      sameName ? ["release.txt", "topic.txt"] : ["topic.txt"],
    );
    assert.deepEqual(
      data.commits.map((commit) => commit.subject),
      sameName ? ["topic", "release"] : ["topic"],
    );
  }
});

for (const operation of ["status", "diff", "ls-files"]) {
  test(`review fails when git ${operation} cannot read the index`, async (t) => {
    const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-index-"));
    t.after(() => rm(scratchDir, { recursive: true, force: true }));
    const { pi, git, repoDir } = await createRepo(scratchDir);
    git(repoDir, "commit", "--allow-empty", "-m", "base");
    const failingPi = {
      exec(command, args, options) {
        if (command === "git" && args[0] === operation) {
          return { code: 128, stdout: "partial", stderr: "fatal: cannot read index\n" };
        }
        return pi.exec(command, args, options);
      },
    };
    await assert.rejects(getReviewWindowData(failingPi, repoDir), {
      message: `git ${operation} exited with 128: fatal: cannot read index`,
    });
  });
}

test("a failed temporary git add reports the error in working-tree and branch reviews", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-snapshot-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "tracked.txt"), "base\n");
  git(repoDir, "add", "tracked.txt");
  git(repoDir, "commit", "-m", "base");
  git(repoDir, "mv", "tracked.txt", "renamed.txt");
  const index = git(repoDir, "ls-files", "--stage");
  const [workingTree] = (await getReviewWindowData(pi, repoDir)).commits;

  git(repoDir, "init", "-b", "main", "nested");
  const failure = /working-tree snapshot.*nested/s;
  await assert.rejects(getCommitFiles(pi, repoDir, workingTree.sha), failure);
  await assert.rejects(getReviewWindowData(pi, repoDir), failure);
  assert.equal(git(repoDir, "ls-files", "--stage"), index);
});

const MINIMAL_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6260000000020001e221bc330000000049454e44ae426082",
  "hex",
);

test("binary comparisons check presence without reading the worktree or returning blob bytes", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-binary-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  const name = "a file's.zip";
  await writeFile(path.join(repoDir, name), Buffer.from([0, 1, 2]));
  await writeFile(path.join(repoDir, "photo.png"), MINIMAL_PNG);
  git(repoDir, "add", ".");
  const tree = git(repoDir, "write-tree");
  const file = {
    ...createReviewFile("binary"),
    hasWorkingTreeFile: true,
    gitDiff: { oldPath: name, newPath: name },
  };
  const probe = {
    async exec(command, args, options) {
      assert.equal(command, "git");
      assert.deepEqual(args, ["cat-file", "-e", "--end-of-options", `${tree}:${name}`]);
      const result = await pi.exec(command, args, options);
      assert.equal(result.stdout, "");
      return result;
    },
  };
  const read = t.mock.method(fsPromises, "readFile");
  syncBuiltinESMExports();
  try {
    const contents = await loadReviewFileContents(probe, repoDir, file, "branch", null, tree);
    assert.equal(contents.originalExists, true);
    assert.equal(contents.modifiedExists, true);
    assert.equal(contents.originalPreviewUrl, null);
    assert.equal(contents.modifiedPreviewUrl, null);
    assert.equal(read.mock.callCount(), 0);
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }

  const missing = { ...file, gitDiff: { oldPath: "gone.zip", newPath: "gone.zip" } };
  const absent = await loadReviewFileContents(pi, repoDir, missing, "branch", null, tree);
  assert.equal(absent.originalExists, false);
  assert.equal(absent.modifiedExists, false);

  const image = { ...createReviewFile("image"), gitDiff: { oldPath: "photo.png", newPath: null } };
  const preview = await loadReviewFileContents(pi, repoDir, image, "branch", null, tree);
  assert.equal(
    preview.originalPreviewUrl,
    `data:image/png;base64,${MINIMAL_PNG.toString("base64")}`,
  );
});

test("image snapshots distinguish committed deletions, local deletions and empty files", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-image-states-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  const local = "a file's [1].png";
  await writeFile(path.join(repoDir, "deleted.png"), MINIMAL_PNG);
  await writeFile(path.join(repoDir, local), MINIMAL_PNG);
  await writeFile(path.join(repoDir, "empty.png"), "");
  await writeFile(path.join(repoDir, "local-empty.png"), "");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "images");
  git(repoDir, "switch", "-c", "topic");
  git(repoDir, "rm", "deleted.png");
  git(repoDir, "commit", "-m", "remove image");
  await rm(path.join(repoDir, local));
  await rm(path.join(repoDir, "local-empty.png"));

  const data = await getReviewWindowData(pi, repoDir);
  const files = new Map(data.files.map((file) => [file.path, file]));
  const url = `data:image/png;base64,${MINIMAL_PNG.toString("base64")}`;
  for (const [name, exists, preview] of [
    ["deleted.png", false, null],
    [local, true, url],
    ["empty.png", true, null],
    ["local-empty.png", true, null],
  ]) {
    const snapshot = await loadReviewFileContents(
      pi,
      repoDir,
      files.get(name),
      "all",
      null,
      data.branchMergeBaseSha,
    );
    assert.equal(snapshot.modifiedExists, exists, name);
    assert.equal(snapshot.modifiedPreviewUrl, preview, name);
  }
  const diff = await loadReviewFileContents(
    pi,
    repoDir,
    files.get("deleted.png"),
    "branch",
    null,
    data.branchMergeBaseSha,
  );
  assert.equal(diff.originalPreviewUrl, url);
  assert.equal(diff.modifiedExists, false);
});

test("image symlinks are present without a preview in the working tree and HEAD", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-image-link-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  const link = path.join(repoDir, "link.png");
  await writeFile(path.join(scratchDir, "target.png"), MINIMAL_PNG);
  try {
    await fsPromises.symlink("../target.png", link);
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    return t.skip("Creating symlinks requires permission on Windows");
  }
  git(repoDir, "add", "link.png");
  git(repoDir, "commit", "-m", "image link");
  for (const inWorkingTree of [true, false]) {
    if (!inWorkingTree) await rm(link);
    const { files } = await getReviewWindowData(pi, repoDir);
    assert.equal(files[0].hasWorkingTreeFile, inWorkingTree);
    const snapshot = await loadReviewFileContents(pi, repoDir, files[0], "all");
    assert.equal(snapshot.modifiedExists, true);
    assert.equal(snapshot.modifiedPreviewUrl, null);
  }
});

test("image previews reject failures in either pipeline stage even with partial output", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-image-failure-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "image.png"), MINIMAL_PNG);
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "image");
  await rm(path.join(repoDir, "image.png"));
  const { files } = await getReviewWindowData(pi, repoDir);
  for (const stage of ["git", "base64"]) {
    const failingPi = {
      exec(command, args, options) {
        if (command !== "bash") return pi.exec(command, args, options);
        const fail = `${stage}() { printf YQ==; echo '${stage} failed' >&2; return 9; }`;
        return pi.exec(command, [args[0], `${fail}\n${args[1]}`], options);
      },
    };
    await assert.rejects(
      loadReviewFileContents(failingPi, repoDir, files[0], "all"),
      new RegExp(`${stage} failed`),
    );
  }
});

for (const kind of ["text", "image", "binary"]) {
  test(`interrupted ${kind} reads report an error instead of empty or missing content`, async () => {
    const read = (result) =>
      loadReviewFileContents({ exec: async () => result }, repoRoot, createReviewFile(kind), "all");
    const partial = { code: 0, stdout: "cGFydGlhbA==", stderr: "", killed: true };
    await assert.rejects(read(partial), /timed out after 30s/);
    await assert.rejects(read({ ...partial, code: 1, truncated: true }), /output was truncated/);
  });
}

test("All Files distinguishes committed deletions from empty files and local deletions", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-deletions-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  for (const name of ["deleted.txt", "local.txt", "empty.txt", "local-empty.txt"]) {
    await writeFile(path.join(repoDir, name), name.endsWith("empty.txt") ? "" : "base\n");
  }
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "base");
  git(repoDir, "switch", "-c", "topic");
  git(repoDir, "rm", "deleted.txt");
  git(repoDir, "commit", "-m", "remove file");
  await rm(path.join(repoDir, "local.txt"));
  await rm(path.join(repoDir, "local-empty.txt"));

  const data = await getReviewWindowData(pi, repoDir);
  const files = new Map(data.files.map((file) => [file.path, file]));
  for (const [name, expected] of [
    ["deleted.txt", null],
    ["local.txt", "base\n"],
    ["empty.txt", ""],
    ["local-empty.txt", ""],
  ]) {
    const snapshot = await loadReviewFileContents(pi, repoDir, files.get(name), "all");
    assert.equal(snapshot.originalExists, expected !== null, name);
    assert.equal(snapshot.modifiedExists, expected !== null, name);
    assert.equal(snapshot.modifiedContent, expected ?? "", name);
  }
  const diff = await loadReviewFileContents(
    pi,
    repoDir,
    files.get("deleted.txt"),
    "branch",
    null,
    data.branchMergeBaseSha,
  );
  assert.equal(diff.originalContent, "base\n");
  assert.equal(diff.modifiedExists, false);
});

test("All Files displays a tracked submodule's recorded commit without opening its directory", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-gitlink-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  git(repoDir, "commit", "--allow-empty", "-m", "base");
  const sha = git(repoDir, "rev-parse", "HEAD");
  await mkdir(path.join(repoDir, "vendor"));
  git(repoDir, "update-index", "--add", "--cacheinfo", `160000,${sha},vendor`);
  git(repoDir, "commit", "-m", "track submodule");

  const { files } = await getReviewWindowData(pi, repoDir);
  const snapshot = await loadReviewFileContents(pi, repoDir, files[0], "all");
  assert.equal(snapshot.modifiedExists, true);
  assert.equal(snapshot.modifiedContent, `Subproject commit ${sha}\n`);
});

function denyFileAccess(t, module, method) {
  const mocked = t.mock.method(module, method, () => {
    throw Object.assign(new Error("permission denied"), { code: "EACCES" });
  });
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
}

test("unreadable working files report the read error in every text and image view", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-denied-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  const pathName = path.join(repoDir, "story.txt");
  const imagePath = path.join(repoDir, "photo.png");
  await writeFile(pathName, "before\n");
  await writeFile(imagePath, "");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "base");
  await writeFile(pathName, "after\n");
  await writeFile(imagePath, MINIMAL_PNG);
  const { files, commits, branchMergeBaseSha } = await getReviewWindowData(pi, repoDir);
  const workingFiles = await getCommitFiles(pi, repoDir, commits[0].sha);
  denyFileAccess(t, fsPromises, "readFile");
  for (const [entries, scope, sha] of [
    [files, "all", null],
    [files, "branch", null],
    [workingFiles, "commits", commits[0].sha],
  ]) {
    assert.deepEqual(sortedPaths(entries), ["photo.png", "story.txt"]);
    for (const file of entries) {
      await assert.rejects(
        loadReviewFileContents(pi, repoDir, file, scope, sha, branchMergeBaseSha),
        { code: "EACCES" },
      );
    }
  }
});

test("a permission failure cannot confirm a reported working-tree deletion", async (t) => {
  const file = {
    ...createReviewFile("text"),
    path: "blocked/story.txt",
    worktreeStatus: "deleted",
    gitDiff: { status: "deleted", oldPath: "blocked/story.txt", newPath: null },
  };
  const pi = { exec: async () => ({ code: 0, stdout: "" }) };
  denyFileAccess(t, fs, "lstatSync");
  for (const scope of ["all", "branch"]) {
    await assert.rejects(loadReviewFileContents(pi, repoRoot, file, scope, null, "base"), {
      code: "EACCES",
    });
  }
});

test("reviewing a subdirectory preserves trailing whitespace in the repository root", async (t) => {
  if (process.platform === "win32") return t.skip("Windows restricts these directory names");
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-roots-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, templatePath } = await createIsolatedGitFixture(scratchDir);

  for (const name of ["repo", "repo ", "repo\t", "repo\r", "repo\n"]) {
    const root = path.join(scratchDir, name);
    const nested = path.join(root, "subdir");
    await mkdir(nested, { recursive: true });
    git(root, "init", "-b", "main", `--template=${templatePath}`);
    await writeFile(path.join(root, "marker.txt"), name);

    const data = await getReviewWindowData(pi, nested);
    assert.equal(data.repoRoot, await fsPromises.realpath(root));
    assert.deepEqual(sortedPaths(data.files), ["marker.txt"]);
    const contents = await loadReviewFileContents(pi, data.repoRoot, data.files[0], "branch");
    assert.equal(contents.modifiedContent, name);
  }
});

test("preserves quoted, backslash, whitespace, and non-ASCII filenames with their contents", async (t) => {
  if (process.platform === "win32") {
    t.skip("backslash and double quote are not valid filename characters on Windows");
    return;
  }
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-special-paths-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));

  const { pi, git, repoDir } = await createRepo(scratchDir);
  const names = ["café.txt", "tail .txt ", "tab\there.txt", 'quote"back\\slash.txt'];
  for (const name of names) await writeFile(path.join(repoDir, name), "old\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "base");

  for (const name of names) await writeFile(path.join(repoDir, name), "new\n");

  const data = await getReviewWindowData(pi, repoDir);
  const branchFiles = data.files.filter((file) => file.inGitDiff);
  assert.deepEqual(
    sortedPaths(branchFiles),
    [...names].sort((a, b) => a.localeCompare(b)),
  );
  for (const name of names) {
    const file = branchFiles.find((entry) => entry.path === name);
    assert.ok(file, `missing branch file ${JSON.stringify(name)}`);
    const contents = await loadReviewFileContents(
      pi,
      repoDir,
      file,
      "branch",
      null,
      data.branchMergeBaseSha,
    );
    assert.equal(contents.originalContent, "old\n");
    assert.equal(contents.modifiedContent, "new\n");
    assert.equal(contents.originalExists, true);
    assert.equal(contents.modifiedExists, true);
  }

  const workingTreeFiles = await getCommitFiles(pi, repoDir, "__tlh_working_tree__");
  assert.deepEqual(
    sortedPaths(workingTreeFiles),
    [...names].sort((a, b) => a.localeCompare(b)),
  );
  const workingTreeFile = workingTreeFiles.find((file) => file.path === names[0]);
  const workingTreeContents = await loadReviewFileContents(
    pi,
    repoDir,
    workingTreeFile,
    "commits",
    "__tlh_working_tree__",
  );
  assert.equal(workingTreeContents.originalContent, "old\n");
  assert.equal(workingTreeContents.modifiedContent, "new\n");

  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "modify");
  const commitFiles = await getCommitFiles(pi, repoDir, git(repoDir, "rev-parse", "HEAD"));
  assert.deepEqual(
    sortedPaths(commitFiles),
    [...names].sort((a, b) => a.localeCompare(b)),
  );
  const commitFile = commitFiles.find((file) => file.path === names[0]);
  const commitContents = await loadReviewFileContents(
    pi,
    repoDir,
    commitFile,
    "commits",
    git(repoDir, "rev-parse", "HEAD"),
  );
  assert.equal(commitContents.originalContent, "old\n");
  assert.equal(commitContents.modifiedContent, "new\n");
});

test("commits and working changes keep a rename distinct from a literal arrow path", async (t) => {
  if (process.platform === "win32") return t.skip("Windows restricts filenames containing >");
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-rename-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "a"), "renamed\n");
  git(repoDir, "add", "a");
  git(repoDir, "commit", "-m", "base");
  git(repoDir, "mv", "a", "b");
  await writeFile(path.join(repoDir, "a -> b"), "literal\n");
  git(repoDir, "add", ".");

  const { files: branchFiles, commits } = await getReviewWindowData(pi, repoDir);
  const ids = new Set(branchFiles.map((file) => file.id));
  assert.equal(ids.size, 2);
  async function checkFiles(sha) {
    const files = await getCommitFiles(pi, repoDir, sha);
    assert.deepEqual(sortedPaths(files), ["a -> b", "b"]);
    for (const file of files) {
      assert.ok(!ids.has(file.id), `reused id for ${sha} ${file.path}`);
      ids.add(file.id);
      const contents = await loadReviewFileContents(pi, repoDir, file, "commits", sha);
      assert.equal(contents.modifiedContent, file.path === "b" ? "renamed\n" : "literal\n");
    }
  }
  await checkFiles(commits[0].sha);
  git(repoDir, "commit", "-m", "rename and literal path");
  await checkFiles(git(repoDir, "rev-parse", "HEAD"));
});

for (const toSymlink of [true, false]) {
  const direction = toSymlink ? "file to symlink" : "symlink to file";
  test(`reviews a ${direction} change in branch, working tree and commit diffs`, async (t) => {
    const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-type-change-"));
    t.after(() => rm(scratchDir, { recursive: true, force: true }));
    const { pi, git, repoDir } = await createRepo(scratchDir);
    const file = path.join(repoDir, "Makefile");
    const target = "../target.txt";
    await writeFile(path.join(scratchDir, "target.txt"), "not for review\n");
    const link = path.join(repoDir, "new-link");
    try {
      await fsPromises.symlink(target, link);
    } catch (error) {
      if (process.platform !== "win32" || error.code !== "EPERM") throw error;
      return t.skip("Creating symlinks requires permission on Windows");
    }
    const writeVersion = (asLink) =>
      asLink ? fsPromises.rename(link, file) : writeFile(file, "regular file\n");
    await writeVersion(!toSymlink);
    git(repoDir, "add", "Makefile");
    git(repoDir, "commit", "-m", "base");
    git(repoDir, "checkout", "-qb", "topic");
    await rm(file);
    await writeVersion(toSymlink);

    function onlyTypeChange(files) {
      assert.deepEqual(sortedPaths(files), ["Makefile"]);
      assert.equal(files[0].gitDiff.status, "type-changed");
      return files[0];
    }

    const data = await getReviewWindowData(pi, repoDir);
    onlyTypeChange(data.files.filter((entry) => entry.inGitDiff));
    git(repoDir, "add", "Makefile");
    const [worktree] = data.commits;
    assert.equal(worktree.kind, "working-tree");
    const working = onlyTypeChange(await getCommitFiles(pi, repoDir, worktree.sha));
    const contents = await loadReviewFileContents(pi, repoDir, working, "commits", worktree.sha);
    assert.equal(contents.originalContent, toSymlink ? "regular file\n" : target);
    assert.equal(
      contents.modifiedContent,
      toSymlink ? "[working tree symlink omitted for safety]\n" : "regular file\n",
    );

    git(repoDir, "commit", "-m", direction);
    const after = await getReviewWindowData(pi, repoDir);
    onlyTypeChange(after.files.filter((entry) => entry.inGitDiff));
    const [commit] = after.commits;
    assert.equal(commit.kind, "commit");
    const committed = onlyTypeChange(await getCommitFiles(pi, repoDir, commit.sha));
    const saved = await loadReviewFileContents(pi, repoDir, committed, "commits", commit.sha);
    assert.equal(saved.modifiedContent, toSymlink ? target : "regular file\n");
  });
}

test("returns the working tree for all file kinds in an unborn repository", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-unborn-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));

  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "unstaged.txt"), "unstaged content\n");
  await writeFile(path.join(repoDir, "staged.txt"), "staged content\n");
  const removedNames = ["removed.txt", "removed.png"];
  for (const name of removedNames) await writeFile(path.join(repoDir, name), "only in the index\n");
  git(repoDir, "add", "staged.txt", ...removedNames);
  for (const name of removedNames) await rm(path.join(repoDir, name));
  await writeFile(path.join(repoDir, "empty.txt"), "");
  await writeFile(path.join(repoDir, "photo.png"), MINIMAL_PNG);

  const data = await getReviewWindowData(pi, repoDir);
  assert.equal(data.repositoryHasHead, false);
  assert.equal(data.branchMergeBaseSha, null);
  for (const name of removedNames) {
    const removed = data.files.find((file) => file.path === name);
    const missing = await loadReviewFileContents(pi, repoDir, removed, "all");
    assert.equal(missing.modifiedExists, false);
    assert.equal(missing.modifiedPreviewUrl, null);
  }
  const branchFiles = data.files.filter((file) => file.inGitDiff);
  const workingTreeFiles = await getCommitFiles(pi, repoDir, "__tlh_working_tree__");

  for (const name of ["unstaged.txt", "staged.txt", "empty.txt", "photo.png"]) {
    const branchFile = branchFiles.find((file) => file.path === name);
    const workingTreeFile = workingTreeFiles.find((file) => file.path === name);
    assert.ok(branchFile, `${name} missing from Branch scope`);
    assert.ok(workingTreeFile, `${name} missing from working-tree scope`);

    const branchContents = await loadReviewFileContents(
      pi,
      repoDir,
      branchFile,
      "branch",
      null,
      data.branchMergeBaseSha,
    );
    const workingTreeContents = await loadReviewFileContents(
      pi,
      repoDir,
      workingTreeFile,
      "commits",
      "__tlh_working_tree__",
    );
    assert.equal(branchContents.originalExists, false);
    assert.equal(branchContents.originalContent, "");
    assert.equal(branchContents.modifiedExists, true);
    assert.equal(branchContents.modifiedContent, workingTreeContents.modifiedContent);
    assert.equal(branchContents.modifiedExists, workingTreeContents.modifiedExists);
    assert.equal(branchContents.modifiedPreviewUrl, workingTreeContents.modifiedPreviewUrl);
  }

  const imageFile = branchFiles.find((file) => file.path === "photo.png");
  const imageContents = await loadReviewFileContents(
    pi,
    repoDir,
    imageFile,
    "branch",
    null,
    data.branchMergeBaseSha,
  );
  assert.match(imageContents.modifiedPreviewUrl, /^data:image\/png;/);
});

test("compares a conflict-resolved merge with its first parent", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-merge-conflict-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));

  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "shared.txt"), "original\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "base");
  git(repoDir, "checkout", "-b", "topic");
  await writeFile(path.join(repoDir, "shared.txt"), "topic version\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "topic");
  git(repoDir, "checkout", "main");
  await writeFile(path.join(repoDir, "shared.txt"), "main version\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "main");

  try {
    git(repoDir, "merge", "--no-ff", "topic", "-m", "merge");
  } catch {
    await writeFile(path.join(repoDir, "shared.txt"), "resolved\n");
    git(repoDir, "add", "shared.txt");
    git(repoDir, "commit", "--no-edit");
  }

  const mergeSha = git(repoDir, "rev-parse", "HEAD");
  const files = await getCommitFiles(pi, repoDir, mergeSha);
  const file = files.find((entry) => entry.path === "shared.txt");
  assert.ok(file);
  const contents = await loadReviewFileContents(pi, repoDir, file, "commits", mergeSha);
  assert.equal(contents.originalContent, "main version\n");
  assert.equal(contents.modifiedContent, "resolved\n");
  assert.equal(contents.originalExists, true);
  assert.equal(contents.modifiedExists, true);
});

test("compares an octopus merge with its first parent", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-merge-octopus-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));

  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "base.txt"), "base\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "base");
  git(repoDir, "checkout", "-b", "topic1");
  await writeFile(path.join(repoDir, "topic1.txt"), "topic1\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "topic1");
  git(repoDir, "checkout", "main");
  git(repoDir, "checkout", "-b", "topic2");
  await writeFile(path.join(repoDir, "topic2.txt"), "topic2\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "topic2");
  git(repoDir, "checkout", "main");
  await writeFile(path.join(repoDir, "main-change.txt"), "main change\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "main change");
  git(repoDir, "merge", "--no-ff", "topic1", "topic2", "-m", "octopus");

  const mergeSha = git(repoDir, "rev-parse", "HEAD");
  const files = await getCommitFiles(pi, repoDir, mergeSha);
  assert.deepEqual(sortedPaths(files), ["topic1.txt", "topic2.txt"]);
  for (const file of files) {
    const contents = await loadReviewFileContents(pi, repoDir, file, "commits", mergeSha);
    assert.equal(contents.originalContent, "");
    assert.equal(contents.modifiedContent, git(repoDir, "show", `${mergeSha}:${file.path}`) + "\n");
    assert.equal(contents.originalExists, false);
    assert.equal(contents.modifiedExists, true);
  }
});

test("commit metadata preserves unit separators and empty subjects", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-log-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));
  const { pi, git, repoDir } = await createRepo(scratchDir);
  const commit = (...args) => git(repoDir, "commit", "--allow-empty", ...args);
  commit("-m", "base");
  git(repoDir, "switch", "-qc", "topic");
  commit("-m", "one\x1ftwo");
  commit("--allow-empty-message", "-m", "");
  commit("--author=Ada\x1fLovelace <ada@example.invalid>", "-m", "last");

  const { commits } = await getReviewWindowData(pi, repoDir);
  assert.deepEqual(
    commits.map(({ subject, authorName }) => [subject, authorName]),
    [
      ["last", "Ada\x1fLovelace"],
      ["", "Diagnostic"],
      ["one\x1ftwo", "Diagnostic"],
    ],
  );
  assert.deepEqual(
    commits.map((commit) => commit.authorDate),
    git(repoDir, "log", "--format=%aI", "main..HEAD").split(/\r?\n/),
  );

  git(repoDir, "branch", "-d", "main");
  const fallback = await getReviewWindowData(pi, repoDir);
  assert.deepEqual(fallback.commits.slice(0, 3), commits);
});

test("retains root and single-parent commit comparisons", async (t) => {
  const scratchDir = await mkdtemp(path.join(os.tmpdir(), "pi-annotate-commit-boundaries-"));
  t.after(() => rm(scratchDir, { recursive: true, force: true }));

  const { pi, git, repoDir } = await createRepo(scratchDir);
  await writeFile(path.join(repoDir, "init.txt"), "initial\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "root");
  const rootSha = git(repoDir, "rev-parse", "HEAD");
  const rootFile = (await getCommitFiles(pi, repoDir, rootSha)).find(
    (file) => file.path === "init.txt",
  );
  assert.ok(rootFile);
  const rootContents = await loadReviewFileContents(pi, repoDir, rootFile, "commits", rootSha);
  assert.equal(rootContents.originalContent, "");
  assert.equal(rootContents.modifiedContent, "initial\n");
  assert.equal(rootContents.originalExists, false);
  assert.equal(rootContents.modifiedExists, true);

  await writeFile(path.join(repoDir, "init.txt"), "modified\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "second");
  const singleSha = git(repoDir, "rev-parse", "HEAD");
  const singleFile = (await getCommitFiles(pi, repoDir, singleSha)).find(
    (file) => file.path === "init.txt",
  );
  assert.ok(singleFile);
  const singleContents = await loadReviewFileContents(
    pi,
    repoDir,
    singleFile,
    "commits",
    singleSha,
  );
  assert.equal(singleContents.originalContent, "initial\n");
  assert.equal(singleContents.modifiedContent, "modified\n");
  assert.equal(singleContents.originalExists, true);
  assert.equal(singleContents.modifiedExists, true);
});
