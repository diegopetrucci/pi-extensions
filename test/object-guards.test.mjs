import assert from "node:assert/strict";
import test from "node:test";
import { isObjectLike, isNonArrayRecord } from "../extensions/context-cap/object-guards.ts";

test("session object checks accept arrays while configuration records reject them", () => {
  for (const value of [null, undefined, 1, true, "text", () => {}]) {
    assert.equal(isObjectLike(value), false);
    assert.equal(isNonArrayRecord(value), false);
  }
  for (const value of [{}, Object.create(null)]) {
    assert.ok(isObjectLike(value));
    assert.ok(isNonArrayRecord(value));
  }
  assert.ok(isObjectLike([]));
  assert.equal(isNonArrayRecord([]), false);
});
