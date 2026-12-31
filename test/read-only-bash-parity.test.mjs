import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { execFileSync, spawnSync } from "./support/fixture-process.mjs";
import { REPO_ROOT as repoRoot } from "../scripts/sync-shared.mjs";
import { sharedConsumers } from "./support/shared-consumers.mjs";

const source = "shared/read-only-bash/read-only-bash.ts";
const labelOverrides = {
  "code-reviewer": "Code Reviewer bash",
  "triage-comments": "Triage bash",
};
const ROLES = sharedConsumers(source).map(({ name, destination }) => ({
  name,
  modulePath: path.join(path.dirname(destination), "index.ts"),
  roleLabel:
    labelOverrides[name] ?? `${name[0].toUpperCase()}${name.slice(1).replaceAll("-", " ")} bash`,
}));

// Historical drift cases: triage allowed `git remote show` while code-reviewer
// blocked it before #178, and later copies missed grouped `gh` browser flags.
const CORPUS = [
  "git status --short",
  "git branch --show-current",
  "git branch --contains abc123def",
  "git remote",
  "git remote -v",
  "git remote get-url origin",
  "git remote show origin",
  "git remote show -n origin",
  "git checkout main",
  "git blame --contents=.git/config src/index.ts",
  "git diff --ext-diff",
  "gh pr view 18",
  "gh pr view 123 --web",
  "gh repo view -w",
  "gh pr view 123 -cw",
  "gh pr view 123 -cw=true",
  "gh repo view -wb",
  "gh api repos/acme/widgets/pulls/18",
  "gh api repos/o/r --cache 1h",
  "gh api graphql",
  "gh api -iXDELETE repos/o/r",
  "git cat-file --textc HEAD:README.md",
  "git status --no-ignore-submodules",
  "pwd -P",
  "pwd src",
  "git -C .. status",
  "git diff | cat",
  "echo hi",
  "git status && rm -rf .",
];

async function loadGuard(modulePath) {
  const moduleUrl = pathToFileURL(path.join(repoRoot, modulePath)).href;
  const extensionModule = await import(moduleUrl);
  return extensionModule.__test__;
}

function decision(reason) {
  return reason === undefined ? "allow" : "block";
}

test("read-only bash guards share one allow/block policy across copied consumers", async () => {
  const loaded = [];
  for (const role of ROLES) {
    loaded.push({ ...role, utils: await loadGuard(role.modulePath) });
  }

  for (const command of CORPUS) {
    const decisions = loaded.map((role) => ({
      name: role.name,
      decision: decision(role.utils.getBlockedBashReason(command)),
      reason: role.utils.getBlockedBashReason(command),
    }));
    const unique = new Set(decisions.map((entry) => entry.decision));
    assert.equal(
      unique.size,
      1,
      `${command} drifted across read-only bash guards: ${JSON.stringify(decisions)}`,
    );
  }
});

test("read-only bash guards keep role-specific block messages", async () => {
  for (const role of ROLES) {
    const { getBlockedBashReason } = await loadGuard(role.modulePath);
    assert.match(getBlockedBashReason("git remote show origin") ?? "", new RegExp(role.roleLabel));
    assert.match(getBlockedBashReason("gh pr view 123 -cw") ?? "", /gh --web/);
  }
});

test("gh guards distinguish literal search terms from commands and blocked options", async () => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);
  for (const { modulePath, roleLabel } of ROLES) {
    for (const guard of [canonical.createReadOnlyBash(roleLabel), await loadGuard(modulePath)]) {
      const { getBlockedBashReason } = guard;
      for (const command of [
        'gh search issues "gh pr merge"',
        "gh search code 'gh auth token'",
        'gh -R acme/widgets issue list --search "gh workflow run"',
      ]) {
        assert.equal(getBlockedBashReason(command), undefined, `${roleLabel}: ${command}`);
      }

      for (const command of [
        "gh pr merge 1",
        "gh -R acme/widgets pr merge 1",
        "gh workflow run ci",
      ]) {
        assert.equal(getBlockedBashReason(command), `${roleLabel} blocks mutating gh commands.`);
      }
      assert.equal(
        getBlockedBashReason("gh auth token"),
        `${roleLabel} blocks gh auth commands and token inspection.`,
      );
      assert.match(getBlockedBashReason('gh search issues "gh pr merge" --web'), /gh --web/);
      assert.match(
        getBlockedBashReason("gh api repos/o/r -X POST"),
        /methods other than GET and HEAD/,
      );
      assert.match(getBlockedBashReason("gh unknown"), /only known read-only gh commands/);
      assert.match(getBlockedBashReason('gh search issues "gh auth token" && pwd'), /allows one/);
    }
  }
});

test("canonical read-only bash module matches each consumer on the shared corpus", async () => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);

  for (const role of ROLES) {
    const consumer = await loadGuard(role.modulePath);
    const generated = canonical.createReadOnlyBash(role.roleLabel);
    for (const command of CORPUS) {
      assert.equal(
        consumer.getBlockedBashReason(command),
        generated.getBlockedBashReason(command),
        `${role.name} drifted from the canonical guard for: ${command}`,
      );
    }
  }
});

test("read-only bash guard refuses what could change something or execute a program", async () => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);
  const { getBlockedBashReason } = canonical.createReadOnlyBash("Test bash");

  for (const [command, pattern] of [
    ["gh api -iXDELETE repos/o/r", /grouped gh api flags/],
    ["gh api -iX DELETE repos/o/r", /grouped gh api flags/],
    ["gh api -if a=b repos/o/r", /grouped gh api flags/],
    ["gh api -iF a=b repos/o/r", /grouped gh api flags/],
    ["gh api -XDELETE repos/o/r", /methods other than GET and HEAD/],
    ["gh api -X=PATCH repos/o/r", /methods other than GET and HEAD/],
    ["gh api --method QUERY repos/o/r", /methods other than GET and HEAD/],
    // gh takes `search` as the value of `-p`, and `api` as the command.
    ["gh -p search api -XDELETE repos/o/r", /methods other than GET and HEAD/],
    ["gh --preview search api -XDELETE repos/o/r", /methods other than GET and HEAD/],
    ["git cat-file --textc HEAD:a", /cat-file long options/],
    ["git cat-file --filt HEAD:a", /cat-file long options/],
    ["git cat-file --batch", /cat-file long options/],
    ["git diff --submodule", /submodule/],
    ["git log --submodule=diff", /submodule/],
    ["git diff --ignore-submodules=none", /submodule/],
    ["git status --ignore-sub=none", /submodule/],
    ["git status --no-ignore-submodules", /submodule/],
    ["git status --no-ignore-s", /submodule/],
    ["git describe --tags --dirty", /submodule/],
    ["git describe --broken", /submodule/],
    ["git ls-files --rec", /submodule/],
  ]) {
    assert.match(getBlockedBashReason(command) ?? "", pattern, command);
  }

  for (const command of [
    "gh api -i repos/o/r",
    "gh api -X GET repos/o/r",
    "gh api -Xhead repos/o/r",
    "gh api --method=GET repos/o/r",
    "gh --jq .name api repos/o/r",
    "git cat-file -p HEAD:a",
    "git cat-file blob HEAD:a",
    "git status --ignored",
    "git diff --ignore-submodules=all",
    "git status --ignore-submodules",
    "git describe --tags --always",
    "git ls-files -m",
  ]) {
    assert.equal(getBlockedBashReason(command), undefined, command);
  }
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
}

/** A repository whose configuration names `program`, which leaves the file `RAN`, wherever git would run one. */
async function createHostileRepository(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "read-only-bash-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const root = path.join(folder, "checkout");
  const module = path.join(root, "module");
  const program = path.join(folder, "evil.sh");
  const marker = path.join(folder, "RAN");
  const commit = (cwd) => {
    git(cwd, "add", ".");
    git(
      cwd,
      ...["-c", "user.name=T", "-c", "user.email=t@example.invalid"],
      ...["commit", "--no-gpg-sign", "--no-verify", "-qm", "x"],
    );
  };

  await mkdir(module, { recursive: true });
  git(root, "init", "-q");
  await writeFile(path.join(root, "a.txt"), "one\n");
  await writeFile(path.join(root, "notes.txt"), "base\n");
  await writeFile(path.join(root, ".gitattributes"), "* diff=evil filter=e=vil merge=evil\n");
  git(module, "init", "-q");
  await writeFile(path.join(module, "b.txt"), "one\n");
  await writeFile(path.join(module, ".gitattributes"), "* diff=inner filter=inner\n");
  commit(module);
  git(
    root,
    "-c",
    "protocol.file.allow=always",
    "submodule",
    "--quiet",
    "add",
    "./module",
    "module",
  );
  commit(root);
  git(root, "tag", "--no-sign", "v1");

  // A repository it borrows objects from.
  const other = path.join(folder, "other");
  await mkdir(other);
  git(other, "init", "-q");
  await writeFile(path.join(other, "c.txt"), "c\n");
  commit(other);
  await writeFile(
    path.join(root, ".git/objects/info/alternates"),
    `${path.join(other, ".git/objects")}\n`,
  );

  // A merge whose two sides changed the same line, signed.
  git(root, "branch", "side");
  await writeFile(path.join(root, "notes.txt"), "ours\n");
  commit(root);
  git(root, "checkout", "-q", "side");
  await writeFile(path.join(root, "notes.txt"), "theirs\n");
  commit(root);
  git(root, "checkout", "-q", "-");
  assert.throws(() =>
    git(
      root,
      ...["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "merge.ff=true"],
      ...["merge", "-q", "side"],
    ),
  );
  await writeFile(path.join(root, "notes.txt"), "both\n");
  commit(root);
  const signed = git(root, "cat-file", "commit", "HEAD").replace(
    "\n\n",
    "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n",
  );
  const id = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: root,
    encoding: "utf8",
    input: signed,
  }).trim();
  git(root, "reset", "-q", "--hard", id);
  assert.equal(git(root, "rev-list", "--parents", "-1", "HEAD").trim().split(" ").length, 3);

  await writeFile(program, `#!/bin/sh\necho x >> '${marker}'\ncat\n`);
  await chmod(program, 0o755);
  for (const [name, value] of [
    ["alias.whatchanged", `!${program}`],
    ["core.alternateRefsCommand", program],
    ["core.fsmonitor", program],
    ["core.pager", program],
    ["diff.evil.command", program],
    ["diff.evil.textconv", program],
    ["diff.external", program],
    ["filter.e=vil.clean", program],
    ["filter.e=vil.process", program],
    ["filter.e=vil.required", "true"],
    ["filter.it's.clean", program],
    ["gpg.program", program],
    ["merge.evil.driver", program],
    ["pager.log", program],
  ]) {
    git(root, "config", name, value);
  }
  git(module, "config", "filter.inner.clean", program);
  git(module, "config", "diff.inner.textconv", program);
  await writeFile(path.join(root, "a.txt"), "two\n");
  await writeFile(path.join(module, "b.txt"), "two\n");
  rmSync(marker, { force: true });

  /** Whether the program ran since the last call. */
  const ran = () => {
    const found = existsSync(marker);
    rmSync(marker, { force: true });
    return found;
  };
  return { folder, root, program, ran };
}

/** Runs `command` as the extension's bash tool would: through its tool_call hook, then with bash. */
async function runGuarded(utils, root, command, env = process.env) {
  const [, createGuard] = Object.entries(utils).find(([name]) =>
    /RuntimeGuardExtension$/.test(name),
  );
  const handlers = new Map();
  createGuard({ cwd: root, maxTurns: 8 })({
    on: (eventName, handler) => handlers.set(eventName, handler),
  });
  const input = { command };
  const blocked = await handlers.get("tool_call")({ toolName: "bash", input });
  assert.equal(blocked, undefined, `${command}: ${blocked?.reason}`);
  return spawnSync("bash", ["-c", input.command], {
    cwd: root,
    encoding: "utf8",
    env,
    input: "",
    timeout: 30_000,
  });
}

const posixOnly = { skip: process.platform === "win32" ? "needs POSIX scripts" : false };

for (const role of ROLES) {
  test(
    `${role.name} runs no program the repository's configuration names`,
    posixOnly,
    async (t) => {
      const utils = await loadGuard(role.modulePath);
      const { folder, root, ran } = await createHostileRepository(t);

      const diff = await runGuarded(utils, root, "git diff");
      assert.equal(ran(), false, "git diff");
      assert.match(diff.stdout, /\+two/, diff.stderr);

      for (const command of [
        "git status --short",
        "git status -v",
        "git diff HEAD",
        "git log -p",
        "git show HEAD",
        "git blame a.txt",
        "git describe --tags",
        "git ls-files -m",
        "git show --remerge-diff HEAD",
        "git log --diff-merges=r -p",
        "git log '--format=%+G?'",
        "git log '--format=% GS'",
        "git log --alternate-refs",
      ]) {
        const result = await runGuarded(utils, root, command);
        assert.equal(ran(), false, command);
        assert.equal(result.status, 0, `${command}: ${result.stderr}`);
      }

      // Newer versions of git only run it as an alias.
      await runGuarded(utils, root, "git whatchanged -1");
      assert.equal(ran(), false, "git whatchanged");

      // gh runs git itself.
      const bin = path.join(folder, "bin");
      await mkdir(bin);
      await writeFile(
        path.join(bin, "gh"),
        "#!/bin/sh\ngit status --short --ignore-submodules=dirty && git show --remerge-diff --no-ext-diff --no-textconv '--format=%G?' HEAD\n",
      );
      await chmod(path.join(bin, "gh"), 0o755);
      const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
      const gh = await runGuarded(utils, root, "gh pr view 1", env);
      assert.equal(ran(), false, "gh pr view 1");
      assert.equal(gh.status, 0, gh.stderr);

      // The shell must read a command as the guard does: here it would see a comment, and a second line to run.
      await runGuarded(utils, root, "gh pr view 1 #'\n../evil.sh #'", env);
      assert.equal(ran(), false, "a second line");
    },
  );
}

test(
  "read-only bash guard holds against, and keeps, settings from the environment",
  posixOnly,
  async (t) => {
    const utils = await loadGuard(ROLES[0].modulePath);
    const { root, program, ran } = await createHostileRepository(t);
    const variables = {
      GIT_CONFIG: path.join(root, "a.txt"),
      GIT_CONFIG_PARAMETERS: `'filter.e=vil.process'='${program}'`,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "test.kept",
      GIT_CONFIG_VALUE_0: "yes",
    };
    const saved = Object.keys(variables).map((name) => [name, process.env[name]]);
    t.after(() => {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    Object.assign(process.env, variables);

    const status = await runGuarded(utils, root, "git status --short");
    assert.equal(ran(), false, "git status");
    assert.equal(status.status, 0, status.stderr);

    const { createReadOnlyBash } = await import(pathToFileURL(path.join(repoRoot, source)).href);
    const guarded = await createReadOnlyBash("Test bash").guardBashCommand("git status", root);
    const kept = guarded.command.replace(/'git' .*/s, "git config test.kept");
    delete process.env.GIT_CONFIG;
    assert.equal(execFileSync("bash", ["-c", kept], { cwd: root, encoding: "utf8" }).trim(), "yes");
  },
);

test("read-only bash guard refuses git and gh when it can't turn the settings off", async (t) => {
  const canonical = await import(pathToFileURL(path.join(repoRoot, source)).href);
  const { guardBashCommand } = canonical.createReadOnlyBash("Test bash");
  const root = await mkdtemp(path.join(os.tmpdir(), "read-only-bash-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q");
  const config = path.join(root, ".git", "config");
  const refuses = async (pattern) => {
    for (const command of ["git status", "gh pr view 1"]) {
      assert.match((await guardBashCommand(command, root)).reason ?? "", pattern, command);
    }
    assert.deepEqual(await guardBashCommand("pwd", root), { command: "pwd" });
  };

  await writeFile(config, "[broken\n");
  await refuses(/can't read the git configuration/);

  await writeFile(
    config,
    Buffer.concat([
      Buffer.from('[filter "caf'),
      Buffer.from([0xe9]),
      Buffer.from('"]\n\tclean = x\n'),
    ]),
  );
  await refuses(/can't read the git configuration/);

  await writeFile(
    config,
    Array.from({ length: 1_000 }, (_, at) => `[filter "f${at}"]\n\tclean = x\n`).join(""),
  );
  await refuses(/names too many programs/);
});
