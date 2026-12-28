import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const originalEnvs = new WeakMap();

function assignEnv(key, value) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

// A test may simulate several environments. Restore each key to its first value.
export function setEnv(t, key, value) {
  let originals = originalEnvs.get(t);
  if (!originals) {
    originals = new Map();
    originalEnvs.set(t, originals);
    t.after(() => {
      for (const [name, original] of originals) assignEnv(name, original);
      originalEnvs.delete(t);
    });
  }
  if (!originals.has(key)) originals.set(key, process.env[key]);
  assignEnv(key, value);
}

export function setAgentDirEnv(t, agentDir) {
  setEnv(t, "PI_CODING_AGENT_DIR", agentDir);
}

export function setupAgentDir(t, role, { extensionPathConflict = false } = {}) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), role + "-test-"));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const agentDir = path.join(rootDir, "agent");
  const extensions = path.join(agentDir, "extensions");
  mkdirSync(agentDir);
  if (extensionPathConflict) writeFileSync(extensions, "conflict\n");
  else mkdirSync(extensions);
  setAgentDirEnv(t, agentDir);
  return { rootDir, agentDir, configPath: path.join(extensions, role + ".json") };
}
