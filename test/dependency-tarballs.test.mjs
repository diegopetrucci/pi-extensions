import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { prepareDependencyTarballs } from "./support/dependency-tarballs.mjs";

const name = "@fixture/runtime";
const version = "1.0.0";

function fixture(t) {
  const tmp = mkdtempDisposableSync(path.join(tmpdir(), "dependency-tarballs-"));
  t.after(tmp.remove);
  const root = tmp.path;
  const cache = path.join(root, "cache");
  const destination = path.join(root, "packed");
  const key = `node_modules/${name}`;
  const directory = path.join(root, key);
  const manifest = path.join(directory, "package.json");
  mkdirSync(directory, { recursive: true });
  mkdirSync(destination);
  writeFileSync(manifest, JSON.stringify({ name, version, scripts: { prepack: "exit 1" } }));
  const entry = path.join(directory, "index.js");
  writeFileSync(entry, "original content");

  function lock(bytes) {
    const integrity = "sha512-" + hash("sha512", bytes, "base64");
    const packages = { [key]: { version, integrity } };
    writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ packages }));
    const hex = hash("sha512", bytes, "hex");
    const parent = path.join(
      cache,
      "_cacache",
      "content-v2",
      "sha512",
      hex.slice(0, 2),
      hex.slice(2, 4),
    );
    mkdirSync(parent, { recursive: true });
    return path.join(parent, hex.slice(4));
  }
  function prepare() {
    const prepared = prepareDependencyTarballs([name, name], destination, { root, cache });
    assert.equal(prepared.size, 1);
    assert.equal(prepared.get(name).version, version);
    return prepared.get(name).tarball;
  }
  return { lock, prepare, entry, manifest };
}

test("offline packs use verified snapshots and repack locally on cache misses or corruption", (t) => {
  const { lock, prepare, entry } = fixture(t);
  lock("uncached");
  const archive = readFileSync(prepare());
  assert.match(gunzipSync(archive).toString(), /original content/);

  const cached = lock(archive);
  writeFileSync(cached, archive);
  writeFileSync(entry, "local content");
  const snapshot = prepare();
  writeFileSync(cached, "corrupt");
  assert.deepEqual(readFileSync(snapshot), archive);

  const fallback = readFileSync(prepare());
  assert.match(gunzipSync(fallback).toString(), /local content/);
  assert.equal(readFileSync(cached, "utf8"), "corrupt");
});

test("a cache hit cannot hide a different installed dependency or version", (t) => {
  const { lock, prepare, manifest } = fixture(t);
  const cached = lock("cached");
  writeFileSync(cached, "cached");
  writeFileSync(manifest, JSON.stringify({ name, version: "2.0.0" }));
  assert.throws(prepare, /version mismatch/);
  writeFileSync(manifest, JSON.stringify({ name: "other", version }));
  assert.throws(prepare, /unexpected package/);
});
