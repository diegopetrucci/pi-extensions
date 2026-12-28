import assert from "node:assert/strict";
import test from "node:test";
import { isExactNotFound, releaseOrder, isReleaseVersion } from "../scripts/release-workspace.mjs";

test("a workspace cannot precede a selected root it depends on", () => {
  const root = { name: "root", manifest: {}, umbrella: true };
  const addon = { name: "addon", manifest: { dependencies: { root: "^1.0.0" } } };
  assert.throws(() => releaseOrder([addon, root]), /addon depends on .*root.*last/);
  assert.deepEqual(releaseOrder([addon]), [addon]);
  const other = { name: "other", manifest: {} };
  assert.deepEqual(releaseOrder([root, other]), [other, root]);
});

test("registry errors distinguish version digits from HTTP statuses", () => {
  const target =
    "npm error code ETARGET\nnpm error notarget No matching version found for foo@1.2.500.";
  assert.equal(isExactNotFound({ code: 1, stderr: target }), true);
  assert.equal(
    isExactNotFound({ code: 1, stderr: "npm error code E404\nnpm error 404 foo@401.429.503" }),
    true,
  );
  for (const status of [
    "500 Internal Server Error",
    "npm error 401 Unauthorized",
    "npm ERR! 403 Forbidden",
    "npm http fetch GET 502 https://registry.example/foo",
    "HTTP/1.1 503 Service Unavailable",
    "request failed with status code 429",
    '{"statusCode": 500}',
  ]) {
    assert.equal(isExactNotFound({ code: 1, stderr: target, stdout: status }), false, status);
  }
});

test("isExactNotFound accepts exact 404 and ETARGET on stdout or stderr and rejects mixed failures", () => {
  const notFound = "npm error code E404\nnpm error 404 Not Found";
  const target =
    "npm error code ETARGET\nnpm error notarget No matching version found for example@1.0.0.";

  assert.equal(isExactNotFound({ code: 1, stdout: "", stderr: notFound }), true);
  assert.equal(isExactNotFound({ code: 1, stdout: notFound, stderr: "" }), true);
  assert.equal(isExactNotFound({ code: 1, stdout: "", stderr: target }), true);
  assert.equal(isExactNotFound({ code: 1, stdout: target, stderr: "" }), true);
  assert.equal(isExactNotFound({ code: 0, stdout: "", stderr: notFound }), false);
  assert.equal(
    isExactNotFound({ code: 1, stdout: "npm error code E500", stderr: notFound }),
    false,
  );
  assert.equal(
    isExactNotFound({ code: 1, stdout: notFound, stderr: "npm error code E500" }),
    false,
  );
  assert.equal(
    isExactNotFound({
      code: 1,
      stdout: "",
      stderr: "npm error code ETARGET\nnpm error something else",
    }),
    false,
  );
});

test("exact tags and prereleases are distinct from stable package targets", () => {
  for (const value of ["0.0.1", "1.2.3", "1.2.3-rc.2"]) {
    assert.ok(isReleaseVersion(value));
    assert.ok(isReleaseVersion("v" + value, { tag: true }));
    assert.equal(isReleaseVersion(value, { stable: true }), !value.includes("-"));
    assert.equal(isReleaseVersion(value, { tag: true }), false);
  }
  for (const value of ["1.0", "1.2.3-", "v1.0.0", "1.2.3+meta", undefined, ["1.2.3"]])
    assert.equal(isReleaseVersion(value), false);
});

test("previous release lookup skips invalid numeric and prerelease components", async () => {
  const { describeReleaseTag } = await import("../scripts/release-workspace.mjs");
  for (const bad of ["v01.2.3", "v1.2.3-01", "v1.2.3-a..b", "v1.2.3-..", "v1.2.3-rc_1"]) {
    assert.equal(
      await describeReleaseTag(async (args) => (args.includes(bad) ? "v1.2.2" : bad)),
      "v1.2.2",
    );
  }
});
