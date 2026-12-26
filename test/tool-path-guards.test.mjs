/**
 * Guard behaviour tests for the Pi-mirroring path checks in four extensions.
 *
 * Verifies that file:// URLs, percent-encoded file URLs, and tilde paths
 * pointing outside the allowed root are blocked, while in-root reads are
 * allowed. Also covers BUG-006: the Librarian guard canonicalizes workspace
 * and cacheRoot so that symlinked workspace aliases work correctly.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  createFindTool,
  createGrepTool,
  createLsTool,
  createReadTool,
} from "@earendil-works/pi-coding-agent";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function loadTestUtils(relativePath) {
  const url = pathToFileURL(path.join(repoRoot, relativePath)).href;
  const mod = await import(url);
  return mod.__test__;
}

// ---------------------------------------------------------------------------
// Shared: assertToolPathInsideCwd and guard factory hooks for
// code-reviewer, triage-comments, and agent-workflow-audit
// ---------------------------------------------------------------------------

const crUtils = await loadTestUtils("extensions/code-reviewer/index.ts");
const tcUtils = await loadTestUtils("extensions/triage-comments/index.ts");
const awaUtils = await loadTestUtils("extensions/agent-workflow-audit/index.ts");

const assertFns = {
  "code-reviewer": crUtils.assertToolPathInsideCwd,
  "triage-comments": tcUtils.assertToolPathInsideCwd,
  "agent-workflow-audit": awaUtils.assertToolPathInsideCwd,
};

/**
 * Creates a handlers map from a guard ExtensionFactory (same pattern as
 * the Librarian tests). Returns a Map of eventName -> handler.
 */
function createGuardHandlerMap(guardFactory) {
  const handlers = new Map();
  guardFactory({
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
  });
  return handlers;
}

const guardFactories = {
  "code-reviewer": (cwd) => crUtils.createCodeReviewerRuntimeGuardExtension({ cwd, maxTurns: 5 }),
  "triage-comments": (cwd) => tcUtils.createTriageRuntimeGuardExtension({ cwd, maxTurns: 5 }),
  "agent-workflow-audit": (cwd) =>
    awaUtils.createAuditRuntimeGuardExtension({ cwd, maxTurns: 5, planOnly: false }),
};

/**
 * Calls the tool_call hook via the guard factory and returns the hook result.
 */
async function callGuardHook(guardFactory, toolName, inputPath) {
  const handlers = createGuardHandlerMap(guardFactory);
  await handlers.get("turn_start")?.({ turnIndex: 0 });
  return handlers.get("tool_call")?.({ toolName, input: { path: inputPath } });
}

// ---------------------------------------------------------------------------
// file:/// URL to outside root is blocked
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: file:// URL pointing outside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-guard-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-outside-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, "secret.txt"), "SECRET");

    const url = pathToFileURL(path.join(outside, "secret.txt")).href;
    const reason = await assertFn(root, url, "read");
    assert.ok(reason, `${extName}: file:// URL to outside must be blocked`);
  });
}

// ---------------------------------------------------------------------------
// Percent-encoded file URL to outside is blocked
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: percent-encoded file URL outside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-guard-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-outside-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, ".env"), "SECRET=1");

    const encoded = pathToFileURL(path.join(outside, ".env")).href.replace(
      encodeURIComponent(".env"),
      "%2Eenv",
    );
    const reason = await assertFn(root, encoded, "read");
    assert.ok(reason, `${extName}: encoded file URL to outside must be blocked`);
  });
}

// ---------------------------------------------------------------------------
// Tilde path outside root is blocked
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: tilde path outside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-guard-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));

    // ~/.<something> resolves to the home directory — outside any temp root
    const reason = await assertFn(root, "~/.zshrc", "read");
    assert.ok(reason, `${extName}: tilde path outside root must be blocked`);
  });
}

// ---------------------------------------------------------------------------
// Controls: in-root paths are allowed
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: relative in-root read is allowed`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-guard-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, "readme.txt"), "ok");

    const reason = await assertFn(root, "readme.txt", "read");
    assert.equal(reason, undefined, `${extName}: relative in-root read must be allowed`);
  });

  test(`${extName}: absolute in-root read is allowed`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-guard-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, "readme.txt"), "ok");

    const reason = await assertFn(root, path.join(root, "readme.txt"), "read");
    assert.equal(reason, undefined, `${extName}: absolute in-root read must be allowed`);
  });
}

// ---------------------------------------------------------------------------
// SDK integration: gate blocks → read tool does not return outside content
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: gate blocks outside read; SDK read succeeds when gate allows`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-sdk-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-sdk-outside-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_CONTENT");
    writeFileSync(path.join(root, "safe.txt"), "INSIDE_CONTENT");

    // Outside file URL: gate must block
    const outsideUrl = pathToFileURL(path.join(outside, "secret.txt")).href;
    const blockReason = await assertFn(root, outsideUrl, "read");
    assert.ok(blockReason, `${extName}: file:// URL to outside must be blocked`);

    // Inside file: gate must allow
    const insideReason = await assertFn(root, "safe.txt", "read");
    assert.equal(insideReason, undefined, `${extName}: in-root read must be allowed`);

    // Verify SDK read tool reads the inside file when gate allows
    const readTool = createReadTool(root);
    const result = await readTool.execute("sdk-test", { path: "safe.txt" }, undefined, undefined, {
      cwd: root,
    });
    assert.ok(
      JSON.stringify(result).includes("INSIDE_CONTENT"),
      `${extName}: SDK read must return inside content when gate allows`,
    );
  });
}

// ---------------------------------------------------------------------------
// Librarian guard: file:// URL, encoded URL, tilde outside workspace blocked
// ---------------------------------------------------------------------------

async function loadLibrarianGuard() {
  const mod = await loadTestUtils("extensions/librarian/index.ts");
  return mod.createLibrarianRuntimeGuardExtension;
}

test("librarian: file:// URL outside workspace is blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "lib-guard-outside-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "SECRET");

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const outsideUrl = pathToFileURL(path.join(outside, "secret.txt")).href;
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: outsideUrl },
  });
  assert.equal(result?.block, true, "librarian: file:// URL to outside must be blocked");
});

test("librarian: percent-encoded file URL outside workspace is blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "lib-guard-outside-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, ".env"), "SECRET=1");

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const encoded = pathToFileURL(path.join(outside, ".env")).href.replace(
    encodeURIComponent(".env"),
    "%2Eenv",
  );
  const result = await handlers.get("tool_call")({ toolName: "read", input: { path: encoded } });
  assert.equal(result?.block, true, "librarian: encoded file URL to outside must be blocked");
});

test("librarian: tilde path outside workspace is blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: "~/.zshrc" },
  });
  assert.equal(result?.block, true, "librarian: tilde path outside workspace must be blocked");
});

test("librarian: in-workspace read is allowed", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });
  writeFileSync(path.join(workspace, "evidence.md"), "ok");

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(workspace, "evidence.md") },
  });
  assert.equal(result, undefined, "librarian: canonical in-workspace read must be allowed");
});

test("librarian: @-prefixed absolute and tilde paths are blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });
  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  for (const p of ["@/etc/hosts", "@~/x"]) {
    const result = await handlers.get("tool_call")({ toolName: "read", input: { path: p } });
    assert.equal(result?.block, true, `librarian: ${p} must be blocked`);
  }
});

test("librarian: escaping symlink named with the NBSP variant of the typed spelling is blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "lib-guard-outside-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "SECRET");
  symlinkSync(path.join(outside, "secret.txt"), path.join(workspace, "shot AM.png"));

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: "shot\u00a0AM.png" },
  });
  assert.equal(result?.block, true, "librarian: NBSP-variant escape symlink must be blocked");
});

test("librarian: absolute existing and missing paths inside a Bob's repo workspace are allowed", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const base = mkdtempSync(path.join(os.tmpdir(), "lib-guard-base-"));
  const workspace = path.join(base, "Bob's repo");
  mkdirSync(workspace);
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(base, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });
  writeFileSync(path.join(workspace, "evidence.md"), "ok");

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  for (const name of ["evidence.md", "missing.md"]) {
    const result = await handlers.get("tool_call")({
      toolName: "read",
      input: { path: path.join(workspace, name) },
    });
    assert.equal(result, undefined, `librarian: absolute ${name} in Bob's repo must be allowed`);
  }
});

// ---------------------------------------------------------------------------
// BUG-006: Librarian allows reads when workspace is given via a symlinked alias
// ---------------------------------------------------------------------------

test("librarian BUG-006: relative in-workspace read allowed when workspace is a symlink", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const realWorkspace = mkdtempSync(path.join(os.tmpdir(), "lib-real-ws-"));
  const symlinkWorkspace = path.join(os.tmpdir(), `lib-sym-ws-${Date.now()}`);
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(realWorkspace, { recursive: true, force: true });
    try {
      rmSync(symlinkWorkspace, { force: true });
    } catch {}
    rmSync(cacheRoot, { recursive: true, force: true });
  });

  writeFileSync(path.join(realWorkspace, "evidence.md"), "inside");
  symlinkSync(realWorkspace, symlinkWorkspace);

  // Guard is created with the symlinked path as workspace
  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace: symlinkWorkspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });

  // Absolute read via the canonical (real) path must be allowed
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(realWorkspace, "evidence.md") },
  });
  assert.equal(
    result,
    undefined,
    "canonical absolute in-workspace read via symlinked guard must be allowed",
  );
});

test("librarian BUG-006: symlink escaping workspace is still blocked", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "lib-guard-outside-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-guard-cache-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "SECRET");
  symlinkSync(path.join(outside, "secret.txt"), path.join(workspace, "escape"));

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(workspace, "escape") },
  });
  assert.equal(result?.block, true, "symlink escaping workspace must be blocked");
});

test("librarian: a disabled root cache leaves GitHub lookups available", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = makeTemp(t, "lib-no-cache-");
  const cacheRoot = path.parse(workspace).root;
  const guard = createGuard({ workspace, cacheRoot, cacheEnabled: false, maxTurns: 5 });
  const call = createGuardHandlerMap(guard).get("tool_call");
  const bash = (command) => call({ toolName: "bash", input: { command } });
  assert.equal(await bash("gh repo view owner/repo"), undefined);
  assert.equal((await bash("gh repo clone owner/repo"))?.block, true);
});

test("librarian: a root cache or alias grants no reads beyond the workspace", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const dir = makeTemp(t, "lib-volume-");
  const volume = path.parse(dir).root;
  const alias = path.join(dir, "alias");
  symlinkSync(volume, alias, "dir");
  const workspace = path.join(dir, "workspace");
  mkdirSync(workspace);
  for (const cacheRoot of [volume, alias]) {
    const guard = createGuard({ workspace, cacheRoot, cacheEnabled: true, maxTurns: 5 });
    assert.equal((await callGuardHook(guard, "read", volume))?.block, true);
    assert.equal((await callGuardHook(guard, "read", path.join(dir, "other")))?.block, true);
    assert.equal(await callGuardHook(guard, "read", path.join(workspace, "note")), undefined);
    const swapped = createGuard({
      workspace: cacheRoot,
      cacheRoot: workspace,
      cacheEnabled: false,
      maxTurns: 5,
    });
    assert.equal((await callGuardHook(swapped, "read", path.join(workspace, "note")))?.block, true);
  }
});

test("librarian BUG-006: read allowed from cache root when cache is enabled", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-guard-ws-"));
  const realCacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-real-cache-"));
  const symlinkCache = path.join(os.tmpdir(), `lib-sym-cache-${Date.now()}`);
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(realCacheRoot, { recursive: true, force: true });
    try {
      rmSync(symlinkCache, { force: true });
    } catch {}
  });
  writeFileSync(path.join(realCacheRoot, "cached.md"), "cached content");
  symlinkSync(realCacheRoot, symlinkCache);

  // Guard created with symlinked cache root
  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot: symlinkCache, cacheEnabled: true }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });

  // Read via real cache root path must be allowed
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(realCacheRoot, "cached.md") },
  });
  assert.equal(
    result,
    undefined,
    "canonical in-cache read via symlinked cache guard must be allowed",
  );
});

// ---------------------------------------------------------------------------
// SDK integration: Librarian guard blocks → read tool does not serve outside content
// ---------------------------------------------------------------------------

test("librarian: gate blocks outside read; SDK read succeeds when gate allows", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "lib-sdk-ws-"));
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-sdk-cache-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "lib-sdk-outside-"));
  t.after(() => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_CONTENT");
  writeFileSync(path.join(workspace, "evidence.md"), "INSIDE_CONTENT");

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });

  // Outside file URL: gate must block
  const outsideUrl = pathToFileURL(path.join(outside, "secret.txt")).href;
  const blockResult = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: outsideUrl },
  });
  assert.equal(blockResult?.block, true, "librarian: outside file URL must be blocked");

  // Inside file: gate must allow, and SDK read tool returns inside content
  const allowResult = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(workspace, "evidence.md") },
  });
  assert.equal(allowResult, undefined, "librarian: in-workspace read must be allowed");

  const readTool = createReadTool(workspace);
  const sdkResult = await readTool.execute(
    "sdk-test",
    { path: path.join(workspace, "evidence.md") },
    undefined,
    undefined,
    { cwd: workspace },
  );
  assert.ok(
    JSON.stringify(sdkResult).includes("INSIDE_CONTENT"),
    "SDK read must return inside content when librarian gate allows",
  );
});

// ---------------------------------------------------------------------------
// Hook-based guard factory tests: file://, encoded URL, tilde blocked
// (drives the registered tool_call hook, not assertToolPathInsideCwd directly)
// ---------------------------------------------------------------------------

for (const [extName, makeFactory] of Object.entries(guardFactories)) {
  test(`${extName} hook: file:// URL outside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-hook-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-hook-out-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, "secret.txt"), "SECRET");
    const url = pathToFileURL(path.join(outside, "secret.txt")).href;
    const result = await callGuardHook(makeFactory(root), "read", url);
    assert.equal(result?.block, true, `${extName} hook: file:// URL to outside must be blocked`);
  });

  test(`${extName} hook: tilde path outside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-hook-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const result = await callGuardHook(makeFactory(root), "read", "~/.zshrc");
    assert.equal(result?.block, true, `${extName} hook: tilde path outside root must be blocked`);
  });

  test(`${extName} hook: relative in-root read is allowed; SDK read returns inside content`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-hook-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, "safe.txt"), "INSIDE_CONTENT");
    const result = await callGuardHook(makeFactory(root), "read", "safe.txt");
    assert.equal(result, undefined, `${extName} hook: in-root relative read must be allowed`);
    // When allowed, SDK tool must not return outside sentinel content
    const readTool = createReadTool(root);
    const sdkResult = await readTool.execute(
      "sdk-test",
      { path: "safe.txt" },
      undefined,
      undefined,
      { cwd: root },
    );
    assert.ok(
      JSON.stringify(sdkResult).includes("INSIDE_CONTENT"),
      `${extName}: SDK read must return inside content`,
    );
  });

  test(`${extName} hook: canonical absolute in-root read is allowed`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-hook-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, "safe.txt"), "ok");
    const absPath = path.join(root, "safe.txt");
    const result = await callGuardHook(makeFactory(root), "read", absPath);
    assert.equal(
      result,
      undefined,
      `${extName} hook: canonical absolute in-root read must be allowed`,
    );
  });
}

// ---------------------------------------------------------------------------
// Grep / find / ls: outside paths blocked via hook
// ---------------------------------------------------------------------------

for (const [extName, makeFactory] of Object.entries(guardFactories)) {
  for (const toolName of ["grep", "find", "ls"]) {
    test(`${extName} hook: ${toolName} with file:// URL outside root is blocked`, async (t) => {
      const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-${toolName}-hook-`));
      const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-${toolName}-out-`));
      t.after(() => {
        rmSync(root, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
      });
      const url = pathToFileURL(outside).href;
      const result = await callGuardHook(makeFactory(root), toolName, url);
      assert.equal(
        result?.block,
        true,
        `${extName}: ${toolName} file:// URL outside must be blocked`,
      );
    });

    test(`${extName} hook: ${toolName} with tilde path outside root is blocked`, async (t) => {
      const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-${toolName}-hook-`));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const result = await callGuardHook(makeFactory(root), toolName, "~/");
      assert.equal(
        result?.block,
        true,
        `${extName}: ${toolName} tilde path outside must be blocked`,
      );
    });

    test(`${extName} hook: ${toolName} with in-root path is allowed; SDK tool runs safely`, async (t) => {
      const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-${toolName}-hook-`));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      writeFileSync(path.join(root, "safe.txt"), "INSIDE_CONTENT");
      const result = await callGuardHook(makeFactory(root), toolName, root);
      assert.equal(result, undefined, `${extName}: ${toolName} in-root path must be allowed`);
      // Gate allowed — SDK tool must succeed and must not return outside sentinel content.
      let sdkTool;
      let sdkInput;
      if (toolName === "grep") {
        sdkTool = createGrepTool(root);
        sdkInput = { path: root, pattern: "INSIDE" };
      } else if (toolName === "find") {
        sdkTool = createFindTool(root);
        sdkInput = { path: root, pattern: "*.txt" };
      } else {
        sdkTool = createLsTool(root);
        sdkInput = { path: root };
      }
      const sdkResult = await sdkTool.execute("sdk-test", sdkInput, undefined, undefined, {
        cwd: root,
      });
      assert.ok(
        !JSON.stringify(sdkResult).includes("SECRET"),
        `${extName}: SDK ${toolName} must not return outside sentinel`,
      );
    });
  }
}

// ---------------------------------------------------------------------------
// P1 read-variant bypass: curly-quote symlink reproduction
// ---------------------------------------------------------------------------

test("curly-quote variant: escape symlink blocked when path resolves via curly-quote fallback", async (t) => {
  // Attack: filesystem file has curly quote (U+2019) in name, symlinks outside.
  // Pi's read tool falls back to tryCurlyQuoteVariant when the straight-quote
  // path is missing. The guard must check ALL variants.
  const root = mkdtempSync(path.join(os.tmpdir(), "curly-guard-root-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "curly-guard-outside-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
  // Symlink with curly quote in name → outside
  const curlyName = "capture\u2019ecran.txt"; // U+2019 right single quotation mark
  symlinkSync(path.join(outside, "secret.txt"), path.join(root, curlyName));

  // Attacker provides straight-quote path (U+0027); missing file
  const straightPath = "capture'ecran.txt"; // U+0027 apostrophe

  for (const [extName, assertFn] of Object.entries(assertFns)) {
    const reason = await assertFn(root, straightPath, "read");
    assert.ok(reason, `${extName}: curly-quote variant escape symlink must be blocked`);
  }
});

// ---------------------------------------------------------------------------
// Deliberate policy regression: safe primary + escaping curly variant => blocked
// ---------------------------------------------------------------------------

test("deliberate policy: safe primary file + escaping curly-quote variant => blocked (all candidates checked)", async (t) => {
  // The guard checks ALL read-path candidates regardless of existence.
  // Even when the straight-quote primary file exists safely inside root,
  // if the curly-quote variant is a symlink that escapes outside, the read
  // must still be blocked — the guard does not short-circuit on the primary.
  const root = mkdtempSync(path.join(os.tmpdir(), "curly-policy-root-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "curly-policy-outside-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
  // Primary (straight-quote) file exists safely inside root
  const straightName = "capture'ecran.txt"; // U+0027 apostrophe
  writeFileSync(path.join(root, straightName), "SAFE_CONTENT");
  // Curly-quote variant symlinks outside
  const curlyName = "capture\u2019ecran.txt"; // U+2019 right single quotation mark
  symlinkSync(path.join(outside, "secret.txt"), path.join(root, curlyName));

  for (const [extName, assertFn] of Object.entries(assertFns)) {
    const reason = await assertFn(root, straightName, "read");
    assert.ok(
      reason,
      `${extName}: must be blocked because curly-quote variant escapes outside (all candidates checked)`,
    );
  }
});

// ---------------------------------------------------------------------------
// P1 read-variant bypass: NFD variant symlink reproduction
// ---------------------------------------------------------------------------

test("NFD variant: escape symlink blocked when path resolves via NFD fallback", async (t) => {
  // Attack: filesystem file has NFD-encoded name, symlinks outside.
  // Pi's read tool falls back to tryNFDVariant when the NFC path is missing.
  const root = mkdtempSync(path.join(os.tmpdir(), "nfd-guard-root-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "nfd-guard-outside-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
  // NFD filename: café.txt with e + combining acute (U+0301)
  const nfdName = "caf\u00E9.txt".normalize("NFD"); // NFD: cafe + combining acute
  symlinkSync(path.join(outside, "secret.txt"), path.join(root, nfdName));

  // Attacker provides NFC path (precomposed é); NFD file exists as escape
  const nfcPath = "caf\u00E9.txt"; // NFC

  for (const [extName, assertFn] of Object.entries(assertFns)) {
    const reason = await assertFn(root, nfcPath, "read");
    assert.ok(reason, `${extName}: NFD variant escape symlink must be blocked`);
  }
});

// ---------------------------------------------------------------------------
// In-root read through symlinked-alias workspace (three non-librarian guards)
// ---------------------------------------------------------------------------

for (const [extName, makeFactory] of Object.entries(guardFactories)) {
  test(`${extName}: relative in-root read through symlinked-alias workspace is allowed`, async (t) => {
    const realRoot = mkdtempSync(path.join(os.tmpdir(), `${extName}-real-root-`));
    const symlinkRoot = path.join(os.tmpdir(), `${extName}-sym-root-${Date.now()}`);
    t.after(() => {
      rmSync(realRoot, { recursive: true, force: true });
      try {
        rmSync(symlinkRoot, { force: true });
      } catch {}
    });
    writeFileSync(path.join(realRoot, "readme.txt"), "INSIDE_CONTENT");
    symlinkSync(realRoot, symlinkRoot);

    // Guard uses the symlinked alias as its cwd
    const result = await callGuardHook(makeFactory(symlinkRoot), "read", "readme.txt");
    assert.equal(
      result,
      undefined,
      `${extName}: relative in-root read via symlink alias must be allowed`,
    );
  });

  test(`${extName}: missing relative target through alias workspace is allowed`, async (t) => {
    const realRoot = mkdtempSync(path.join(os.tmpdir(), `${extName}-real-root-`));
    const symlinkRoot = path.join(os.tmpdir(), `${extName}-sym-root-${Date.now()}`);
    t.after(() => {
      rmSync(realRoot, { recursive: true, force: true });
      try {
        rmSync(symlinkRoot, { force: true });
      } catch {}
    });
    symlinkSync(realRoot, symlinkRoot);

    // Missing file resolves lexically inside the alias root; must be allowed
    const result = await callGuardHook(makeFactory(symlinkRoot), "read", "nonexistent.txt");
    assert.equal(
      result,
      undefined,
      `${extName}: missing in-root target through alias must be allowed`,
    );
  });
}

// ---------------------------------------------------------------------------
// Escaping symlink: in-root symlink pointing outside is blocked
// ---------------------------------------------------------------------------

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: escaping symlink inside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-escape-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-escape-out-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
    symlinkSync(path.join(outside, "secret.txt"), path.join(root, "escape-link"));

    const reason = await assertFn(root, "escape-link", "read");
    assert.ok(reason, `${extName}: in-root symlink escaping outside must be blocked`);
  });
}

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: escaping directory symlink inside root is blocked`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), `${extName}-escape-dir-`));
    const outside = mkdtempSync(path.join(os.tmpdir(), `${extName}-escape-dir-out-`));
    t.after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });
    writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
    symlinkSync(outside, path.join(root, "escape-dir"), "dir");

    for (const target of ["escape-dir", "escape-dir/secret.txt"]) {
      const reason = await assertFn(root, target, "read");
      assert.match(String(reason), /limited to/, `${extName}: ${target} must be blocked`);
    }
  });
}

for (const [extName, assertFn] of Object.entries(assertFns)) {
  test(`${extName}: leading-space path is not trimmed into an escape; real escapes stay blocked`, async (t) => {
    const base = mkdtempSync(path.join(os.tmpdir(), `${extName}-nolegacy-`));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const root = path.join(base, "checkout");
    mkdirSync(root);
    writeFileSync(path.join(base, "outside-file"), "OUTSIDE");
    symlinkSync(base, path.join(root, "escape-link"), "dir");

    // Pi does not trim: " ../outside-file" resolves to <root>/" .."/outside-file,
    // a file in a directory literally named " ..", i.e. inside the checkout.
    assert.equal(await assertFn(root, " ../outside-file", "read"), undefined);
    for (const target of ["../outside-file", "escape-link/outside-file"]) {
      const reason = await assertFn(root, target, "read");
      assert.match(String(reason), /limited to/, `${extName}: ${target} must be blocked`);
    }
  });
}

// ---------------------------------------------------------------------------
// Librarian: missing in-root target through alias workspace is allowed (Fix 3)
// ---------------------------------------------------------------------------

test("librarian BUG-006: missing relative target through alias workspace is allowed", async (t) => {
  const createGuard = await loadLibrarianGuard();
  const realWorkspace = mkdtempSync(path.join(os.tmpdir(), "lib-missing-ws-"));
  const symlinkWorkspace = path.join(os.tmpdir(), `lib-missing-sym-${Date.now()}`);
  const cacheRoot = mkdtempSync(path.join(os.tmpdir(), "lib-missing-cache-"));
  t.after(() => {
    rmSync(realWorkspace, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
    try {
      rmSync(symlinkWorkspace, { force: true });
    } catch {}
  });
  symlinkSync(realWorkspace, symlinkWorkspace);

  const handlers = createGuardHandlerMap(
    createGuard({ maxTurns: 5, workspace: symlinkWorkspace, cacheRoot, cacheEnabled: false }),
  );
  await handlers.get("turn_start")({ turnIndex: 0 });

  // Missing file: resolves lexically inside alias workspace → must be allowed
  const result = await handlers.get("tool_call")({
    toolName: "read",
    input: { path: path.join(symlinkWorkspace, "nonexistent.txt") },
  });
  assert.equal(
    result,
    undefined,
    "librarian: missing in-root target through alias workspace must be allowed",
  );
});

// ---------------------------------------------------------------------------
// Pi 1.11 path semantics: read-only subagent guards use ./pi-tool-paths.ts
// ---------------------------------------------------------------------------

const drsUtils = await loadTestUtils("extensions/diff-summarizer/index.ts");
const rsUtils = await loadTestUtils("extensions/repo-scout/index.ts");
const wsUtils = await loadTestUtils("extensions/web-scout/index.ts");

const checkoutGuards = {
  ...assertFns,
  "diff-summarizer": drsUtils.assertToolPathInsideCwd,
  "repo-scout": rsUtils.assertToolPathInsideCwd,
  "web-scout": wsUtils.assertToolPathInsideCwd,
};
const NBSP = "\u00A0";
const NFD_CAFE = "cafe\u0301";
const CURLY = "\u2019";
const TOOLS = ["read", "ls", "grep", "find"];

function makeTemp(t, prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

for (const [extName, assertFn] of Object.entries(checkoutGuards)) {
  for (const name of ["Bob's repo", "caf\u00e9", "x AM.y"]) {
    test(`${extName}: existing and missing paths inside checkout "${name}" are allowed`, async (t) => {
      const base = makeTemp(t, `${extName}-pi11-`);
      const root = path.join(base, name);
      mkdirSync(path.join(root, "src"), { recursive: true });
      writeFileSync(path.join(root, "src", "a.txt"), "a");
      for (const tool of TOOLS) {
        for (const p of ["src/a.txt", "src/missing.txt", "nope/deep.txt", "."]) {
          assert.equal(await assertFn(root, p, tool), undefined, `${tool} ${p} in ${name}`);
        }
      }
    });
  }

  test(`${extName}: spelling-variant symlinks pointing outside are blocked for read/ls/grep/find`, async (t) => {
    const base = makeTemp(t, `${extName}-pi11-var-`);
    const outside = makeTemp(t, `${extName}-pi11-out-`);
    const root = path.join(base, "repo");
    mkdirSync(root);
    writeFileSync(path.join(outside, "secret.txt"), "S");
    // typed spelling -> name of the escaping symlink Pi (any version) could reach from it
    const pairs = [
      [`a${NBSP}b`, "a b"],
      ["x AM.png", "x\u202FAM.png"],
      ["caf\u00e9", NFD_CAFE],
      ["it's", `it${CURLY}s`],
    ];
    for (const [, link] of pairs) symlinkSync(outside, path.join(root, link));
    for (const tool of TOOLS) {
      for (const [typed, link] of pairs) {
        for (const leaf of ["", "/secret.txt", "/missing.txt"]) {
          const reason = await assertFn(root, `${typed}${leaf}`, tool);
          assert.ok(
            reason,
            `${tool} ${typed}${leaf} must be blocked (link ${JSON.stringify(link)})`,
          );
        }
      }
    }
  });

  for (const name of ["Bob's repo", "x AM.y"]) {
    test(`${extName}: absolute paths inside checkout "${name}" are allowed; existing escaping variant blocks`, async (t) => {
      const base = makeTemp(t, `${extName}-pi11-abs-`);
      const outside = makeTemp(t, `${extName}-pi11-out-`);
      const root = path.join(base, name);
      mkdirSync(path.join(root, "src"), { recursive: true });
      writeFileSync(path.join(root, "src", "a.txt"), "a");
      for (const tool of TOOLS) {
        for (const p of [
          path.join(root, "src", "a.txt"),
          path.join(root, "src", "missing.txt"),
          path.join(root, "nope", "deep.txt"),
          root,
        ]) {
          assert.equal(await assertFn(root, p, tool), undefined, `${tool} ${p}`);
        }
      }
      // Now make an escaping variant of the checkout's own name exist.
      const variantName = name.includes("'") ? name.replace(/'/g, CURLY) : "x\u202FAM.y";
      mkdirSync(path.join(outside, "src"));
      writeFileSync(path.join(outside, "src", "a.txt"), "x");
      symlinkSync(outside, path.join(base, variantName));
      for (const tool of TOOLS) {
        assert.ok(
          await assertFn(root, path.join(root, "src", "a.txt"), tool),
          `${tool} existing escaping variant must block`,
        );
      }
    });
  }

  test(`${extName}: escaping symlinked dir with missing leaf and dangling escaping link are blocked`, async (t) => {
    const base = makeTemp(t, `${extName}-pi11-sym-`);
    const outside = makeTemp(t, `${extName}-pi11-out-`);
    const root = path.join(base, "repo");
    mkdirSync(root);
    symlinkSync(outside, path.join(root, "esc"));
    symlinkSync(path.join(outside, "not-there"), path.join(root, "dangling"));
    for (const tool of TOOLS) {
      assert.ok(await assertFn(root, "esc/missing/leaf.txt", tool), `${tool} esc/missing`);
      assert.ok(await assertFn(root, "dangling", tool), `${tool} dangling`);
      assert.ok(await assertFn(root, "dangling/child", tool), `${tool} dangling/child`);
    }
  });

  test(`${extName}: @-prefixed absolute/home paths are blocked (legacy Pi strip)`, async (t) => {
    const root = makeTemp(t, `${extName}-pi11-at-`);
    for (const tool of TOOLS) {
      assert.ok(await assertFn(root, "@/etc/hosts", tool), `${tool} @/etc/hosts`);
      assert.ok(await assertFn(root, "@~/x", tool), `${tool} @~/x`);
    }
  });

  test(`${extName}: legacy read variant outside checkout is blocked only if it exists`, async (t) => {
    const base = makeTemp(t, `${extName}-pi11-leg-`);
    const outside = makeTemp(t, `${extName}-pi11-out-`);
    const root = path.join(base, "repo");
    mkdirSync(root);
    // Typed path is inside the checkout; its curly variant lives outside only via the cwd name.
    const apostrophe = path.join(base, "Bob's repo");
    mkdirSync(apostrophe);
    assert.equal(await assertFn(apostrophe, "f.txt", "read"), undefined);
    // Make the curly-spelled checkout name exist as an escaping symlink.
    symlinkSync(outside, path.join(base, `Bob${CURLY}s repo`));
    writeFileSync(path.join(outside, "f.txt"), "x");
    assert.ok(
      await assertFn(apostrophe, "f.txt", "read"),
      "existing escaping legacy variant blocks",
    );
    assert.equal(
      await assertFn(apostrophe, "f.txt", "ls"),
      undefined,
      "variant only applies to read",
    );
  });
}

for (const [extName, utils] of Object.entries({
  "diff-summarizer": drsUtils,
  "repo-scout": rsUtils,
  "web-scout": wsUtils,
})) {
  test(`${extName}: resolveRunCwd accepts @scope and U+3000 dirs and falls back to legacy`, async (t) => {
    const base = makeTemp(t, `${extName}-runcwd-`);
    mkdirSync(path.join(base, "@scope"));
    mkdirSync(path.join(base, "a\u3000b"));
    mkdirSync(path.join(base, "legacy"));
    assert.equal(await utils.resolveRunCwd(base, "@scope"), path.join(base, "@scope"));
    assert.equal(await utils.resolveRunCwd(base, "a\u3000b"), path.join(base, "a\u3000b"));
    // Missing as-written falls back to the legacy result.
    assert.equal(await utils.resolveRunCwd(base, "@legacy"), path.join(base, "legacy"));
    await assert.rejects(utils.resolveRunCwd(base, "@missing"), (error) =>
      error.message.includes(path.join(base, "@missing")),
    );
  });
}

// ---------------------------------------------------------------------------
// Pi 1.11 path semantics: developer write/edit guard and developer/test-runner resolveRunCwd
// ---------------------------------------------------------------------------

const devUtils = await loadTestUtils("extensions/developer/index.ts");
const trUtils = await loadTestUtils("extensions/test-runner/index.ts");
const MUTATION_TOOLS = ["write", "edit"];

test("developer: filesystem roots and aliases cannot authorize write or edit", async (t) => {
  const dir = makeTemp(t, "developer-volume-");
  const volume = path.parse(dir).root;
  const alias = path.join(dir, "alias");
  symlinkSync(volume, alias, "dir");
  const target = path.join(dir, "note.txt");
  for (const cwd of [volume, alias]) {
    const guard = devUtils.createDeveloperRuntimeGuardExtension({ cwd, maxTurns: 5 });
    for (const tool of MUTATION_TOOLS) {
      const result = await callGuardHook(guard, tool, target);
      assert.equal(result?.block, true);
      assert.match(result.reason, /filesystem root/);
    }
    assert.equal(await callGuardHook(guard, "read", target), undefined);
  }
});

for (const name of ["Bob's repo", "caf\u00e9", "x AM.y"]) {
  test(`developer: write/edit inside checkout "${name}" are allowed (relative and absolute)`, async (t) => {
    const root = path.join(makeTemp(t, "developer-pi11-"), name);
    mkdirSync(path.join(root, "src"), { recursive: true });
    writeFileSync(path.join(root, "src", "a.txt"), "a");
    for (const tool of MUTATION_TOOLS) {
      for (const p of [
        "src/a.txt",
        "src/missing.txt",
        "nope/deep.txt",
        path.join(root, "src", "a.txt"),
        path.join(root, "nope", "deep.txt"),
      ]) {
        assert.equal(await devUtils.assertMutationPathInsideCwd(root, p, tool), undefined, p);
      }
    }
  });
}

test("developer: edit blocks an existing escaping spelling variant of a missing typed path", async (t) => {
  const base = makeTemp(t, "developer-pi11-var-");
  const outside = makeTemp(t, "developer-pi11-out-");
  const root = path.join(base, "repo");
  mkdirSync(root);
  writeFileSync(path.join(outside, "secret.txt"), "S");
  const pairs = [
    [`a${NBSP}b`, "a b"],
    ["caf\u00e9", NFD_CAFE],
    ["it's", `it${CURLY}s`],
  ];
  for (const [, link] of pairs) symlinkSync(outside, path.join(root, link));
  for (const [typed, link] of pairs) {
    for (const leaf of ["", "/secret.txt", "/missing.txt"]) {
      const reason = await devUtils.assertMutationPathInsideCwd(root, `${typed}${leaf}`, "edit");
      assert.ok(reason, `edit ${typed}${leaf} must be blocked (link ${JSON.stringify(link)})`);
    }
  }
});

test("developer: write/edit block escaping dangling links, symlinked parents and @-prefixed paths", async (t) => {
  const base = makeTemp(t, "developer-pi11-sym-");
  const outside = makeTemp(t, "developer-pi11-out-");
  const root = path.join(base, "repo");
  mkdirSync(root);
  symlinkSync(outside, path.join(root, "esc"));
  symlinkSync(path.join(outside, "not-there"), path.join(root, "dangling"));
  // a/b/s -> ../../.. (the base dir); dangle -> ../../ESCAPED must resolve via real parent
  mkdirSync(path.join(root, "a", "b"), { recursive: true });
  symlinkSync("../../..", path.join(root, "a", "b", "s"));
  symlinkSync("../../ESCAPED", path.join(root, "dangle"));
  for (const tool of MUTATION_TOOLS) {
    for (const p of [
      "esc/missing/leaf.txt",
      "dangling",
      "dangling/child",
      "@/etc/x",
      "@~/x",
      "a/b/s/repo/dangle",
    ]) {
      assert.ok(await devUtils.assertMutationPathInsideCwd(root, p, tool), `${tool} ${p}`);
    }
  }
});

test("developer: write/edit block the CodeRabbit alias/link -> ../pivot/../new.txt escape", async (t) => {
  const base = makeTemp(t, "developer-pi11-pivot-");
  const root = path.join(base, "repo");
  mkdirSync(path.join(root, "deep"), { recursive: true });
  mkdirSync(path.join(base, "outside", "deep"), { recursive: true });
  symlinkSync("deep", path.join(root, "alias"));
  symlinkSync("../pivot/../new.txt", path.join(root, "deep", "link"));
  symlinkSync("../outside/deep", path.join(root, "pivot"));
  for (const tool of MUTATION_TOOLS) {
    const reason = await devUtils.assertMutationPathInsideCwd(root, "alias/link", tool);
    assert.match(String(reason), /limited to the local checkout/, tool);
  }
});

test("developer: write/edit block a link whose target has `..` after a missing component", async (t) => {
  const base = makeTemp(t, "developer-pi11-missing-dotdot-");
  const root = path.join(base, "repo");
  mkdirSync(root);
  mkdirSync(path.join(base, "outside"));
  symlinkSync("missing/../pivot/f.txt", path.join(root, "L"));
  symlinkSync("../outside", path.join(root, "pivot"));
  for (const tool of MUTATION_TOOLS) {
    const reason = await devUtils.assertMutationPathInsideCwd(root, "L", tool);
    assert.match(String(reason), /limited to|could not be resolved safely/, tool);
  }
});

test("developer: write/edit allow internal symlink traversal to a missing file", async (t) => {
  const root = path.join(makeTemp(t, "developer-pi11-internal-"), "repo");
  mkdirSync(path.join(root, "real"), { recursive: true });
  symlinkSync("real", path.join(root, "alias"));
  for (const tool of MUTATION_TOOLS) {
    for (const p of ["alias/missing.txt", "alias/sub/missing.txt"]) {
      assert.equal(await devUtils.assertMutationPathInsideCwd(root, p, tool), undefined, p);
    }
  }
});

test("developer: write/edit block symlink loops as unresolvable", async (t) => {
  const root = path.join(makeTemp(t, "developer-pi11-loop-"), "repo");
  mkdirSync(root, { recursive: true });
  symlinkSync("loop2", path.join(root, "loop1"));
  symlinkSync("loop1", path.join(root, "loop2"));
  for (const tool of MUTATION_TOOLS) {
    for (const p of ["loop1", "loop1/x.txt"]) {
      const reason = await devUtils.assertMutationPathInsideCwd(root, p, tool);
      assert.match(String(reason), /could not be resolved safely/, `${tool} ${p}`);
    }
  }
});

for (const [extName, utils] of Object.entries({
  developer: devUtils,
  "test-runner": trUtils,
})) {
  test(`${extName}: resolveRunCwd accepts @scope and U+3000 dirs and falls back to legacy`, async (t) => {
    const base = makeTemp(t, `${extName}-runcwd-`);
    mkdirSync(path.join(base, "@scope"));
    mkdirSync(path.join(base, "a\u3000b"));
    mkdirSync(path.join(base, "legacy"));
    assert.equal(await utils.resolveRunCwd(base, "@scope"), path.join(base, "@scope"));
    assert.equal(await utils.resolveRunCwd(base, "a\u3000b"), path.join(base, "a\u3000b"));
    assert.equal(await utils.resolveRunCwd(base, "@legacy"), path.join(base, "legacy"));
    await assert.rejects(utils.resolveRunCwd(base, "@missing"), (error) =>
      error.message.includes(path.join(base, "@missing")),
    );
  });
}

for (const [extName, utils] of Object.entries({
  developer: devUtils,
  "test-runner": trUtils,
  "diff-summarizer": drsUtils,
  "repo-scout": rsUtils,
  "web-scout": wsUtils,
})) {
  test(`${extName}: resolveRunCwd rejects an ambiguous cwd as Invalid parameters`, async (t) => {
    const base = makeTemp(t, `${extName}-ambiguous-`);
    mkdirSync(path.join(base, "@scope"));
    mkdirSync(path.join(base, "scope"));
    await assert.rejects(
      utils.resolveRunCwd(base, "@scope"),
      /^Error: Invalid parameters: cwd "@scope" is ambiguous: it matches .*@scope, .*scope; refusing to guess$/,
    );
    // A symlink to the same directory is not ambiguous.
    mkdirSync(path.join(base, "real"));
    symlinkSync("real", path.join(base, "@real"));
    assert.equal(await utils.resolveRunCwd(base, "@real"), path.join(base, "@real"));
  });
}
