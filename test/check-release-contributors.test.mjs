import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkContributors,
  collectContributors,
  main,
  parseCommits,
} from "../scripts/check-release-contributors.mjs";

const doc = (section) => `# Release\n\n${section}## Packages\n\n- x\n`;
const SECTION = `## Contributors\n\n- [@alice](https://github.com/alice) fixed it ([#1](https://github.com/diegopetrucci/pi-extensions/pull/1)).\n\n`;

test("no externals and no section passes", () => {
  assert.deepEqual(checkContributors(new Map(), doc("")), []);
});

test("no externals with a section fails", () => {
  assert.equal(checkContributors(new Map([["diegopetrucci", []]]), doc(SECTION)).length, 1);
});

test("missing external fails, linked external passes", () => {
  const map = new Map([
    ["alice", ["PR #1"]],
    ["bob", ["PR #2"]],
  ]);
  const errors = checkContributors(map, doc(SECTION));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /@bob/);
  assert.deepEqual(checkContributors(new Map([["alice", ["PR #1"]]]), doc(SECTION)), []);
  assert.match(checkContributors(map, doc(""))[0], /Missing/);
});

test("the CLI rejects swapped PR links and accepts merged PRs for authors and coauthors", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "contributors-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "body.md");
  const run = async (command, args) => {
    if (command === "git")
      return {
        code: 0,
        stdout:
          "abcdef012345\x1fa@example.invalid\x1fchange\nCo-authored-by: Pat <pat@users.noreply.github.com>\n\x1e" +
          "789abcdef012\x1fb@example.invalid\x1ffix\x1e",
      };
    const result = JSON.parse(metadata(args).stdout);
    for (const [alias, author, number, login] of [
      ["c0", "alice", 1, "carol"],
      ["c1", "bob", 12, "Bob"],
    ]) {
      const commit = result.data.repository[alias];
      commit.author.user.login = author;
      commit.associatedPullRequests.nodes.push({ number, mergedAt: "date", author: { login } });
    }
    return { code: 0, stdout: JSON.stringify(result) };
  };
  const check = async (alice, bob, pat) => {
    const credit = (login, link) =>
      `- [@${login}](https://github.com/${login}) [change](https://github.com/diegopetrucci/pi-extensions/${link})\n`;
    await writeFile(
      file,
      doc(
        "## Contributors\n\n" +
          credit("alice", alice) +
          credit("bob", bob) +
          credit("pat", pat) +
          credit("carol", "pull/1"),
      ),
    );
    const errors = [];
    const code = await main(["--from", "a", "--to", "b", file], {
      run,
      log: { log() {}, error: (m) => errors.push(m) },
    });
    return { code, errors };
  };
  const swapped = await check("pull/12", "pull/1", "pull/1");
  assert.equal(swapped.code, 1);
  assert.equal(swapped.errors.length, 2);
  assert.match(swapped.errors[0], /@alice/);
  assert.match(swapped.errors[1], /@bob/);
  assert.deepEqual(await check("pull/1", "pull/12", "pull/1"), { code: 0, errors: [] });
  assert.deepEqual(await check("commit/ABCDEF0", "commit/789abcdef012", "commit/abcdef01"), {
    code: 0,
    errors: [],
  });
  const invalid = await check("commit/abcdef0wrong", "commit/abcdef0", "commit/abcdef");
  assert.equal(invalid.errors.length, 3);
});

test("external without PR or commit link fails", () => {
  const section = "## Contributors\n\n- [@alice](https://github.com/alice) did stuff.\n\n";
  assert.match(checkContributors(new Map([["alice", []]]), doc(section))[0], /no pull request/);
});

test("bots and owner are excluded", () => {
  const map = new Map([
    ["dependabot[bot]", []],
    ["Diegopetrucci", []],
    ["github-actions", []],
  ]);
  assert.deepEqual(checkContributors(map, doc("")), []);
});

test("parseCommits reads co-author trailers", () => {
  const out = "abc\x1fa@x.com\x1ffix\n\nCo-authored-by: Bob <1+bob@users.noreply.github.com>\n\x1e";
  assert.deepEqual(parseCommits(out), [
    {
      sha: "abc",
      email: "a@x.com",
      coAuthors: ["1+bob@users.noreply.github.com"],
    },
  ]);
});

function metadata(args, nodes = [], hasNextPage = false) {
  assert.equal(args[1], "graphql");
  const repository = {};
  for (const [, alias, oid] of args[3].matchAll(/(c\d+): object\(oid: "([^"]+)"\)/g)) {
    repository[alias] = {
      oid,
      author: { user: { login: "diegopetrucci" } },
      associatedPullRequests: { nodes, pageInfo: { hasNextPage } },
    };
  }
  return { code: 0, stdout: JSON.stringify({ data: { repository } }), stderr: "" };
}

function fixtureRun() {
  const log =
    "abc123\x1fdiego@x.com\x1fchange\n\nCo-authored-by: Bob <7+bob@users.noreply.github.com>\n\x1e";
  return async (file, args) => {
    if (file === "git") return { code: 0, stdout: log, stderr: "" };
    return metadata(args, [
      { number: 5, mergedAt: "2026-01-01", author: { login: "carol" } },
      { number: 6, mergedAt: null, author: { login: "not-merged" } },
      { number: 7, mergedAt: "2026-01-01", author: { login: "robot", __typename: "Bot" } },
    ]);
  };
}

test("collectContributors counts co-authors and PR authors", async () => {
  const { contributors, unresolved } = await collectContributors({
    from: "a",
    to: "b",
    run: fixtureRun(),
  });
  assert.deepEqual([...contributors.keys()].sort(), ["bob", "carol", "diegopetrucci"]);
  // A merged PR by a bot can still credit a human coauthor.
  assert.ok(contributors.get("bob").includes("PR #7"));
  assert.ok(!contributors.get("bob").includes("PR #6"));
  assert.deepEqual(unresolved, []);
});

test("main fails when co-author is not credited", async () => {
  const errors = [];
  const code = await main(["--from", "a", "--to", "b", "docs/github-release-v0.1.92.md"], {
    run: fixtureRun(),
    log: { log() {}, error: (m) => errors.push(m) },
  });
  assert.equal(code, 1);
  assert.ok(errors.some((e) => e.includes("@bob")));
});

test("coauthors reuse unambiguous private author emails across the whole range", async () => {
  const log = [
    "abc1234\x1fowner@example.invalid\x1ffix\nCo-authored-by: A <A@private.invalid>\n\x1e",
    "bcd2345\x1fa@private.invalid\x1fchange\x1e",
    "cde3456\x1fA@private.invalid\x1fchange\x1e",
  ].join("");
  const collect = (login) =>
    collectContributors({
      from: "a",
      to: "b",
      run: async (file, args) => {
        if (file === "git") return { code: 0, stdout: log, stderr: "" };
        assert.equal(args[1], "graphql", "private author emails should not be searched");
        const result = JSON.parse(metadata(args).stdout);
        result.data.repository.c1.author.user.login = login;
        result.data.repository.c2.author.user.login = "Alice";
        return { code: 0, stdout: JSON.stringify(result) };
      },
    });
  for (const login of ["Alice", null]) {
    const known = await collect(login);
    assert.deepEqual(known.unresolved, []);
    assert.ok(known.contributors.get("Alice").includes("co-author of abc1234"));
    assert.ok(known.contributors.get("Alice").includes("commit bcd2345"));
  }

  const ambiguous = await collect("Bob");
  assert.deepEqual(ambiguous.unresolved, ["A@private.invalid"]);
  for (const login of ["Alice", "Bob"]) {
    assert.ok(!ambiguous.contributors.get(login).includes("co-author of abc1234"));
  }
});

test("owner emails are derived from range commits, not hardcoded", async () => {
  const log =
    "abc123\x1fowner@private.example\x1fchange\n\nCo-authored-by: Me <OWNER@private.example>\nCo-authored-by: TLH <hi@thelastharness.com>\n\x1e";
  const run = async (file, args) => {
    if (file === "git") return { code: 0, stdout: log, stderr: "" };
    const url = args[1];
    if (url.startsWith("search/users")) return { code: 0, stdout: '{"items":[]}', stderr: "" };
    return metadata(args);
  };
  const { contributors, unresolved } = await collectContributors({
    from: "a",
    to: "b",
    run,
  });
  assert.deepEqual([...contributors.keys()], ["diegopetrucci"]);
  assert.deepEqual(unresolved, []);
});

test("Cursor Agent co-author is non-human and needs no Contributors entry", async (t) => {
  const log =
    "abc123\x1fowner@private.example\x1fchange\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>\n\x1e";
  const run = async (file, args) => {
    if (file === "git") return { code: 0, stdout: log, stderr: "" };
    return metadata(args);
  };
  const dir = await mkdtemp(path.join(tmpdir(), "contributors-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "body.md");
  await writeFile(file, doc(""));
  const errors = [];
  const code = await main(["--from", "a", "--to", "b", file], {
    run,
    log: { log() {}, error: (m) => errors.push(m) },
  });
  assert.deepEqual(errors, []);
  assert.equal(code, 0);
});

test("tool footers make no search calls and external emails are searched once", async () => {
  let log = "";
  for (let i = 0; i < 31; i++) {
    log += `sha${i}\x1fcursoragent@cursor.com\x1fchange\n\nCo-authored-by: TLH <hi@thelastharness.com>\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>\n\x1e`;
  }
  let searches = 0;
  let batches = 0;
  const makeRun = (extra) => async (file, args) => {
    if (file === "git") return { code: 0, stdout: log + extra, stderr: "" };
    const url = args[1] ?? args[0];
    if (url.startsWith("search/users")) {
      searches++;
      return { code: 0, stdout: '{"items":[{"login":"dave"}]}', stderr: "" };
    }
    batches++;
    return metadata(args);
  };
  let result = await collectContributors({
    from: "a",
    to: "b",
    run: makeRun(""),
  });
  assert.equal(batches, 2);
  assert.equal(searches, 0);
  assert.equal(result.contributors.get("diegopetrucci").length, 31);
  assert.deepEqual([...result.contributors.keys()], ["diegopetrucci"]);
  assert.deepEqual(result.unresolved, []);
  const ext =
    "x1\x1fo@x.com\x1fc\n\nCo-authored-by: D <Dave@ext.com>\n\x1ex2\x1fo@x.com\x1fc\n\nCo-authored-by: D <dave@ext.com>\n\x1e";
  result = await collectContributors({ from: "a", to: "b", run: makeRun(ext) });
  assert.equal(searches, 1);
  assert.ok(result.contributors.has("dave"));
});

test("script source contains no private owner identifiers", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(
    new URL("../scripts/check-release-contributors.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /@icloud\.com/);
  assert.doesNotMatch(source, /baulei/);
});

test("a fully HTML-commented Contributors section does not count; visible one does", () => {
  const map = new Map([["alice", ["PR #1"]]]);
  const hidden = doc(`<!--\n${SECTION}-->\n`);
  assert.match(checkContributors(map, hidden)[0], /Missing/);
  const hiddenInline = doc(
    `<!-- ## Contributors -->\n- [@alice](https://github.com/alice) ([#1](https://github.com/diegopetrucci/pi-extensions/pull/1))\n\n`,
  );
  assert.match(checkContributors(map, hiddenInline)[0], /Missing/);
  assert.deepEqual(checkContributors(map, doc(SECTION)), []);
});

test("fenced examples cannot supply contributor headings, bullets or section boundaries", () => {
  const map = new Map([["alice", ["PR #1"]]]);
  for (const fence of ["```", "~~~~"]) {
    assert.deepEqual(checkContributors(map, doc(`<!--\n${fence}md\n-->\n${SECTION}`)), []);
    const example = `  ${fence}md\n${SECTION}## Packages\n<!--\n  ${fence}${fence[0]}\n`;
    assert.match(checkContributors(map, doc(example))[0], /Missing/);
    assert.deepEqual(checkContributors(new Map(), doc(example)), []);
    assert.match(checkContributors(map, doc(`## Contributors\n\n${example}`))[0], /@alice/);
    const visible = SECTION.replace("## Contributors\n", `## Contributors\n${example}`);
    assert.deepEqual(checkContributors(map, doc(visible)), []);
    assert.match(checkContributors(map, doc(`${fence}md\n${SECTION}`))[0], /Missing/);
  }
});

test("literal comment markers in code do not hide a visible Contributors section", () => {
  const map = new Map([["alice", ["PR #1"]]]);
  const inline = `Fixed handling of \`<!--\`.\n\n${SECTION}## Packages\n`;
  assert.deepEqual(checkContributors(map, inline), []);
  const fenced = `~~~md\n<!--\n\`\`\`\n<!--\n~~~\n\n${SECTION}## Packages\n`;
  assert.deepEqual(checkContributors(map, fenced), []);
  const hidden = `Fixed \`<!--\`.\n\n<!--\n${SECTION}-->\n`;
  assert.match(checkContributors(map, hidden)[0], /Missing/);
});

test("an incomplete query cannot silently drop a commit or PR", async () => {
  for (const mutate of [
    (result) => {
      result.errors = [{ message: "partial" }];
    },
    (result) => {
      delete result.data.repository.c0;
    },
    (result) => {
      result.data.repository.c0.oid = "wrong";
    },
    (result) => {
      delete result.data.repository.c0.associatedPullRequests.pageInfo;
    },
    (result) => {
      result.data.repository.c0.associatedPullRequests.nodes.push(null);
    },
  ]) {
    const run = async (file, args) => {
      if (file === "git") return fixtureRun()(file, args);
      const result = JSON.parse(metadata(args).stdout);
      mutate(result);
      return { code: 0, stdout: JSON.stringify(result) };
    };
    await assert.rejects(collectContributors({ from: "a", to: "b", run }), /incomplete/i);
  }
});

test("large PR associations retrieve all REST pages and a missing author uses email lookup", async () => {
  const run = async (file, args) => {
    if (file === "git") return fixtureRun()(file, args);
    if (args[1] === "graphql") {
      const result = JSON.parse(metadata(args, [], true).stdout);
      result.data.repository.c0.author = null;
      return { code: 0, stdout: JSON.stringify(result) };
    }
    if (args[1].startsWith("search/users"))
      return { code: 0, stdout: '{"items":[{"login":"alice"}]}' };
    assert.deepEqual(args.slice(2), ["--paginate", "--slurp"]);
    return {
      code: 0,
      stdout: JSON.stringify([
        [{ number: 1, merged_at: null, user: { login: "unmerged" } }],
        [{ number: 2, merged_at: "date", user: { login: "pat" } }],
      ]),
    };
  };
  const result = await collectContributors({ from: "a", to: "b", run });
  assert.deepEqual([...result.contributors.keys()], ["alice", "pat", "bob"]);
  assert.deepEqual(result.contributors.get("pat"), ["PR #2"]);
  for (const login of ["alice", "bob"]) {
    assert.ok(result.contributors.get(login).includes("PR #2"));
    assert.ok(!result.contributors.get(login).includes("PR #1"));
  }
});
