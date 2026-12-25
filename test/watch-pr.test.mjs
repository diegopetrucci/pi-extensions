import assert from "node:assert/strict";
import test from "node:test";
import { watchPR } from "../scripts/watch-pr.mjs";

const success = {
  name: "Validate",
  workflowName: "CI",
  status: "COMPLETED",
  conclusion: "SUCCESS",
};
const pr = { headRefOid: "abc", mergeable: "MERGEABLE", statusCheckRollup: [success] };

function fixture(views) {
  const calls = [];
  const waits = [];
  async function read(...args) {
    calls.push(args);
    if (args[0] === "pr") return views.shift();
    assert.deepEqual(args.slice(2), ["--paginate", "--slurp"]);
    return [[{ html_url: args[1], body: "untrusted text" }], [{ html_url: "next" }]];
  }
  return { read, calls, waits, wait: async (ms) => waits.push(ms) };
}

test("watch waits for CI and commit statuses then lists all feedback pages for one revision", async () => {
  const options = fixture([
    { ...pr, statusCheckRollup: [{ ...success, workflowName: "" }] },
    { ...pr, statusCheckRollup: [{ ...success, status: "QUEUED", conclusion: null }] },
    { ...pr, statusCheckRollup: [success, { context: "legacy", state: "PENDING" }] },
    pr,
    pr,
  ]);
  const result = await watchPR("274", options);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(options.waits, [10000, 10000, 10000]);
  assert.equal(result.comments.length, 6);
  assert.deepEqual(
    result.comments.map((c) => c.url.split("/pi-extensions/").at(-1)),
    [
      "issues/274/comments?per_page=100",
      "next",
      "pulls/274/reviews?per_page=100",
      "next",
      "pulls/274/comments?per_page=100",
      "next",
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /untrusted text/);
});

test("watch reports failures and conflicts immediately and bounds missing checks", async () => {
  for (const [view, code] of [
    [{ ...pr, statusCheckRollup: [] }, 8],
    [{ ...pr, mergeable: "CONFLICTING" }, 1],
    [{ ...pr, statusCheckRollup: [{ ...success, conclusion: "CANCELLED" }] }, 1],
    [{ ...pr, statusCheckRollup: [success, { context: "legacy", state: "ERROR" }] }, 1],
  ]) {
    const options = fixture([view, pr]);
    const result = await watchPR("274", { ...options, attempts: code === 8 ? 1 : 5 });
    assert.equal(result.exitCode, code);
    assert.deepEqual(options.waits, []);
    assert.equal(result.comments.length, 6);
  }
});

test("watch rejects a moving head, API failures and invalid numbers", async () => {
  const changed = { ...pr, headRefOid: "def" };
  await assert.rejects(watchPR("274", fixture([pr, changed])), /head changed/);
  await assert.rejects(
    watchPR("274", fixture([{ ...pr, statusCheckRollup: [] }, changed])),
    /head changed/,
  );
  await assert.rejects(
    watchPR("274", {
      read: async () => {
        throw Error("api unavailable");
      },
    }),
    /api unavailable/,
  );
  await assert.rejects(watchPR("--help", fixture([])), /PR number/);
});
