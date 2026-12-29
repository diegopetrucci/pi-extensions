import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, constants } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const smoke = "test/tarball-runtime-smoke.test.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(root, "node_modules", ".cache", "node");

export function listTestFiles() {
  return readdirSync(new URL("../test/", import.meta.url))
    .filter((name) => name.endsWith(".test.mjs"))
    .map((name) => "test/" + name);
}

// Let Node write the complete spec output independently of the console reporter.
// Separate files keep concurrent runs and the two full-suite groups independent.
export function localReportArgs(
  group,
  { env = process.env, directory = join(root, "node_modules", ".cache", "test-reports") } = {},
) {
  if (env.CI) return [];
  const now = Date.now();
  const log = join(directory, `${now}-${process.pid}-${group.replaceAll(" ", "-")}.log`);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const file of readdirSync(directory)) {
      const match = /^(\d{13})-\d+-[a-z-]+\.log$/.exec(file);
      if (match && now - Number(match[1]) > 7 * 86_400_000) unlinkSync(join(directory, file));
    }
    writeFileSync(log, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    console.error(`[test] Cannot save the test log (${error.message}). Using Node's reporter.`);
    return [];
  }
  console.log(`[test] Full log for ${group} → ${relative(root, log)}`);
  return [
    "--test-reporter=./scripts/test-reporter.mjs",
    "--test-reporter-destination=stdout",
    "--test-reporter=spec",
    `--test-reporter-destination=${log}`,
  ];
}

// Temporary fixture paths create roughly 2,800 one-use entries per full run.
// Only clear Node's hash-named files in our own cache for this runtime.
function trimTestCache(directory, limit) {
  try {
    if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const dir of readdirSync(directory, { withFileTypes: true })) {
      if (!dir.isDirectory() || !dir.name.startsWith(`${process.version}-${process.arch}-`))
        continue;
      const versionDir = join(directory, dir.name);
      const entries = readdirSync(versionDir, { withFileTypes: true }).filter(
        (entry) => entry.isFile() && /^[a-f0-9]{8}$/.test(entry.name),
      );
      if (entries.length <= limit) continue;
      for (const entry of entries) unlinkSync(join(versionDir, entry.name));
    }
  } catch {
    // Missing, read-only or concurrently cleared caches must never block tests.
  }
}

export function testEnvironment(
  args = [],
  env = process.env,
  { directory = cache, limit = 32_000 } = {},
) {
  // V8 can report less precise coverage for functions loaded from the compile cache.
  const coverage = args.some((arg) =>
    /^--(?:experimental-)?test-coverage\b/.test(arg.replaceAll("_", "-")),
  );
  if (env.NODE_V8_COVERAGE || coverage) return { ...env, NODE_DISABLE_COMPILE_CACHE: "1" };
  if (env.CI || env.NODE_DISABLE_COMPILE_CACHE === "1" || env.NODE_COMPILE_CACHE !== undefined)
    return env;

  trimTestCache(directory, limit);
  return { ...env, NODE_COMPILE_CACHE: directory };
}

// The CLI sorts files and reports in that order. A separate runner starts the
// long package installs immediately without buffering other tests behind them.
export async function runTests({
  files = listTestFiles(),
  args = [],
  parallelism = availableParallelism(),
  launch = spawn,
  signals = process,
  reporter = localReportArgs,
} = {}) {
  const rest = files.filter((file) => file !== smoke);
  if (rest.length === files.length) throw new Error(`Missing smoke test: ${smoke}`);

  // Keep one runner for options that apply to the whole suite, e.g. sharding
  // or a reporter destination. Otherwise Node uses the remaining CPUs by default.
  const groups =
    args.length || parallelism < 2 || !rest.length
      ? [["tests", files]]
      : [
          ["tarball smoke", [smoke]],
          ["remaining tests", rest],
        ];
  const env = testEnvironment(args);
  const active = new Set();
  const watched = ["SIGINT", "SIGTERM", "SIGHUP"];
  let cancelled;
  function cancel(signal) {
    if (cancelled) return;
    cancelled = 128 + constants.signals[signal];
    for (const child of active) child.kill(signal);
  }

  async function run([name, paths]) {
    let child;
    try {
      const options = args.length ? args : reporter(name);
      child = launch(process.execPath, ["--test", ...options, ...paths], {
        cwd: root,
        env,
        stdio: "inherit",
      });
      active.add(child);
      const [code, signal] = await once(child, "exit");
      return { name, status: code ?? 128 + constants.signals[signal] };
    } catch (error) {
      console.error(`[test] ${name}: ${error.message}`);
      return { name, status: 1 };
    } finally {
      active.delete(child);
    }
  }

  for (const signal of watched) signals.on(signal, cancel);
  try {
    const results = await Promise.all(groups.map(run));
    if (cancelled) return cancelled;
    const failed = results.filter(({ status }) => status !== 0);
    if (failed.length)
      console.error(`[test] Failed groups: ${failed.map(({ name }) => name).join(", ")}`);
    return failed[0]?.status ?? 0;
  } finally {
    for (const signal of watched) signals.off(signal, cancel);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const start = performance.now();
  const status = await runTests({ args: process.argv.slice(2) });
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`[test] Overall ${status === 0 ? "PASS" : "FAIL"} in ${seconds}s.`);
  process.exitCode = status;
}
