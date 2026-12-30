/**
 * Tests for the Pi-mirroring path resolution in permission-gate.
 *
 * These tests cover paths that bypass the lexical normalizeToolPath check but
 * are caught by the resolveToCwd helper that mirrors Pi's built-in tool
 * resolution (BUG-004 / ticket pe-t1p6).
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createEditTool, createWriteTool } from "@earendil-works/pi-coding-agent";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function loadExtension(relativePath) {
  const moduleUrl = pathToFileURL(path.join(repoRoot, relativePath)).href;
  const extensionModule = await import(moduleUrl);
  return extensionModule.default;
}

async function loadExtensionModule(relativePath) {
  const moduleUrl = pathToFileURL(path.join(repoRoot, relativePath)).href;
  return import(moduleUrl);
}

function createPi() {
  const handlers = new Map();
  return {
    pi: {
      on(eventName, handler) {
        handlers.set(eventName, handler);
      },
    },
    handlers,
  };
}

// ---------------------------------------------------------------------------
// resolveToCwd helper unit tests
// ---------------------------------------------------------------------------

test("resolveToCwd: resolves absolute path unchanged", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const cwd = "/some/project";
  assert.equal(resolveToCwd("/tmp/foo.txt", cwd), "/tmp/foo.txt");
});

test("resolveToCwd: resolves relative path against cwd", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const cwd = "/some/project";
  assert.equal(resolveToCwd("foo.txt", cwd), "/some/project/foo.txt");
  assert.equal(resolveToCwd("a/b.txt", cwd), "/some/project/a/b.txt");
});

test("resolveToCwd: keeps leading @ (Pi 1.11 as-written)", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const cwd = "/project";
  assert.equal(resolveToCwd("@.env", cwd), "/project/@.env");
});

test("resolveToCwd: expands ~ and ~/", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const home = os.homedir();
  const cwd = "/project";
  assert.equal(resolveToCwd("~", cwd), path.resolve(home));
  assert.equal(resolveToCwd("~/.env", cwd), path.join(home, ".env"));
  assert.equal(resolveToCwd("~/project/.env", cwd), path.join(home, "project/.env"));
});

test("resolveToCwd: resolves file:// URL (plain path)", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const cwd = "/project";
  assert.equal(resolveToCwd("file:///tmp/safe.txt", cwd), "/tmp/safe.txt");
  assert.equal(resolveToCwd("file:///tmp/.env", cwd), "/tmp/.env");
});

test("resolveToCwd: resolves percent-encoded file:// URL", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const cwd = "/project";
  // %2E decodes to "." so %2Eenv decodes to ".env"
  assert.equal(resolveToCwd("file:///tmp/%2Eenv", cwd), "/tmp/.env");
});

test("resolveToCwd: throws for non-local file:// host", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  assert.throws(() => resolveToCwd("file://notlocalhost/.env", "/project"), {
    name: "TypeError",
  });
});

test("resolveToCwd: keeps Unicode spaces as written", async () => {
  const { resolveToCwd } = await loadExtensionModule("extensions/permission-gate/index.ts");
  const pathWithNBSP = "/tmp/my\u00A0file.txt";
  const result = resolveToCwd(pathWithNBSP, "/project");
  assert.equal(result, pathWithNBSP);
});

// ---------------------------------------------------------------------------
// Gate: protected paths reached through file URLs or relative paths
// ---------------------------------------------------------------------------

for (const toolName of ["write", "edit"]) {
  test(`permission-gate: percent-encoded .env file URL ${toolName} is blocked without UI`, async () => {
    const cwd = path.resolve("/project");
    const encodedUrl = `${pathToFileURL(cwd).href}/%2Eenv`;
    const decision = await decide(toolName, encodedUrl, cwd);

    assert.equal(decision?.block, true, `encoded .env URL ${toolName} should be blocked`);
    assert.match(decision.reason, /Protected path blocked/);
  });

  test(`permission-gate: relative ${toolName} to fixture.txt blocked when cwd is inside node_modules`, async () => {
    const cwd = path.resolve("/project", "node_modules", "mylib");
    const decision = await decide(toolName, "fixture.txt", cwd);

    assert.equal(
      decision?.block,
      true,
      `relative ${toolName} inside node_modules cwd should be blocked`,
    );
    assert.match(decision.reason, /Protected path blocked/);
    assert.match(decision.reason, /resolves to/);
    assert.match(decision.reason, /node_modules/);
  });
}

test("permission-gate: relative write to fixture.txt blocked when cwd is inside .git", async () => {
  const cwd = path.resolve("/project", ".git", "hooks");
  const decision = await decide("write", "fixture.txt", cwd);

  assert.equal(decision?.block, true, "relative write inside .git cwd should be blocked");
  assert.match(decision.reason, /Protected path blocked/);
});

// ---------------------------------------------------------------------------
// Gate: tilde path to .env is protected
// ---------------------------------------------------------------------------

test("permission-gate: tilde path to .env file is protected", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  // ~/project/.env resolves to <home>/project/.env — basename is .env → protected
  const decision = await toolCallHandler(
    { toolName: "write", input: { path: "~/project/.env", content: "HACKED=1" } },
    { hasUI: false, cwd: "/some/project" },
  );

  assert.equal(decision?.block, true, "tilde .env path should be protected");
  assert.match(decision.reason, /Protected path blocked/);
});

// ---------------------------------------------------------------------------
// Gate: invalid file URL fails closed
// ---------------------------------------------------------------------------

test("permission-gate: non-local file URL host fails closed (write blocked without UI)", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const decision = await toolCallHandler(
    { toolName: "write", input: { path: "file://notlocalhost/tmp/safe.txt", content: "HACKED=1" } },
    { hasUI: false, cwd: "/project" },
  );

  assert.equal(decision?.block, true, "non-local file URL should fail closed");
  assert.match(decision.reason, /Protected path blocked/);
});

test("permission-gate: non-local file URL host fails closed (edit blocked without UI)", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const decision = await toolCallHandler(
    {
      toolName: "edit",
      input: {
        path: "file://notlocalhost/tmp/safe.txt",
        edits: [{ oldText: "a", newText: "b" }],
      },
    },
    { hasUI: false, cwd: "/project" },
  );

  assert.equal(decision?.block, true, "non-local file URL edit should fail closed");
  assert.match(decision.reason, /Protected path blocked/);
});

// ---------------------------------------------------------------------------
// Gate: controls — safe paths are allowed
// ---------------------------------------------------------------------------

test("permission-gate: ordinary file:// URL to non-protected file is allowed", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pg-pi-resolve-"));
  try {
    const safePath = path.join(tmpDir, "safe.txt");
    const fileUrl = pathToFileURL(safePath).href;

    const decision = await toolCallHandler(
      { toolName: "write", input: { path: fileUrl, content: "hello" } },
      { hasUI: false, cwd: tmpDir },
    );

    assert.equal(decision, undefined, "file:// URL to safe file should be allowed");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("permission-gate: relative write to safe file with normal cwd is allowed", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pg-pi-resolve-"));
  try {
    const decision = await toolCallHandler(
      { toolName: "write", input: { path: "output.txt", content: "hello" } },
      { hasUI: false, cwd: tmpDir },
    );

    assert.equal(decision, undefined, "relative write to safe file should be allowed");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("permission-gate: .env.example is allowed even with Pi-style resolution", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pg-pi-resolve-"));
  try {
    const examplePath = path.join(tmpDir, ".env.example");
    const fileUrl = pathToFileURL(examplePath).href;

    const decision = await toolCallHandler(
      { toolName: "write", input: { path: fileUrl, content: "KEY=" } },
      { hasUI: false, cwd: tmpDir },
    );

    assert.equal(decision, undefined, ".env.example file URL should be allowed");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// SDK integration: gate allows → SDK write tool writes the file
// ---------------------------------------------------------------------------

test("permission-gate SDK integration: allowed write reaches file via SDK tool", async () => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pg-sdk-integration-"));
  try {
    const safePath = path.join(tmpDir, "output.txt");

    const gateDecision = await toolCallHandler(
      { toolName: "write", input: { path: "output.txt", content: "hello from sdk" } },
      { hasUI: false, cwd: tmpDir },
    );

    assert.equal(gateDecision, undefined, "gate should allow the safe write");

    // Gate allowed it — now call the real SDK write tool
    const writeTool = createWriteTool(tmpDir);
    await writeTool.execute(
      "sdk-test",
      { path: "output.txt", content: "hello from sdk" },
      undefined,
      undefined,
      {
        cwd: tmpDir,
      },
    );
    assert.equal(readFileSync(safePath, "utf-8"), "hello from sdk");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// SDK integration: gate allows → SDK edit tool actually edits the file
// ---------------------------------------------------------------------------

test("permission-gate SDK integration: allowed edit reaches file via SDK tool", async (t) => {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const toolCallHandler = handlers.get("tool_call");

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pg-sdk-edit-allowed-"));
  try {
    const safePath = path.join(tmpDir, "notes.txt");
    writeFileSync(safePath, "original content\n");

    // Gate must allow a plain relative edit to a non-protected file
    const gateDecision = await toolCallHandler(
      {
        toolName: "edit",
        input: {
          path: "notes.txt",
          edits: [{ oldText: "original content\n", newText: "updated content\n" }],
        },
      },
      { hasUI: false, cwd: tmpDir },
    );

    assert.equal(gateDecision, undefined, "gate should allow the safe edit");

    // Gate allowed it — now call the real SDK edit tool and verify the change lands
    const editTool = createEditTool(tmpDir);
    await editTool.execute(
      "sdk-test",
      {
        path: "notes.txt",
        edits: [{ oldText: "original content\n", newText: "updated content\n" }],
      },
      undefined,
      undefined,
      { cwd: tmpDir },
    );
    assert.equal(readFileSync(safePath, "utf-8"), "updated content\n");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Union of as-written (Pi 1.11) and legacy (Pi <=1.10) resolutions
// ---------------------------------------------------------------------------

async function decide(toolName, p, cwd, select) {
  const permissionGate = await loadExtension("extensions/permission-gate/index.ts");
  const { pi, handlers } = createPi();
  permissionGate(pi);
  const input =
    toolName === "write"
      ? { path: p, content: "x" }
      : { path: p, edits: [{ oldText: "a", newText: "b" }] };
  return handlers.get("tool_call")(
    { toolName, input },
    { hasUI: !!select, cwd, ui: select && { select } },
  );
}

for (const toolName of ["write", "edit"]) {
  test(`permission-gate: ${toolName} resolution errors cannot be approved`, async () => {
    const cwd = path.resolve("project");
    const local = pathToFileURL(cwd).href;
    for (const raw of [
      "file://notlocalhost/tmp/safe.txt",
      "file://notlocalhost/.env",
      "@file://notlocalhost/tmp/safe.txt",
      `${local}/a%2Fb`,
      `@${local}/a%2Fb`,
      `${local}/bad%`,
    ]) {
      let prompts = 0;
      const decision = await decide(toolName, raw, cwd, async () => {
        prompts++;
        return "Yes";
      });
      assert.equal(prompts, 0, raw);
      assert.equal(decision?.block, true, raw);
      assert.match(decision.reason, /path could not be resolved/);
      assert.deepEqual(await decide(toolName, raw, cwd), decision);
    }

    const localhost = local.replace("file://", "file://localhost");
    assert.equal(await decide(toolName, `${localhost}/safe.txt`, cwd), undefined);
    let prompts = 0;
    const approved = await decide(toolName, `${localhost}/%2Eenv`, cwd, async () => {
      prompts++;
      return "Yes";
    });
    assert.equal(prompts, 1);
    assert.equal(approved, undefined);
  });

  test(`permission-gate: ${toolName} shows the literal request and protected legacy spelling`, async () => {
    const cwd = path.resolve("project");
    for (const raw of ["@.env", "@.git/config", "@folder/.env"]) {
      let prompt;
      const decision = await decide(toolName, raw, cwd, async (text) => {
        prompt = text;
        return "No";
      });
      assert.equal(decision?.block, true);
      assert.ok(prompt.includes(`  ${raw} `), prompt);
      const legacy = path.resolve(cwd, raw.slice(1));
      assert.match(prompt, /legacy Pi resolves to/);
      assert.ok(prompt.includes(legacy) || prompt.includes(JSON.stringify(legacy)), prompt);
      const blocked = await decide(toolName, raw, cwd);
      assert.ok(blocked.reason.includes(raw));
    }

    let ordinary;
    assert.equal(
      await decide(toolName, ".env", cwd, async (text) => {
        ordinary = text;
        return "Yes";
      }),
      undefined,
    );
    assert.match(ordinary, /  \.env\n/);
    assert.doesNotMatch(ordinary, /legacy/);
  });

  test(`permission-gate: ${toolName} escapes controls in requested and resolved paths`, async () => {
    const raw = "@dir\n\x1b[0m/.env";
    let prompt;
    await decide(toolName, raw, path.resolve("project"), async (text) => {
      prompt = text;
      return "No";
    });
    assert.ok(prompt.includes(JSON.stringify(raw)), prompt);
    assert.doesNotMatch(prompt, /dir\n|\x1b/);
    assert.doesNotMatch((await decide(toolName, raw, path.resolve("project"))).reason, /[\n\x1b]/);
  });

  for (const p of [
    "@.env",
    "@.git/config",
    "@node_modules/x",
    "@~/.env",
    "@file:///tmp/proj/.env",
    ".env\u00A0",
    ".env\u3000",
    "@.env\u3000",
    "/tmp/proj/.env\u00A0",
  ]) {
    test(`permission-gate: ${toolName} ${JSON.stringify(p)} needs confirmation`, async () => {
      const decision = await decide(toolName, p, "/tmp/proj");
      assert.equal(decision?.block, true);
      assert.match(decision.reason, /Protected path blocked/);
    });
  }
}

test("permission-gate: resolved-only protection shows resolved path", async () => {
  const decision = await decide("write", "@file:///tmp/proj/%2Eenv", "/tmp/proj");
  assert.match(decision.reason, /resolves to .*\.env/);
});

test("permission-gate: non-protected paths, including in a Bob's repo cwd, need no confirmation", async () => {
  const cwd = "/tmp/Bob's repo";
  for (const toolName of ["write", "edit"]) {
    for (const p of [
      "src/index.ts",
      "@src/index.ts",
      "/tmp/Bob's repo/src/a.txt",
      "caf\u00e9\u00A0.txt",
    ]) {
      assert.equal(await decide(toolName, p, cwd), undefined, `${toolName} ${p}`);
    }
  }
});

test("write confirmation and context protection retain different policies for environment templates", async () => {
  const { defaultConfig, isProtectedPath } =
    await import("../extensions/dynamic-context-pruning/index.ts");
  const { pi, handlers } = createPi();
  (await loadExtension("extensions/permission-gate/index.ts"))(pi);
  const cwd = process.cwd();
  for (const [file, blocked] of [
    ["src/.env", true],
    ["src/.env.example", false],
  ]) {
    const decision = await handlers.get("tool_call")(
      { toolName: "write", input: { path: file, content: "example" } },
      { hasUI: false, cwd },
    );
    assert.equal(!!decision?.block, blocked, file);
    assert.equal(isProtectedPath(file, defaultConfig().protections), true);
  }
});
