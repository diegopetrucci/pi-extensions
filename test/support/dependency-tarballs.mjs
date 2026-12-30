import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "./fixture-process.mjs";
import { readJson, repoRoot } from "../workspace-package-helpers.mjs";

function npmCacheDir() {
  if (process.env.npm_config_cache) return process.env.npm_config_cache;
  // Direct node --test invocations don't inherit npm's configuration.
  try {
    return execFileSync("npm", ["config", "get", "cache", "--offline"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
  } catch {
    return undefined;
  }
}

function verifiedArchive(cache, integrity, destination) {
  if (!cache || typeof integrity !== "string" || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity))
    return;

  // npm's content-v2 layout is only a read optimization. A different layout,
  // a pruned cache or a bad digest falls back to packing the installed directory.
  const hex = Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex");
  const store = path.join(cache, "_cacache", "content-v2", "sha512");
  let bytes;
  try {
    bytes = readFileSync(path.join(store, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)));
  } catch {
    return;
  }
  if (`sha512-${hash("sha512", bytes, "base64")}` !== integrity) return;

  // Hand npm the exact bytes we verified, independent of later cache changes.
  const archive = path.join(destination, hex + ".tgz");
  writeFileSync(archive, bytes);
  return archive;
}

function packDirectory(directory, destination) {
  const output = execFileSync(
    "npm",
    [
      "pack",
      directory,
      "--offline",
      "--ignore-scripts",
      "--json",
      "--pack-destination",
      destination,
    ],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const entries = JSON.parse(output);
  assert.equal(entries.length, 1, `expected one npm pack result for ${directory}`);
  return path.join(destination, entries[0].filename);
}

export function verifyInstalledPackage(root, name, version) {
  const directory = path.join(root, "node_modules", name);
  const manifestPath = path.join(directory, "package.json");
  assert.ok(existsSync(manifestPath), `missing installed package ${name} in ${root}`);
  const manifest = readJson(manifestPath);
  assert.equal(manifest.name, name, `unexpected package at ${directory}`);
  assert.equal(manifest.version, version, `version mismatch for ${name} in ${root}`);
  return { directory, manifest };
}

export function prepareDependencyTarballs(
  names,
  destination,
  { root = repoRoot, cache = npmCacheDir() } = {},
) {
  const { packages } = readJson(path.join(root, "package-lock.json"));
  const tarballs = new Map();
  for (const name of new Set(names)) {
    const locked = packages[`node_modules/${name}`];
    assert.ok(locked?.version, `missing locked version for ${name}`);
    const { directory } = verifyInstalledPackage(root, name, locked.version);
    const archive = verifiedArchive(cache, locked.integrity, destination);
    tarballs.set(name, {
      version: locked.version,
      tarball: archive ?? packDirectory(directory, destination),
    });
  }
  return tarballs;
}
