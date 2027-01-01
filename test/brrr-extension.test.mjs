import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { setAgentDirEnv, setEnv as setEnvVar } from "./support/environment.mjs";
import { createExtensionHarness, loadFreshExtension } from "./extension-test-helpers.mjs";

function setupTempDirs(t) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "brrr-extension-test-"));
  const agentDir = path.join(rootDir, "agent");
  const projectDir = path.join(rootDir, "workspace", "sample-project");

  mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
  mkdirSync(path.join(projectDir, CONFIG_DIR_NAME), { recursive: true });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));

  return { agentDir, projectDir };
}

function stubIdleDetection(t, readIdleSeconds = () => 3600) {
  const original = childProcess.execFile;
  childProcess.execFile = (command, args, options, callback) => {
    assert.equal(command, "ioreg");
    const seconds = readIdleSeconds();
    const stdout = seconds === null ? "" : `"HIDIdleTime" = ${seconds * 1_000_000_000}`;
    // The extension awaits promisify(execFile), which returns both output streams.
    callback(null, { stdout, stderr: "" });
  };
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  });
}

function writeBrrrConfig(filePath, config) {
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`);
}

function patchFetch(t, implementation) {
  const original = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return implementation({ url, options });
  };

  t.after(() => {
    globalThis.fetch = original;
  });

  return calls;
}

function captureConsoleErrors(t) {
  const errors = [];
  const original = console.error;

  console.error = (...args) => {
    errors.push(args.map((value) => String(value)).join(" "));
  };

  t.after(() => {
    console.error = original;
  });

  return errors;
}

function createCommandContext({ cwd, hasUI = true } = {}) {
  const notifications = [];
  const ctx = {
    cwd,
    hasUI,
    ui: {
      notify(message, level) {
        notifications.push({ message, level });
      },
    },
  };

  return { ctx, notifications };
}

function createSettledContext({ cwd, hasUI = true, messages = [] } = {}) {
  return {
    cwd,
    hasUI,
    sessionManager: {
      buildContextEntries() {
        return messages.map((message, index) => ({
          type: "message",
          id: `entry-${index}`,
          parentId: index === 0 ? null : `entry-${index - 1}`,
          timestamp: new Date(0).toISOString(),
          message,
        }));
      },
    },
  };
}

function getBrrrCommand(commands) {
  const command = commands.get("brrr");
  assert.ok(command, "expected brrr command to be registered");
  return command;
}

test("brrr subscribes to settled runs and reads the final assistant message from session state", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_settled",
    idleSeconds: null,
    includeLastAssistantMessage: true,
    message: "Fallback {project}",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  assert.equal(typeof handlers.get("agent_settled"), "function");
  assert.equal(handlers.has("agent_end"), false);

  await handlers.get("agent_settled")(
    { type: "agent_settled", aborted: false },
    createSettledContext({
      cwd: projectDir,
      messages: [
        { role: "assistant", content: "older reply" },
        { role: "assistant", content: "final settled reply" },
      ],
    }),
  );

  const [{ options }] = fetchCalls;
  assert.equal(options.redirect, "error");
  assert.deepEqual(JSON.parse(options.body), {
    title: "Pi finished",
    message: "final settled reply",
  });
});

test("brrr status command reports webhook resolution and skips UI notifications when unavailable", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  setEnvVar(t, "BRRR_STATUS_WEBHOOK", "https://api.brrr.now/v1/br_status_env");
  setEnvVar(t, "BRRR_STATUS_BRACED_WEBHOOK", "https://api.brrr.now/v1/br_status_braced");

  const configPath = path.join(agentDir, "extensions", "brrr.json");
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, commands } = createExtensionHarness();
  brrrExtension(pi);

  const handler = getBrrrCommand(commands).handler;
  const { ctx, notifications } = createCommandContext({ cwd: projectDir });

  writeBrrrConfig(configPath, {
    enabled: true,
    webhook: "$BRRR_STATUS_WEBHOOK",
    idleSeconds: 5,
  });
  await handler([], ctx);

  writeBrrrConfig(configPath, {
    enabled: false,
    webhook: "${BRRR_STATUS_BRACED_WEBHOOK}",
    idleSeconds: null,
  });
  await handler([], ctx);

  writeBrrrConfig(configPath, {
    enabled: true,
    webhook: "https://example.com/not-brrr",
    idleSeconds: 1,
  });
  await handler([], ctx);

  const { ctx: noUiCtx, notifications: noUiNotifications } = createCommandContext({
    cwd: projectDir,
    hasUI: false,
  });
  await handler([], noUiCtx);

  assert.deepEqual(notifications, [
    {
      message: "brrr is enabled; webhook configured; idle threshold 5s.",
      level: "info",
    },
    {
      message: "brrr is disabled; webhook configured; idle threshold off.",
      level: "info",
    },
    {
      message: "brrr is enabled; webhook invalid; idle threshold 1s.",
      level: "info",
    },
  ]);
  assert.deepEqual(noUiNotifications, []);
});

test("brrr formats webhook payloads from the global config", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_global",
    idleSeconds: null,
    title: "Global {project}",
    message: "Global {cwd}",
    includeLastAssistantMessage: false,
    sound: "global-sound",
    openUrl: "https://global.example/open",
    imageUrl: "https://global.example/image.png",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const consoleErrors = captureConsoleErrors(t);
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  await handler({ type: "agent_settled", aborted: false }, { cwd: projectDir, hasUI: true });

  assert.equal(consoleErrors.length, 0);
  assert.deepEqual(
    fetchCalls.map(({ url, options }) => ({ url, body: JSON.parse(options.body) })),
    [
      {
        url: "https://api.brrr.now/v1/br_global",
        body: {
          title: "Global sample-project",
          message: `Global ${projectDir}`,
          sound: "global-sound",
          open_url: "https://global.example/open",
          image_url: "https://global.example/image.png",
        },
      },
    ],
  );
});

test("brrr ignores a project webhook, even in a trusted project", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_global",
    idleSeconds: null,
  });
  writeBrrrConfig(path.join(projectDir, CONFIG_DIR_NAME, "brrr.json"), {
    webhook: "https://api.brrr.now/v1/br_project",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  await handlers.get("agent_settled")(
    { type: "agent_settled", aborted: false },
    { ...createSettledContext({ cwd: projectDir }), isProjectTrusted: () => true },
  );

  assert.deepEqual(
    fetchCalls.map(({ url }) => url),
    ["https://api.brrr.now/v1/br_global"],
  );
});

test("brrr resolves $ENV and ${ENV} webhook references when sending notifications", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  setEnvVar(t, "BRRR_WEBHOOK_DOLLAR", "https://api.brrr.now/v1/br_env_dollar");
  setEnvVar(t, "BRRR_WEBHOOK_BRACED", "https://api.brrr.now/v1/br_env_braced");

  const configPath = path.join(agentDir, "extensions", "brrr.json");
  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  writeBrrrConfig(configPath, {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "$BRRR_WEBHOOK_DOLLAR",
    idleSeconds: null,
    includeLastAssistantMessage: false,
    message: "Dollar {project}",
  });

  await handler(
    { type: "agent_settled", aborted: false },
    {
      cwd: projectDir,
      hasUI: true,
    },
  );

  writeBrrrConfig(configPath, {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "${BRRR_WEBHOOK_BRACED}",
    idleSeconds: null,
    includeLastAssistantMessage: false,
    message: "Braced {project}",
  });

  await handler(
    { type: "agent_settled", aborted: false },
    {
      cwd: projectDir,
      hasUI: true,
    },
  );

  assert.deepEqual(
    fetchCalls.map(({ url, options }) => ({ url, body: JSON.parse(options.body) })),
    [
      {
        url: "https://api.brrr.now/v1/br_env_dollar",
        body: {
          title: "Pi finished",
          message: "Dollar sample-project",
        },
      },
      {
        url: "https://api.brrr.now/v1/br_env_braced",
        body: {
          title: "Pi finished",
          message: "Braced sample-project",
        },
      },
    ],
  );
});

test("brrr checks enabled state, webhook availability and headless opt-in", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  const configPath = path.join(agentDir, "extensions", "brrr.json");
  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  writeBrrrConfig(configPath, {
    enabled: false,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_disabled",
    idleSeconds: null,
  });

  await handler(
    { type: "agent_settled", aborted: false },
    {
      cwd: projectDir,
      hasUI: true,
    },
  );

  writeBrrrConfig(configPath, {
    enabled: true,
    onlyWhenInteractive: true,
    webhook: "https://api.brrr.now/v1/br_interactive",
    idleSeconds: null,
  });

  await handler(
    { type: "agent_settled", aborted: false },
    {
      cwd: projectDir,
      hasUI: false,
    },
  );

  setEnvVar(t, "BRRR_WEBHOOK_URL", undefined);
  writeBrrrConfig(configPath, {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "$BRRR_WEBHOOK_URL",
    idleSeconds: null,
  });

  await handler(
    { type: "agent_settled", aborted: false },
    {
      cwd: projectDir,
      hasUI: true,
    },
  );

  assert.equal(fetchCalls.length, 0);

  const webhook = "https://api.brrr.now/v1/br_interactive";
  writeBrrrConfig(configPath, {
    enabled: true,
    onlyWhenInteractive: false,
    webhook,
    idleSeconds: null,
  });
  await handler(
    { type: "agent_settled", aborted: false },
    createSettledContext({ cwd: projectDir, hasUI: false }),
  );
  assert.deepEqual(
    fetchCalls.map((call) => call.url),
    [webhook],
  );
});

test("brrr requires HTTPS, a supported host and a valid webhook path independently", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  const configPath = path.join(agentDir, "extensions", "brrr.json");
  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  for (const [webhook, valid] of [
    ["https://api.brrr.now/v1/br_test", true],
    ["https://dev.api.brrr.now/v1/br_test", true],
    ["https://example.com/v1/br_test", false],
    ["http://api.brrr.now/v1/br_test", false],
    ["https://api.brrr.now/v1/test", false],
  ]) {
    writeBrrrConfig(configPath, { enabled: true, webhook, idleSeconds: null });
    await handlers.get("agent_settled")(
      { type: "agent_settled", aborted: false },
      createSettledContext({ cwd: projectDir }),
    );
    assert.deepEqual(
      fetchCalls.splice(0).map(({ url }) => url),
      valid ? [webhook] : [],
      webhook,
    );
  }
});

test("brrr skips only available macOS idle readings below the configured threshold", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  Object.defineProperty(process, "platform", { value: "darwin" });
  let reading;
  stubIdleDetection(t, () => reading);
  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  for (const [seconds, idleSeconds, expected] of [
    [19, 20, 0],
    [20, 20, 1],
    [21, 20, 1],
    [null, 20, 1],
    [19, null, 1],
  ]) {
    reading = seconds;
    writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
      enabled: true,
      webhook: "https://api.brrr.now/v1/br_idle",
      idleSeconds,
    });
    const before = fetchCalls.length;
    await handlers.get("agent_settled")(
      { type: "agent_settled", aborted: false },
      createSettledContext({ cwd: projectDir }),
    );
    assert.equal(fetchCalls.length - before, expected, `idle=${seconds}, threshold=${idleSeconds}`);
  }
});

test("brrr falls back to the defaults and warns when config JSON is invalid", async (t) => {
  stubIdleDetection(t);
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  setEnvVar(t, "BRRR_WEBHOOK_URL", "https://api.brrr.now/v1/br_defaults");
  const configPath = path.join(agentDir, "extensions", "brrr.json");
  writeFileSync(configPath, "{ invalid json\n");

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const consoleErrors = captureConsoleErrors(t);
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  await handler(
    { type: "agent_settled", aborted: false },
    createSettledContext({ cwd: projectDir }),
  );

  assert.deepEqual(
    fetchCalls.map(({ url, options }) => ({ url, body: JSON.parse(options.body) })),
    [
      {
        url: "https://api.brrr.now/v1/br_defaults",
        body: {
          title: "Pi finished",
          message: "Pi finished working in 'sample-project'.",
        },
      },
    ],
  );
  assert.equal(consoleErrors.length, 1);
  assert.ok(consoleErrors[0].startsWith(`Warning: Could not parse ${configPath}:`));
});

for (const [field, value] of Object.entries({
  enabled: "false",
  onlyWhenInteractive: "false",
  webhook: 42,
  idleSeconds: "0",
  title: null,
  message: {},
  includeLastAssistantMessage: "false",
  sound: [],
  openUrl: false,
  imageUrl: 42,
})) {
  test(`brrr warns and uses the default for a wrong-typed ${field}`, async (t) => {
    stubIdleDetection(t);
    const { agentDir, projectDir } = setupTempDirs(t);
    setAgentDirEnv(t, agentDir);
    setEnvVar(t, "BRRR_WEBHOOK_URL", "https://api.brrr.now/v1/br_defaults");
    const configPath = path.join(agentDir, "extensions", "brrr.json");
    writeBrrrConfig(configPath, {
      webhook: "https://api.brrr.now/v1/br_defaults",
      idleSeconds: null,
      [field]: value,
    });

    const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
    const consoleErrors = captureConsoleErrors(t);
    const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
    const { pi, handlers, commands } = createExtensionHarness();
    brrrExtension(pi);

    const { ctx, notifications } = createCommandContext({ cwd: projectDir });
    await getBrrrCommand(commands).handler([], ctx);
    assert.equal(
      notifications[0].message,
      `brrr is enabled; webhook configured; idle threshold ${field === "idleSeconds" ? "20s" : "off"}.`,
    );

    const context = createSettledContext({
      cwd: projectDir,
      messages:
        field === "includeLastAssistantMessage"
          ? [{ role: "assistant", content: "Settled reply" }]
          : [],
    });
    const event = { type: "agent_settled", aborted: false };
    await handlers.get("agent_settled")(event, { ...context, hasUI: false });
    assert.equal(fetchCalls.length, 0);
    await handlers.get("agent_settled")(event, context);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "https://api.brrr.now/v1/br_defaults");
    assert.deepEqual(JSON.parse(fetchCalls[0].options.body), {
      title: "Pi finished",
      message:
        field === "includeLastAssistantMessage"
          ? "Settled reply"
          : "Pi finished working in 'sample-project'.",
    });
    assert.deepEqual(
      consoleErrors,
      Array(3).fill(`Warning: Invalid config in ${configPath}: wrong type for ${field}.`),
    );
  });
}

for (const root of [null, [], 42, "config"]) {
  test(`brrr warns and ignores a non-object config root: ${JSON.stringify(root)}`, async (t) => {
    stubIdleDetection(t);
    const { agentDir, projectDir } = setupTempDirs(t);
    setAgentDirEnv(t, agentDir);
    setEnvVar(t, "BRRR_WEBHOOK_URL", "https://api.brrr.now/v1/br_defaults");
    const configPath = path.join(agentDir, "extensions", "brrr.json");
    writeBrrrConfig(configPath, root);

    const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
    const consoleErrors = captureConsoleErrors(t);
    const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
    const { pi, handlers } = createExtensionHarness();
    brrrExtension(pi);
    await handlers.get("agent_settled")(
      { type: "agent_settled", aborted: false },
      createSettledContext({ cwd: projectDir }),
    );

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "https://api.brrr.now/v1/br_defaults");
    assert.equal(
      JSON.parse(fetchCalls[0].options.body).message,
      "Pi finished working in 'sample-project'.",
    );
    assert.deepEqual(consoleErrors, [
      `Warning: Invalid config in ${configPath}: expected an object.`,
    ]);
  });
}

test("brrr extracts only text parts from the latest structured assistant message", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_structured",
    idleSeconds: null,
    includeLastAssistantMessage: true,
    message: "Fallback {project}",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  await handler(
    { type: "agent_settled", aborted: false },
    createSettledContext({
      cwd: projectDir,
      messages: [
        { role: "assistant", content: "Older reply that should not be used." },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Ignore me" },
            { type: "tool_result", text: "Ignore tool output" },
            { type: "text", text: "Structured line 1" },
            { type: "text", text: "Structured line 2" },
          ],
        },
      ],
    }),
  );

  const [{ options }] = fetchCalls;
  assert.deepEqual(JSON.parse(options.body), {
    title: "Pi finished",
    message: "Structured line 1\nStructured line 2",
  });
});

test("brrr skips empty latest assistant content and falls back to the configured template", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_skip_latest_empty",
    idleSeconds: null,
    includeLastAssistantMessage: true,
    message: "Fallback {project}",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 202 }));
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  await handler(
    { type: "agent_settled", aborted: false },
    createSettledContext({
      cwd: projectDir,
      messages: [
        { role: "assistant", content: "Older reply that should be ignored." },
        {
          role: "assistant",
          content: [
            { type: "toolCall", name: "bash", arguments: { command: "pwd" } },
            { type: "image", source: "ignored" },
            { type: "text", text: "   " },
          ],
        },
      ],
    }),
  );

  const [{ options }] = fetchCalls;
  assert.deepEqual(JSON.parse(options.body), {
    title: "Pi finished",
    message: "Fallback sample-project",
  });
});

test("brrr uses the last assistant message, truncates payloads, and logs webhook failures", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);

  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    webhook: "https://api.brrr.now/v1/br_failure",
    idleSeconds: null,
    title: "Done {project}",
    message: "Fallback {project}",
    includeLastAssistantMessage: true,
    sound: "   ",
    openUrl: "",
    imageUrl: "  ",
  });

  const fetchCalls = patchFetch(t, async () => ({ status: 500 }));
  const consoleErrors = captureConsoleErrors(t);
  const brrrExtension = await loadFreshExtension("extensions/brrr/index.ts");
  const { pi, handlers } = createExtensionHarness();
  brrrExtension(pi);

  const handler = handlers.get("agent_settled");
  assert.equal(typeof handler, "function");

  const assistantMessage = `${"x".repeat(805)}\n`;
  await assert.doesNotReject(() =>
    handler(
      { type: "agent_settled", aborted: false },
      createSettledContext({
        cwd: projectDir,
        messages: [
          { role: "user", content: "Ignore me" },
          { role: "assistant", content: assistantMessage },
        ],
      }),
    ),
  );

  const [{ url, options }] = fetchCalls;
  assert.equal(url, "https://api.brrr.now/v1/br_failure");
  assert.deepEqual(JSON.parse(options.body), {
    title: "Done sample-project",
    message: `${"x".repeat(797)}...`,
  });
  assert.deepEqual(consoleErrors, ["brrr notification failed: Unexpected response status 500."]);
});

test("brrr substitutes both placeholders once and treats project names literally", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    idleSeconds: null,
    webhook: "https://api.brrr.now/v1/br_test",
    title: "Done {project} {cwd}",
    message: "Fallback {project}",
    includeLastAssistantMessage: true,
  });
  const calls = patchFetch(t, async () => ({ status: 200 }));
  const { pi, handlers } = createExtensionHarness();
  (await loadFreshExtension("extensions/brrr/index.ts"))(pi);
  const settled = handlers.get("agent_settled");
  const project = "$&{cwd}$'";
  const cwd = path.join(projectDir, project);
  await settled(
    { type: "agent_settled", aborted: false },
    createSettledContext({ cwd, messages: [] }),
  );
  const { title, message } = JSON.parse(calls[0].options.body);
  assert.equal(title, "Done " + project + " " + cwd);
  assert.equal(message, "Fallback " + project);
});

test("brrr truncates full graphemes within the message budget", async (t) => {
  const { agentDir, projectDir } = setupTempDirs(t);
  setAgentDirEnv(t, agentDir);
  writeBrrrConfig(path.join(agentDir, "extensions", "brrr.json"), {
    enabled: true,
    onlyWhenInteractive: false,
    idleSeconds: null,
    webhook: "https://api.brrr.now/v1/br_test",
    title: "Done {project} {cwd}",
    message: "Fallback {project}",
    includeLastAssistantMessage: true,
  });
  const calls = patchFetch(t, async () => ({ status: 200 }));
  const { pi, handlers } = createExtensionHarness();
  (await loadFreshExtension("extensions/brrr/index.ts"))(pi);
  const settled = handlers.get("agent_settled");
  for (const suffix of ["🍀", "e\u0301", "👩‍💻"]) {
    const prefix = "a".repeat(796);
    await settled(
      { type: "agent_settled", aborted: false },
      createSettledContext({
        cwd: projectDir,
        messages: [{ role: "assistant", content: prefix + suffix + "extra" }],
      }),
    );
    const { message } = JSON.parse(calls.at(-1).options.body);
    assert.equal(message, prefix + "...");
  }
});
