import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  getWorkspacePackageDefs,
  repoRoot,
  getRuntimeDeclarations,
  readJson,
  toPosix,
} from "./workspace-package-helpers.mjs";
import { spawnSync } from "./support/fixture-process.mjs";

function readText(relativePath) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

const minimumNode24 = "24.24.0";
const minimumNode26 = "26.15.1";
const expectedNodeEngine = `^${minimumNode24} || >=${minimumNode26}`;
const expectedCiNodeVersions = [minimumNode24, minimumNode26];
const documentedNonExecutableWorkspacePackages = new Set(["illustrations-to-explain-things"]);
// Packages skipped by the executable-entry import. Must stay exactly the non-executable workspace set.
const executableEntryImportExclusions = documentedNonExecutableWorkspacePackages;

function resolvePackageEntry(packageDef, entry) {
  return path.join(packageDef.packageRoot, entry.replace(/^\.\//, ""));
}

function getRootCollectionRuntimeDeclarations() {
  const rootManifest = readJson("package.json");
  return getRuntimeDeclarations(rootManifest)
    .map(({ kind, entry }) => `${kind}:${entry.replace(/^\.\//, "")}`)
    .sort();
}

const standaloneOnlyWorkspacePackages = new Set(["claude-fast", "git-footer", "openai-fast"]);

function isStandaloneOnlyWorkspacePackage(packageDef) {
  return standaloneOnlyWorkspacePackages.has(path.basename(packageDef.packageRoot));
}

// Deliberate exception: this extension intentionally claims the unscoped npm name
// `pi-dynamic-context-pruning` rather than the usual `@diegopetrucci/pi-<dir>` scoped
// name; see extensions/dynamic-context-pruning/README.md for the rationale.
const unscopedWorkspacePackages = new Map([
  ["dynamic-context-pruning", "pi-dynamic-context-pruning"],
]);

function getExpectedPackageName(packageDir) {
  return unscopedWorkspacePackages.get(packageDir) ?? `@diegopetrucci/pi-${packageDir}`;
}

function getExpectedRootCollectionRuntimeDeclarations() {
  const declarations = [];

  for (const packageDef of getWorkspacePackageDefs()) {
    if (isStandaloneOnlyWorkspacePackage(packageDef)) continue;

    const manifest = readJson(packageDef.manifestPath);
    for (const { kind, entry } of getRuntimeDeclarations(manifest)) {
      const absoluteEntry = resolvePackageEntry(packageDef, entry);
      const relativeEntry = toPosix(path.relative(repoRoot, absoluteEntry));
      declarations.push(`${kind}:${relativeEntry}`);
    }
  }

  return declarations.sort();
}

function getRootReadmeExtensionSections() {
  const sections = [];
  let currentSection = null;

  for (const line of readText("README.md").split(/\r?\n/)) {
    const sectionMatch = line.match(/^###\s+(.+)$/);
    if (sectionMatch) {
      currentSection = { heading: sectionMatch[1], entries: [] };
      sections.push(currentSection);
      continue;
    }

    const entryMatch = line.match(/^- +\[`([^`]+)`\]\(\.\/extensions\/([^)]+)\):/);
    if (!entryMatch) continue;

    assert.ok(
      currentSection,
      `README extension entry should appear under a section heading: ${entryMatch[1]}`,
    );
    assert.equal(entryMatch[2], entryMatch[1], "README extension link should match its label");
    currentSection.entries.push(entryMatch[1]);
  }

  return sections.filter((section) => section.entries.length > 0);
}

test("workspace package manifests keep directory, publish, runtime, and Node metadata consistent", () => {
  const packageNames = new Set();

  for (const packageDef of getWorkspacePackageDefs()) {
    const packageDir = path.basename(packageDef.packageRoot);
    const manifest = readJson(packageDef.manifestPath);
    const runtimeDeclarations = getRuntimeDeclarations(manifest);
    const runtimeKinds = new Set(runtimeDeclarations.map(({ kind }) => kind));

    assert.equal(manifest.name, getExpectedPackageName(packageDir));
    assert.match(manifest.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
    assert.deepEqual(manifest.repository, {
      ...readJson("package.json").repository,
      directory: "extensions/" + packageDir,
    });
    assert.equal(manifest.license, packageDir === "review" ? "Apache-2.0" : "MIT", manifest.name);
    assert.ok(manifest.description?.trim(), manifest.name);
    assert.ok(manifest.keywords?.includes("pi-package"), manifest.name);
    assert.deepEqual(manifest.publishConfig, { access: "public" });
    assert.deepEqual(manifest.engines, { node: expectedNodeEngine });
    assert.ok(Array.isArray(manifest.files), `${packageDir} should declare published files`);
    assert.ok(manifest.files.includes("README.md"), `${packageDir} should publish its README`);
    assert.ok(
      manifest.files.includes(".pi-fleet-tested-version"),
      `${packageDir} should publish its .pi-fleet-tested-version marker`,
    );
    assert.ok(
      existsSync(path.join(packageDef.packageRoot, "README.md")),
      `${packageDir} README.md should exist`,
    );
    assert.ok(
      existsSync(path.join(packageDef.packageRoot, ".pi-fleet-tested-version")),
      `${packageDir} .pi-fleet-tested-version should exist`,
    );
    assert.ok(
      runtimeDeclarations.length > 0,
      `${packageDir} should declare at least one pi runtime entry`,
    );
    assert.equal(
      runtimeKinds.size,
      1,
      `${packageDir} should declare either extensions or skills, not a mixture`,
    );

    for (const { entry } of runtimeDeclarations) {
      assert.ok(
        existsSync(resolvePackageEntry(packageDef, entry)),
        `${packageDir} runtime entry should exist: ${entry}`,
      );
    }

    assert.ok(
      !packageNames.has(manifest.name),
      `duplicate workspace package name: ${manifest.name}`,
    );
    packageNames.add(manifest.name);
  }
});

test("root package uses the tracked strict tsconfig and the shared Node minimum", () => {
  const manifest = readJson("package.json");
  const tsconfig = readJson("tsconfig.json");

  assert.equal(manifest.scripts?.typecheck, "tsc -p tsconfig.json");
  assert.deepEqual(manifest.engines, { node: expectedNodeEngine });
  assert.equal(readText(".nvmrc").trim(), minimumNode24);
  assert.equal(tsconfig.compilerOptions?.target, "ES2022");
  assert.equal(tsconfig.compilerOptions?.module, "NodeNext");
  assert.equal(tsconfig.compilerOptions?.moduleResolution, "NodeNext");
  assert.equal(tsconfig.compilerOptions?.allowImportingTsExtensions, true);
  assert.equal(tsconfig.compilerOptions?.strict, true);
  assert.equal(tsconfig.compilerOptions?.noEmit, true);
  assert.deepEqual(tsconfig.include, ["**/*.ts"]);
  assert.ok(Array.isArray(tsconfig.exclude) && tsconfig.exclude.includes(".tickets"));
});

test("generated module fixtures stay outside Git, formatter and TypeScript inputs", () => {
  assert.ok(readText(".gitignore").split(/\r?\n/).includes("/.test-tmp/"));
  assert.ok(readJson(".oxfmtrc.json").ignorePatterns.includes(".test-tmp/**"));
  const tsconfig = readJson("tsconfig.json");
  assert.ok(tsconfig.exclude.includes(".test-tmp"));
  assert.ok(tsconfig.watchOptions.excludeDirectories.includes(".test-tmp"));
});

test("the lockfile records the shared Node requirement for every local package", () => {
  const { packages } = readJson("package-lock.json");
  const workspaces = getWorkspacePackageDefs().map(({ manifestPath }) =>
    path.posix.dirname(manifestPath),
  );
  for (const key of ["", ...workspaces]) {
    assert.equal(packages[key]?.engines?.node, expectedNodeEngine, key || "root");
  }
});

test("publish and badge workflows use the patched Node 24 version tested in CI", () => {
  for (const [file, count] of [
    ["publish.yml", 2],
    ["download-badge.yml", 1],
  ]) {
    const workflow = readText(`.github/workflows/${file}`);
    const versions = Array.from(workflow.matchAll(/node-version: +(\S+)/g), (match) => match[1]);
    assert.deepEqual(versions, Array(count).fill(minimumNode24), file);
  }
});

test("CI validates the patched Node 24 and 26 minimums", () => {
  const workflow = readText(".github/workflows/ci.yml");
  const nodeVersionMatrix = workflow.match(
    /node-version:[ \t]*\r?\n((?:[ \t]+-[ \t]*[^\r\n]*(?:\r?\n|$))+)/u,
  );

  assert.ok(nodeVersionMatrix, "CI workflow should declare a Node version matrix");
  const actualCiNodeVersions = nodeVersionMatrix[1]
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith("-"))
    .map((line) => line.trim().slice(1).trim());

  assert.deepEqual(actualCiNodeVersions, expectedCiNodeVersions);
  assert.match(workflow, /name: Validate \(Node \$\{\{ matrix\.node-version \}\}\)/);
  // The versions are full ones, so comparing one with `24` is never true and skips its step without a word.
  assert.doesNotMatch(workflow, /matrix\.node-version\s*[!=]=/);

  const steps = workflow.split(/^      - /m).slice(1);
  const setup = steps.find((step) => /^        uses: actions\/setup-node@/m.test(step));
  assert.match(setup, /^          node-version: \$\{\{ matrix\.node-version \}\}$/m);
  const full = steps.find((step) => /^        run: npm run ci$/m.test(step));
  assert.match(full, /^        if: startsWith\(matrix\.node-version, '24\.'\)$/m);
  const runtime = steps.find((step) => /^        run: npm run doctor && npm test$/m.test(step));
  assert.match(runtime, /^        if: \$\{\{ !startsWith\(matrix\.node-version, '24\.'\) \}\}$/m);
});

test("all executable TypeScript workspace packages declare explicit ESM metadata while skill-only packages stay exempt", () => {
  for (const packageDef of getWorkspacePackageDefs()) {
    const packageDir = path.basename(packageDef.packageRoot);
    const manifest = readJson(packageDef.manifestPath);
    const runtimeDeclarations = getRuntimeDeclarations(manifest);
    const hasExecutableTypeScriptEntry = runtimeDeclarations.some(
      ({ kind, entry }) => kind === "extension" && /\.ts$/u.test(entry),
    );
    const expectedType = hasExecutableTypeScriptEntry ? "module" : undefined;

    assert.equal(
      manifest.type,
      expectedType,
      `${packageDir} should ${expectedType ? "" : "not "}declare explicit ESM metadata`,
    );

    if (!hasExecutableTypeScriptEntry) {
      assert.ok(
        documentedNonExecutableWorkspacePackages.has(packageDir),
        `${packageDir} should remain a documented non-executable workspace exception`,
      );
      assert.deepEqual(
        runtimeDeclarations.map(({ kind }) => kind),
        ["skill"],
        `${packageDir} should stay skill-only while exempt from explicit ESM metadata`,
      );
    }
  }
});

function isExecutableExtensionPackage(packageDef) {
  const manifest = readJson(packageDef.manifestPath);
  return getRuntimeDeclarations(manifest).some(
    ({ kind, entry }) => kind === "extension" && /\.ts$/u.test(entry),
  );
}

test("every executable workspace entry imports once and the exclusion set is exhaustive", () => {
  const executablePackages = [];
  const excludedPackages = [];

  for (const packageDef of getWorkspacePackageDefs()) {
    const packageDir = path.basename(packageDef.packageRoot);
    if (isExecutableExtensionPackage(packageDef)) executablePackages.push(packageDef);
    else excludedPackages.push(packageDir);
  }

  assert.deepEqual(
    excludedPackages.sort(),
    [...executableEntryImportExclusions].sort(),
    "executable entry import exclusions must list exactly the non-executable workspace packages",
  );
  assert.ok(
    executablePackages.length > excludedPackages.length,
    "expected executable workspace entries to be imported",
  );

  const entryPaths = executablePackages.flatMap((packageDef) => {
    const manifest = readJson(packageDef.manifestPath);
    return getRuntimeDeclarations(manifest)
      .filter(({ kind, entry }) => kind === "extension" && /\.ts$/u.test(entry))
      .map(({ entry }) => resolvePackageEntry(packageDef, entry));
  });
  assert.equal(
    new Set(entryPaths).size,
    entryPaths.length,
    "each executable workspace entry should be imported once",
  );

  // NodeNext sources import sibling TypeScript files with .js specifiers.
  const loaderScript = [
    'import { existsSync } from "node:fs";',
    'import { registerHooks } from "node:module";',
    'import path from "node:path";',
    'import { fileURLToPath, pathToFileURL } from "node:url";',
    "registerHooks({",
    "  resolve(specifier, context, nextResolve) {",
    '    const parentURL = context.parentURL ?? "";',
    '    if ((specifier.startsWith("./") || specifier.startsWith("../")) && specifier.endsWith(".js") && parentURL) {',
    "      const candidate = path.resolve(path.dirname(fileURLToPath(parentURL)), `${specifier.slice(0, -3)}.ts`);",
    "      if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);",
    "    }",
    "    return nextResolve(specifier, context);",
    "  },",
    "});",
    `const entryPaths = ${JSON.stringify(entryPaths)};`,
    "for (const entryPath of entryPaths) {",
    "  await import(pathToFileURL(entryPath).href);",
    "}",
  ].join("\n");

  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", loaderScript], {
    cwd: repoRoot,
    encoding: "utf8",
  });

  assert.equal(
    result.status,
    0,
    `executable entry import check failed with stderr:\n${result.stderr || "<empty>"}\nstdout:\n${result.stdout || "<empty>"}`,
  );
  assert.doesNotMatch(
    result.stderr,
    /MODULE_TYPELESS_PACKAGE_JSON/,
    `expected executable entry imports to avoid typeless package warnings, got:\n${result.stderr || "<empty>"}`,
  );
});

test("root collection manifest includes every non-standalone workspace runtime declaration exactly once", () => {
  assert.deepEqual(
    getRootCollectionRuntimeDeclarations(),
    getExpectedRootCollectionRuntimeDeclarations(),
  );

  for (const packageDef of getWorkspacePackageDefs().filter(isStandaloneOnlyWorkspacePackage)) {
    const manifest = readJson(packageDef.manifestPath);
    const readme = readText(path.join(path.dirname(packageDef.manifestPath), "README.md"));

    assert.match(
      readme,
      /standalone-only and is not auto-loaded by the `@diegopetrucci\/pi-extensions` collection package/i,
      `${path.basename(packageDef.packageRoot)} README should document its root collection exception`,
    );

    for (const { kind, entry } of getRuntimeDeclarations(manifest)) {
      const absoluteEntry = resolvePackageEntry(packageDef, entry);
      const relativeEntry = `${kind}:${toPosix(path.relative(repoRoot, absoluteEntry))}`;
      assert.ok(
        !getRootCollectionRuntimeDeclarations().includes(relativeEntry),
        `${path.basename(packageDef.packageRoot)} runtime entry should remain standalone-only: ${relativeEntry}`,
      );
    }
  }
});

function installTargets(readme) {
  return Array.from(readme.matchAll(/pi install npm:([^\s`]+)/g), (match) => match[1]);
}

test("workspace package READMEs include matching standalone install instructions and reload guidance", () => {
  for (const packageDef of getWorkspacePackageDefs()) {
    const manifest = readJson(packageDef.manifestPath);
    const packageDir = path.basename(packageDef.packageRoot);
    const readme = readText(path.join(path.dirname(packageDef.manifestPath), "README.md"));

    assert.ok(
      installTargets(readme).includes(manifest.name),
      `${packageDir} README should document its standalone npm package install command`,
    );
    assert.match(
      readme,
      /Then reload pi:\s*```text\s*\/reload/is,
      `${packageDir} README should explain how to reload pi`,
    );
  }
});

test("root README keeps grouped extension lists alphabetical and install docs aligned with published packages", () => {
  const rootReadme = readText("README.md");
  const readmeSections = getRootReadmeExtensionSections();
  const listedExtensions = readmeSections.flatMap((section) => section.entries);
  const workspaces = getWorkspacePackageDefs();
  const workspaceDirs = workspaces
    .map((packageDef) => path.basename(packageDef.packageRoot))
    .sort();
  const workspaceNames = new Set(workspaces.map((pkg) => readJson(pkg.manifestPath).name));
  const rootName = readJson("package.json").name;
  const documentedInstallTargets = installTargets(rootReadme);

  assert.ok(listedExtensions.length > 0, "expected README to list workspace extensions");

  for (const section of readmeSections) {
    assert.deepEqual(
      section.entries,
      [...section.entries].sort((left, right) => left.localeCompare(right)),
      `README section should list extensions alphabetically: ${section.heading}`,
    );
  }

  assert.equal(
    new Set(listedExtensions).size,
    listedExtensions.length,
    "expected README extension entries to be unique",
  );
  assert.deepEqual([...listedExtensions].sort(), workspaceDirs);
  assert.ok(documentedInstallTargets.includes(rootName));
  for (const target of documentedInstallTargets) {
    assert.ok(
      target === rootName || workspaceNames.has(target),
      "unknown npm install target " + target,
    );
  }
  assert.ok(
    documentedInstallTargets.some((target) => workspaceNames.has(target)),
    "expected README to show at least one standalone package install command",
  );
  assert.match(rootReadme, /Then reload pi:\s*```text\s*\/reload/is);
  assert.match(
    rootReadme,
    /\[`git-footer`\]\([^)]+\):[^\n]*standalone-only and is not auto-loaded by the `@diegopetrucci\/pi-extensions` collection package/i,
    "root README git-footer blurb should document the standalone-only collection exception",
  );
});

test("workspace README attribution links identify the credited sources", () => {
  const sources = new Map([
    ["contrarian", "diegopetrucci/the-last-harness/blob/main/agents/subagents/contrarian.md"],
    ["review", "mitsuhiko/agent-stuff/blob/main/extensions/review.ts"],
    ["token-report", "diegopetrucci/the-last-harness"],
  ]);
  for (const name of [
    "confirm-destructive",
    "dirty-repo-guard",
    "inline-bash",
    "notify",
    "permission-gate",
    "todo",
  ]) {
    sources.set(
      name,
      "earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/" + name + ".ts",
    );
  }
  const upstreamCreditPattern =
    /\b(?:adapted from|copied from|ported from|started from the original)\b/i;

  for (const packageDef of getWorkspacePackageDefs()) {
    const packageDir = path.basename(packageDef.packageRoot);
    const readme = readText(path.join(path.dirname(packageDef.manifestPath), "README.md"));
    const credit = readme
      .split(/\r?\n\r?\n/)
      .find((paragraph) => upstreamCreditPattern.test(paragraph));

    if (packageDir === "annotate-git-diff") {
      // The adapted package is named in prose. The link credits its inspiration.
      assert.match(
        credit,
        /adapts .*@ryan_nookpi\/pi-extension-diff-review.*Jonghakseo\/pi-extension/,
      );
      assert.match(
        credit,
        /inspiration credit to \[badlogic\/pi-diff-review\]\(https:\/\/github\.com\/badlogic\/pi-diff-review\)/,
      );
    } else {
      const source = sources.get(packageDir);
      if (!credit && !source) continue;
      assert.ok(source, "register the source credited by " + packageDir);
      assert.ok(
        credit?.includes("](https://github.com/" + source + ")"),
        packageDir + " should link its credit to " + source,
      );
    }

    if (readme.includes("[LICENSE](./LICENSE)")) {
      assert.ok(
        existsSync(path.join(packageDef.packageRoot, "LICENSE")),
        `${packageDir} should ship the LICENSE file it references`,
      );
    }
  }
});

test("root manifest trusts exactly the direct dependencies with install scripts, so Bun git installs run what npm runs", () => {
  // `pi install git:github.com/diegopetrucci/pi-extensions` makes this checkout the install root. npm runs a
  // dependency's install scripts by default; Bun runs them only for names in the root's trustedDependencies.
  const manifest = readJson("package.json");
  const installPhases = ["preinstall", "install", "postinstall"];
  const withScripts = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })
    .filter((name) => {
      const installed = readJson(path.join("node_modules", name, "package.json"));
      return installPhases.some((phase) => typeof installed.scripts?.[phase] === "string");
    })
    .sort();

  assert.ok(
    withScripts.includes("glimpseui"),
    "the fixture expectation: glimpseui builds its native host in postinstall",
  );
  assert.deepEqual([...(manifest.trustedDependencies ?? [])].sort(), withScripts);
});
