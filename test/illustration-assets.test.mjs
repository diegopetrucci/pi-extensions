import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import { getImageDimensions } from "@earendil-works/pi-tui";
import { repoRoot } from "./workspace-package-helpers.mjs";

const illustrationExamplesDir = path.join(
  repoRoot,
  "extensions/illustrations-to-explain-things/skills/illustrations-to-explain-things/assets/examples",
);

const readTool = createReadToolDefinition(repoRoot);

async function readImageAttachment(relativePath) {
  const result = await readTool.execute(
    "test-read-webp",
    { path: relativePath },
    undefined,
    undefined,
    undefined,
  );

  assert.ok(Array.isArray(result.content), `${relativePath} should return tool content`);
  assert.equal(
    result.content.length,
    2,
    `${relativePath} should return a text note and an image attachment`,
  );
  assert.equal(result.content[0].type, "text");
  assert.match(result.content[0].text, /^Read image file .+ \[image\/webp\]$/);
  assert.equal(
    result.content[1].type,
    "image",
    `${relativePath} should return an image attachment`,
  );
  assert.equal(
    result.content[1].mimeType,
    "image/webp",
    `${relativePath} should stay a webp attachment`,
  );

  return Buffer.from(result.content[1].data, "base64");
}

test("illustration calibration assets stay runtime-readable and use compressed runtime-supported formats", async () => {
  const exampleFiles = readdirSync(illustrationExamplesDir).sort();

  assert.equal(
    exampleFiles.length,
    14,
    "expected the illustration skill to keep its 14 calibration examples",
  );
  assert.ok(
    exampleFiles.every((file) => file.endsWith(".webp")),
    "expected calibration assets to use .webp",
  );

  for (const file of exampleFiles) {
    const relativePath = path.relative(repoRoot, path.join(illustrationExamplesDir, file));
    const originalBuffer = readFileSync(path.join(illustrationExamplesDir, file));
    const attachmentBuffer = await readImageAttachment(relativePath);
    const originalDimensions = getImageDimensions(originalBuffer, "image/webp");
    const attachmentDimensions = getImageDimensions(attachmentBuffer, "image/webp");

    assert.deepEqual(
      originalDimensions,
      { widthPx: 1672, heightPx: 941 },
      `${file} should remain a 16:9 calibration image`,
    );
    assert.deepEqual(
      attachmentDimensions,
      originalDimensions,
      `${file} attachment should preserve expected dimensions through read tool handling`,
    );
  }
});
