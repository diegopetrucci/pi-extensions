#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { REPOSITORY as REPO } from "./release-targets.mjs";
export { REPO };
export const OWNER_LOGINS = ["diegopetrucci"];
// TLH tool attribution footer address; a non-human co-author with no GitHub login.
export const TLH_TOOL_EMAIL = "hi@thelastharness.com";
export const CURSOR_AGENT_EMAIL = "cursoragent@cursor.com";
const IGNORED_EMAILS = new Set([TLH_TOOL_EMAIL, CURSOR_AGENT_EMAIL]);
const BOT_NAMES = new Set([
  "dependabot",
  "github-actions",
  "copilot",
  "renovate",
  "web-flow",
  "cursoragent",
]);

async function defaultRun(file, args) {
  try {
    const { stdout } = await execFileAsync(file, args, {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    return {
      code: error.code ?? 1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? String(error),
    };
  }
}

export function isExcludedLogin(login) {
  const lower = login.toLowerCase();
  return lower.endsWith("[bot]") || BOT_NAMES.has(lower) || OWNER_LOGINS.includes(lower);
}

/** Parses `git log --format=%H%x1f%ae%x1f%B%x1e` output. */
export function parseCommits(output) {
  return output
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, email, ...rest] = record.split("\x1f");
      const body = rest.join("\x1f");
      const coAuthors = [...body.matchAll(/^Co-authored-by:\s*.*?<([^>]+)>\s*$/gim)].map(
        (match) => match[1],
      );
      return { sha, email, coAuthors };
    });
}

export function loginFromNoreplyEmail(email) {
  const match = /^(?:\d+\+)?([^@+]+)@users\.noreply\.github\.com$/i.exec(email);
  return match ? match[1] : undefined;
}

const escapeOpener = (text) => text.replaceAll("<!--", "&lt;!--");

/** Escapes "<!--" inside fenced code blocks and inline code spans so literal markers survive. */
function neutralizeCodeOpeners(text, omitFences) {
  const out = [];
  let prose = [];
  let fence;
  const flushProse = () => {
    const chunk = prose
      .join("\n")
      .replace(/(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g, (m, _t, inner) => escapeOpener(m));
    if (prose.length) out.push(chunk);
    prose = [];
  };
  for (const line of text.split("\n")) {
    if (fence) {
      if (!omitFences) out.push(escapeOpener(line));
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = undefined;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      flushProse();
      fence = { char: open[1][0], length: open[1].length };
      if (!omitFences) out.push(escapeOpener(line));
    } else prose.push(line);
  }
  flushProse();
  return out.join("\n");
}

/** Strips HTML comments (keeping literal markers in code); the result never contains "<!--". */
export function stripHtmlComments(text, { omitFences = false } = {}) {
  let previous;
  let result = neutralizeCodeOpeners(text, omitFences);
  do {
    previous = result;
    result = result.replace(/<!--[\s\S]*?-->/g, "");
  } while (result !== previous);
  const open = result.indexOf("<!--");
  return open === -1 ? result : result.slice(0, open);
}

/** Returns the lines of the visible "## Contributors" section, or undefined if absent. */
export function extractContributorsSection(markdown) {
  // A fence opener inside a comment cannot hide the visible section after it.
  const body = stripHtmlComments(markdown);
  const lines = stripHtmlComments(body, { omitFences: true }).replaceAll("\r\n", "\n").split("\n");
  const start = lines.findIndex((line) => /^## Contributors\s*$/.test(line));
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

const CONTRIBUTION_LINK = new RegExp(
  `(?:^|[\\s(<])https://github\\.com/${REPO}/(?:pull/(\\d+)|commit/([0-9a-f]{7,40}))(?=[\\s)>/#?]|[.,!]?$)`,
  "gi",
);

function linksContribution(line, evidence) {
  for (const [, number, sha] of line.matchAll(CONTRIBUTION_LINK)) {
    if (number && evidence.includes(`PR #${number}`)) return true;
    if (
      sha &&
      evidence.some((entry) => {
        const commit = /^(?:commit|co-author of) ([0-9a-f]+)$/i.exec(entry);
        return commit && commit[1].toLowerCase().startsWith(sha.toLowerCase());
      })
    )
      return true;
  }
  return false;
}

/**
 * @param contributors Map<login, string[]> of external-candidate logins to evidence (ignored if excluded)
 * @param markdown release body
 * @returns array of error strings (empty when OK)
 */
export function checkContributors(contributors, markdown) {
  const external = [...contributors.keys()].filter((login) => !isExcludedLogin(login)).sort();
  const section = extractContributorsSection(markdown);
  const errors = [];
  if (external.length === 0) {
    if (section !== undefined)
      errors.push("## Contributors section exists but there are no external contributors");
    return errors;
  }
  if (section === undefined) {
    return [`Missing ## Contributors section for: ${external.map((l) => `@${l}`).join(", ")}`];
  }
  const bullets = section.filter((line) => /^\s*[-*]\s/.test(line));
  for (const login of external) {
    const profile = `](https://github.com/${login})`;
    const credits = bullets.filter((line) => line.toLowerCase().includes(profile.toLowerCase()));
    if (!credits.length) {
      errors.push(`@${login} is not linked as https://github.com/${login} in ## Contributors`);
    } else if (!credits.some((line) => linksContribution(line, contributors.get(login)))) {
      errors.push(
        `@${login} has no pull request or commit link matching their work in ## Contributors`,
      );
    }
  }
  return errors;
}

async function ghJson(run, args) {
  const result = await run("gh", ["api", ...args]);
  if (result.code !== 0) throw new Error(`gh api ${args[0]} failed: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout);
}

// Keep each query small even for a long release range. Aliases preserve git log order.
async function* commitMetadata(run, commits) {
  const [owner, name] = REPO.split("/");
  const batchSize = 20;
  for (let offset = 0; offset < commits.length; offset += batchSize) {
    const batch = commits.slice(offset, offset + batchSize);
    const fields = batch.map(
      ({ sha }, i) => `
      c${i}: object(oid: ${JSON.stringify(sha)}) {
        ... on Commit {
          oid
          author { user { login } }
          associatedPullRequests(first: 20) {
            pageInfo { hasNextPage }
            nodes { number mergedAt author { __typename login } }
          }
        }
      }`,
    );
    const query = `query { repository(owner: "${owner}", name: "${name}") { ${fields.join("\n")} } }`;
    const result = await ghJson(run, ["graphql", "-f", `query=${query}`]);
    if (result.errors?.length) throw new Error("GitHub returned incomplete commit metadata");
    for (const [i, commit] of batch.entries()) {
      const node = result.data?.repository?.[`c${i}`];
      const prs = node?.associatedPullRequests;
      if (
        node?.oid !== commit.sha ||
        !Array.isArray(prs?.nodes) ||
        typeof prs.pageInfo?.hasNextPage !== "boolean" ||
        prs.nodes.some((pr) => !pr?.number || !("mergedAt" in pr))
      )
        throw new Error(`Incomplete GitHub metadata for ${commit.sha}`);
      // Unusually large associations need the complete list, not just the first page.
      const merged = prs.pageInfo.hasNextPage
        ? (
            await ghJson(run, [
              `repos/${REPO}/commits/${commit.sha}/pulls`,
              "--paginate",
              "--slurp",
            ])
          )
            .flat()
            .filter((pr) => pr.merged_at)
            .map((pr) => ({
              number: pr.number,
              login: pr.user?.type === "Bot" ? undefined : pr.user?.login,
            }))
        : prs.nodes
            .filter((pr) => pr.mergedAt)
            .map((pr) => ({
              number: pr.number,
              login: pr.author?.__typename === "Bot" ? undefined : pr.author?.login,
            }));
      yield { commit, authorLogin: node.author?.user?.login, merged };
    }
  }
}

function isIgnoredEmail(email) {
  return IGNORED_EMAILS.has(email.toLowerCase()) || /\[bot\]@|^noreply@github\.com$/i.test(email);
}

async function loginForEmail(run, email) {
  const noreply = loginFromNoreplyEmail(email);
  if (noreply) return noreply;
  const found = await ghJson(run, [`search/users?q=${encodeURIComponent(`${email} in:email`)}`]);
  return found.items?.length === 1 ? found.items[0].login : undefined;
}

/** Collects Map<login, evidence[]> plus emails that could not be mapped to a login. */
export async function collectContributors({ from, to, run = defaultRun }) {
  const log = await run("git", ["log", "--format=%H%x1f%ae%x1f%B%x1e", `${from}..${to}`]);
  if (log.code !== 0) throw new Error(`git log failed: ${log.stderr.trim()}`);
  const contributors = new Map();
  const logins = new Map();
  const unresolved = new Set();
  const add = (name, evidence, merged = []) => {
    const key = name.toLowerCase();
    const login = logins.get(key) ?? name;
    logins.set(key, login);
    const entries = contributors.get(login) ?? [];
    for (const item of [evidence, ...merged.map(({ number }) => `PR #${number}`)]) {
      if (!entries.includes(item)) entries.push(item);
    }
    contributors.set(login, entries);
  };
  const commits = parseCommits(log.stdout);
  const metadata = await Array.fromAsync(commitMetadata(run, commits));
  const lookups = new Map();
  // GitHub can identify private commit addresses that public email search cannot.
  // Seed the whole range first. Conflicting identities require manual verification.
  for (const { commit, authorLogin } of metadata) {
    if (!authorLogin || isIgnoredEmail(commit.email)) continue;
    const key = commit.email.toLowerCase();
    if (!lookups.has(key)) lookups.set(key, authorLogin);
    else if (lookups.get(key)?.toLowerCase() !== authorLogin.toLowerCase())
      lookups.set(key, undefined);
  }
  const cachedLogin = async (email) => {
    const key = email.toLowerCase();
    if (!lookups.has(key)) lookups.set(key, await loginForEmail(run, email));
    return lookups.get(key);
  };
  for (const { commit, authorLogin, merged } of metadata) {
    let author = authorLogin;
    if (!author && !isIgnoredEmail(commit.email)) author = await cachedLogin(commit.email);
    if (author) add(author, `commit ${commit.sha}`, merged);
    else if (!isIgnoredEmail(commit.email)) unresolved.add(commit.email);
    for (const { number, login } of merged) {
      if (login) add(login, `PR #${number}`);
    }
  }
  for (const { commit, merged } of metadata) {
    for (const email of commit.coAuthors) {
      if (isIgnoredEmail(email)) continue;
      const login = await cachedLogin(email);
      if (!login) unresolved.add(email);
      else if (!OWNER_LOGINS.includes(login.toLowerCase()))
        add(login, `co-author of ${commit.sha}`, merged);
    }
  }
  return { contributors, unresolved: [...unresolved].sort() };
}

export async function main(argv = process.argv.slice(2), { run = defaultRun, log = console } = {}) {
  const get = (flag) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const from = get("--from");
  const to = get("--to");
  if (!from || !to)
    throw new Error("Usage: check-release-contributors --from <prev-tag> --to <tag> [file]");
  const file =
    argv.find((arg, i) => !arg.startsWith("--") && !["--from", "--to"].includes(argv[i - 1])) ??
    `docs/github-release-${to}.md`;
  const markdown = await readFile(file, "utf8");
  const { contributors, unresolved } = await collectContributors({
    from,
    to,
    run,
  });
  const errors = checkContributors(contributors, markdown);
  for (const email of unresolved)
    errors.push(`Could not map ${email} to a GitHub login; verify manually`);
  if (errors.length > 0) {
    for (const error of errors) log.error(`✗ ${error}`);
    return 1;
  }
  log.log(`Contributor credits OK for ${from}..${to}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
}
