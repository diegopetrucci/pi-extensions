import assert from "node:assert/strict";
import test from "node:test";

import { inspectSharedHelper } from "./support/shared-helper-imports.mjs";

function inspect(text) {
  return inspectSharedHelper(text, "isInside", "./is-inside.ts");
}

test("shared helper imports allow formatting changes and ignore comments and strings", () => {
  const result = inspect(`
    import {
      type Options,
      isInside,
    } from './is-inside.ts';
    // function isInside() {}
    const example = "const isInside = () => true";
  `);
  assert.deepEqual(result, { imported: true, redefined: false });
});

test("shared helpers require the expected value and local name from the sibling module", () => {
  for (const text of [
    '// import { isInside } from "./is-inside.ts";',
    'import type { isInside } from "./is-inside.ts";',
    'import { type isInside } from "./is-inside.ts";',
    'import { other as isInside } from "./is-inside.ts";',
    'import { isInside as other } from "./is-inside.ts";',
    'import { isInside } from "./other.ts";',
  ]) {
    assert.equal(inspect(text).imported, false, text);
  }
});

test("local functions and arrows cannot replace or shadow shared helpers", () => {
  const replacement = inspect(`
    // import { isInside } from "./is-inside.ts";
    const isInside = () => true;
  `);
  assert.deepEqual(replacement, { imported: false, redefined: true });
  const shadow = inspect(`
    import { isInside } from "./is-inside.ts";
    function run() { function isInside() { return true; } }
  `);
  assert.deepEqual(shadow, { imported: true, redefined: true });
});
