import assert from "node:assert/strict";
import { globSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, SYNC_PAIRS } from "../../scripts/sync-shared.mjs";

export function sharedConsumers(source) {
  const destinations = SYNC_PAIRS.filter((pair) => pair.source === source).map(
    (pair) => pair.destination,
  );
  assert.ok(destinations.length, `No consumers registered for ${source}`);
  const copies = globSync(`extensions/*/${path.basename(source)}`, { cwd: REPO_ROOT });
  assert.deepEqual(
    copies.map((file) => file.split(path.sep).join("/")).sort(),
    destinations.sort(),
    `Register all copies of ${source} in scripts/sync-shared.mjs`,
  );
  return destinations.map((destination) => ({
    name: path.basename(path.dirname(destination)),
    destination,
  }));
}
