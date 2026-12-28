import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

let importCounter = 0;

// Reload only the entry point when a test needs fresh module-level state.
export function loadFreshExtension(relativePath) {
  return loadExtension(relativePath, { fresh: true });
}

export async function loadExtension(relativePath, { fresh = false } = {}) {
  const moduleUrl = pathToFileURL(path.join(repoRoot, relativePath));
  if (fresh) moduleUrl.searchParams.set("test", String(importCounter++));
  const extensionModule = await import(moduleUrl.href);
  return extensionModule.default;
}

export function createExtensionHarness({ execImpl, getSettings } = {}) {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const toolRendererResolvers = [];
  const execCalls = [];
  const sentUserMessages = [];
  const pi = {
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
    registerTool(definition) {
      tools.set(definition.name, definition);
    },
    registerCommand(name, definition) {
      commands.set(name, definition);
    },
    registerToolRenderer(resolver) {
      toolRendererResolvers.push(resolver);
    },
    sendUserMessage(message, options) {
      sentUserMessages.push({ message, options });
    },
    async exec(...args) {
      execCalls.push(args);
      if (!execImpl) {
        throw new Error("pi.exec should not have been called");
      }
      return execImpl(...args);
    },
  };
  if (getSettings) pi.getSettings = getSettings;

  return {
    pi,
    handlers,
    tools,
    commands,
    toolRendererResolvers,
    execCalls,
    sentUserMessages,
  };
}

export function getCommand(harness, name) {
  const command = harness.commands.get(name);
  assert.ok(command, `expected ${name} command to be registered`);
  return command;
}

export function getHandler(harness, name) {
  const handler = harness.handlers.get(name);
  assert.equal(typeof handler, "function", `expected ${name} handler to be registered`);
  return handler;
}

export function completionValues(result) {
  return result?.map((entry) => entry.value) ?? [];
}

export function createGuardHandlers(factory) {
  const { pi, handlers } = createExtensionHarness();
  factory({ on: pi.on });
  return handlers;
}
