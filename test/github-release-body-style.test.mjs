import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { stripHtmlComments } from "../scripts/check-release-contributors.mjs";

const root = new URL("../", import.meta.url);
const REQUIRED_SECTIONS = ["## Highlights", "## Packages", "## Install"];

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? match.slice(1).map(Number) : undefined;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Returns a list of style problems for a public GitHub release body. */
export function checkReleaseBodyStyle(rawBody) {
  // Ignore markers inside comments before excluding fenced examples from headings.
  const body = stripHtmlComments(rawBody);
  const problems = [];
  const headings = stripHtmlComments(body, { omitFences: true })
    .split("\n")
    .filter((line) => /^#{1,6}\s/.test(line))
    .map((line) => line.trimEnd());
  if (headings.some((h) => /^#\s/.test(h))) problems.push("contains an H1 heading");
  if (headings.some((h) => /^#{1,6}\s+Included docs\s*$/i.test(h))) {
    problems.push("contains an 'Included docs' heading");
  }
  // A leading code sample still fails the summary prose requirement.
  const first = body.split("\n").find((line) => line.trim() !== "");
  if (first === undefined || /^(#|[-*+>]|\d+\.|```|~~~|\|)/.test(first.trim())) {
    problems.push("first non-empty line is not summary prose");
  }
  let from = 0;
  for (const section of REQUIRED_SECTIONS) {
    const index = headings.indexOf(section, from);
    if (index === -1) {
      problems.push(`missing or out-of-order section ${section}`);
    } else {
      from = index + 1;
    }
  }
  return problems;
}

const goodBody =
  "Summary.\n\n## Highlights\n\n- a\n\n## Packages\n\n- b\n\n## Install\n\n```sh\n# comment\n```\n";

test("checker accepts a well-formed release body", () => {
  assert.deepEqual(checkReleaseBodyStyle(goodBody), []);
  assert.deepEqual(checkReleaseBodyStyle(`<!--\n~~~\n-->\n${goodBody}`), []);
});

test("only matching fences of sufficient length expose subsequent headings", () => {
  for (const [open, literal, close] of [
    ["~~~md", "```", "~~~"],
    ["````md", "```", "`````"],
    ["~~~", "~~~more", "   ~~~"],
  ]) {
    const example = [open, literal, "# Sample", "## Included docs", "## Packages", close].join(
      "\n",
    );
    assert.deepEqual(checkReleaseBodyStyle(`${goodBody}\n${example}\n`), []);
    const missing = goodBody.replace("## Packages", example);
    assert.deepEqual(checkReleaseBodyStyle(missing), [
      "missing or out-of-order section ## Packages",
    ]);
    assert.deepEqual(checkReleaseBodyStyle(`${example}\n${goodBody}`), [
      "first non-empty line is not summary prose",
    ]);
  }
});

test("checker rejects bad release bodies", () => {
  const bad = (body, text) =>
    assert.ok(
      checkReleaseBodyStyle(body).some((p) => p.includes(text)),
      `${text}: ${checkReleaseBodyStyle(body)}`,
    );
  bad(`# GitHub release body — v1\n\n${goodBody}`, "H1");
  bad(`Summary.\n\n# v1.0.0\n\n${goodBody.slice(10)}`, "H1");
  bad(`${goodBody}\n## Included docs\n\n- x\n`, "Included docs");
  bad(goodBody.replace("Summary.", "## Highlights"), "summary prose");
  bad(goodBody.replace("Summary.", "<!-- Write summary. -->"), "summary prose");
  bad(goodBody.replace("Summary.", "<!-- Write summary. -->\n\n## Highlights"), "summary prose");
  bad(goodBody.replace("Summary.", "<!-<!-- x -->- y -->"), "summary prose");
  bad(goodBody.replace("Summary.", "<!-- summary"), "summary prose");
  bad(goodBody.replace("## Packages", "## Pkgs"), "## Packages");
  bad("Summary.\n\n## Install\n\nx\n\n## Highlights\n\n## Packages\n", "out-of-order");
});

test("stripHtmlComments never leaves a comment opener", () => {
  for (const input of [
    "<!-<!-- x -->- y -->",
    "a <!-- b",
    "<!<!-- -->-- x -->",
    "<!--<!--",
    "`<!--` x",
    "~~~\n```\n<!--\n~~~",
    "```\n<!-- x",
    "`` ` <!-- ``",
  ]) {
    assert.ok(!stripHtmlComments(input).includes("<!--"), input);
  }
});

test("current and newer release docs follow the public body style", () => {
  const version = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).version;
  const current = parseVersion(version);
  assert.ok(current, "root package.json version must be plain semver");
  const checked = [];
  for (const name of readdirSync(new URL("docs/", root))) {
    const match = /^github-release-v(\d+\.\d+\.\d+)\.md$/.exec(name);
    if (!match || compareVersions(parseVersion(match[1]), current) < 0) continue;
    checked.push(name);
    const problems = checkReleaseBodyStyle(readFileSync(new URL(`docs/${name}`, root), "utf8"));
    assert.deepEqual(problems, [], `${name}: ${problems.join("; ")}`);
  }
  const expected = "github-release-v" + version + ".md";
  assert.ok(checked.includes(expected), "missing current release body " + expected);
});
