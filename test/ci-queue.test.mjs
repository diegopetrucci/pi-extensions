import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const options = {
  timeout: 20_000,
  skip:
    process.platform !== "darwin" &&
    !(process.platform === "linux" && existsSync("/usr/bin/flock")),
};

// Use the real macOS commands locally. Exercise the same admission and signal
// handling on Ubuntu using its equivalent kernel locks, only in these fixtures.
const worker = `
  import { runValidation } from "${new URL("../scripts/ci-queue.mjs", import.meta.url)}";
  const lock = process.platform === "linux" ? {
    claim: ["/usr/bin/flock", "-n", "-E", "75", "3"],
    wait: (seconds, path) => ["/usr/bin/flock", "-w", String(seconds), "-E", "75", path, "/bin/true"],
  } : undefined;
  process.exitCode = await runValidation(process.env.STEP, {
    lockPath: process.env.LOCK_PATH,
    timeoutSeconds: Number(process.env.WAIT_SECONDS),
    lock,
  });
`;

// Keep the shell alive until the test releases it. A common event log makes
// overlap observable without assuming either a scheduler delay or FIFO order.
const step = `
  echo "start $JOB" >> "$EVENTS"
  echo "ready $$" >&2
  read -r status || exit 99
  echo "end $JOB" >> "$EVENTS"
  exit "$status"
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-ci-queue-"));
  const lockPath = join(root, "ci.lock");
  const events = join(root, "events");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  function launch(
    job,
    { waitSeconds = 12, stdin = "pipe", withParent = false, detached = false } = {},
  ) {
    const cwd = join(root, job);
    mkdirSync(cwd);
    const args = ["--input-type=module", "-e", worker];
    if (withParent) {
      args.unshift(
        "-e",
        'require("node:child_process").spawn(process.execPath, process.argv.slice(1), {stdio: "inherit"})',
        "--",
      );
    }
    const child = spawn(process.execPath, args, {
      cwd,
      detached,
      env: {
        ...process.env,
        JOB: job,
        EVENTS: events,
        LOCK_PATH: lockPath,
        STEP: step,
        WAIT_SECONDS: String(waitSeconds),
      },
      stdio: [stdin, "ignore", "pipe"],
    });
    const exited = once(child, "exit");
    const lines = createInterface({ input: child.stderr })[Symbol.asyncIterator]();
    t.after(() => {
      child.stdin?.destroy();
      if (child.exitCode === null && !child.signalCode) child.kill();
    });

    async function next() {
      const { value } = await lines.next();
      assert.ok(value, `Unexpected exit from ${job}`);
      return value;
    }
    return {
      child,
      exited,
      next,
      release: (code = 0) => child.stdin.end(`${code}\n`),
      async waiting() {
        assert.match(await next(), /Waiting for another/);
      },
      async ready() {
        assert.match(await next(), /Running validation/);
        const line = await next();
        assert.match(line, /^ready \d+$/);
        return Number(line.split(" ")[1]);
      },
    };
  }
  return {
    lockPath,
    launch,
    log: () => readFileSync(events, "utf8").trim().split("\n"),
  };
}

test(
  "contending validations run once each after a failed holder, without overlap",
  options,
  async (t) => {
    const { launch, log } = fixture(t);
    const holder = launch("holder");
    await holder.ready();
    const a = launch("a");
    const b = launch("b");
    await Promise.all([a.waiting(), b.waiting()]);
    assert.deepEqual(log(), ["start holder"]);
    holder.release(37);
    assert.deepEqual(await holder.exited, [37, null]);
    const admissions = [a, b].map(async (job) => {
      await job.ready();
      return job;
    });
    const first = await Promise.race(admissions);
    assert.equal(log().length, 3);
    first.release();
    assert.deepEqual(await first.exited, [0, null]);
    await Promise.all(admissions);
    const last = first === a ? b : a;
    last.release();
    assert.deepEqual(await last.exited, [0, null]);
    const order = first === a ? ["holder", "a", "b"] : ["holder", "b", "a"];
    assert.deepEqual(
      log(),
      order.flatMap((id) => [`start ${id}`, `end ${id}`]),
    );
  },
);

test("cancelled and timed-out waiters never run or release the active lock", options, async (t) => {
  const { launch, log } = fixture(t);
  const holder = launch("holder");
  await holder.ready();
  const cancelled = launch("cancelled");
  await cancelled.waiting();
  cancelled.child.kill("SIGINT");
  assert.deepEqual(await cancelled.exited, [130, null]);
  const timedOut = launch("timeout", { waitSeconds: 1 });
  await timedOut.waiting();
  assert.deepEqual(await timedOut.exited, [75, null]);
  holder.release();
  assert.deepEqual(await holder.exited, [0, null]);
  assert.deepEqual(log(), ["start holder", "end holder"]);
});

test("a queued worker abandons its request if its caller is killed", options, async (t) => {
  const { launch, log } = fixture(t);
  const holder = launch("holder");
  await holder.ready();
  const abandoned = launch("abandoned", { withParent: true });
  await abandoned.waiting();
  abandoned.child.kill("SIGKILL");
  assert.deepEqual(await abandoned.exited, [null, "SIGKILL"]);
  holder.release();
  assert.deepEqual(await holder.exited, [0, null]);
  assert.match(await abandoned.next(), /Caller exited/);
  assert.deepEqual(log(), ["start holder", "end holder"]);
});

test(
  "terminating a running validation stops its shell and admits the next waiter",
  options,
  async (t) => {
    const { launch, log } = fixture(t);
    const holder = launch("holder");
    const pid = await holder.ready();
    const next = launch("next");
    await next.waiting();
    holder.child.kill("SIGTERM");
    assert.deepEqual(await holder.exited, [143, null]);
    await next.ready();
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    next.release();
    assert.deepEqual(await next.exited, [0, null]);
    assert.deepEqual(log(), ["start holder", "start next", "end next"]);
  },
);

test(
  "a surviving validation shell retains admission after its wrapper is killed",
  options,
  async (t) => {
    const { launch, log, lockPath } = fixture(t);
    // Node closes child.stdin when the wrapper exits. Give its surviving
    // shell an independent input that stays open until we release it.
    const gate = `${lockPath}.fifo`;
    execFileSync("mkfifo", [gate]);
    const stdin = openSync(gate, "r+");
    t.after(() => {
      writeSync(stdin, "99\n");
      closeSync(stdin);
    });
    const holder = launch("holder", { stdin });
    await holder.ready();
    holder.child.kill("SIGKILL");
    assert.deepEqual(await holder.exited, [null, "SIGKILL"]);
    const next = launch("next");
    await next.waiting();
    writeSync(stdin, "0\n");
    await next.ready();
    next.release();
    assert.deepEqual(await next.exited, [0, null]);
    assert.deepEqual(log(), ["start holder", "end holder", "start next", "end next"]);
  },
);

test(
  "killing the caller's process group stops validation and admits the next waiter",
  options,
  async (t) => {
    const { launch, log, lockPath } = fixture(t);
    // A normal pipe would close with the wrapper and let an orphaned shell exit
    // on its own, hiding the bug.
    const gate = `${lockPath}.fifo`;
    execFileSync("mkfifo", [gate]);
    const stdin = openSync(gate, "r+");
    t.after(() => {
      writeSync(stdin, "99\n");
      closeSync(stdin);
    });
    // Lead a separate group so the group kill cannot reach the test runner.
    const holder = launch("holder", { stdin, detached: true });
    const pid = await holder.ready();
    const next = launch("next");
    await next.waiting();
    process.kill(-holder.child.pid, "SIGKILL");
    assert.deepEqual(await holder.exited, [null, "SIGKILL"]);
    // The orphaned shell may remain a zombie briefly until it is reaped.
    const deadline = performance.now() + 2000;
    const alive = () => {
      try {
        return process.kill(pid, 0);
      } catch (error) {
        if (error.code === "ESRCH") return false;
        throw error;
      }
    };
    while (alive() && performance.now() < deadline) await delay(20);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    await next.ready();
    next.release();
    assert.deepEqual(await next.exited, [0, null]);
    assert.deepEqual(log(), ["start holder", "start next", "end next"]);
  },
);

test("a symlink cannot redirect the queue to another file", options, async (t) => {
  const { lockPath, launch } = fixture(t);
  const target = `${lockPath}.other`;
  writeFileSync(target, "untouched");
  symlinkSync(target, lockPath);
  const job = launch("unsafe");
  assert.deepEqual(await job.exited, [1, null]);
  assert.equal(readFileSync(target, "utf8"), "untouched");
});
