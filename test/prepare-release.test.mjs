import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { execFileSync } from "./support/fixture-process.mjs";
import { inspectInParallel, prepareRelease, PUBLIC_REGISTRY } from "../scripts/prepare-release.mjs";

async function json(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function fixture(t, fleetMarkers) {
  const root = await mkdtemp(path.join(os.tmpdir(), "prepare-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await json(path.join(root, "package.json"), {
    name: "@example/umbrella",
    version: "1.0.0",
    workspaces: ["packages/*"],
    dependencies: { "plain-addon": "1.0.0" },
  });
  await json(path.join(root, "packages/a/package.json"), {
    name: "@example/a",
    version: "1.0.0",
    dependencies: { "plain-addon": "1.0.0" },
    peerDependencies: { "plain-addon": "1.0.0" },
    devDependencies: { "plain-addon": "1.0.0" },
  });
  await json(path.join(root, "packages/b/package.json"), {
    name: "plain-addon",
    version: "1.0.0",
  });
  await json(path.join(root, "package-lock.json"), {
    name: "@example/umbrella",
    version: "1.0.0",
    lockfileVersion: 3,
    packages: {
      "": { name: "@example/umbrella", version: "1.0.0" },
      "packages/a": { name: "@example/a", version: "1.0.0" },
      "packages/b": { name: "plain-addon", version: "1.0.0" },
    },
  });
  const input = {
    releaseVersion: "1.1.0",
    versions: {
      "@example/umbrella": "1.1.0",
      "@example/a": "1.1.0",
      "plain-addon": "1.1.0",
    },
    fleetMarkers,
  };
  await json(path.join(root, "release.json"), input);
  return { root, input };
}

async function snapshotRepository(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const snapshot = new Map();
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    snapshot.set(
      path.relative(root, file),
      entry.isDirectory() ? null : await readFile(file, "utf8"),
    );
  }
  return snapshot;
}

function notFoundResult(notFoundOnStdout) {
  const message = "npm error code E404\nnpm error 404 Not Found";
  return notFoundOnStdout
    ? { code: 1, stdout: message, stderr: "" }
    : { code: 1, stdout: "", stderr: message };
}

function packResult(name, version, shasum) {
  return {
    name,
    version,
    filename: `${name.replace(/^@/, "").replaceAll("/", "-")}-${version}.tgz`,
    shasum,
    size: 100 + name.length,
    unpackedSize: 200 + name.length,
    files: [{ path: "package.json" }, { path: "index.js" }],
  };
}

function mockRunner(
  root,
  {
    local = {},
    baseline = {},
    localPayloads = {},
    baselinePayloads = {},
    artifactOverrides = {},
    artifactDirectories = [],
    target = {},
    registryError,
    installError,
    staleTopLevel = false,
    notFoundOnStdout = false,
    calls = [],
  } = {},
) {
  return async (file, args, options = {}) => {
    calls.push({ file, args: [...args], cwd: options.cwd });
    assert.equal(file, "npm");
    assert.ok(args.some((arg) => arg === `--registry=${PUBLIC_REGISTRY}`));
    assert.ok(!args.includes("publish"), "release preparation must never execute npm publish");
    if (args[0] === "install") {
      assert.equal(options.timeout, undefined);
      assert.deepEqual(args, [
        "install",
        "--package-lock-only",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        `--registry=${PUBLIC_REGISTRY}`,
      ]);
      const lockPath = path.join(root, "package-lock.json");
      const lock = JSON.parse(await readFile(lockPath, "utf8"));
      for (const key of Object.keys(lock.packages)) {
        const manifestPath = key
          ? path.join(root, key, "package.json")
          : path.join(root, "package.json");
        lock.packages[key].version = JSON.parse(await readFile(manifestPath, "utf8")).version;
      }
      lock.version = staleTopLevel ? "0.0.0" : lock.packages[""].version;
      await json(lockPath, lock);
      if (installError) return { code: 1, stdout: "", stderr: installError };
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "view") {
      assert.equal(options.timeout, 60_000);
      const spec = args[1];
      if (registryError) return { code: 1, stdout: "", stderr: registryError };
      if (target[spec] === "published")
        return {
          code: 0,
          stdout: JSON.stringify(spec.split("@").at(-1)),
          stderr: "",
        };
      return notFoundResult(notFoundOnStdout);
    }
    assert.equal(args[0], "pack");
    const dryRun = args.includes("--dry-run");
    assert.ok(args.includes("--json") && args.includes("--ignore-scripts"));
    if (!dryRun) assert.ok(args.includes("--pack-destination"));
    const destinationIndex = args.indexOf("--pack-destination");
    const spec = args
      .slice(1, destinationIndex === -1 ? args.length : destinationIndex)
      .filter((arg) => !arg.startsWith("-"))
      .at(-1);
    assert.equal(options.timeout, spec ? 60_000 : undefined);
    if (args.includes("--workspaces")) {
      assert.equal(options.cwd, root);
      assert.ok(
        dryRun && !spec && args.includes("--include-workspace-root") && args.includes("--offline"),
      );
      const results = [];
      // npm output order need not match discovery order.
      for (const dir of ["packages/b", ".", "packages/a"]) {
        const { name, version } = JSON.parse(
          await readFile(path.join(root, dir, "package.json"), "utf8"),
        );
        results.push(packResult(name, version, local[name] ?? `same:${name}`));
      }
      return { code: 0, stdout: JSON.stringify(results), stderr: "" };
    }
    assert.ok(!args.includes("--offline"));
    assert.ok(spec || !dryRun, "local dry runs must be batched");
    let name;
    let version;
    let shasum;
    if (spec) {
      name = spec.slice(0, spec.lastIndexOf("@"));
      version = spec.slice(spec.lastIndexOf("@") + 1);
      if (baseline[name] === "absent") return notFoundResult(notFoundOnStdout);
      shasum = baseline[name] ?? `same:${name}`;
    } else {
      const manifest = JSON.parse(await readFile(path.join(options.cwd, "package.json"), "utf8"));
      name = manifest.name;
      version = manifest.version;
      shasum = local[name] ?? `same:${name}`;
    }
    const result = packResult(name, version, shasum);
    const { filename } = result;
    if (!dryRun) {
      const destination = args[destinationIndex + 1];
      artifactDirectories.push(destination);
      const key = `${spec ? "baseline" : "local"}:${name}`;
      if (Object.prototype.hasOwnProperty.call(artifactOverrides, key)) {
        const artifact = artifactOverrides[key];
        if (artifact !== null) {
          await mkdir(destination, { recursive: true });
          await writeFile(path.join(destination, filename), artifact);
        }
      } else {
        await mkdir(destination, { recursive: true });
        const payload = spec
          ? (baselinePayloads[name] ?? `${shasum}\n`)
          : (localPayloads[name] ?? `${shasum}\n`);
        await writeFile(
          path.join(destination, filename),
          gzipSync(payload, { level: spec ? 1 : 9 }),
        );
      }
    }
    return {
      code: 0,
      stdout: JSON.stringify([result]),
      stderr: "",
    };
  };
}

const changedHashes = {
  "@example/umbrella": "changed-root-artifact",
  "@example/a": "changed-a-artifact",
  "plain-addon": "changed-unscoped-artifact",
};

test("dry-run selects packages by pack artifacts, includes root overlap, orders the DAG, and is stable", async (t) => {
  const { root } = await fixture(t);
  const calls = [];
  const run = mockRunner(root, { local: changedHashes, calls });
  const before = await readFile(path.join(root, "package.json"), "utf8");
  const first = await prepareRelease({
    cwd: path.join(root, "packages/a"),
    inputPath: "../../release.json",
    run,
  });
  const second = await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    run,
  });
  assert.deepEqual(first, second);
  assert.equal(calls.filter(({ args }) => args.includes("--workspaces")).length, 2);
  assert.equal(first.mode, "dry-run");
  assert.deepEqual(
    first.packages.map(({ name }) => name),
    ["plain-addon", "@example/a", "@example/umbrella"],
  );
  assert.ok(
    first.packages.every(
      ({ size, unpackedSize, fileCount }) => size > 0 && unpackedSize > size && fileCount === 2,
    ),
  );
  assert.ok(first.documents.every(({ action }) => action === "would-create"));
  assert.equal(await readFile(path.join(root, "package.json"), "utf8"), before);
  assert.ok(
    calls.every(
      ({ args }) =>
        !args.includes("publish") && !args.some((arg) => /token|commit|tag|push|release/.test(arg)),
    ),
  );
});

test("invalid local pack results abort before registry reads or writes", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root);
  const before = await snapshotRepository(root);
  const a = packResult("@example/a", "1.0.0", "local");
  const b = packResult("plain-addon", "1.0.0", "local");
  const umbrella = packResult("@example/umbrella", "1.0.0", "local");
  const cases = [
    [JSON.stringify([a, b]), /Missing local pack result for @example\/umbrella/],
    [JSON.stringify([a, a, umbrella]), /Duplicate local pack result for @example\/a/],
    [
      JSON.stringify([a, b, { ...umbrella, name: "extra" }]),
      /Unexpected local pack result for extra/,
    ],
    [JSON.stringify([a, { ...b, version: "2.0.0" }, umbrella]), /version mismatch for plain-addon/],
    ["{", /Invalid npm pack JSON/],
    ["{}", /Expected npm pack results/],
    [JSON.stringify([a, null, umbrella]), /Invalid npm pack result/],
    [null, /local workspace pack failed.*boom/],
  ];
  for (const [stdout, error] of cases) {
    await assert.rejects(
      prepareRelease({
        cwd: root,
        inputPath: "release.json",
        write: true,
        run: async (_file, args) => {
          assert.ok(args.includes("--workspaces"));
          return stdout === null
            ? { code: 1, stdout: "", stderr: "boom" }
            : { code: 0, stdout, stderr: "" };
        },
      }),
      error,
    );
    assert.deepEqual(await snapshotRepository(root), before);
  }
});

test("canonical tar payloads ignore recompression and select only genuinely changed packages", async (t) => {
  const { root } = await fixture(t);
  const artifactDirectories = [];
  const summary = await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    run: mockRunner(root, {
      local: { "@example/a": "local-a", "plain-addon": "local-addon" },
      baseline: { "@example/a": "registry-a", "plain-addon": "registry-addon" },
      localPayloads: {
        "@example/a": "same tar payload",
        "plain-addon": "local tar payload",
      },
      baselinePayloads: {
        "@example/a": "same tar payload",
        "plain-addon": "registry tar payload",
      },
      artifactDirectories,
    }),
  });
  assert.deepEqual(
    summary.packages.map(({ name }) => name),
    ["plain-addon"],
  );
  assert.equal(artifactDirectories.length, 4);
  for (const directory of artifactDirectories)
    await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("canonical registry tarball download failure aborts with a useful error", async (t) => {
  const { root } = await fixture(t);
  const artifactDirectories = [];
  const baseRun = mockRunner(root, {
    local: { "@example/a": "local-a" },
    baseline: { "@example/a": "registry-a" },
    artifactDirectories,
  });
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: async (file, args, options) => {
        if (
          args[0] === "pack" &&
          !args.includes("--dry-run") &&
          args.includes("@example/a@1.0.0")
        ) {
          return {
            code: 1,
            stdout: "",
            stderr: "npm error code E503\nnpm error fetch failed: registry unavailable",
          };
        }
        return baseRun(file, args, options);
      },
    }),
    /registry pack for @example\/a failed \(1\): npm error code E503\nnpm error fetch failed: registry unavailable/,
  );
  for (const directory of artifactDirectories)
    await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("malformed, bounded-overflow, or missing tar payloads remain changed", async (t) => {
  const mib = 1024 * 1024;
  const compressedLimit = 8 * mib;
  const payloadLimit = 16 * mib;
  const cases = [
    ["malformed", () => ({ "baseline:@example/a": Buffer.from("not gzip") })],
    [
      "compressed-size",
      () => {
        const payload = Buffer.alloc(compressedLimit + 1);
        const localArtifact = gzipSync(payload, { level: 9 });
        const baselineArtifact = gzipSync(payload, { level: 0 });
        assert.ok(localArtifact.length < compressedLimit);
        assert.ok(baselineArtifact.length > compressedLimit);
        return {
          "local:@example/a": localArtifact,
          "baseline:@example/a": baselineArtifact,
        };
      },
    ],
    [
      "decompressed-size",
      () => {
        const artifact = gzipSync(Buffer.alloc(payloadLimit + 1), { level: 1 });
        assert.ok(artifact.length < compressedLimit);
        return {
          "local:@example/a": artifact,
          "baseline:@example/a": artifact,
        };
      },
    ],
    ["missing", () => ({ "baseline:@example/a": null })],
  ];
  for (const [label, artifacts] of cases) {
    const { root } = await fixture(t);
    const summary = await prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, {
        local: { "@example/a": `local-${label}` },
        baseline: { "@example/a": `registry-${label}` },
        artifactOverrides: artifacts(),
      }),
    });
    assert.deepEqual(
      summary.packages.map(({ name }) => name),
      ["@example/a"],
    );
  }
});

test("registry target collisions and non-404 errors hard-fail", async (t) => {
  const { root } = await fixture(t);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, {
        local: { "@example/a": "changed" },
        target: { "@example/a@1.1.0": "published" },
      }),
    }),
    /already published: @example\/a@1\.1\.0/,
  );
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, {
        local: { "@example/a": "changed" },
        registryError: "npm error code E500\nserver unavailable",
      }),
    }),
    /registry target check.*E500/,
  );
});

test("fleet markers must belong to selected packages, even in a dry run", async (t) => {
  const { root } = await fixture(t, { "plain-addon": "0.80.6" });
  const manifest = path.join(root, "packages/a/package.json");
  const before = await readFile(manifest);
  for (const local of [{ "@example/a": "changed" }, {}]) {
    for (const write of [false, true]) {
      const calls = [];
      await assert.rejects(
        prepareRelease({
          cwd: root,
          inputPath: "release.json",
          write,
          run: mockRunner(root, { local, calls }),
        }),
        /fleetMarkers.*unselected.*plain-addon/,
      );
      assert.ok(!calls.some(({ args }) => args[0] === "install"));
      assert.deepEqual(await readFile(manifest), before);
      await assert.rejects(stat(path.join(root, "docs")), { code: "ENOENT" });
    }
  }
});

test("write mode synchronizes selected versions and lock entries, writes optional markers, and preserves prose on rerun", async (t) => {
  const { root } = await fixture(t, { "plain-addon": "0.80.6" });
  const humanDoc = path.join(root, "docs/github-release-v1.1.0.md");
  await mkdir(path.dirname(humanDoc), { recursive: true });
  const evidence =
    '<!-- prepare-release:packages [["plain-addon","1.1.0"],["@example/a","1.1.0"],["@example/umbrella","1.1.0"]] -->';
  await writeFile(
    humanDoc,
    `Human summary.\n\n## Highlights\n\nKeep this prose.\n\n## Packages\n\nHand edited.\n\n## Install\n\nUse tlh.\n\n${evidence}\n`,
  );
  const calls = [];
  const run = mockRunner(root, { local: changedHashes, calls });
  const first = await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run,
  });
  const prose = await readFile(humanDoc, "utf8");
  const second = await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run,
  });
  assert.equal(await readFile(humanDoc, "utf8"), prose);
  assert.equal(prose.startsWith("Human summary."), true);
  assert.match(prose, /## Highlights[\s\S]*## Packages[\s\S]*## Install/);
  assert.doesNotMatch(prose, /^# GitHub release body/m);
  assert.equal(
    first.documents.find(({ path: p }) => p.includes("github-release")).action,
    "preserved",
  );
  assert.ok(second.documents.every(({ action }) => action === "preserved"));
  for (const relative of ["package.json", "packages/a/package.json", "packages/b/package.json"]) {
    assert.equal(JSON.parse(await readFile(path.join(root, relative), "utf8")).version, "1.1.0");
  }
  const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
  assert.deepEqual(
    Object.values(lock.packages).map(({ version }) => version),
    ["1.1.0", "1.1.0", "1.1.0"],
  );
  assert.equal(
    await readFile(path.join(root, "packages/b/.pi-fleet-tested-version"), "utf8"),
    "0.80.6\n",
  );
  assert.equal(calls.filter(({ args }) => args[0] === "install").length, 2);
});

test("new absent baseline is changed and exact versions are mandatory", async (t) => {
  const { root, input } = await fixture(t);
  delete input.versions["plain-addon"];
  await json(path.join(root, "release.json"), input);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, { baseline: { "plain-addon": "absent" } }),
    }),
    /Changed package plain-addon needs an exact target version/,
  );
});

test("killed registry reads fail even with partial not-found output", async (t) => {
  for (const stage of ["baseline dry-run", "baseline artifact", "target view"]) {
    await t.test(stage, async (t) => {
      const { root } = await fixture(t);
      const run = mockRunner(root, { local: changedHashes });
      await assert.rejects(
        prepareRelease({
          cwd: root,
          inputPath: "release.json",
          run: async (file, args, options) => {
            const registryPack = args[0] === "pack" && args.includes("plain-addon@1.0.0");
            if (
              (stage === "target view" && args[0] === "view") ||
              (stage !== "target view" &&
                registryPack &&
                args.includes("--dry-run") === (stage === "baseline dry-run"))
            ) {
              assert.equal(options.timeout, 60_000);
              return {
                code: 1,
                killed: true,
                signal: "SIGTERM",
                stdout: "npm error code E404",
                stderr: "Command timed out after 60000 ms (SIGTERM)",
              };
            }
            return run(file, args, options);
          },
        }),
        /(?:registry baseline|registry pack|registry target check).*timed out/,
      );
    });
  }
});

test("stdout-only exact not-found is an absent baseline", async (t) => {
  const { root, input } = await fixture(t);
  delete input.versions["plain-addon"];
  await json(path.join(root, "release.json"), input);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, {
        baseline: { "plain-addon": "absent" },
        notFoundOnStdout: true,
      }),
    }),
    /Changed package plain-addon needs an exact target version/,
  );
});

test("npm pack ETARGET no matching version output is treated as an absent baseline", async (t) => {
  const { root, input } = await fixture(t);
  delete input.versions["plain-addon"];
  await json(path.join(root, "release.json"), input);
  const run = mockRunner(root);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: async (file, args, options) => {
        if (args[0] === "pack" && args.some((arg) => arg === "plain-addon@1.0.0")) {
          return {
            code: 1,
            stdout: "",
            stderr:
              "npm error code ETARGET\nnpm error notarget No matching version found for plain-addon@1.0.0.",
          };
        }
        return run(file, args, options);
      },
    }),
    /Changed package plain-addon needs an exact target version/,
  );
});

test("malformed versions maps and explicit release versions fail before npm work", async (t) => {
  const { root, input } = await fixture(t);
  for (const [invalid, error] of [
    [{ versions: null }, /versions object/],
    [{ versions: [] }, /versions object/],
    [{ releaseVersion: ["1.2.3"] }, /releaseVersion/],
    [{ releaseVersion: null }, /releaseVersion/],
    [{ releaseVersion: "1.2" }, /releaseVersion/],
  ]) {
    await json(path.join(root, "release.json"), { ...input, ...invalid });
    const calls = [];
    await assert.rejects(
      prepareRelease({
        cwd: root,
        inputPath: "release.json",
        run: mockRunner(root, { local: { "@example/a": "changed" }, calls }),
      }),
      error,
    );
    assert.deepEqual(calls, []);
  }
});

test("selected root rejects a mismatched explicit releaseVersion before document validation, while unchanged root keeps independent releaseVersion", async (t) => {
  const { root, input } = await fixture(t);
  await mkdir(path.join(root, "docs"), { recursive: true });
  await writeFile(
    path.join(root, "docs/github-release-v9.9.9.md"),
    "stale document without marker\n",
  );
  input.releaseVersion = "9.9.9";
  await json(path.join(root, "release.json"), input);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, { local: changedHashes }),
    }),
    /Explicit releaseVersion 9\.9\.9 must match selected root target @example\/umbrella@1\.1\.0/,
  );

  const workspaceOnlyInput = {
    releaseVersion: "4.5.6",
    versions: { "@example/a": "1.1.0" },
  };
  await json(path.join(root, "workspace-only.json"), workspaceOnlyInput);
  const summary = await prepareRelease({
    cwd: root,
    inputPath: "workspace-only.json",
    run: mockRunner(root, { local: { "@example/a": "changed-a-artifact" } }),
  });
  assert.equal(summary.releaseVersion, "4.5.6");
  assert.deepEqual(
    summary.packages.map(({ name }) => name),
    ["@example/a"],
  );
  assert.ok(summary.documents.every(({ path: filePath }) => filePath.includes("v4.5.6")));
});

test("ambiguous or mixed 404 output hard-fails and an empty selection is rejected", async (t) => {
  const { root } = await fixture(t);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, {
        local: { "@example/a": "changed" },
        registryError: "npm error code E404\nnpm error code E500\n404 Not Found",
      }),
    }),
    /registry target check.*E404.*E500/s,
  );
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root),
    }),
    /No changed packages were detected/,
  );
});

test("changed inputs cannot reuse stale managed document evidence or mutate manifests", async (t) => {
  const { root, input } = await fixture(t);
  const run = mockRunner(root, { local: changedHashes });
  await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run,
  });
  const generatedBody = await readFile(path.join(root, "docs/github-release-v1.1.0.md"), "utf8");
  assert.match(
    generatedBody,
    /^Release v1\.1\.0 includes the package set listed below\.\n\n## Highlights[\s\S]*## Packages[\s\S]*## Install/,
  );
  const checklist = await readFile(path.join(root, "docs/publish-checklist-v1.1.0.md"), "utf8");
  assert.match(
    checklist,
    /## Validation evidence\n\n- \[ \] record completed checks here\n- \[ \] replace changelog/,
  );
  assert.match(
    checklist,
    /## Agent-safe follow-up actions\n\n- \[ \] run `npm run release:contributors -- --from v1\.0\.0 --to HEAD "docs\/github-release-v1\.1\.0\.md"` and fix any missing credits before committing and tagging\n- \[ \] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool\n- \[ \] tag the release outside this tool\n- \[ \] push the branch and tag outside this tool\n- \[ \] after tagging, re-run `npm run release:contributors -- --from v1\.0\.0 --to v1\.1\.0 "docs\/github-release-v1\.1\.0\.md"` as final verification before dispatching publish\.yml\n- \[ \] create the GitHub release outside this tool/,
  );
  assert.match(
    checklist,
    /## Authorized trusted OIDC release actions\n\n- \[ \] with an explicit user release request, run `scripts\/publish-release\.mjs v1\.1\.0 --dry-run` and review the exact tag, body, package, and tarball evidence/,
  );
  assert.match(
    checklist,
    /dispatch the trusted `publish\.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields/,
  );
  assert.match(
    checklist,
    /approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist/,
  );
  assert.match(
    checklist,
    /if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection/,
  );
  assert.match(
    checklist,
    /let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token\/OTP credentials/,
  );
  assert.match(
    checklist,
    /after verified workflow publication success, wait five minutes before post-publish registry\/package-page or npm-install verification/,
  );
  assert.doesNotMatch(checklist, /Human-only release actions/);
  const manifestPath = path.join(root, "packages/a/package.json");
  const before = await readFile(manifestPath);
  input.versions["@example/a"] = "1.2.0";
  await json(path.join(root, "release.json"), input);
  await assert.rejects(
    prepareRelease({ cwd: root, inputPath: "release.json", write: true, run }),
    /stale package evidence/,
  );
  assert.deepEqual(await readFile(manifestPath), before);
});

test("install failure rolls back manifests, lockfile, markers, and newly-created documents", async (t) => {
  const { root } = await fixture(t, { "plain-addon": "0.80.6" });
  const tracked = [
    "package.json",
    "packages/a/package.json",
    "packages/b/package.json",
    "package-lock.json",
  ];
  const before = new Map(
    await Promise.all(
      tracked.map(async (relative) => [relative, await readFile(path.join(root, relative))]),
    ),
  );
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      write: true,
      run: mockRunner(root, {
        local: changedHashes,
        installError: "install exploded",
      }),
    }),
    /lockfile synchronization failed.*install exploded/,
  );
  for (const [relative, content] of before)
    assert.deepEqual(await readFile(path.join(root, relative)), content);
  await assert.rejects(readFile(path.join(root, "packages/b/.pi-fleet-tested-version")), {
    code: "ENOENT",
  });
  await assert.rejects(readFile(path.join(root, "docs/github-release-v1.1.0.md")), {
    code: "ENOENT",
  });
});

test("stale top-level lock version fails post-install verification and rolls back exactly", async (t) => {
  const { root } = await fixture(t);
  const manifestBefore = await readFile(path.join(root, "package.json"));
  const lockBefore = await readFile(path.join(root, "package-lock.json"));
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      write: true,
      run: mockRunner(root, { local: changedHashes, staleTopLevel: true }),
    }),
    /Top-level lock version does not match/,
  );
  assert.deepEqual(await readFile(path.join(root, "package.json")), manifestBefore);
  assert.deepEqual(await readFile(path.join(root, "package-lock.json")), lockBefore);
  await assert.rejects(readFile(path.join(root, "docs/release-notes-v1.1.0.md")), {
    code: "ENOENT",
  });
});

const OLD_CHANGELOG = "# Changelog\n\n## [1.0.0] - 2026-01-01\n\n- Initial release.\n";

async function enableChangelog(root, content = OLD_CHANGELOG) {
  const manifestPath = path.join(root, "packages/a/package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await json(manifestPath, {
    ...manifest,
    files: ["index.js", "CHANGELOG.md"],
  });
  await writeFile(path.join(root, "packages/a/CHANGELOG.md"), content);
}

const changelogNow = new Date("2026-03-04T23:59:59Z");
const changelogOptions = { inputPath: "release.json", now: changelogNow };

test("changelog dry-run reports actions without writing and skips non-enabled packages", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root);
  const run = mockRunner(root, { local: changedHashes });
  const report = await prepareRelease({ cwd: root, ...changelogOptions, run });
  assert.deepEqual(
    report.packages.map(({ name, changelog }) => [name, changelog]),
    [
      ["plain-addon", { action: "skip", path: null }],
      ["@example/a", { action: "create-entry", path: "packages/a/CHANGELOG.md" }],
      ["@example/umbrella", { action: "skip", path: null }],
    ],
  );
  assert.equal(await readFile(path.join(root, "packages/a/CHANGELOG.md"), "utf8"), OLD_CHANGELOG);
  await assert.rejects(readFile(path.join(root, "packages/b/CHANGELOG.md")), {
    code: "ENOENT",
  });
});

test("changelog write inserts a dated placeholder entry below the title and reruns idempotently", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root);
  const run = mockRunner(root, { local: changedHashes });
  const file = path.join(root, "packages/a/CHANGELOG.md");
  await prepareRelease({ cwd: root, ...changelogOptions, write: true, run });
  const first = await readFile(file, "utf8");
  assert.equal(
    first,
    "# Changelog\n\n## [1.1.0] - 2026-03-04\n\n- TODO(changelog): describe user-facing changes.\n\n## [1.0.0] - 2026-01-01\n\n- Initial release.\n",
  );
  const report = await prepareRelease({
    cwd: root,
    ...changelogOptions,
    write: true,
    run,
  });
  assert.equal(await readFile(file, "utf8"), first);
  assert.equal(report.packages.find(({ name }) => name === "@example/a").changelog.action, "keep");
  await assert.rejects(readFile(path.join(root, "packages/b/CHANGELOG.md")), {
    code: "ENOENT",
  });
});

test("changelog existing target heading is left byte-for-byte untouched", async (t) => {
  const { root } = await fixture(t);
  const existing = "# Changelog\n\nIntro.\n\n## [1.1.0] - 2026-02-02\n\n- Real notes.\n";
  await enableChangelog(root, existing);
  const run = mockRunner(root, { local: changedHashes });
  const report = await prepareRelease({
    cwd: root,
    ...changelogOptions,
    write: true,
    run,
  });
  assert.equal(await readFile(path.join(root, "packages/a/CHANGELOG.md"), "utf8"), existing);
  assert.equal(report.packages.find(({ name }) => name === "@example/a").changelog.action, "keep");
});

test("changelog write preserves intro prose above the new entry's position", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root, "# Changelog\n\nIntro prose.\n\n## [1.0.0] - 2026-01-01\n\n- Old.\n");
  await prepareRelease({
    cwd: root,
    ...changelogOptions,
    write: true,
    run: mockRunner(root, { local: changedHashes }),
  });
  assert.equal(
    await readFile(path.join(root, "packages/a/CHANGELOG.md"), "utf8"),
    "# Changelog\n\nIntro prose.\n\n## [1.1.0] - 2026-03-04\n\n- TODO(changelog): describe user-facing changes.\n\n## [1.0.0] - 2026-01-01\n\n- Old.\n",
  );
});

for (const name of ["@example/a", "plain-addon"]) {
  for (const write of [false, true]) {
    test(`rejects a prerelease target for ${name} before mutation (write=${write})`, async (t) => {
      const { root, input } = await fixture(t);
      await enableChangelog(root);
      input.versions[name] = "1.1.0-beta.1";
      await json(path.join(root, "release.json"), input);
      const files = [
        "packages/a/CHANGELOG.md",
        "packages/a/package.json",
        "packages/b/package.json",
        "package-lock.json",
      ];
      const calls = [];
      const before = await Promise.all(files.map((f) => readFile(path.join(root, f))));
      await assert.rejects(
        prepareRelease({
          cwd: root,
          ...changelogOptions,
          write,
          run: mockRunner(root, { local: changedHashes, calls }),
        }),
        /stable x\.y\.z.*1\.1\.0-beta\.1/,
      );
      assert.ok(!calls.some(({ args }) => args[0] === "view"));
      const after = await Promise.all(files.map((f) => readFile(path.join(root, f))));
      assert.deepEqual(after, before);
      await assert.rejects(stat(path.join(root, "docs")), { code: "ENOENT" });
    });
  }
}

test("changelog failure rolls back CHANGELOG.md byte-for-byte", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root);
  const file = path.join(root, "packages/a/CHANGELOG.md");
  const before = await readFile(file);
  await assert.rejects(
    prepareRelease({
      cwd: root,
      ...changelogOptions,
      write: true,
      run: mockRunner(root, {
        local: changedHashes,
        installError: "install exploded",
      }),
    }),
    /install exploded/,
  );
  assert.deepEqual(await readFile(file), before);
});

test("--help prints the input JSON format and exits 0", () => {
  const script = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../scripts/prepare-release.mjs",
  );
  const out = execFileSync(process.execPath, [script, "--help"], {
    encoding: "utf8",
  });
  assert.match(out, /Usage: prepare-release --input/);
  assert.match(out, /"releaseVersion"/);
  assert.match(out, /"versions"/);
  assert.match(out, /"fleetMarkers"/);
});

test("missing args print usage to stderr and exit 1", () => {
  const script = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../scripts/prepare-release.mjs",
  );
  assert.throws(
    () =>
      execFileSync(process.execPath, [script], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    (error) => error.status === 1 && /Usage: prepare-release/.test(error.stderr),
  );
});

test("publish checklist credit audit uses the body path under a custom docsDir", async (t) => {
  const { root, input } = await fixture(t);
  await json(path.join(root, "release.json"), {
    ...input,
    docsDir: "notes/rel",
  });
  await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run: mockRunner(root, { local: changedHashes }),
  });
  const checklist = await readFile(
    path.join(root, "notes/rel/publish-checklist-v1.1.0.md"),
    "utf8",
  );
  const body = '"notes/rel/github-release-v1.1.0.md"';
  assert.ok(checklist.includes(`--from v1.0.0 --to HEAD ${body}`));
  assert.ok(checklist.includes(`--to v1.1.0 ${body}`));
  assert.ok(checklist.indexOf("--to HEAD") < checklist.indexOf("commit release prep changes"));
});

test("explicit previousTag is used for the checklist --from ref", async (t) => {
  const { root, input } = await fixture(t);
  await json(path.join(root, "release.json"), {
    ...input,
    previousTag: "v0.9.0-rc.1",
  });
  await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run: mockRunner(root, { local: changedHashes }),
  });
  const checklist = await readFile(path.join(root, "docs/publish-checklist-v1.1.0.md"), "utf8");
  assert.ok(checklist.includes("--from v0.9.0-rc.1 --to HEAD"));
  assert.ok(checklist.includes("--from v0.9.0-rc.1 --to v1.1.0"));
});

test("previous tag resolves from git tags, not the root manifest version", async (t) => {
  const { root, input } = await fixture(t);
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
      stdio: "pipe",
    });
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "init", "--no-gpg-sign");
  git("tag", "v4.5.6");
  git("tag", "v1.1.0");
  await json(path.join(root, "release.json"), input);
  await prepareRelease({
    cwd: root,
    inputPath: "release.json",
    write: true,
    run: mockRunner(root, { local: changedHashes }),
  });
  const checklist = await readFile(path.join(root, "docs/publish-checklist-v1.1.0.md"), "utf8");
  assert.ok(checklist.includes("--from v4.5.6 --to HEAD"));
  assert.ok(checklist.includes("--from v4.5.6 --to v1.1.0"));
  assert.ok(!checklist.includes("--from v1.0.0"));
});

test("invalid previousTag is rejected", async (t) => {
  const { root, input } = await fixture(t);
  await json(path.join(root, "release.json"), {
    ...input,
    previousTag: "4.5.6",
  });
  await assert.rejects(
    prepareRelease({
      cwd: root,
      inputPath: "release.json",
      run: mockRunner(root, { local: changedHashes }),
    }),
    /previousTag must look like v<semver>/,
  );
});

test("inspection stops scheduling on failure and drains the bounded group", async () => {
  const started = [];
  const finished = [];
  const packages = Array.from({ length: 20 }, (_, i) => i);
  const inspect = async (item) => {
    started.push(item);
    if (item === 0) throw new Error("registry unavailable");
    await new Promise((resolve) => setImmediate(resolve));
    finished.push(item);
  };
  await assert.rejects(inspectInParallel(packages, inspect), /registry unavailable/);
  assert.deepEqual(started, packages.slice(0, 12));
  assert.deepEqual(finished, started.slice(1));
});

test("inspections keep input order across batches even when the first package finishes last", async () => {
  const packages = Array.from({ length: 25 }, (_, i) => i);
  const results = [];
  await inspectInParallel(packages, async (item, index) => {
    if (item === 0) await new Promise((resolve) => setImmediate(resolve));
    results[index] = item * 2;
  });
  assert.deepEqual(
    results,
    packages.map((item) => item * 2),
  );
});

test("baseline and target probes each run in parallel before the first repository write", async (t) => {
  const { root } = await fixture(t);
  await enableChangelog(root);
  const before = await snapshotRepository(root);
  const runner = mockRunner(root, { local: changedHashes });
  const started = { pack: 0, view: 0 };
  let completedTargets = 0;
  const run = async (file, args, options) => {
    const command = args[0];
    if (
      command === "view" ||
      (command === "pack" && args.includes("--dry-run") && !args.includes("--workspaces"))
    ) {
      started[command]++;
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(started[command], 3);
      assert.deepEqual(await snapshotRepository(root), before);
      if (command === "view") completedTargets++;
    }
    if (command === "install") assert.equal(completedTargets, 3);
    return runner(file, args, options);
  };
  await prepareRelease({ cwd: root, inputPath: "release.json", write: true, run });
  assert.deepEqual(started, { pack: 3, view: 3 });
  assert.equal(completedTargets, 3);
  assert.ok((await stat(path.join(root, "docs"))).isDirectory());
});
