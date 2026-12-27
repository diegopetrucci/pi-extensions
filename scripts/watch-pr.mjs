#!/usr/bin/env node
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { REPOSITORY as repo } from "./release-targets.mjs";
const exec = promisify(execFile);

async function gh(...args) {
  const { stdout } = await exec("gh", args, { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(stdout);
}

async function feedback(number, read) {
  const paths = [
    `issues/${number}/comments`,
    `pulls/${number}/reviews`,
    `pulls/${number}/comments`,
  ];
  const pages = await Promise.all(
    paths.map((path) => read("api", `repos/${repo}/${path}?per_page=100`, "--paginate", "--slurp")),
  );
  return pages.flat(2).map(({ html_url, user, state, path, line }) => ({
    url: html_url,
    author: user?.login,
    state,
    path,
    line,
  }));
}

function checkState(check) {
  if (check.status && check.status !== "COMPLETED") return "pending";
  const result = check.conclusion || check.state;
  if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result)) return "pass";
  if (["PENDING", "EXPECTED"].includes(result)) return "pending";
  return "fail";
}

// Run at review time. Follow one revision only, including legacy commit statuses.
export async function watchPR(number, { read = gh, wait = sleep, attempts = 120 } = {}) {
  if (!/^[1-9]\d*$/.test(number)) throw new Error("Expected a PR number");
  const view = (...fields) =>
    read("pr", "view", number, "--repo", repo, "--json", fields.join(","));
  let head;
  for (let i = 0; i < attempts; i++) {
    const pr = await view("headRefOid", "statusCheckRollup", "mergeable");
    head ??= pr.headRefOid;
    if (!head || pr.headRefOid !== head) throw new Error("PR head changed during watch");
    const checks = pr.statusCheckRollup.map((check) => ({
      name: check.name ?? check.context,
      status: checkState(check),
      result: check.conclusion || check.state || check.status,
      url: check.detailsUrl ?? check.targetUrl,
    }));
    const failed =
      checks.some((check) => check.status === "fail") || pr.mergeable === "CONFLICTING";
    // A bot can report before Actions has registered the validation jobs.
    const pending =
      !pr.statusCheckRollup.some((check) => check.workflowName === "CI") ||
      checks.some((check) => check.status === "pending");
    if (failed || !pending || i + 1 === attempts) {
      const comments = await feedback(number, read);
      if ((await view("headRefOid")).headRefOid !== head)
        throw new Error("PR head changed during feedback collection");
      return {
        head,
        mergeable: pr.mergeable,
        checks,
        comments,
        exitCode: failed ? 1 : pending ? 8 : 0,
      };
    }
    await wait(10_000);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const number = process.argv[2];
  if (number === "--help") {
    console.log(
      "Usage: npm run pr:watch -- <number>\nStart after the four-minute review window. Reports checks and comment links for one revision. Exit 0 for passing checks, 1 for failure, 8 for still pending. Inspect feedback before merging.",
    );
  } else {
    try {
      const result = await watchPR(number);
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.exitCode;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
