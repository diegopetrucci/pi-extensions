import assert from "node:assert/strict";
import test from "node:test";
import { parseEvidence, readEvidenceMarker } from "../scripts/release-evidence.mjs";

const payload = '[["example","1.2.3"]]';
const valid = `<!-- prepare-release:packages ${payload} -->`;
const conflicting = '<!-- prepare-release:packages [["other","2.0.0"]] -->';
const malformed = "<!-- prepare-release:packages";
const prose = "The prepare-release:packages field records package versions.";

test("readEvidenceMarker extracts a single payload even alongside ordinary prose", () => {
  assert.equal(readEvidenceMarker(`${prose}\n${valid}\n`), payload);
});

test("readEvidenceMarker returns undefined without a managed marker opening", () => {
  assert.equal(readEvidenceMarker("Release notes"), undefined);
  assert.equal(readEvidenceMarker(prose), undefined);
});

for (const [description, first, second] of [
  ["identical markers", valid, valid],
  ["conflicting markers", valid, conflicting],
  ["conflicting markers in reverse order", conflicting, valid],
  ["a valid marker followed by a malformed marker", valid, malformed],
  ["a malformed marker followed by a valid marker", malformed, valid],
]) {
  test(`readEvidenceMarker rejects ${description}`, () => {
    assert.throws(
      () => readEvidenceMarker(`${first}\n${second}`),
      /multiple prepare-release:packages markers/,
    );
  });
}

test("parseEvidence validates the payload and package entries from a single marker", () => {
  const parse = (raw) => parseEvidence(`<!-- prepare-release:packages ${raw} -->`, "release.md");
  assert.deepEqual(parse(payload), [{ name: "example", version: "1.2.3" }]);
  assert.throws(() => parse("[invalid]"), /malformed managed package evidence/);
  assert.throws(() => parse("[]"), /empty managed package evidence/);
  assert.throws(() => parse('[["example","invalid"]]'), /evidence entry 1 is invalid/);
  assert.throws(() => parse('[["example","1.2.3","extra"]]'), /evidence entry 1 is invalid/);
  assert.throws(() => parse('[["example","1.2.3"],["example","2.0.0"]]'), /repeats example/);
});
