import assert from "node:assert/strict";
import { once } from "node:events";
import { channel } from "node:diagnostics_channel";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pi-quiet-glimpse-"));

after(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

async function compileQuietGlimpse(sourceRelativePath, name, fakeHostPath) {
  const packageRoot = path.join(tempRoot, name);
  const modulePath = path.join(packageRoot, "quiet-glimpse.js");
  const sourcePath = path.join(repoRoot, sourceRelativePath);
  const source = await readFile(sourcePath, "utf8");
  const result = ts.transpileModule(source, {
    fileName: sourcePath,
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  assert.deepEqual(result.diagnostics ?? [], []);
  await mkdir(path.join(packageRoot, "node_modules", "glimpseui"), { recursive: true });
  await writeFile(path.join(packageRoot, "package.json"), '{"type":"module"}\n');
  await writeFile(modulePath, result.outputText);
  await writeFile(
    path.join(packageRoot, "node_modules", "glimpseui", "package.json"),
    '{"name":"glimpseui","type":"module","exports":"./index.js"}\n',
  );
  await writeFile(
    path.join(packageRoot, "node_modules", "glimpseui", "index.js"),
    `export function getNativeHostInfo() {
      const override = process.env.PI_QUIET_GLIMPSE_TEST_HOST;
      return override ? { path: override } : { path: process.execPath, extraArgs: [${JSON.stringify(fakeHostPath)}] };
    }\n`,
  );
  return import(pathToFileURL(modulePath).href);
}

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for fake Glimpse state.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function openWithChild(openQuietGlimpse, html = "fixture") {
  const processes = channel("child_process");
  let child;
  const capture = ({ process }) => {
    child = process;
  };
  processes.subscribe(capture);
  try {
    const window = await openQuietGlimpse(html);
    return { window, child };
  } finally {
    processes.unsubscribe(capture);
  }
}

for (const [name, source] of [
  ["annotate-git-diff", "extensions/annotate-git-diff/quiet-glimpse.ts"],
  ["annotate-last-message", "extensions/annotate-last-message/quiet-glimpse.ts"],
]) {
  test(`${name} decodes a multibyte diagnostic across pipe reads`, async () => {
    const host = path.join(tempRoot, `${name}-utf8.mjs`);
    await writeFile(
      host,
      `
      const diagnostic = Buffer.from("café");
      process.stderr.write(diagnostic.subarray(0, -1));
      process.stdin.once("data", () => {
        process.stderr.write(diagnostic.subarray(-1));
        process.stdin.destroy();
        process.exitCode = 1;
      });
    `,
    );
    const { openQuietGlimpse } = await compileQuietGlimpse(source, name + "-utf8", host);
    const { window, child } = await openWithChild(openQuietGlimpse);
    child.stderr.once("data", () => window.send("continue"));
    await waitFor(() => window.closed);
    assert.equal(window.failure?.message, "café");
  });

  test(`${name} drains a final message and diagnostic before reporting abnormal exit`, async () => {
    const host = path.join(tempRoot, `${name}-drain.mjs`);
    await writeFile(
      host,
      `
      console.log(JSON.stringify({ type: "message", data: {type:"submit"} }));
      console.error("native failure");
      process.exitCode = 7;
    `,
    );
    const { openQuietGlimpse } = await compileQuietGlimpse(source, name + "-drain", host);
    const { window, child } = await openWithChild(openQuietGlimpse);
    // Hold both pipes until Node flushes them on process exit.
    child.stdout.pause();
    child.stderr.pause();
    const events = [];
    window.on("message", (data) => events.push(data.type));
    window.on("error", (error) => events.push(error.message));
    window.on("closed", () => events.push("closed"));
    await waitFor(() => events.includes("closed"));
    assert.deepEqual(events, ["submit", "native failure", "closed"]);
  });

  test(
    `${name} ignores non-object protocol lines and keeps native failures non-fatal`,
    { concurrency: false },
    async () => {
      const fakeHostPath = path.join(tempRoot, `${name}-fake-glimpse-host.mjs`);
      const nonExecutableHostPath = path.join(tempRoot, `${name}-non-executable-host`);
      await writeFile(
        fakeHostPath,
        `
        import { createInterface } from 'node:readline';
        const protocolLines = [
          'null',
          'true',
          'false',
          '42',
          JSON.stringify('primitive'),
          JSON.stringify([1, 2]),
          JSON.stringify({ type: 'ready' }),
        ];
        setTimeout(() => process.stdout.write(protocolLines.join('\\n') + '\\n'), 40);
        const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
        lines.on('line', (line) => {
          const message = JSON.parse(line);
          if (message.type === 'html') {
            const html = Buffer.from(message.html, 'base64').toString('utf8');
            process.stdout.write(JSON.stringify({ type: 'message', data: { type: 'fixture-terminal', html } }) + '\\n');
            setTimeout(() => process.stdout.write('malformed protocol output\\n'), 10);
            setTimeout(() => {
              process.stdout.write(JSON.stringify({ type: 'closed' }) + '\\n');
              // Keep reading stdin until the test releases this host.
            }, 30);
          }
        });
      `,
      );
      await writeFile(nonExecutableHostPath, "not executable\n");

      const { openQuietGlimpse } = await compileQuietGlimpse(source, name, fakeHostPath);
      const html = "<html>café • 日本語 • 🚀</html>";
      const { window, child } = await openWithChild(openQuietGlimpse, html);
      const closed = once(child, "close");
      let closeCount = 0;
      window.on("closed", () => closeCount++);
      try {
        let terminalMessage = null;
        let observedErrors = 0;
        const onError = () => {
          observedErrors += 1;
        };

        window.on("error", onError);
        window.on("message", (message) => {
          terminalMessage = message;
          window.removeListener("error", onError);
        });

        await waitFor(() => terminalMessage != null);
        await waitFor(() => window.failure != null && window.closed);

        assert.deepEqual(terminalMessage, { type: "fixture-terminal", html });
        assert.match(window.failure.message, /Malformed glimpse protocol line/);
        assert.equal(
          observedErrors,
          0,
          "the caller listener was removed before the late protocol failure",
        );
        assert.equal(window.closed, true);
        assert.equal(window.exited, false);
        assert.equal(closeCount, 1);
      } finally {
        child.stdin.end();
        await closed;
      }
      assert.equal(closeCount, 1);

      process.env.PI_QUIET_GLIMPSE_TEST_HOST = nonExecutableHostPath;
      let spawnFailureWindow;
      try {
        spawnFailureWindow = await openQuietGlimpse("<html>spawn failure</html>");
      } finally {
        delete process.env.PI_QUIET_GLIMPSE_TEST_HOST;
      }
      await waitFor(() => spawnFailureWindow.failure != null && spawnFailureWindow.closed);
      assert.match(spawnFailureWindow.failure.message, /EACCES|permission denied|spawn/i);
      assert.equal(spawnFailureWindow.closed, true);
    },
  );
}
