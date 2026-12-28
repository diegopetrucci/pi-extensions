import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";
import { assertSharedHelperImports } from "./support/shared-helper-imports.mjs";

const source = "shared/subagent-mcp/subagent-mcp.ts";
const consumers = sharedConsumers(source);
const sdkConsumers = consumers.filter(({ name }) => name !== "oracle" && name !== "contrarian");
const toolGuardConsumers = sdkConsumers.filter(({ name }) => name !== "librarian");

const VERSION_CASES = [
  ["0.99.0", false],
  ["1.0.3", false],
  ["1.0.4", true],
  ["1.1.0", true],
  ["2.0.0", true],
  [undefined, false],
  ["garbage", false],
  ["1.0.4garbage", false],
  ["1.0.4.0", false],
  ["1.0.4+build.2", true],
  ["", false],
  ["1.0.4-alpha.1", true],
];

const TOOL_CASES = [
  ["mcp__github__search", true],
  ["tool_search", true],
  ["list_mcp_resources", true],
  ["list_mcp_resource_templates", true],
  ["read_mcp_resource", true],
  ["read", false],
  ["mcp", false],
];

async function loadModule(relativePath) {
  return import(pathToFileURL(path.join(repoRoot, relativePath)).href);
}

test("subagent MCP copies share one tool allowlist and Pi >=1.0.4 version gate", async () => {
  const modules = [{ name: "canonical", module: await loadModule(source) }];
  for (const { name, destination } of consumers) {
    modules.push({ name, module: await loadModule(destination) });
  }

  const canonicalTools = [...modules[0].module.SUBAGENT_MCP_TOOLS];
  assert.deepEqual(canonicalTools, [
    "mcp__*",
    "tool_search",
    "list_mcp_resources",
    "list_mcp_resource_templates",
    "read_mcp_resource",
  ]);

  for (const { name, module } of modules) {
    assert.deepEqual([...module.SUBAGENT_MCP_TOOLS], canonicalTools, `${name} tool list drifted`);
    for (const [version, expected] of VERSION_CASES) {
      assert.equal(
        module.isMcpCompatibleVersion(version),
        expected,
        `${name}: isMcpCompatibleVersion(${JSON.stringify(version)})`,
      );
    }
    for (const [toolName, expected] of TOOL_CASES) {
      assert.equal(
        module.isSubagentMcpTool(toolName),
        expected,
        `${name}: isSubagentMcpTool(${toolName})`,
      );
    }
  }
});

test("extension entry points import MCP helpers instead of redefining them", () => {
  assertSharedHelperImports(consumers, "SUBAGENT_MCP_TOOLS");
  assertSharedHelperImports(sdkConsumers, "isMcpCompatibleVersion");
  assertSharedHelperImports(sdkConsumers, "createMcpSubagentFactories");
  assertSharedHelperImports(toolGuardConsumers, "isSubagentMcpTool");
});

test("a loosened 1.0.3 version gate is rejected by the shared corpus", async () => {
  const drifted = (v) => {
    if (!v) return false;
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
    if (!m) return false;
    const major = Number(m[1]),
      minor = Number(m[2]),
      patch = Number(m[3]);
    if (major !== 1) return major > 1;
    if (minor !== 0) return minor > 0;
    return patch >= 3;
  };
  assert.equal(drifted("1.0.3"), true);
  const canonical = await loadModule(source);
  assert.equal(canonical.isMcpCompatibleVersion("1.0.3"), false);
});
