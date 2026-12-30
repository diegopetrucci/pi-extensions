import assert from "node:assert/strict";
import test from "node:test";
import { checkEnvironment } from "../scripts/check-environment.mjs";

const success = { status: 0, stdout: "tool version\n" };
const missing = { error: { code: "ENOENT" }, status: null };
const working = { version: "24.24.0", spawn: () => success, loopback: async () => {} };

test("doctor accepts both supported Node lines and rejects unsupported versions", async () => {
  for (const version of ["v24.24.0", "24.25.0", "26.15.1", "27.0.0"]) {
    assert.deepEqual(await checkEnvironment({ ...working, version }), [], version);
  }
  for (const version of ["24.22.3", "25.0.0", "26.15.0"]) {
    const issues = await checkEnvironment({ ...working, version });
    assert.equal(issues.length, 1);
    assert.ok(issues[0].includes(version));
  }
});

test("doctor accepts fdfind when fd is absent and bounds version probes", async () => {
  const commands = [];
  const issues = await checkEnvironment({
    ...working,
    spawn(command, args, options) {
      commands.push(command);
      assert.deepEqual(args, ["--version"]);
      assert.ok(options.timeout > 0);
      return command === "fd" ? missing : success;
    },
  });
  assert.deepEqual(commands, ["git", "rg", "fd", "fdfind"]);
  assert.deepEqual(issues, []);
});

test("doctor reports sandbox errors even with a successful child exit and output", async () => {
  const issues = await checkEnvironment({
    ...working,
    spawn: (command) => (command === "git" ? { ...success, error: { code: "EPERM" } } : success),
    loopback: async () => {
      throw new Error("listen EACCES");
    },
  });
  assert.equal(issues.length, 2);
  assert.match(issues[0], /git .*EPERM.*piped child/);
  assert.match(issues[1], /loopback.*EACCES.*127\.0\.0\.1/);
});

test("doctor identifies nonzero exits, empty output and missing search binaries", async () => {
  const issues = await checkEnvironment({
    ...working,
    spawn(command) {
      if (command === "git") return { status: 1 };
      if (command === "rg") return { status: 0, stdout: " " };
      return missing;
    },
  });
  assert.equal(issues.length, 3);
  assert.match(issues[0], /git .*exit 1/);
  assert.match(issues[1], /rg .*no output/);
  assert.match(issues[2], /Missing fd.*fdfind/);
});
