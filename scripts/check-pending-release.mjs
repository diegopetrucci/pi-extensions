import { describeReleaseTag } from "./release-workspace.mjs";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { defaultCreateTagSnapshot, parseEvidence } from "./publish-release.mjs";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function packageIntegrities(cwd) {
  const output = execFileSync(
    "npm",
    [
      "pack",
      "--dry-run",
      "--json",
      "--ignore-scripts",
      "--offline",
      "--workspaces",
      "--include-workspace-root",
    ],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return new Map(
    JSON.parse(output).map(({ name, integrity }) => {
      if (!integrity) throw new Error(`Missing npm pack integrity for ${name}`);
      return [name, integrity];
    }),
  );
}

async function checkPendingRelease(base) {
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error("Expected the PR base commit SHA");
  const tag = await describeReleaseTag((args) => git(...args), { ref: base, firstParent: true });
  const body = `docs/github-release-${tag}.md`;
  const selected = parseEvidence(git("show", `refs/tags/${tag}:${body}`), body);
  const checklist = git("show", `${base}:docs/publish-checklist-${tag}.md`);
  const published = new Set(
    [...checklist.matchAll(/^- \[[xX]\] `([^`]+)`/gm)].map((match) => match[1]),
  );
  if (selected.every(({ name, version }) => published.has(`${name}@${version}`))) {
    console.log(`Publication recorded for ${tag}.`);
    return;
  }

  const snapshot = await defaultCreateTagSnapshot(process.cwd(), `refs/tags/${tag}`);
  try {
    const tagged = packageIntegrities(snapshot);
    const candidate = packageIntegrities(process.cwd());
    const changed = selected.filter(({ name }) => {
      if (!tagged.has(name)) throw new Error(`Missing ${name} in ${tag}`);
      return candidate.get(name) !== tagged.get(name);
    });
    if (changed.length) {
      const packages = changed.map(({ name, version }) => `${name}@${version}`).join(", ");
      console.log(
        `::warning title=Pending npm publication::${tag} publication is unconfirmed on the base branch. The merge result differs from the tag for ${packages}. Merging can block a publish retry. Verify publication and update the release checklist first.`,
      );
    } else {
      console.log(`No package changes relative to pending ${tag}.`);
    }
  } finally {
    await rm(snapshot, { recursive: true, force: true });
  }
}

await checkPendingRelease(process.argv[2]);
