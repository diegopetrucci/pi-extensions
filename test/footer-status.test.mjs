import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire, syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { PassThrough } from "node:stream";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const moduleCache = new Map();
const transpileRoot = await mkdtemp(path.join(repoRoot, ".tmp-footer-status-"));
after(async () => {
  await rm(transpileRoot, { recursive: true, force: true });
});

function resolveRelativeTsImport(fromFile, specifier) {
  const basePath = path.resolve(path.dirname(fromFile), specifier);
  const candidates = specifier.endsWith(".ts")
    ? [basePath]
    : [`${basePath}.ts`, path.join(basePath, "index.ts")];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(`Could not resolve local TypeScript import ${specifier} from ${fromFile}`);
}

function rewriteRelativeImportSpecifiers(outputText, specifiers) {
  let rewritten = outputText;
  for (const specifier of specifiers) {
    const replacement = specifier.endsWith(".ts")
      ? `${specifier.slice(0, -3)}.mjs`
      : `${specifier}.mjs`;
    rewritten = rewritten.replaceAll(`"${specifier}"`, `"${replacement}"`);
    rewritten = rewritten.replaceAll(`'${specifier}'`, `'${replacement}'`);
  }
  return rewritten;
}

async function transpileTsModule(absolutePath, seen = new Set()) {
  if (seen.has(absolutePath)) return;
  seen.add(absolutePath);

  const relativePath = path.relative(repoRoot, absolutePath);
  const outputPath = path.join(transpileRoot, relativePath).replace(/\.ts$/, ".mjs");
  const sourceText = await readFile(absolutePath, "utf8");
  const relativeSpecifiers = [];

  for (const importedFile of ts.preProcessFile(sourceText, true, true).importedFiles) {
    const specifier = importedFile.fileName;
    if (!specifier.startsWith("./") && !specifier.startsWith("../")) continue;
    relativeSpecifiers.push(specifier);
    await transpileTsModule(resolveRelativeTsImport(absolutePath, specifier), seen);
  }

  const transpiled = ts.transpileModule(sourceText, {
    fileName: absolutePath,
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  const diagnostics = transpiled.diagnostics ?? [];
  assert.equal(
    diagnostics.length,
    0,
    diagnostics
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"))
      .join("\n"),
  );

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(
    outputPath,
    rewriteRelativeImportSpecifiers(transpiled.outputText, relativeSpecifiers),
  );
}

async function importTsModule(relativePath) {
  const absolutePath = path.join(repoRoot, relativePath);
  const cached = moduleCache.get(absolutePath);
  if (cached) return cached;

  await transpileTsModule(absolutePath);
  const outputPath = path.join(transpileRoot, relativePath).replace(/\.ts$/, ".mjs");
  const moduleUrl = pathToFileURL(outputPath).href;
  const loaded = await import(moduleUrl);
  moduleCache.set(absolutePath, loaded);
  return loaded;
}

function createFakeClock() {
  const handles = [];
  return {
    handles,
    clock: {
      setInterval(callback, ms) {
        const handle = { callback, ms, cleared: false };
        handles.push(handle);
        return handle;
      },
      clearInterval(handle) {
        handle.cleared = true;
      },
    },
  };
}

function installFakeTimeouts() {
  const handles = [];
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;

  globalThis.setTimeout = (callback, ms = 0, ...args) => {
    const handle = {
      callback: () => callback(...args),
      ms,
      cleared: false,
    };
    handles.push(handle);
    return handle;
  };

  globalThis.clearTimeout = (handle) => {
    if (handle && typeof handle === "object") handle.cleared = true;
  };

  return {
    handles,
    firePending() {
      const handle = handles.find((entry) => !entry.cleared);
      assert.ok(handle, "Expected a pending timeout");
      handle.cleared = true;
      handle.callback();
    },
    restore() {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

function createScriptedRunner(steps) {
  const calls = [];
  const queue = [...steps];
  const runner = async (command, args, options) => {
    calls.push({ command, args: [...args], cwd: options.cwd, signal: options.signal });
    const step = queue.shift();
    assert.ok(step, `Unexpected ${command} invocation`);
    assert.equal(command, step.command);
    if (typeof step.assert === "function") step.assert({ command, args: [...args], options });
    if (typeof step.result === "function")
      return step.result({ command, args: [...args], options });
    return step.result;
  };

  return { calls, runner, queue };
}

function createStatusOutput({
  branch = "feature/footer-tests",
  ahead = 0,
  behind = 0,
  trackedLines = [],
  conflicts = 0,
  untracked = 0,
} = {}) {
  const lines = [`# branch.head ${branch}`, `# branch.ab +${ahead} -${behind}`];
  lines.push(...trackedLines);
  for (let index = 0; index < conflicts; index += 1) {
    lines.push(`u UU N... 100644 100644 100644 100644 conflicted-${index}.ts`);
  }
  for (let index = 0; index < untracked; index += 1) {
    lines.push(`? untracked-${index}.ts`);
  }
  return `${lines.join("\n")}\n`;
}

function createCommandUnavailableError(command) {
  const error = new Error(`spawn ${command} ENOENT`);
  error.code = "ENOENT";
  return error;
}

const gitFooterModule = await importTsModule("extensions/git-footer/index.ts");
const gitFooterTesting = gitFooterModule.__testing;
const minimalFooterModule = await importTsModule("extensions/minimal-footer/index.ts");
const minimalFooterTesting = minimalFooterModule.__testing;

const SAFE_GIT_STATUS_ARGS = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "status",
  "--porcelain=v2",
  "--branch",
];

const suites = [
  {
    name: "git-footer",
    testing: gitFooterTesting,
  },
  {
    name: "minimal-footer",
    testing: minimalFooterTesting,
  },
];

test("footer git status args disable fsmonitor", () => {
  for (const { name, testing } of suites) {
    assert.deepEqual(testing.GIT_STATUS_ARGS, SAFE_GIT_STATUS_ARGS, name);
  }
});

test("footer caches share the documented defaults and keep instances isolated", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      assert.equal(testing.DEFAULT_REFRESH_INTERVAL_MS, 8_000);
      assert.equal(testing.DEFAULT_GIT_TIMEOUT_MS, 1_500);
      assert.equal(testing.DEFAULT_GH_TIMEOUT_MS, 3_000);

      const firstClock = createFakeClock();
      const secondClock = createFakeClock();
      const first = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-first",
        clock: firstClock.clock,
        runner: createScriptedRunner([
          {
            command: "git",
            result: {
              stdout: createStatusOutput({ branch: "feature/first", ahead: 1 }),
              stderr: "",
              exitCode: 0,
            },
          },
          {
            command: "gh",
            result: { stdout: '{"number":11}', stderr: "", exitCode: 0 },
          },
        ]).runner,
      });
      const second = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-second",
        clock: secondClock.clock,
        runner: createScriptedRunner([
          {
            command: "git",
            result: {
              stdout: createStatusOutput({ branch: "feature/second", behind: 2 }),
              stderr: "",
              exitCode: 0,
            },
          },
          {
            command: "gh",
            result: { stdout: '{"number":22}', stderr: "", exitCode: 0 },
          },
        ]).runner,
      });

      try {
        await Promise.all([first.refresh(), second.refresh()]);
        assert.equal(firstClock.handles[0].ms, testing.DEFAULT_REFRESH_INTERVAL_MS);
        assert.equal(secondClock.handles[0].ms, testing.DEFAULT_REFRESH_INTERVAL_MS);
        assert.deepEqual(first.getStatusSnapshot(), {
          branch: "feature/first",
          staged: 0,
          unstaged: 0,
          untracked: 0,
          conflict: 0,
          ahead: 1,
          behind: 0,
        });
        assert.deepEqual(first.getPullRequestSnapshot(), { number: 11 });
        assert.deepEqual(second.getStatusSnapshot(), {
          branch: "feature/second",
          staged: 0,
          unstaged: 0,
          untracked: 0,
          conflict: 0,
          ahead: 0,
          behind: 2,
        });
        assert.deepEqual(second.getPullRequestSnapshot(), { number: 22 });

        first.dispose();
        assert.equal(firstClock.handles[0].cleared, true);
        assert.equal(secondClock.handles[0].cleared, false);
      } finally {
        first.dispose();
        second.dispose();
      }
    });
  }
});

test("footer caches cap the polling interval and command timeouts at Node's timer limit", async () => {
  for (const { name, testing } of suites) {
    const fakeClock = createFakeClock();
    const timeouts = installFakeTimeouts();
    const cache = new testing.GitFooterCache({
      cwd: () => "/tmp/footer-status",
      clock: fakeClock.clock,
      refreshIntervalMs: 2_147_483_648,
      gitTimeoutMs: 2_147_483_648,
      ghTimeoutMs: Number.MAX_SAFE_INTEGER,
      runner: createScriptedRunner([
        { command: "git", result: { stdout: createStatusOutput(), stderr: "", exitCode: 0 } },
        { command: "gh", result: { stdout: '{"number":4}', stderr: "", exitCode: 0 } },
      ]).runner,
    });
    try {
      await cache.refresh();
      assert.equal(fakeClock.handles[0].ms, 2_147_483_647, name);
      assert.deepEqual(
        timeouts.handles.map(({ ms }) => ms),
        [2_147_483_647, 2_147_483_647],
        name,
      );
    } finally {
      cache.dispose();
      timeouts.restore();
    }
  }
});

test("footer status helpers parse porcelain v2 output for git-footer and minimal-footer", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, () => {
      const parsed = testing.parseGitStatusPorcelainV2(
        [
          "# branch.head feature/footer-status\r",
          "# branch.ab +3 -2",
          "1 MM N... 100644 100644 100644 1234567890abcdef src/app.ts",
          "2 A. N... 100644 100644 100644 1234567890abcdef R100 src/old.ts\tsrc/new.ts",
          "1 .M N... 100644 100644 100644 1234567890abcdef src/dirty.ts",
          "u UU N... 100644 100644 100644 100644 conflicted.ts",
          "? scratch.ts",
        ].join("\n"),
      );

      assert.deepEqual(parsed, {
        branch: "feature/footer-status",
        staged: 2,
        unstaged: 2,
        untracked: 1,
        conflict: 1,
        ahead: 3,
        behind: 2,
      });

      assert.deepEqual(testing.parseGitStatusPorcelainV2("# branch.head (detached)\n"), {
        branch: "detached",
        detached: true,
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 0,
        behind: 0,
      });
    });
  }
});

test("footer status helpers parse PR JSON and ignore invalid payloads", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, () => {
      assert.deepEqual(
        testing.parsePullRequestJson(
          '{"number":17,"state":"OPEN","isDraft":false,"url":"https://example.test/pr/17","title":"Add tests","extra":true}',
        ),
        {
          number: 17,
        },
      );
      assert.deepEqual(testing.parsePullRequestJson('{"number":"44"}'), { number: "44" });
      assert.equal(testing.parsePullRequestJson(""), undefined);
      assert.equal(testing.parsePullRequestJson("not json"), undefined);
      assert.equal(testing.parsePullRequestJson("[]"), undefined);
    });
  }
});

test("footer status helpers format git and PR footer segments consistently", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, () => {
      const status = {
        branch: "feature/footer-status",
        staged: 2.9,
        unstaged: 0,
        untracked: -1,
        conflict: 1,
        ahead: 3,
        behind: Number.NaN,
      };

      assert.equal(testing.formatGitStatusFooterSegment(status), "!1 +2 ↑3");
      assert.equal(testing.formatPullRequestFooterSegment({ number: " 44 " }), "PR #44");
      assert.equal(testing.formatPullRequestFooterSegment({ number: " 0 " }), undefined);
      assert.equal(testing.formatGitFooterStatus(status, { number: 44 }), "!1 +2 ↑3 • PR #44");
      assert.equal(
        testing.formatGitFooterStatus(
          {
            branch: "feature/footer-status",
            staged: 0,
            unstaged: 0,
            untracked: 0,
            conflict: 0,
            ahead: 0,
            behind: 0,
          },
          undefined,
        ),
        undefined,
      );
    });
  }
});

test("footer status helpers handle formatting oddities without rendering junk", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, () => {
      assert.deepEqual(
        testing.parseGitStatusPorcelainV2(
          "# branch.head   feature/oddities  \n# branch.ab +oops -1\n",
        ),
        {
          branch: "feature/oddities",
          staged: 0,
          unstaged: 0,
          untracked: 0,
          conflict: 0,
          ahead: 0,
          behind: 0,
        },
      );

      assert.equal(
        testing.formatGitStatusFooterSegment({
          branch: "feature/oddities",
          staged: Number.POSITIVE_INFINITY,
          unstaged: 1.8,
          untracked: Number.NEGATIVE_INFINITY,
          conflict: 0,
          ahead: 0,
          behind: 4.7,
        }),
        "~1 ↓4",
      );
      assert.equal(testing.formatPullRequestFooterSegment({ number: 4.2 }), undefined);
      assert.equal(
        testing.formatPullRequestFooterSegment({ number: Number.MAX_SAFE_INTEGER + 1 }),
        undefined,
      );
      assert.equal(testing.formatPullRequestFooterSegment({ number: "\n42\t" }), "PR #42");
      assert.equal(testing.formatGitFooterStatus(undefined, { number: "\n42\t" }), "PR #42");
    });
  }
});

test("footer status caches use fake runners and clocks without invoking real git or gh", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      let changes = 0;
      const { calls, runner } = createScriptedRunner([
        {
          command: "git",
          result: {
            stdout: createStatusOutput({
              branch: "feature/footer-tests",
              ahead: 1,
              trackedLines: ["1 M. N... 100644 100644 100644 1234567890abcdef src/app.ts"],
              untracked: 1,
            }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":7,"state":"OPEN"}',
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "(detached)" }),
            stderr: "",
            exitCode: 0,
          },
        },
      ]);

      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        runner,
        clock: fakeClock.clock,
        refreshIntervalMs: 4321,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();

      assert.equal(fakeClock.handles.length, 1);
      assert.equal(fakeClock.handles[0].ms, 4321);
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/footer-tests",
        staged: 1,
        unstaged: 0,
        untracked: 1,
        conflict: 0,
        ahead: 1,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), {
        number: 7,
      });
      assert.equal(changes, 1);
      assert.deepEqual(
        calls.map(({ command, args, cwd }) => ({ command, args, cwd })),
        [
          { command: "git", args: [...testing.GIT_STATUS_ARGS], cwd: "/tmp/footer-status" },
          { command: "gh", args: [...testing.GH_PR_VIEW_ARGS], cwd: "/tmp/footer-status" },
        ],
      );

      await cache.refresh();

      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "detached",
        detached: true,
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 0,
        behind: 0,
      });
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(changes, 2);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git"],
      );

      cache.dispose();
      assert.equal(fakeClock.handles[0].cleared, true);
    });
  }
});

test("footer caches look up a branch named detached and skip Git's detached HEAD marker", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async (t) => {
      const { calls, runner } = createScriptedRunner([
        {
          command: "git",
          result: { stdout: createStatusOutput({ branch: "detached" }), stderr: "", exitCode: 0 },
        },
        { command: "gh", result: { stdout: '{"number":17}', stderr: "", exitCode: 0 } },
        {
          command: "git",
          result: { stdout: createStatusOutput({ branch: "(detached)" }), stderr: "", exitCode: 0 },
        },
      ]);
      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        clock: createFakeClock().clock,
        runner,
      });
      t.after(() => cache.dispose());

      await cache.refresh();
      assert.equal(cache.getStatusSnapshot().branch, "detached");
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 17 });
      await cache.refresh();
      assert.equal(cache.getStatusSnapshot().branch, "detached");
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git"],
      );
    });
  }
});

test("footer status caches dedupe in-flight refreshes and abort runners on dispose", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      const calls = [];
      let changes = 0;
      let resolveGit;
      const runner = (command, args, options) => {
        calls.push({ command, args: [...args], signal: options.signal });
        if (command === "git") {
          return new Promise((resolve) => {
            resolveGit = resolve;
            options.signal.addEventListener(
              "abort",
              () => resolve({ stdout: "", stderr: "aborted", exitCode: null }),
              { once: true },
            );
          });
        }
        return Promise.resolve({ stdout: '{"number":1}', stderr: "", exitCode: 0 });
      };

      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        runner,
        clock: fakeClock.clock,
        onChange: () => {
          changes += 1;
        },
      });

      const firstRefresh = cache.refresh();
      const secondRefresh = cache.refresh();
      assert.equal(firstRefresh, secondRefresh);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].command, "git");

      cache.dispose();
      assert.equal(fakeClock.handles[0].cleared, true);
      assert.equal(calls[0].signal.aborted, true);

      resolveGit?.({ stdout: "", stderr: "aborted", exitCode: null });
      await firstRefresh;
      await cache.refresh();
      assert.equal(calls.length, 1);
      assert.equal(changes, 0);
    });
  }
});

test("footer status caches preserve last good snapshots on transient runner failures", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      let changes = 0;
      const transientError = new Error("temporary failure");
      const { calls, runner, queue } = createScriptedRunner([
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/transient-cache", ahead: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":7,"state":"OPEN"}',
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "git",
          result: {
            stdout: createStatusOutput({
              branch: "feature/transient-cache",
              ahead: 2,
              trackedLines: ["1 .M N... 100644 100644 100644 1234567890abcdef src/dirty.ts"],
            }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: () => {
            throw transientError;
          },
        },
        {
          command: "git",
          result: () => {
            throw transientError;
          },
        },
      ]);

      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        runner,
        clock: fakeClock.clock,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/transient-cache",
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 1,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 7 });
      assert.equal(changes, 1);

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/transient-cache",
        staged: 0,
        unstaged: 1,
        untracked: 0,
        conflict: 0,
        ahead: 2,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 7 });
      assert.equal(changes, 2);

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/transient-cache",
        staged: 0,
        unstaged: 1,
        untracked: 0,
        conflict: 0,
        ahead: 2,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 7 });
      assert.equal(changes, 2);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git", "gh", "git"],
      );
      assert.equal(queue.length, 0);

      cache.dispose();
    });
  }
});

test("footer status caches clear stale PR snapshots when gh no longer returns a PR", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      let changes = 0;
      const { calls, runner, queue } = createScriptedRunner([
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/pr-cache", ahead: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":7,"state":"OPEN"}',
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/pr-cache", ahead: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: "",
            stderr: "no pull requests found",
            exitCode: 1,
          },
        },
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/pr-cache", ahead: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":"9"}',
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/pr-cache", ahead: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: () => {
            throw createCommandUnavailableError("gh");
          },
        },
      ]);

      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        runner,
        clock: fakeClock.clock,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 7 });
      assert.equal(changes, 1);

      await cache.refresh();
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(changes, 2);

      await cache.refresh();
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: "9" });
      assert.equal(changes, 3);

      await cache.refresh();
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(changes, 4);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git", "gh", "git", "gh", "git", "gh"],
      );
      assert.equal(queue.length, 0);

      cache.dispose();
    });
  }
});

test("footer status caches clear stale snapshots when git becomes unavailable", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      let changes = 0;
      const { calls, runner, queue } = createScriptedRunner([
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/missing-git", ahead: 1, untracked: 1 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":11}',
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "git",
          result: () => {
            throw createCommandUnavailableError("git");
          },
        },
      ]);

      const cache = new testing.GitFooterCache({
        cwd: () => "/tmp/footer-status",
        runner,
        clock: fakeClock.clock,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/missing-git",
        staged: 0,
        unstaged: 0,
        untracked: 1,
        conflict: 0,
        ahead: 1,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 11 });
      assert.equal(changes, 1);

      await cache.refresh();
      assert.equal(cache.getStatusSnapshot(), undefined);
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(changes, 2);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git"],
      );
      assert.equal(queue.length, 0);

      cache.dispose();
    });
  }
});

test("footer caches clear cached status and skip timed git and gh when project git cannot run", async (t) => {
  for (const { name, testing } of suites) {
    await t.test(name, async () => {
      const fakeClock = createFakeClock();
      let canRun = true;
      let changes = 0;
      const { calls, runner } = createScriptedRunner([
        {
          command: "git",
          result: {
            stdout: createStatusOutput({ branch: "feature/footer", ahead: 2 }),
            stderr: "",
            exitCode: 0,
          },
        },
        {
          command: "gh",
          result: {
            stdout: '{"number":19}',
            stderr: "",
            exitCode: 0,
          },
        },
      ]);

      const cache = new testing.GitFooterCache({
        cwd: () => `/tmp/${name}`,
        canRun: () => canRun,
        runner,
        clock: fakeClock.clock,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/footer",
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 2,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 19 });
      assert.equal(changes, 1);
      assert.equal(calls.length, 2);

      canRun = false;
      await cache.refresh();

      assert.equal(cache.getStatusSnapshot(), undefined);
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(calls.length, 2);
      assert.equal(changes, 2);

      fakeClock.handles[0].callback();
      await cache.refresh();
      assert.equal(calls.length, 2);
      assert.equal(changes, 2);

      cache.dispose();
    });
  }
});

test("footer caches discard pending commands when project trust is revoked", async (t) => {
  for (const { name, testing } of suites) {
    for (const suspended of ["git", "gh"]) {
      for (const restore of [false, true]) {
        const when = restore ? "after trust returns" : "while untrusted";
        await t.test(`${name} discards ${suspended} results ${when}`, async (t) => {
          const fakeClock = createFakeClock();
          const entered = Promise.withResolvers();
          const release = Promise.withResolvers();
          const calls = [];
          let trusted = true;
          let branch = "old";
          const cache = new testing.GitFooterCache({
            cwd: () => "/tmp/footer-status",
            clock: fakeClock.clock,
            canRun: () => trusted,
            runner: async (command, _args, { signal }) => {
              const stdout =
                command === "git"
                  ? createStatusOutput({ branch })
                  : JSON.stringify({ number: branch === "old" ? 1 : 2 });
              calls.push(command);
              if (branch === "old" && command === suspended) {
                entered.resolve(signal);
                await release.promise; // Simulate a runner returning success despite cancellation.
              }
              return { stdout, stderr: "", exitCode: 0 };
            },
          });
          t.after(() => cache.dispose());

          const pending = cache.refresh();
          const signal = await entered.promise;
          trusted = false;
          if (restore) {
            fakeClock.handles[0].callback();
            assert.equal(signal.aborted, true);
            assert.equal(cache.getStatusSnapshot(), undefined);
            branch = "new";
            trusted = true;
            const renewed = cache.refresh();
            assert.notEqual(renewed, pending);
            await renewed;
          }
          release.resolve();
          await pending;

          const expected = suspended === "git" ? ["git"] : ["git", "gh"];
          if (restore) expected.push("git", "gh");
          assert.deepEqual(calls, expected);
          assert.equal(cache.getStatusSnapshot()?.branch, restore ? "new" : undefined);
          assert.equal(cache.getPullRequestSnapshot()?.number, restore ? 2 : undefined);
        });
      }
    }
  }
});

test("minimal-footer cache clears stale snapshots on non-repo git exits", async () => {
  const fakeClock = createFakeClock();
  let changes = 0;
  const { calls, runner, queue } = createScriptedRunner([
    {
      command: "git",
      result: {
        stdout: createStatusOutput({ branch: "feature/non-repo", ahead: 1, untracked: 1 }),
        stderr: "",
        exitCode: 0,
      },
    },
    {
      command: "gh",
      result: {
        stdout: '{"number":23,"state":"OPEN"}',
        stderr: "",
        exitCode: 0,
      },
    },
    {
      command: "git",
      result: {
        stdout: "",
        stderr: "fatal: not a git repository",
        exitCode: 128,
      },
    },
  ]);

  const cache = new minimalFooterTesting.GitFooterCache({
    cwd: () => "/tmp/minimal-footer",
    runner,
    clock: fakeClock.clock,
    onChange: () => {
      changes += 1;
    },
  });

  await cache.refresh();
  assert.deepEqual(cache.getStatusSnapshot(), {
    branch: "feature/non-repo",
    staged: 0,
    unstaged: 0,
    untracked: 1,
    conflict: 0,
    ahead: 1,
    behind: 0,
  });
  assert.deepEqual(cache.getPullRequestSnapshot(), { number: 23 });
  assert.equal(changes, 1);

  await cache.refresh();
  assert.equal(cache.getStatusSnapshot(), undefined);
  assert.equal(cache.getPullRequestSnapshot(), undefined);
  assert.equal(changes, 2);
  assert.deepEqual(
    calls.map(({ command }) => command),
    ["git", "gh", "git"],
  );
  assert.equal(queue.length, 0);

  cache.dispose();
});

test(
  "minimal-footer cache clears stale PR state when branch changes and gh times out",
  { concurrency: false },
  async () => {
    const fakeClock = createFakeClock();
    const fakeTimeouts = installFakeTimeouts();
    let cache;
    let changes = 0;
    let pendingGhSignal;
    let notifyGhStarted;
    const ghStarted = new Promise((resolve) => {
      notifyGhStarted = resolve;
    });
    const { calls, runner, queue } = createScriptedRunner([
      {
        command: "git",
        result: {
          stdout: createStatusOutput({ branch: "feature/branch-one", ahead: 1 }),
          stderr: "",
          exitCode: 0,
        },
      },
      {
        command: "gh",
        result: {
          stdout: '{"number":31,"state":"OPEN"}',
          stderr: "",
          exitCode: 0,
        },
      },
      {
        command: "git",
        result: {
          stdout: createStatusOutput({ branch: "feature/branch-two", ahead: 1 }),
          stderr: "",
          exitCode: 0,
        },
      },
      {
        command: "gh",
        result: ({ options }) => {
          pendingGhSignal = options.signal;
          notifyGhStarted();
          return new Promise((resolve) => {
            options.signal.addEventListener(
              "abort",
              () => resolve({ stdout: "", stderr: "timed out", exitCode: null }),
              { once: true },
            );
          });
        },
      },
    ]);

    try {
      cache = new minimalFooterTesting.GitFooterCache({
        cwd: () => "/tmp/minimal-footer",
        runner,
        clock: fakeClock.clock,
        ghTimeoutMs: 17,
        onChange: () => {
          changes += 1;
        },
      });

      await cache.refresh();
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/branch-one",
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 1,
        behind: 0,
      });
      assert.deepEqual(cache.getPullRequestSnapshot(), { number: 31 });
      assert.equal(changes, 1);

      const refreshPromise = cache.refresh();
      await ghStarted;
      assert.ok(pendingGhSignal, "Expected gh runner to receive an abort signal");
      assert.equal(pendingGhSignal.aborted, false);
      assert.equal(fakeTimeouts.handles.at(-1)?.ms, 17);

      fakeTimeouts.firePending();
      await refreshPromise;

      assert.equal(pendingGhSignal.aborted, true);
      assert.deepEqual(cache.getStatusSnapshot(), {
        branch: "feature/branch-two",
        staged: 0,
        unstaged: 0,
        untracked: 0,
        conflict: 0,
        ahead: 1,
        behind: 0,
      });
      assert.equal(cache.getPullRequestSnapshot(), undefined);
      assert.equal(changes, 2);
      assert.deepEqual(
        calls.map(({ command }) => command),
        ["git", "gh", "git", "gh"],
      );
      assert.equal(queue.length, 0);
    } finally {
      cache?.dispose();
      fakeTimeouts.restore();
    }
  },
);

test("minimal-footer cache swallows render callback errors", async () => {
  const fakeClock = createFakeClock();
  let callbackCalls = 0;
  const { calls, runner, queue } = createScriptedRunner([
    {
      command: "git",
      result: {
        stdout: createStatusOutput({ branch: "feature/render-one", ahead: 1 }),
        stderr: "",
        exitCode: 0,
      },
    },
    {
      command: "gh",
      result: {
        stdout: '{"number":41}',
        stderr: "",
        exitCode: 0,
      },
    },
    {
      command: "git",
      result: {
        stdout: createStatusOutput({ branch: "feature/render-two", ahead: 2, untracked: 1 }),
        stderr: "",
        exitCode: 0,
      },
    },
    {
      command: "gh",
      result: {
        stdout: '{"number":42}',
        stderr: "",
        exitCode: 0,
      },
    },
  ]);

  const cache = new minimalFooterTesting.GitFooterCache({
    cwd: () => "/tmp/minimal-footer",
    runner,
    clock: fakeClock.clock,
    onChange: () => {
      callbackCalls += 1;
      throw new Error("render failed");
    },
  });

  await cache.refresh();
  await cache.refresh();

  assert.equal(callbackCalls, 2);
  assert.deepEqual(cache.getStatusSnapshot(), {
    branch: "feature/render-two",
    staged: 0,
    unstaged: 0,
    untracked: 1,
    conflict: 0,
    ahead: 2,
    behind: 0,
  });
  assert.deepEqual(cache.getPullRequestSnapshot(), { number: 42 });
  assert.deepEqual(
    calls.map(({ command }) => command),
    ["git", "gh", "git", "gh"],
  );
  assert.equal(queue.length, 0);

  cache.dispose();
});

function createExtensionUi() {
  const statuses = [];
  return {
    statuses,
    ui: {
      setStatus(key, value) {
        statuses.push({ key, value });
      },
      theme: {
        fg(_color, text) {
          return text;
        },
      },
    },
  };
}

function installSpawnSpy(t, gitChunks = ["# branch.head main\n# branch.ab +1 -0\n"]) {
  const childProcess = require("node:child_process");
  const originalSpawn = childProcess.spawn;
  const calls = [];

  childProcess.spawn = (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], cwd: options.cwd });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    let settled = false;
    child.kill = () => {
      if (settled) return;
      settled = true;
      child.emit("close", null);
    };
    setImmediate(() => {
      if (settled) return;
      settled = true;
      if (command === "git") {
        for (const chunk of gitChunks) child.stdout.write(chunk);
      } else if (command === "gh") {
        child.stdout.write('{"number":4,"state":"OPEN"}');
      }
      child.stdout.end();
      child.stderr.end();
      child.emit("close", 0);
    });
    return child;
  };
  syncBuiltinESMExports();

  t.after(() => {
    childProcess.spawn = originalSpawn;
    syncBuiltinESMExports();
  });

  return calls;
}

test("footer command output preserves UTF-8 branch names across split buffers", async (t) => {
  const branch = "feature/雪";
  const output = Buffer.from(createStatusOutput({ branch }));
  const split = output.indexOf("雪") + 1;
  installSpawnSpy(t, [output.subarray(0, split), output.subarray(split)]);
  for (const { name, testing } of suites) {
    const cache = new testing.GitFooterCache({
      cwd: () => "/tmp/footer-status",
      clock: createFakeClock().clock,
    });
    t.after(() => cache.dispose());
    await cache.refresh();
    assert.equal(cache.getStatusSnapshot().branch, branch, name);
    assert.deepEqual(cache.getPullRequestSnapshot(), { number: 4 });
  }
});

function installIntervalSpy(t) {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const timers = [];

  globalThis.setInterval = (callback, ms, ...args) => {
    const handle = originalSetInterval(callback, ms, ...args);
    timers.push({ callback, ms, handle, cleared: false });
    return handle;
  };
  globalThis.clearInterval = (handle) => {
    const timer = timers.find((entry) => entry.handle === handle);
    if (timer) timer.cleared = true;
    return originalClearInterval(handle);
  };

  t.after(() => {
    for (const timer of timers) {
      if (!timer.cleared) originalClearInterval(timer.handle);
    }
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  });

  return timers;
}

async function settleExtensionWork() {
  for (let step = 0; step < 6; step += 1) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
}

for (const [name, extension] of [
  ["git-footer", gitFooterModule.default],
  ["minimal-footer", minimalFooterModule.default],
]) {
  test(`${name} skips background work when its UI is unavailable`, async (t) => {
    const handlers = new Map();
    extension({ on: (event, handler) => handlers.set(event, handler) });
    const calls = installSpawnSpy(t);
    const timers = installIntervalSpy(t);
    const sessionManager = {};
    const modes = name === "git-footer" ? ["print", "json"] : ["print", "json", "rpc"];
    for (const mode of modes) {
      const ctx = {
        cwd: "/tmp/headless-footer",
        mode,
        hasUI: mode === "rpc",
        isProjectTrusted: () => true,
        sessionManager,
        ui: {
          setFooter: () => assert.fail("unexpected footer"),
          setStatus: () => assert.fail("unexpected status"),
        },
      };
      for (const event of [
        "session_start",
        "model_select",
        "turn_start",
        "turn_end",
        "session_shutdown",
      ]) {
        await handlers.get(event)?.({}, ctx);
      }
    }
    await settleExtensionWork();
    assert.deepEqual(calls, []);
    assert.deepEqual(timers, []);
  });
}

test("minimal-footer stays stopped after disposal without detaching a replacement", async (t) => {
  const handlers = new Map();
  minimalFooterModule.default({ on: (event, handler) => handlers.set(event, handler) });
  const calls = installSpawnSpy(t);
  const timers = installIntervalSpy(t);
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = transpileRoot;
  t.after(() => {
    if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = agentDir;
  });
  let footer;
  const ctx = {
    cwd: transpileRoot,
    sessionManager: {},
    mode: "interactive",
    hasUI: true,
    isProjectTrusted: () => true,
    ui: {
      setFooter(factory) {
        footer = factory({ requestRender() {} }, {}, { onBranchChange: () => () => {} });
      },
    },
  };
  await handlers.get("session_start")({}, ctx);
  await settleExtensionWork();
  const timerCount = timers.length;
  assert.ok(timerCount > 0);
  footer.dispose();
  await handlers.get("turn_end")({}, ctx);
  await settleExtensionWork();
  assert.deepEqual(
    calls.map(({ command }) => command),
    ["git", "gh"],
  );
  assert.equal(timers.length, timerCount);
  assert.ok(timers.every((timer) => timer.cleared));

  await handlers.get("session_start")({}, ctx);
  const previous = footer;
  await handlers.get("session_start")({}, ctx);
  previous.dispose();
  await settleExtensionWork();
  calls.length = 0;
  await handlers.get("turn_end")({}, ctx);
  await settleExtensionWork();
  assert.deepEqual(
    calls.map(({ command }) => command),
    ["git", "gh"],
  );
  await handlers.get("session_shutdown")({}, ctx);
  assert.ok(timers.every((timer) => timer.cleared));
});

test("git-footer keeps RPC status updates and stops polling on a headless restart", async (t) => {
  const handlers = new Map();
  gitFooterModule.default({ on: (event, handler) => handlers.set(event, handler) });
  const calls = installSpawnSpy(t);
  const timers = installIntervalSpy(t);
  const { statuses, ui } = createExtensionUi();
  const ctx = {
    cwd: "/tmp/git-footer-rpc",
    ui,
    mode: "rpc",
    hasUI: true,
    isProjectTrusted: () => true,
  };
  await handlers.get("session_start")({}, ctx);
  await settleExtensionWork();
  assert.equal(statuses.at(-1)?.value, "↑1 • PR #4");
  const headless = { ...ctx, mode: "json", hasUI: false };
  await handlers.get("session_start")({}, headless);
  await handlers.get("turn_end")({}, headless);
  await settleExtensionWork();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].cleared, true);
  assert.deepEqual(
    calls.map(({ command }) => command),
    ["git", "gh"],
  );
});

test(
  "git-footer does not poll git or gh until the project is trusted",
  { concurrency: false },
  async (t) => {
    const handlers = new Map();
    gitFooterModule.default({
      on(eventName, handler) {
        handlers.set(eventName, handler);
      },
    });

    const calls = installSpawnSpy(t);
    const timers = installIntervalSpy(t);
    const { statuses, ui } = createExtensionUi();
    const ctx = {
      cwd: "/tmp/git-footer-trust",
      ui,
    };

    await handlers.get("session_start")({}, ctx);
    await handlers.get("turn_end")({}, ctx);
    await settleExtensionWork();
    assert.equal(calls.length, 0);
    assert.equal(timers.length, 0);

    await handlers.get("session_shutdown")({}, ctx);

    ctx.isProjectTrusted = () => false;
    await handlers.get("session_start")({}, ctx);
    await handlers.get("turn_end")({}, ctx);
    await settleExtensionWork();
    assert.equal(calls.length, 0);
    assert.equal(timers.length, 0);
    assert.equal(statuses.at(-1)?.key, "git-footer");
    assert.equal(statuses.at(-1)?.value, undefined);

    ctx.isProjectTrusted = () => true;
    await handlers.get("turn_end")({}, ctx);
    await settleExtensionWork();

    assert.deepEqual(
      calls.map(({ command, args, cwd }) => ({ command, args, cwd })),
      [
        {
          command: "git",
          args: SAFE_GIT_STATUS_ARGS,
          cwd: "/tmp/git-footer-trust",
        },
        {
          command: "gh",
          args: [...gitFooterTesting.GH_PR_VIEW_ARGS],
          cwd: "/tmp/git-footer-trust",
        },
      ],
    );
    assert.equal(statuses.at(-1)?.value, "↑1 • PR #4");
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 8000);
    assert.equal(timers[0].cleared, false);

    const callsBeforeRevoke = calls.length;
    ctx.isProjectTrusted = () => false;
    await handlers.get("turn_end")({}, ctx);
    await settleExtensionWork();
    timers[0].callback();
    await settleExtensionWork();

    assert.equal(calls.length, callsBeforeRevoke);
    assert.equal(timers[0].cleared, true);
    assert.equal(statuses.at(-1)?.value, undefined);

    await handlers.get("session_shutdown")({}, ctx);
  },
);
