import { runInNewContext } from "node:vm";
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

test("the Pi edit example passes the source only to a model that accepts images", async () => {
  const skill = readFileSync(path.join(illustrationExamplesDir, "../../SKILL.md"), "utf8");
  const script = skill.match(/```js\n([\s\S]*?)\n```/)[1];
  const images = [];
  const edit = runInNewContext(`(async (tools, models, sourcePath, prompt) => { ${script} })`, {
    image: (block) => images.push(block),
  });
  const source = { type: "image", data: "AA==", mimeType: "image/webp" };
  const editor = { input: ["text", "image"] };
  const textOnly = { input: ["text"] };
  const requests = [];
  const models = {
    getAvailableOfType: async () => [textOnly, editor],
    generateImages: async (model, context) => {
      requests.push({ model, input: structuredClone(context.input) });
      return { stopReason: "stop", output: [source] };
    },
  };
  const read = async ({ path }) => {
    assert.equal(path, "source.webp");
    return { ...source, note: "source image" };
  };
  const prompt = "Remove only the title";
  await edit({ read }, models, "source.webp", prompt);
  assert.deepEqual(images, [source]);
  assert.deepEqual(requests, [{ model: editor, input: [{ type: "text", text: prompt }, source] }]);
  await edit({ read: async () => "not an image" }, models, "source.webp", prompt);
  await edit(
    { read },
    { ...models, getAvailableOfType: async () => [textOnly] },
    "source.webp",
    prompt,
  );
  assert.equal(requests.length, 1);
});
