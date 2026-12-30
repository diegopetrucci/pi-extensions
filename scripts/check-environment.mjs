import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { satisfies } from "semver";

const { engines } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

async function checkLoopback() {
  const host = "127.0.0.1";
  const server = createServer((socket) => socket.destroy());
  let client;
  try {
    server.listen(0, host);
    await once(server, "listening");
    client = createConnection({ host, port: server.address().port });
    await once(client, "connect", { signal: AbortSignal.timeout(3000) });
  } finally {
    client?.destroy();
    server.close();
  }
}

export async function checkEnvironment({
  version = process.version,
  spawn = spawnSync,
  loopback = checkLoopback,
} = {}) {
  const issues = [];
  if (!satisfies(version, engines.node)) {
    issues.push(
      `Node ${version} does not satisfy ${engines.node}. Run \`nvm install\` in the repo root or switch to a supported Node version.`,
    );
  }

  for (const [command, install] of [
    ["git", "Git"],
    ["rg", "ripgrep"],
    ["fd", "fd or fd-find (fdfind)"],
  ]) {
    const probe = (name) => spawn(name, ["--version"], { encoding: "utf8", timeout: 3000 });
    let result = probe(command);
    if (command === "fd" && result.error?.code === "ENOENT") result = probe("fdfind");

    // A sandbox can return EPERM even when the child exits successfully.
    if (result.error?.code === "ENOENT") {
      issues.push(`Missing ${command}. Install ${install} and check PATH.`);
    } else if (result.error || result.status !== 0 || !result.stdout?.trim()) {
      const reason =
        result.error?.code ??
        result.signal ??
        (result.status ? `exit ${result.status}` : "no output");
      issues.push(
        `${command} --version failed (${reason}). Check the executable and permissions for piped child processes.`,
      );
    }
  }

  try {
    await loopback();
  } catch (error) {
    issues.push(
      `TCP loopback failed (${error.message}). Tests need permission to listen and connect on 127.0.0.1.`,
    );
  }
  return issues;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Node ${process.version} (${process.execPath})`);
  const issues = await checkEnvironment();
  for (const issue of issues) console.error(`[doctor] ${issue}`);
  if (issues.length) process.exitCode = 1;
  else console.log("Git, ripgrep, fd/fdfind, piped subprocesses and TCP loopback are available.");
}
