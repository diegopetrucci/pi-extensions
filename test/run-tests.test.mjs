import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  listTestFiles,
  localReportArgs,
  runTests,
  testEnvironment,
} from "../scripts/run-tests.mjs";
import { execFileAsync, execFileSync, spawnSync } from "./support/fixture-process.mjs";

const smoke = "test/tarball-runtime-smoke.test.mjs";
const files = ["test/a.test.mjs", smoke, "test/with spaces.test.mjs"];

function start(options = {}) {
  const signals = new EventEmitter();
  const children = [];
  function launch(command, args, { env }) {
    assert.equal(command, process.execPath);
    const child = new EventEmitter();
    child.args = args;
    child.env = env;
    child.kill = (signal) => child.emit("exit", null, signal);
    children.push(child);
    return child;
  }
  const done = runTests({ files, parallelism: 4, signals, launch, reporter: () => [], ...options });
  return { children, done, signals };
}

test("package smoke and the rest of the full suite start together and cover each file once", async () => {
  const { children, done } = start({ files: listTestFiles() });
  assert.equal(children.length, 2);
  assert.equal(children[0].env, children[1].env);
  assert.deepEqual(children[0].args, ["--test", smoke]);
  assert.equal(children[1].args[0], "--test");
  const actual = children.flatMap(({ args }) => args.slice(1));
  const expected = globSync("test/*.test.mjs").map((file) => file.split(path.sep).join("/"));
  assert.deepEqual(actual.sort(), expected.sort());
  for (const child of children) child.emit("exit", 0);
  assert.equal(await done, 0);
});

test("local reports isolate full logs and leave CI and explicit Node options alone", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "reports-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  t.mock.method(console, "log", () => {});
  assert.deepEqual(localReportArgs("tests", { env: { CI: "true" }, directory }), []);
  writeFileSync(path.join(directory, "1000000000000-1-affected.log"), "old");
  writeFileSync(path.join(directory, "keep.log"), "other");
  const reporter = (group) => localReportArgs(group, { env: {}, directory });
  const { children, done } = start({ reporter });
  for (const child of children) child.emit("exit", 0);
  assert.equal(await done, 0);
  const destinations = children.map(({ args }) =>
    args.find((arg) => arg.startsWith("--test-reporter-destination=") && arg.endsWith(".log")),
  );
  assert.match(destinations[0], /-tarball-smoke\.log$/);
  assert.match(destinations[1], /-remaining-tests\.log$/);
  const args = ["--test-reporter=tap"];
  const single = start({ reporter, args });
  assert.deepEqual(single.children[0].args, ["--test", ...args, ...files]);
  single.children[0].emit("exit", 0);
  assert.equal(await single.done, 0);
  assert.deepEqual(
    readdirSync(directory).sort(),
    [...destinations.map((arg) => path.basename(arg)), "keep.log"].sort(),
  );
});

test("compact failures keep stacks and print working reruns for nested tests and crashes", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "test reports-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  t.mock.method(console, "log", () => {});
  const suite = path.join(directory, "one's suite.mjs");
  const crash = path.join(directory, "broken.mjs");
  writeFileSync(
    suite,
    `
    import test from "node:test";
    test("unrelated", () => console.log("full log only"));
    test("parent's [case] ($5) + ?", async t => {
      await t.test("nested", () => { throw new Error("failed on purpose"); });
    });
  `,
  );
  writeFileSync(crash, 'throw new Error("failed during import");');
  // Node normally suppresses recursive --test invocations from test workers.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const options = { env, encoding: "utf8" };
  const args = localReportArgs("affected", { env: {}, directory });
  const result = spawnSync(process.execPath, ["--test", ...args, suite, crash], options);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Error: failed on purpose\n\s+at .*suite\.mjs:/);
  assert.match(result.stdout, /Error: failed during import/);
  assert.match(result.stdout, /FAIL 2 files .*1 passed, 3 failed/);
  assert.doesNotMatch(result.stdout, /unrelated|full log only/);
  const log = readFileSync(args.at(-1).slice("--test-reporter-destination=".length), "utf8");
  assert.match(log, /full log only/);
  assert.match(log, /unrelated/);
  assert.match(log, /failed on purpose/);
  const commands = [...result.stdout.matchAll(/^Rerun: (.+)$/gm)].map((match) => match[1]);
  assert.equal(commands.length, 2);
  for (const command of commands) {
    const rerun = spawnSync("sh", ["-c", command], options);
    assert.equal(rerun.status, 1, rerun.stderr);
    assert.match(
      rerun.stdout,
      command.includes("--test-name-pattern") ? /failed on purpose/ : /failed during import/,
    );
    assert.doesNotMatch(rerun.stdout, /full log only/);
  }
});

test("stalled sync and async fixture commands fail at their own deadlines", async () => {
  const args = ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 5000)"];
  const options = { timeout: 50 };
  for (const run of [execFileSync, spawnSync]) {
    assert.throws(() => run(process.execPath, args, options), { code: "ETIMEDOUT" });
  }
  await assert.rejects(execFileAsync(process.execPath, args, options), {
    code: "ETIMEDOUT",
    message: /timed out after 50ms/,
  });
});

test("local test workers use a checkout cache without changing the parent environment", () => {
  const env = { PATH: "tools" };
  assert.deepEqual(testEnvironment(["--test-concurrency=2"], env, { limit: Infinity }), {
    PATH: "tools",
    NODE_COMPILE_CACHE: path.resolve("node_modules/.cache/node"),
  });
  assert.deepEqual(env, { PATH: "tools" });
});

test("only the current runtime's automatic cache resets above the entry limit", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "test-cache-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const current = path.join(directory, `${process.version}-${process.arch}-test`);
  const other = path.join(directory, "v1.0.0-other");
  for (const dir of [current, other]) {
    mkdirSync(dir);
    writeFileSync(path.join(dir, "0123abcd"), "compiled");
    writeFileSync(path.join(dir, "keep"), "unrelated");
  }
  const options = { directory, limit: 1 };
  testEnvironment([], {}, options);
  assert.deepEqual(readdirSync(current).sort(), ["0123abcd", "keep"]);

  writeFileSync(path.join(current, "89abcdef"), "more");
  testEnvironment([], { NODE_COMPILE_CACHE: directory }, options);
  assert.equal(readdirSync(current).length, 3);
  testEnvironment([], {}, options);
  assert.deepEqual(readdirSync(current), ["keep"]);
  assert.deepEqual(readdirSync(other).sort(), ["0123abcd", "keep"]);
});

test("CI and explicit compile cache settings keep their own environment", () => {
  for (const env of [
    { CI: "true" },
    { NODE_DISABLE_COMPILE_CACHE: "1" },
    { NODE_COMPILE_CACHE: "/custom" },
  ]) {
    assert.deepEqual(testEnvironment([], { ...env }), env);
  }
});

test("V8 and test runner coverage disable even an explicitly configured cache", async () => {
  const env = { NODE_COMPILE_CACHE: "/custom", NODE_V8_COVERAGE: "coverage" };
  assert.deepEqual(testEnvironment([], env), { ...env, NODE_DISABLE_COMPILE_CACHE: "1" });
  assert.equal(
    testEnvironment(["--experimental-test-coverage"], {}).NODE_DISABLE_COMPILE_CACHE,
    "1",
  );

  const { children, done } = start({ args: ["--experimental-test-coverage"] });
  assert.equal(children.length, 1);
  assert.equal(children[0].env.NODE_DISABLE_COMPILE_CACHE, "1");
  children[0].emit("exit", 0);
  assert.equal(await done, 0);
});

test("a missing tarball test cannot silently reduce coverage", async () => {
  await assert.rejects(runTests({ files: ["test/a.test.mjs"] }), /Missing smoke test/);
});

test("single CPU and custom Node options keep one test runner", async () => {
  for (const options of [{ parallelism: 1 }, { args: ["--test-shard=1/2"] }]) {
    const { children, done } = start(options);
    assert.deepEqual(
      children.map((child) => child.args),
      [["--test", ...(options.args ?? []), ...files]],
    );
    children[0].emit("exit", 0);
    assert.equal(await done, 0);
  }
});

test("a failure in either group waits for the other group and fails the whole run", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  for (const first of [0, 1]) {
    const { children, done } = start();
    children[first].emit("exit", 2);
    let finished = false;
    done.then(() => {
      finished = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(finished, false);
    children[1 - first].emit("exit", 0);
    assert.equal(await done, 2);
    assert.match(
      errors.mock.calls.at(-1).arguments[0],
      first ? /remaining tests/ : /tarball smoke/,
    );
  }
});

test("a runner that cannot start fails validation", async (t) => {
  t.mock.method(console, "error", () => {});
  const { children, done } = start();
  children[0].emit("error", new Error("spawn failed"));
  children[1].emit("exit", 0);
  assert.equal(await done, 1);
});

test("cancellation reaches both active runners and removes signal listeners", async () => {
  const { children, signals, done } = start();
  const exits = children.map(
    (child) => new Promise((resolve) => child.once("exit", (_, signal) => resolve(signal))),
  );
  signals.emit("SIGINT", "SIGINT");
  assert.deepEqual(await Promise.all(exits), ["SIGINT", "SIGINT"]);
  assert.equal(await done, 130);
  assert.deepEqual(signals.eventNames(), []);
});
