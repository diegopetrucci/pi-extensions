import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";
import {
  prepareDependencyTarballs,
  verifyInstalledPackage,
} from "./support/dependency-tarballs.mjs";
import {
  getWorkspacePackageDefs,
  repoRoot,
  getRuntimeDeclarations,
  readJson,
  toPosix,
} from "./workspace-package-helpers.mjs";
import { execFileAsync, execFileSync } from "./support/fixture-process.mjs";

const FIXTURE_CONCURRENCY = 3;

const piHostPeerPackages = new Set([
  "@earendil-works/pi-ai",
  "@earendil-works/pi-coding-agent",
  "@earendil-works/pi-tui",
  "typebox",
]);

const publishablePackages = [
  {
    label: "root collection",
    manifestPath: "package.json",
  },
  ...getWorkspacePackageDefs(),
];

function assertPiHostPeersAvailable(manifest) {
  for (const peerName of Object.keys(manifest.peerDependencies ?? {})) {
    assert.ok(
      piHostPeerPackages.has(peerName),
      `${manifest.name} declares peer ${peerName}, but the smoke fixture skips peer installation and Pi does not provide it`,
    );
    assert.doesNotThrow(
      () => import.meta.resolve(peerName),
      `${manifest.name} requires Pi host peer ${peerName}, but it is unavailable to the loader`,
    );
  }
}

function assertAnnotateLastMessageAssets(manifest, packageDir) {
  const isRootCollection = manifest.name === "@diegopetrucci/pi-extensions";
  const isAnnotatePackage = manifest.name === "@diegopetrucci/pi-annotate-last-message";
  if (!isRootCollection && !isAnnotatePackage) return;

  const prefix = isRootCollection ? "extensions/annotate-last-message" : "";
  const expectedAssets = [
    `${prefix}${prefix ? "/" : ""}theme.ts`,
    `${prefix}${prefix ? "/" : ""}web/md-renderer.js`,
    `${prefix}${prefix ? "/" : ""}web/app.js`,
    `${prefix}${prefix ? "/" : ""}web/index.html`,
  ];

  for (const relativeAsset of expectedAssets) {
    const assetPath = path.join(packageDir, relativeAsset);
    assert.ok(
      existsSync(assetPath),
      `${manifest.name} packed annotation asset is missing: ${relativeAsset}`,
    );
  }
}

function getDeclaredRuntimeDependencyNames(manifest) {
  return [
    ...new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ]),
  ].sort();
}

function packAllPackages(packDestination) {
  const stdout = execFileSync(
    "npm",
    [
      "pack",
      "--offline",
      "--ignore-scripts",
      "--json",
      "--workspaces",
      "--include-workspace-root",
      "--pack-destination",
      packDestination,
    ],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout);
  assert.equal(
    parsed.length,
    publishablePackages.length,
    "expected one npm pack result per publishable package",
  );
  return new Map(parsed.map((entry) => [entry.name, path.join(packDestination, entry.filename)]));
}

async function mapWithConcurrency(items, limit, worker) {
  let next = 0;
  const failures = [];
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && failures.length === 0) {
      const item = items[next++];
      try {
        await worker(item);
      } catch (error) {
        failures.push(error);
      }
    }
  });
  // Wait for in-flight workers so fixtures are not removed underneath them.
  await Promise.all(runners);
  if (failures.length > 0) throw failures[0];
}

function sanitizePackageName(packageName) {
  return packageName.replace(/^@/, "").replaceAll("/", "__");
}

function findSkillDirectories(entryPath) {
  return readdirSync(entryPath, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(path.join(entryPath, entry.name, "SKILL.md")),
    )
    .map((entry) => path.join(entryPath, entry.name))
    .sort();
}

function registrationCount(extension) {
  return (
    extension.handlers.size +
    extension.tools.size +
    extension.messageRenderers.size +
    (extension.entryRenderers?.size ?? 0) +
    extension.commands.size +
    extension.flags.size +
    extension.shortcuts.size
  );
}

async function validateInstalledSkills(packageName, packageDir, declarations) {
  for (const { entry } of declarations.filter(({ kind }) => kind === "skill")) {
    const entryPath = path.join(packageDir, entry.replace(/^\.\//, ""));
    assert.ok(existsSync(entryPath), `${packageName} installed skill entry is missing: ${entry}`);
    assert.ok(
      statSync(entryPath).isDirectory(),
      `${packageName} installed skill entry should be a directory: ${entry}`,
    );

    const skillDirs = findSkillDirectories(entryPath);
    assert.ok(
      skillDirs.length > 0,
      `${packageName} installed skill entry should contain a SKILL.md directory: ${entry}`,
    );

    for (const skillDir of skillDirs) {
      const skillDocPath = path.join(skillDir, "SKILL.md");
      const skillDoc = await readFile(skillDocPath, "utf8");
      assert.ok(
        skillDoc.trim().length > 0,
        `${packageName} installed skill doc should be non-empty: ${toPosix(path.relative(packageDir, skillDocPath))}`,
      );
    }
  }
}

// This intentionally installs and smokes every publishable runtime package rather
// than a representative subset. Each tarball gets its own node_modules tree so a
// dependency from another tested package cannot hide an undeclared import.
test("publishable tarballs install offline and Pi loads their declared runtime entries", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pi-extensions-tarball-smoke-"));

  try {
    const packDestination = path.join(tempRoot, "tarballs");
    const dependencyPackDestination = path.join(packDestination, "dependencies");
    const packagePackDestination = path.join(packDestination, "packages");
    await mkdir(dependencyPackDestination, { recursive: true });
    await mkdir(packagePackDestination, { recursive: true });

    const packageTarballs = packAllPackages(packagePackDestination);
    const packedPackages = publishablePackages.map((packageDef) => {
      const manifest = readJson(path.join(repoRoot, packageDef.manifestPath));
      assertPiHostPeersAvailable(manifest);
      const tarballPath = packageTarballs.get(manifest.name);
      assert.ok(tarballPath, `missing npm pack result for ${packageDef.label} (${manifest.name})`);
      return {
        manifest,
        runtimeDependencyNames: getDeclaredRuntimeDependencyNames(manifest),
        tarballPath,
      };
    });

    const dependencyTarballs = prepareDependencyTarballs(
      packedPackages.flatMap(({ runtimeDependencyNames }) => runtimeDependencyNames),
      dependencyPackDestination,
    );

    await mapWithConcurrency(
      packedPackages,
      FIXTURE_CONCURRENCY,
      async ({ manifest, runtimeDependencyNames, tarballPath }) => {
        const fixtureRoot = path.join(tempRoot, "fixtures", sanitizePackageName(manifest.name));
        const agentDir = path.join(fixtureRoot, "agent");
        const cacheDir = path.join(tempRoot, "cache", sanitizePackageName(manifest.name));
        const fixtureDependencies = Object.fromEntries([
          [manifest.name, `file:${tarballPath}`],
          ...runtimeDependencyNames.map((packageName) => {
            const dependency = dependencyTarballs.get(packageName);
            assert.ok(
              dependency,
              `missing packed dependency tarball for ${manifest.name} runtime dependency ${packageName}`,
            );
            return [packageName, `file:${dependency.tarball}`];
          }),
        ]);

        try {
          await mkdir(agentDir, { recursive: true });
          await mkdir(cacheDir, { recursive: true });
          await writeFile(
            path.join(fixtureRoot, "package.json"),
            `${JSON.stringify({ private: true, dependencies: fixtureDependencies }, null, 2)}\n`,
          );

          await execFileAsync(
            "npm",
            [
              "install",
              "--offline",
              "--ignore-scripts",
              "--no-audit",
              "--no-fund",
              "--package-lock=false",
              "--legacy-peer-deps",
              "--cache",
              cacheDir,
            ],
            { cwd: fixtureRoot, encoding: "utf8" },
          );

          for (const name of runtimeDependencyNames) {
            verifyInstalledPackage(fixtureRoot, name, dependencyTarballs.get(name).version);
          }
          const { directory: packageDir, manifest: installedManifest } = verifyInstalledPackage(
            fixtureRoot,
            manifest.name,
            manifest.version,
          );
          assertAnnotateLastMessageAssets(installedManifest, packageDir);
          const declarations = getRuntimeDeclarations(installedManifest);
          const extensionEntries = declarations
            .filter(({ kind }) => kind === "extension")
            .map(({ entry }) => path.join(packageDir, entry.replace(/^\.\//, "")));
          await validateInstalledSkills(installedManifest.name, packageDir, declarations);

          const loadResult = await discoverAndLoadExtensions(
            extensionEntries,
            fixtureRoot,
            agentDir,
          );
          assert.deepEqual(
            loadResult.errors,
            [],
            `Pi loader errors for ${installedManifest.name}: ${loadResult.errors
              .map(({ path: errorPath, error }) => `${errorPath}: ${error}`)
              .join("; ")}`,
          );
          assert.equal(
            loadResult.extensions.length,
            extensionEntries.length,
            `${installedManifest.name} should load every declared installed extension entry`,
          );

          for (const extension of loadResult.extensions) {
            assert.ok(
              registrationCount(extension) > 0,
              `installed extension should register at least one handler, tool, renderer, command, flag, or shortcut: ${extension.path}`,
            );
          }
        } catch (error) {
          throw new Error(`tarball smoke failed for ${manifest.name}: ${error?.message ?? error}`, {
            cause: error,
          });
        } finally {
          await rm(fixtureRoot, { recursive: true, force: true });
          assert.equal(
            existsSync(fixtureRoot),
            false,
            `expected ${manifest.name} fixture to clean up`,
          );
        }
      },
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
    assert.equal(existsSync(tempRoot), false, "expected tarball smoke fixtures to clean up");
  }
});
