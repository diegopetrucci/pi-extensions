#!/usr/bin/env node
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  CHANGELOG_FILE_NAME,
  changelogEnabled,
  CHANGELOG_PLACEHOLDER_BULLET,
  formatChangelogHeading,
  parseChangelogEntries,
} from "./changelog.mjs";
import { evidenceMarker, readEvidenceMarker, packageEvidence } from "./release-evidence.mjs";
import { PUBLIC_REGISTRY, REGISTRY_READ_TIMEOUT_MS } from "./release-targets.mjs";
import { packArgs, packResults, singlePackResult } from "./release-pack.mjs";
import { gzipPayloadEqual } from "./gzip-payload.mjs";
import {
  assertStablePackageVersion,
  isReleaseVersion,
  describeReleaseTag,
  discoverPackages,
  findRoot,
  isExactNotFound,
  releaseOrder,
} from "./release-workspace.mjs";

const execFileAsync = promisify(execFile);
export { PUBLIC_REGISTRY };

const DRY_PACK_ARGS = [
  "pack",
  "--dry-run",
  "--json",
  "--ignore-scripts",
  `--registry=${PUBLIC_REGISTRY}`,
];

async function defaultRun(file, args, options = {}) {
  try {
    const result = await execFileAsync(file, args, {
      cwd: options.cwd,
      timeout: options.timeout,
      encoding: "utf8",
      env: { ...process.env, npm_config_ignore_scripts: "true" },
      maxBuffer: 20 * 1024 * 1024,
    });
    return { code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      code: error.code ?? 1,
      stdout: error.stdout ?? "",
      killed: error.killed,
      signal: error.signal,
      stderr:
        error.killed && options.timeout
          ? `Command timed out after ${options.timeout} ms (${error.signal}): ${error.stderr ?? ""}`
          : (error.stderr ?? String(error)),
    };
  }
}

/** Previous release ref: explicit input, else latest reachable release tag, else v<root version>. */
async function resolvePreviousTag(input, root, releaseVersion, rootVersion) {
  if (input.previousTag !== undefined) {
    if (
      typeof input.previousTag !== "string" ||
      !isReleaseVersion(input.previousTag, { tag: true })
    )
      throw new Error(`previousTag must look like v<semver>; got ${String(input.previousTag)}`);
    return input.previousTag;
  }
  try {
    return await describeReleaseTag(
      async (args) => (await execFileAsync("git", args, { cwd: root, encoding: "utf8" })).stdout,
      { exclude: `v${releaseVersion}` },
    );
  } catch {
    // No git or no reachable tag: fall back to the root manifest version.
  }
  return `v${rootVersion}`;
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function parsePack(stdout, label) {
  return packSummary(singlePackResult(stdout, label));
}

function packSummary(pack) {
  return {
    filename: typeof pack.filename === "string" ? pack.filename : null,
    shasum: pack.shasum,
    size: pack.size,
    unpackedSize: pack.unpackedSize,
    fileCount: pack.entryCount ?? pack.files?.length ?? 0,
  };
}

async function checked(run, file, args, options, label) {
  const result = await run(file, args, options);
  if (result.code !== 0)
    throw new Error(`${label} failed (${result.code}): ${result.stderr.trim()}`);
  return result;
}

async function packArtifact(pkg, run, destination, spec) {
  await mkdir(destination, { recursive: true });
  const args = packArgs(destination, PUBLIC_REGISTRY, spec);
  const result = await checked(
    run,
    "npm",
    args,
    { cwd: pkg.root, ...(spec ? { timeout: REGISTRY_READ_TIMEOUT_MS } : {}) },
    `${spec ? "registry" : "local"} pack for ${pkg.name}`,
  );
  const pack = parsePack(result.stdout, spec ?? pkg.name);
  if (!pack.filename) return { ...pack, artifactPath: null };
  const artifactPath = path.join(destination, pack.filename);
  return {
    ...pack,
    artifactPath: (await exists(artifactPath)) ? artifactPath : null,
  };
}

async function canonicalPackEqual(pkg, run) {
  const artifactRoot = await mkdtemp(path.join(os.tmpdir(), "prepare-pack-artifacts-"));
  try {
    const local = await packArtifact(pkg, run, path.join(artifactRoot, "local"));
    const baseline = await packArtifact(
      pkg,
      run,
      path.join(artifactRoot, "baseline"),
      `${pkg.name}@${pkg.manifest.version}`,
    );
    if (!local.artifactPath || !baseline.artifactPath) return false;
    return await gzipPayloadEqual(local.artifactPath, baseline.artifactPath);
  } finally {
    await rm(artifactRoot, { recursive: true, force: true });
  }
}

async function packLocalWorkspaces(root, expected, run) {
  const result = await checked(
    run,
    "npm",
    [...DRY_PACK_ARGS, "--offline", "--workspaces", "--include-workspace-root"],
    { cwd: root },
    "local workspace pack",
  );
  const packs = new Map();
  for (const pack of packResults(result.stdout, "local workspaces")) {
    if (!expected.has(pack.name)) throw new Error(`Unexpected local pack result for ${pack.name}`);
    if (packs.has(pack.name)) throw new Error(`Duplicate local pack result for ${pack.name}`);
    if (pack.version !== expected.get(pack.name))
      throw new Error(
        `Local pack version mismatch for ${pack.name}: expected ${expected.get(pack.name)}, got ${pack.version}`,
      );
    packs.set(pack.name, packSummary(pack));
  }
  for (const name of expected.keys()) {
    if (!packs.has(name)) throw new Error(`Missing local pack result for ${name}`);
  }
  return packs;
}

async function inspectPackage(pkg, local, run) {
  const baselineResult = await run(
    "npm",
    [...DRY_PACK_ARGS, `${pkg.name}@${pkg.manifest.version}`],
    {
      cwd: pkg.root,
      timeout: REGISTRY_READ_TIMEOUT_MS,
    },
  );
  if (!baselineResult.killed && !baselineResult.signal && isExactNotFound(baselineResult))
    return {
      ...pkg,
      originalVersion: pkg.manifest.version,
      changed: true,
      pack: local,
    };
  if (baselineResult.code !== 0)
    throw new Error(
      `registry baseline for ${pkg.name} failed (${baselineResult.code}): ${baselineResult.stderr.trim()}`,
    );
  const baseline = parsePack(baselineResult.stdout, `${pkg.name}@${pkg.manifest.version}`);
  const hashesMatch = typeof local.shasum === "string" && local.shasum === baseline.shasum;
  const changed = hashesMatch ? false : !(await canonicalPackEqual(pkg, run));
  return {
    ...pkg,
    originalVersion: pkg.manifest.version,
    changed,
    pack: local,
  };
}

async function assertTargetUnpublished(pkg, version, run) {
  const spec = `${pkg.name}@${version}`;
  const result = await run(
    "npm",
    ["view", spec, "version", "--json", `--registry=${PUBLIC_REGISTRY}`],
    { cwd: pkg.root, timeout: REGISTRY_READ_TIMEOUT_MS },
  );
  if (!result.killed && !result.signal && isExactNotFound(result)) return;
  if (result.code !== 0)
    throw new Error(
      `registry target check for ${spec} failed (${result.code}): ${result.stderr.trim()}`,
    );
  throw new Error(`Target version is already published: ${spec}`);
}

function packageLines(ordered, versions) {
  return ordered.map((pkg) => `- \`${pkg.name}@${versions[pkg.name]}\``).join("\n");
}

function scaffolds(version, ordered, versions, previousTag, bodyPath) {
  const packages = packageLines(ordered, versions);
  const marker = evidenceMarker(ordered, versions);
  return new Map([
    [
      `release-notes-v${version}.md`,
      `# Release notes — v${version}\n\n## Highlights\n\n<!-- Describe verified user-facing changes. -->\n\n## Packaging\n\n${packages}\n\n## Validation\n\n<!-- Record evidence only after commands have completed. -->\n\n${marker}\n`,
    ],
    [
      `github-release-v${version}.md`,
      `Release v${version} includes the package set listed below.\n\n## Highlights\n\n<!-- Add verified highlights. -->\n\n## Packages\n\n${packages}\n\n## Install\n\n\`\`\`bash\npi install npm:${ordered.at(-1)?.name ?? ""}\n\`\`\`\n\n${marker}\n`,
    ],
    [
      `announcement-v${version}.md`,
      `# Announcement drafts — v${version}\n\n## Short\n\n<!-- Draft after release facts are verified. -->\n\n## Packages\n\n${packages}\n\n${marker}\n`,
    ],
    [
      `publish-checklist-v${version}.md`,
      `# Publish checklist — v${version}\n\n## Target package versions\n\n${ordered.map((pkg) => `- [ ] \`${pkg.name}@${versions[pkg.name]}\``).join("\n")}\n\n## Validation evidence\n\n- [ ] record completed checks here\n- [ ] replace changelog placeholders in each package CHANGELOG.md\n- [ ] confirm no staged files\n\n## Agent-safe follow-up actions\n\n- [ ] run \`npm run release:contributors -- --from ${previousTag} --to HEAD "${bodyPath}"\` and fix any missing credits before committing and tagging\n- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool\n- [ ] tag the release outside this tool\n- [ ] push the branch and tag outside this tool\n- [ ] after tagging, re-run \`npm run release:contributors -- --from ${previousTag} --to v${version} "${bodyPath}"\` as final verification before dispatching publish.yml\n- [ ] create the GitHub release outside this tool\n\n## Authorized trusted OIDC release actions\n\n- [ ] with an explicit user release request, run \`scripts/publish-release.mjs v${version} --dry-run\` and review the exact tag, body, package, and tarball evidence\n- [ ] dispatch the trusted \`publish.yml\` workflow only when the authenticated GitHub identity is permitted, from verified \`main\`, with the exact release tag in both \`release_tag\` and \`confirmation\` fields\n- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval\n- [ ] approve the protected \`npm-release\` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the \`main\` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, \`npm-release\` has \`prevent_self_review\` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist\n- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection\n- [ ] let the workflow publish through npm OIDC only; never run local \`npm publish\` or use legacy npm token/OTP credentials\n- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification\n\n${marker}\n`,
    ],
  ]);
}

async function validateExistingDocument(filePath, expectedEvidence) {
  if (!(await exists(filePath))) return;
  const content = await readFile(filePath, "utf8");
  const raw = readEvidenceMarker(content);
  if (!raw)
    throw new Error(`Existing release document lacks managed package evidence: ${filePath}`);
  if (raw !== expectedEvidence)
    throw new Error(`Existing release document has stale package evidence: ${filePath}`);
}

async function snapshotPaths(paths) {
  const snapshots = new Map();
  for (const filePath of new Set(paths))
    snapshots.set(filePath, (await exists(filePath)) ? await readFile(filePath) : null);
  return snapshots;
}

async function restoreSnapshots(snapshots) {
  for (const [filePath, content] of snapshots) {
    if (content === null) await rm(filePath, { force: true });
    else {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, content);
    }
  }
}

/** Returns the new changelog content, or null when the target heading already exists. */
function scaffoldChangelog(content, filePath, version, date) {
  const core = version;
  const entries = parseChangelogEntries(content);
  if (entries.some((entry) => entry.version === core)) return null;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/(?<=\n)/);
  const titleIndex = lines.findIndex((line) => /^# Changelog\s*$/.test(line));
  if (titleIndex === -1) throw new Error(`Changelog lacks a "# Changelog" title: ${filePath}`);
  // Insert above the first existing entry (directly below the title when there is no prose).
  const insertAt = entries.length > 0 ? entries[0].line - 1 : lines.length;
  const before = lines.slice(0, insertAt);
  if (before.length > 0 && !before.at(-1).endsWith("\n")) before[before.length - 1] += eol;
  const entry = `${formatChangelogHeading(core, date)}${eol}${eol}${CHANGELOG_PLACEHOLDER_BULLET}${eol}`;
  const after = lines.slice(insertAt).join("");
  if (before.at(-1)?.trim() !== "") before.push(eol);
  return `${before.join("")}${entry}${after ? `${eol}${after}` : ""}`;
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function verifyLock(root, allPackages) {
  const lock = await readJson(path.join(root, "package-lock.json"));
  const rootVersion = (await readJson(path.join(root, "package.json"))).version;
  if (lock.version !== rootVersion)
    throw new Error(`Top-level lock version does not match root package@${rootVersion}`);
  if (lock.packages?.[""]?.version !== rootVersion)
    throw new Error(`Root lock entry does not match root package@${rootVersion}`);
  for (const pkg of allPackages) {
    const key = pkg.umbrella ? "" : pkg.relative;
    const expected = (await readJson(path.join(pkg.root, "package.json"))).version;
    if (lock.packages?.[key]?.version !== expected)
      throw new Error(`Lock entry ${key || "<root>"} does not match ${pkg.name}@${expected}`);
  }
}

// Only the read-only discovery phase may overlap. Drain every started inspection
// (including its temporary pack cleanup) before returning a failure to the caller.
export async function inspectInParallel(packages, inspect) {
  let next = 0;
  let stopped = false;
  async function worker() {
    while (!stopped && next < packages.length) {
      const index = next++;
      try {
        await inspect(packages[index], index);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }
  const workers = Array.from({ length: Math.min(packages.length, 12) }, worker);
  const settled = await Promise.allSettled(workers);
  const failure = settled.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

export async function prepareRelease({
  cwd = process.cwd(),
  inputPath,
  write = false,
  run = defaultRun,
  now = new Date(),
} = {}) {
  if (!inputPath) throw new Error("An explicit JSON input path is required");
  const root = await findRoot(cwd);
  const input = await readJson(path.resolve(cwd, inputPath));
  if (!input?.versions || typeof input.versions !== "object" || Array.isArray(input.versions))
    throw new Error("Input must contain a versions object");
  if (input.releaseVersion !== undefined && !isReleaseVersion(input.releaseVersion))
    throw new Error("Input releaseVersion must be an exact version string");
  const allPackages = await discoverPackages(root);
  const localVersions = new Map(allPackages.map((pkg) => [pkg.name, pkg.manifest.version]));
  if (localVersions.size !== allPackages.length) throw new Error("Duplicate local package names");
  for (const name of Object.keys(input.versions))
    if (!localVersions.has(name)) throw new Error(`Unknown package in versions: ${name}`);
  const localPacks = await packLocalWorkspaces(root, localVersions, run);
  const inspected = [];
  await inspectInParallel(allPackages, async (pkg, index) => {
    inspected[index] = await inspectPackage(pkg, localPacks.get(pkg.name), run);
  });
  const changed = inspected.filter((pkg) => pkg.changed);
  const unselectedMarkers = Object.keys(input.fleetMarkers ?? {}).filter(
    (name) => !changed.some((pkg) => pkg.name === name),
  );
  if (unselectedMarkers.length)
    throw new Error(`fleetMarkers contains unselected packages: ${unselectedMarkers.join(", ")}`);
  if (changed.length === 0) throw new Error("No changed packages were detected");
  for (const pkg of changed) {
    const target = input.versions[pkg.name];
    assertStablePackageVersion(pkg.name, target);
  }
  await inspectInParallel(changed, (pkg) =>
    assertTargetUnpublished(pkg, input.versions[pkg.name], run),
  );
  const selected = releaseOrder(changed);
  const rootPackage = selected.find((pkg) => pkg.umbrella);
  const rootTargetVersion = rootPackage ? input.versions[rootPackage.name] : undefined;
  if (
    rootPackage &&
    input.releaseVersion !== undefined &&
    input.releaseVersion !== rootTargetVersion
  ) {
    throw new Error(
      `Explicit releaseVersion ${input.releaseVersion} must match selected root target ${rootPackage.name}@${rootTargetVersion}`,
    );
  }
  const releaseVersion = input.releaseVersion ?? rootTargetVersion;
  if (releaseVersion === undefined)
    throw new Error("Input needs an exact releaseVersion when the root package is unchanged");
  const docsDir = path.resolve(root, input.docsDir ?? "docs");
  const scaffoldEntries = [
    ...scaffolds(
      releaseVersion,
      selected,
      input.versions,
      await resolvePreviousTag(
        input,
        root,
        releaseVersion,
        allPackages.find((pkg) => pkg.umbrella).manifest.version,
      ),
      path
        .relative(root, path.join(docsDir, `github-release-v${releaseVersion}.md`))
        .split(path.sep)
        .join("/"),
    ),
  ];
  const expectedEvidence = packageEvidence(selected, input.versions);
  const documentStatus = [];
  for (const [name] of scaffoldEntries) {
    const filePath = path.join(docsDir, name);
    await validateExistingDocument(filePath, expectedEvidence);
    documentStatus.push({
      path: path.relative(root, filePath),
      action: (await exists(filePath)) ? "preserved" : write ? "created" : "would-create",
    });
  }
  const date = new Date(now).toISOString().slice(0, 10);
  const changelogPlans = new Map();
  for (const pkg of selected) {
    if (!changelogEnabled(pkg.manifest)) {
      changelogPlans.set(pkg.name, {
        action: "skip",
        filePath: null,
        content: null,
      });
      continue;
    }
    const filePath = path.join(pkg.root, CHANGELOG_FILE_NAME);
    if (!(await exists(filePath))) throw new Error(`Missing ${CHANGELOG_FILE_NAME}: ${filePath}`);
    const content = scaffoldChangelog(
      await readFile(filePath, "utf8"),
      filePath,
      input.versions[pkg.name],
      date,
    );
    changelogPlans.set(pkg.name, {
      action: content === null ? "keep" : "create-entry",
      filePath,
      content,
    });
  }
  if (write) {
    const changelogPaths = [...changelogPlans.values()].flatMap((plan) =>
      plan.filePath ? [plan.filePath] : [],
    );
    const manifestPaths = selected.map((pkg) => path.join(pkg.root, "package.json"));
    const markerPaths = selected
      .filter((pkg) => input.fleetMarkers?.[pkg.name] !== undefined)
      .map((pkg) => path.join(pkg.root, ".pi-fleet-tested-version"));
    const documentPaths = scaffoldEntries.map(([name]) => path.join(docsDir, name));
    const snapshots = await snapshotPaths([
      ...manifestPaths,
      path.join(root, "package-lock.json"),
      ...markerPaths,
      ...documentPaths,
      ...changelogPaths,
    ]);
    try {
      for (const [name, content] of scaffoldEntries) {
        const filePath = path.join(docsDir, name);
        if (!(await exists(filePath))) {
          await mkdir(docsDir, { recursive: true });
          await writeFile(filePath, content, "utf8");
        }
      }
      for (const plan of changelogPlans.values())
        if (plan.content !== null) await writeFile(plan.filePath, plan.content, "utf8");
      for (const pkg of selected) {
        pkg.manifest.version = input.versions[pkg.name];
        await writeJson(path.join(pkg.root, "package.json"), pkg.manifest);
        const marker = input.fleetMarkers?.[pkg.name];
        if (marker !== undefined)
          await writeFile(path.join(pkg.root, ".pi-fleet-tested-version"), `${marker}\n`, "utf8");
      }
      await checked(
        run,
        "npm",
        [
          "install",
          "--package-lock-only",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          `--registry=${PUBLIC_REGISTRY}`,
        ],
        { cwd: root },
        "lockfile synchronization",
      );
      await verifyLock(root, allPackages);
    } catch (error) {
      await restoreSnapshots(snapshots);
      throw error;
    }
  }
  return {
    mode: write ? "write" : "dry-run",
    registry: PUBLIC_REGISTRY,
    releaseVersion,
    packages: selected.map((pkg, index) => ({
      order: index + 1,
      name: pkg.name,
      from: pkg.originalVersion,
      target: input.versions[pkg.name],
      relative: pkg.relative,
      size: pkg.pack.size,
      unpackedSize: pkg.pack.unpackedSize,
      fileCount: pkg.pack.fileCount,
      changelog: {
        action: changelogPlans.get(pkg.name).action,
        path: changelogPlans.get(pkg.name).filePath
          ? path.relative(root, changelogPlans.get(pkg.name).filePath)
          : null,
      },
    })),
    documents: documentStatus,
  };
}

export const USAGE = `Usage: prepare-release --input <input.json> [--write]
       prepare-release --help

Deterministic release bookkeeping: dry-run by default, --write updates manifests,
lockfile, changelogs, and release-document scaffolds. It never publishes.

Input JSON (explicit path required):
{
  "releaseVersion": "0.1.58",
  "versions": {
    "@diegopetrucci/pi-extensions": "0.1.58",
    "pi-dynamic-context-pruning": "0.1.2"
  },
  "fleetMarkers": {
    "pi-dynamic-context-pruning": "0.80.6"
  }
}

- versions: required; stable x.y.z target for every changed package. Unknown
  package names and already-published versions are rejected.
- releaseVersion: optional when the changed root package is selected (derived
  from its target, or must equal it); required when the root is unchanged.
- previousTag: optional v<semver> ref used as the checklist's contributor-audit
  --from. Default: latest reachable v* tag (git describe, excluding the release
  tag), else v<root manifest version>.
- fleetMarkers: optional; only for packages selected by artifact changes.
  Markers do not select packages and are only applied in --write mode.
- docsDir: optional; release-document directory (default "docs").`;

function parseArgs(argv) {
  let inputPath;
  let write = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--help" || argv[index] === "-h") return { help: true };
    if (argv[index] === "--input") inputPath = argv[++index];
    else if (argv[index] === "--write") write = true;
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return { inputPath, write };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (!args.help && !args.inputPath) throw new Error("An explicit JSON input path is required");
  } catch (error) {
    console.error(`prepare-release: ${error.message}\n\n${USAGE}`);
    process.exit(1);
  }
  if (args.help) console.log(USAGE);
  else
    prepareRelease(args)
      .then((summary) => console.log(`${JSON.stringify(summary, null, 2)}\n`))
      .catch((error) => {
        console.error(`prepare-release: ${error.message}`);
        process.exitCode = 1;
      });
}
