import { spawn } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { constants as osConstants } from "node:os";

const busy = 75;
const macLock = {
  claim: ["/usr/bin/lockf", "-st", "0", "3"],
  wait: (seconds, path) => ["/usr/bin/lockf", "-kt", String(seconds), path, "/usr/bin/true"],
};

async function acquire(run, path, timeoutSeconds, lock) {
  let status = await run(lock.claim);
  if (status !== busy) return status;

  console.error(`[ci] Waiting for another pi-extensions suite (up to ${timeoutSeconds}s).`);
  const deadline = performance.now() + timeoutSeconds * 1000;
  // Blocking on a descriptor with macOS lockf spins. Sleep on the pathname
  // instead, then atomically claim descriptor 3. Another waiter can win.
  while (status === busy) {
    const seconds = Math.ceil((deadline - performance.now()) / 1000);
    if (seconds <= 0) break;
    status = await run(lock.wait(seconds, path));
    if (status !== 0) break;
    status = await run(lock.claim);
  }
  return status;
}

export async function runValidation(
  command,
  { lockPath, timeoutSeconds = 600, lock = macLock } = {},
) {
  const caller = process.ppid;
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  let fd;
  let active;
  let cancelled;

  function cancel(signal) {
    if (cancelled) return;
    cancelled = 128 + osConstants.signals[signal];
    if (!active?.child.pid) return;
    try {
      if (active.group) process.kill(-active.child.pid, signal);
      else active.child.kill(signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }

  function run([file, ...args], shell = false) {
    if (cancelled) return cancelled;
    return new Promise((resolve, reject) => {
      // Forward cancellation to the full validation group, including npm's workers.
      const group = shell && process.platform !== "win32";
      const child = spawn(file, args, {
        shell,
        detached: group,
        stdio: fd === undefined ? "inherit" : ["inherit", "inherit", "inherit", fd],
      });
      active = { child, group };
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        active = undefined;
        resolve(cancelled ?? code ?? 128 + osConstants.signals[signal]);
      });
    });
  }

  for (const signal of signals) process.on(signal, cancel);
  try {
    if (lockPath) {
      fd = openSync(
        lockPath,
        constants.O_RDONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        0o600,
      );
      const info = fstatSync(fd);
      if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1)
        throw new Error("Unsafe CI lock file");

      const status = await acquire(run, lockPath, timeoutSeconds, lock);
      if (cancelled) return cancelled;
      if (status !== 0) {
        console.error("[ci] Could not acquire the CI lock. Validation did not run.");
        return status;
      }
      const current = lstatSync(lockPath);
      if (current.dev !== info.dev || current.ino !== info.ino)
        throw new Error("CI lock file changed while waiting");

      // An npm parent killed with SIGKILL cannot forward cancellation to its waiter.
      if (caller === 1 || process.ppid !== caller) {
        console.error("[ci] Caller exited before validation could start.");
        return 1;
      }
      console.error("[ci] Running validation.");
    }
    return await run([command], true);
  } finally {
    for (const signal of signals) process.off(signal, cancel);
    // The validation shell inherits descriptor 3, so even if the wrapper dies
    // the kernel holds the lock until the last close. Never unlink the file.
    if (fd !== undefined) closeSync(fd);
  }
}
