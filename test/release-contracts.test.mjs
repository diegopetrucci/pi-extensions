import { PUBLIC_REGISTRY, REPOSITORY } from "../scripts/release-targets.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { discoverPackages } from "../scripts/release-workspace.mjs";
import { collectionEntries } from "../scripts/sync-collection.mjs";
import { repoRoot } from "./workspace-package-helpers.mjs";

const packages = await discoverPackages(repoRoot);
const root = packages.find((pkg) => pkg.umbrella).manifest;
const read = (file) => readFileSync(path.join(repoRoot, file), "utf8");
test("collection entries are current and ordered", () => {
  const { extensions, skills } = root.pi;
  assert.deepEqual(
    { extensions, skills },
    collectionEntries(packages),
    "run npm run sync:collection",
  );
});

test("Pi development dependencies use the same release baseline", () => {
  const deps = root.devDependencies;
  const baseline = deps["@earendil-works/pi-coding-agent"];
  assert.ok(baseline);
  for (const name of ["pi-ai", "pi-tui"])
    assert.equal(deps["@earendil-works/" + name], baseline, name);
});

test("each package ships its own exact fleet certification", () => {
  for (const pkg of packages) {
    const name = ".pi-fleet-tested-version";
    assert.ok(pkg.manifest.files.includes(name), pkg.name);
    assert.match(read(path.join(pkg.relative, name)).trim(), /^\d+\.\d+\.\d+$/, pkg.name);
  }
});

test("the lock records current workspace identities, engines and dependency constraints", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.name, root.name);
  assert.equal(lock.version, root.version);
  for (const { umbrella, relative, manifest } of packages) {
    const entry = lock.packages[umbrella ? "" : relative];
    assert.ok(entry, relative);
    for (const key of [
      "name",
      "version",
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
      "engines",
    ]) {
      assert.deepEqual(entry[key], manifest[key], relative + " " + key);
    }
  }
});

test("verification and trusted publication pin the same release tools", () => {
  const workflow = read(".github/workflows/publish.yml");
  const setups = workflow.match(
    /      - name: Set up Node\.js[\s\S]*?test "\$\(npm --version\)" = [\d.]+/g,
  );
  assert.equal(setups?.length, 2);
  assert.equal(setups[0], setups[1]);
  assert.ok(setups[0].includes("registry=" + PUBLIC_REGISTRY));
  assert.equal(root.repository.url, "git+https://github.com/" + REPOSITORY + ".git");
});

test("GitHub runs the same queued validation command as local development", () => {
  assert.equal(root.scripts.ci, "node scripts/run-ci.mjs");
  assert.match(read(".github/workflows/ci.yml"), /^ +run: npm run ci\s*$/m);
});

test("the README badge points to the generated branch and JSON file", () => {
  const workflow = read(".github/workflows/download-badge.yml");
  const branch = workflow.match(/git push origin (\S+)/)?.[1];
  const file = workflow.match(/git add (\S+\.json)/)?.[1];
  assert.ok(branch && file);
  assert.ok(workflow.includes("github.repository == '" + REPOSITORY + "'"));
  assert.ok(workflow.includes('--output "$RUNNER_TEMP/' + file + '"'));
  const raw = decodeURIComponent(
    read("README.md").match(/img\.shields\.io\/endpoint\?url=([^)]*)/)[1],
  );
  assert.equal(raw, "https://raw.githubusercontent.com/" + REPOSITORY + "/" + branch + "/" + file);
});

test("illustration metadata and guidance agree with the packaged skill defaults", () => {
  const pkg = packages.find((pkg) => !pkg.umbrella && pkg.manifest.pi?.skills);
  const id = path.basename(pkg.relative);
  const directory = path.join(pkg.relative, pkg.manifest.pi.skills[0], id);
  const skill = read(path.join(directory, "SKILL.md"));
  assert.equal(skill.match(/^name: (.*)$/m)[1], id);
  const agent = read(path.join(directory, "agents/openai.yaml"));
  assert.ok(agent.includes("$" + id));
  assert.match(agent, /English/);
  for (const doc of [
    skill,
    read(path.join(directory, "references/prompt-template.md")),
    read(path.join(directory, "references/qa-checklist.md")),
  ]) {
    assert.match(doc, /16:9 (?:landscape|horizontal)/);
    assert.match(doc, /English/);
    assert.match(doc, /Xiaohei/);
  }
});
