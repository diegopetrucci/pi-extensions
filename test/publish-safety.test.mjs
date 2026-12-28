import { SYNC_PAIRS } from "../scripts/sync-shared.mjs";
import { discoverPackages } from "../scripts/release-workspace.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { CHANGELOG_FILE_NAME, changelogEnabled } from "../scripts/changelog.mjs";
import { getWorkspacePackageDefs, repoRoot } from "./workspace-package-helpers.mjs";

let packagePackCache;
const localModuleExtensions = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
];
const packageLikeJavaScriptExtensions = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx", ".ts"]],
  [".mjs", [".mts", ".ts"]],
  [".cjs", [".cts", ".ts"]],
]);

const publishablePackages = [
  {
    label: "root",
    packageRoot: repoRoot,
    manifestPath: "package.json",
  },
  ...getWorkspacePackageDefs(),
];

function toPosix(filePath) {
  return filePath.split(path.sep).join("/");
}

function readManifest(packageDef) {
  return JSON.parse(readFileSync(path.join(repoRoot, packageDef.manifestPath), "utf8"));
}

function collectDirectoryFiles(rootPath) {
  const files = [];

  function visit(currentPath) {
    for (const entry of readdirSync(currentPath, { withFileTypes: true })) {
      const entryPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath);
        continue;
      }

      if (entry.isFile()) {
        files.push(toPosix(path.relative(rootPath, entryPath)));
      }
    }
  }

  visit(rootPath);
  return files;
}

function getDependencySections(manifest) {
  return ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"].map(
    (section) => [section, manifest[section] ?? {}],
  );
}

function loadPackSummaries() {
  const stdout = execFileSync(
    "npm",
    ["pack", "--dry-run", "--ignore-scripts", "--json", "--workspaces", "--include-workspace-root"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const summaries = new Map();
  for (const { name, size, unpackedSize, files } of JSON.parse(stdout)) {
    assert.ok(!summaries.has(name), `duplicate npm pack output for ${name}`);
    summaries.set(name, {
      size,
      unpackedSize,
      files: new Set(files.map((file) => toPosix(file.path))),
    });
  }
  return summaries;
}

// Keep dry-run assertions in one test process so each run packs the workspace only once.
function getPackSummary(name) {
  packagePackCache ??= loadPackSummaries();
  const summary = packagePackCache.get(name);
  assert.ok(summary, `expected npm pack output for ${name}`);
  return summary;
}

function isInside(parentPath, childPath) {
  const parent = path.resolve(parentPath);
  const child = path.resolve(childPath);
  return child === parent || child.startsWith(`${parent}${path.sep}`);
}

function isTypeOnlyImportClause(importClause) {
  if (!importClause) return false;
  if (importClause.isTypeOnly) return true;
  if (importClause.name) return false;
  if (!importClause.namedBindings) return false;
  if (ts.isNamespaceImport(importClause.namedBindings)) return false;
  return (
    importClause.namedBindings.elements.length > 0 &&
    importClause.namedBindings.elements.every((element) => element.isTypeOnly)
  );
}

function collectStaticModuleSpecifiers(sourceText, filePath) {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const specifiers = [];

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function collectRuntimeModuleSpecifiers(sourceText, filePath) {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const specifiers = [];

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      if (!isTypeOnlyImportClause(node.importClause)) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      if (!node.isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      node.arguments.length <= 2 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function resolveLocalModule(importerPath, specifier) {
  const basePath = path.resolve(path.dirname(importerPath), specifier);
  const ext = path.extname(basePath);
  const candidates = ext
    ? [
        basePath,
        ...(packageLikeJavaScriptExtensions.get(ext) ?? []).map(
          (sourceExtension) => `${basePath.slice(0, -ext.length)}${sourceExtension}`,
        ),
      ]
    : [
        basePath,
        ...localModuleExtensions.map((extension) => `${basePath}${extension}`),
        ...localModuleExtensions.map((extension) => path.join(basePath, `index${extension}`)),
      ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    if (!statSync(candidate).isFile()) continue;
    return candidate;
  }

  return undefined;
}

function getRuntimeDeclarations(manifest) {
  const declarations = [];
  const pi = manifest.pi ?? {};

  if (Array.isArray(pi.extensions)) {
    declarations.push(...pi.extensions.map((entry) => ({ kind: "extension", entry })));
  }

  if (Array.isArray(pi.skills)) {
    declarations.push(...pi.skills.map((entry) => ({ kind: "skill", entry })));
  }

  return declarations;
}

function getStandaloneExtensionEntries(manifest) {
  return getRuntimeDeclarations(manifest)
    .filter(({ kind }) => kind === "extension")
    .map(({ entry }) => entry);
}

function resolveStandaloneLocalModule(
  packageDef,
  importerPath,
  importerLabel,
  specifier,
  resolutionLabel,
) {
  const targetBase = path.resolve(path.dirname(importerPath), specifier);
  assert.ok(
    isInside(packageDef.packageRoot, targetBase),
    `${packageDef.label} standalone publishable sources must not import outside the package root: ${importerLabel} -> ${specifier}. Keep the dependency inside the standalone package.`,
  );

  const resolvedFile = resolveLocalModule(importerPath, specifier);
  assert.ok(
    resolvedFile,
    `${packageDef.label} could not resolve ${resolutionLabel} ${specifier} from ${importerLabel}`,
  );
  return resolvedFile;
}

function assertStandaloneStaticImportsStayWithinPackageRoot(packageDef, manifest) {
  const visitedFiles = new Set();
  const toVisit = [...getStandaloneExtensionEntries(manifest)];

  while (toVisit.length > 0) {
    const declaredEntry = toVisit.pop();
    const normalizedEntry = toPosix(declaredEntry.replace(/^\.\//, ""));
    if (visitedFiles.has(normalizedEntry)) continue;

    const absoluteEntry = path.join(packageDef.packageRoot, normalizedEntry);
    assert.ok(
      existsSync(absoluteEntry),
      `${packageDef.label} runtime file is missing: ${normalizedEntry}`,
    );
    visitedFiles.add(normalizedEntry);

    const sourceText = readFileSync(absoluteEntry, "utf8");
    for (const specifier of collectStaticModuleSpecifiers(sourceText, absoluteEntry)) {
      if (!specifier.startsWith(".")) continue;

      const resolvedFile = resolveStandaloneLocalModule(
        packageDef,
        absoluteEntry,
        normalizedEntry,
        specifier,
        "local static import/export",
      );

      toVisit.push(toPosix(path.relative(packageDef.packageRoot, resolvedFile)));
    }
  }
}

function collectStandaloneRuntimeFiles(packageDef, manifest) {
  const runtimeFiles = new Set();
  const visitedFiles = new Set();
  const toVisit = [...getStandaloneExtensionEntries(manifest)];

  while (toVisit.length > 0) {
    const declaredEntry = toVisit.pop();
    const normalizedEntry = toPosix(declaredEntry.replace(/^\.\//, ""));
    if (visitedFiles.has(normalizedEntry)) continue;

    const absoluteEntry = path.join(packageDef.packageRoot, normalizedEntry);
    assert.ok(
      existsSync(absoluteEntry),
      `${packageDef.label} runtime file is missing: ${normalizedEntry}`,
    );
    visitedFiles.add(normalizedEntry);
    runtimeFiles.add(normalizedEntry);

    const sourceText = readFileSync(absoluteEntry, "utf8");
    for (const specifier of collectRuntimeModuleSpecifiers(sourceText, absoluteEntry)) {
      if (!specifier.startsWith(".")) continue;

      const resolvedFile = resolveStandaloneLocalModule(
        packageDef,
        absoluteEntry,
        normalizedEntry,
        specifier,
        "local runtime import",
      );

      const normalizedResolved = toPosix(path.relative(packageDef.packageRoot, resolvedFile));
      runtimeFiles.add(normalizedResolved);
      toVisit.push(normalizedResolved);
    }
  }

  return runtimeFiles;
}

test("publishable manifests do not use workspace protocol dependencies", () => {
  for (const packageDef of publishablePackages) {
    const manifest = readManifest(packageDef);
    for (const [sectionName, dependencies] of getDependencySections(manifest)) {
      for (const [dependencyName, version] of Object.entries(dependencies)) {
        assert.notEqual(
          typeof version === "string" ? version.trim().startsWith("workspace:") : false,
          true,
          `${packageDef.label} manifest must not publish workspace: dependency ${dependencyName} in ${sectionName}`,
        );
      }
    }
  }
});

function createStandaloneFixture(t, sourceText) {
  const packageRoot = mkdtempSync(path.join(tmpdir(), "publish-safety-"));
  t.after(() => rmSync(packageRoot, { recursive: true, force: true }));
  writeFileSync(path.join(packageRoot, "index.ts"), sourceText);
  return {
    packageDef: { label: "fixture", packageRoot },
    manifest: { pi: { extensions: ["./index.ts"] } },
  };
}

test("standalone import types enforce the static boundary without adding runtime files", (t) => {
  const { packageDef, manifest } = createStandaloneFixture(
    t,
    'export type TodoModule = typeof import("../todo/index.ts");',
  );
  assert.throws(
    () => assertStandaloneStaticImportsStayWithinPackageRoot(packageDef, manifest),
    /outside the package root: index\.ts -> \.\.\/todo\/index\.ts/,
  );
  assert.deepEqual(collectStandaloneRuntimeFiles(packageDef, manifest), new Set(["index.ts"]));
});

test("standalone dynamic imports with options enforce the runtime boundary", (t) => {
  const { packageDef, manifest } = createStandaloneFixture(
    t,
    'export const loadTodo = () => import("../todo/index.ts", {});',
  );
  assert.throws(
    () => collectStandaloneRuntimeFiles(packageDef, manifest),
    /outside the package root: index\.ts -> \.\.\/todo\/index\.ts/,
  );
});

test("standalone collectors distinguish local and SDK types from runtime imports", () => {
  const source = `
    import "./setup.ts";
    type Local = import(\`./types.ts\`).Local;
    type API = import("@earendil-works/pi-coding-agent").ExtensionAPI;
    const load = () => import("./lazy.ts");
    const loadData = () => import(\`./data.json\`, { with: { type: "json" } });
  `;
  assert.deepEqual(collectStaticModuleSpecifiers(source, "index.ts"), [
    "./setup.ts",
    "./types.ts",
    "@earendil-works/pi-coding-agent",
  ]);
  assert.deepEqual(collectRuntimeModuleSpecifiers(source, "index.ts"), [
    "./setup.ts",
    "./lazy.ts",
    "./data.json",
  ]);
});

test("standalone publishable extensions do not import files outside their package roots", () => {
  for (const packageDef of publishablePackages.filter((candidate) => candidate.workspace)) {
    assertStandaloneStaticImportsStayWithinPackageRoot(packageDef, readManifest(packageDef));
  }
});

test("root package pack output excludes repo-only extension scripts and docs directories", () => {
  const rootPackageDef = publishablePackages.find((candidate) => candidate.label === "root");
  const packedFiles = getPackSummary(readManifest(rootPackageDef).name).files;

  const repoOnlyPathPattern = /^extensions\/[^/]+\/(scripts|docs)\//;
  const offendingFiles = [...packedFiles].filter((file) => repoOnlyPathPattern.test(file));

  assert.deepEqual(
    offendingFiles,
    [],
    `root package must not publish repo-only extension scripts/ or docs/ files: ${offendingFiles.join(", ")}`,
  );
  assert.equal(
    packedFiles.has("assets/social-preview.png"),
    false,
    "root package must not pack unused social-preview.png",
  );
  assert.equal(packedFiles.has("assets/oracle-preview.svg"), true);
  assert.equal(packedFiles.has("assets/minimal-footer-preview.png"), true);
});

test("publishable package files allowlists include declared runtime files", () => {
  for (const packageDef of publishablePackages) {
    const manifest = readManifest(packageDef);
    const packedFiles = getPackSummary(manifest.name).files;

    for (const { entry } of getRuntimeDeclarations(manifest)) {
      const normalizedEntry = toPosix(entry.replace(/^\.\//, ""));
      const absoluteEntry = path.join(packageDef.packageRoot, normalizedEntry);
      assert.ok(
        existsSync(absoluteEntry),
        `${packageDef.label} runtime declaration is missing on disk: ${normalizedEntry}`,
      );

      const stats = statSync(absoluteEntry);
      if (stats.isDirectory()) {
        for (const nestedFile of collectDirectoryFiles(absoluteEntry)) {
          const publishedPath = toPosix(path.join(normalizedEntry, nestedFile));
          assert.ok(
            packedFiles.has(publishedPath),
            `${packageDef.label} published files must include runtime directory file ${publishedPath}`,
          );
        }
      } else {
        assert.ok(
          packedFiles.has(normalizedEntry),
          `${packageDef.label} published files must include runtime file ${normalizedEntry}`,
        );
      }
    }

    if (!packageDef.workspace) continue;

    for (const runtimeFile of collectStandaloneRuntimeFiles(packageDef, manifest)) {
      assert.ok(
        packedFiles.has(runtimeFile),
        `${packageDef.label} published files must include local runtime import ${runtimeFile}`,
      );
    }
  }
});

test("npm pack output includes CHANGELOG.md for each enabled package", () => {
  for (const packageDef of publishablePackages) {
    const manifest = readManifest(packageDef);
    const { files } = getPackSummary(manifest.name);
    assert.equal(files.has(CHANGELOG_FILE_NAME), changelogEnabled(manifest), manifest.name);
  }
});

const illustrationPackage = "@diegopetrucci/pi-illustrations-to-explain-things";
const illustrationLimits = { size: 900_000, unpackedSize: 900_000 };

test("illustration package stays within its deterministic size budget", () => {
  const summary = getPackSummary(illustrationPackage);

  assert.ok(
    summary.size <= illustrationLimits.size,
    `illustrations workspace packed size ${summary.size} exceeds budget ${illustrationLimits.size}`,
  );
  assert.ok(
    summary.unpackedSize <= illustrationLimits.unpackedSize,
    `illustrations workspace unpacked size ${summary.unpackedSize} exceeds budget ${illustrationLimits.unpackedSize}`,
  );
});

test("illustration package dry-run publishes compressed assets and excludes legacy png examples", () => {
  const summary = getPackSummary(illustrationPackage);
  const publishedPaths = [...summary.files].sort();
  const examplePaths = publishedPaths.filter((file) =>
    file.startsWith("skills/illustrations-to-explain-things/assets/examples/"),
  );

  assert.equal(examplePaths.length, 14, "expected all calibration assets to remain published");
  assert.ok(
    examplePaths.every((file) => file.endsWith(".webp")),
    "expected published calibration assets to be .webp",
  );
});

test("release discovery agrees with npm workspace packing", async () => {
  packagePackCache ??= loadPackSummaries();
  assert.deepEqual(
    (await discoverPackages(repoRoot)).map((pkg) => pkg.name).sort(),
    [...packagePackCache.keys()].sort(),
  );
});

test("every generated helper ships in the collection and its standalone package", () => {
  const allFiles = getPackSummary(
    readManifest(publishablePackages.find((pkg) => pkg.label === "root")).name,
  ).files;
  for (const { destination } of SYNC_PAIRS) {
    const pkg = publishablePackages.find(
      (pkg) =>
        pkg.workspace &&
        destination.startsWith(toPosix(path.relative(repoRoot, pkg.packageRoot)) + "/"),
    );
    assert.ok(pkg, destination);
    assert.ok(allFiles.has(destination), destination);
    const local = toPosix(path.relative(pkg.packageRoot, path.join(repoRoot, destination)));
    assert.ok(getPackSummary(readManifest(pkg).name).files.has(local), destination);
  }
});
