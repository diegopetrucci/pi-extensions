import assert from "node:assert/strict";
import test from "node:test";

import { setEnv } from "./support/environment.mjs";

test("setEnv restores each key's initial state after repeated changes", async (t) => {
  const present = "PI_TEST_ENV_PRESENT";
  const absent = "PI_TEST_ENV_ABSENT";
  setEnv(t, present, "original");
  setEnv(t, absent, undefined);

  await t.test("override and unset values", (child) => {
    setEnv(child, present, "first");
    setEnv(child, present, undefined);
    setEnv(child, absent, "added");
    setEnv(child, absent, "changed");
    assert.equal(process.env[present], undefined);
    assert.equal(process.env[absent], "changed");
  });

  assert.equal(process.env[present], "original");
  assert.equal(process.env[absent], undefined);
});
