import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync } from "./support/fixture-process.mjs";

const script = fileURLToPath(new URL("../scripts/check-pending-release.mjs", import.meta.url));

test("release window follows the PR base and the contents npm would ship", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "pending-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
  const git = (...args) => run("git", ...args);
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  const check = () => run(process.execPath, script, git("rev-parse", "HEAD"));
  const commit = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "fixture",
    );
  };
  git("init", "-q");
  mkdirSync(join(cwd, "docs"));
  mkdirSync(join(cwd, "extensions/example"), { recursive: true });
  write(
    "package.json",
    JSON.stringify({
      name: "umbrella",
      version: "1.0.0",
      workspaces: ["extensions/*"],
      files: ["index.js"],
    }),
  );
  write("index.js", "export default 1;");
  const manifest = { name: "example", version: "1.0.0", files: ["index.js"] };
  write("extensions/example/package.json", JSON.stringify(manifest));
  write("extensions/example/index.js", "export default 1;");
  write(
    "docs/github-release-v1.0.0.md",
    '<!-- prepare-release:packages [["example","1.0.0"],["umbrella","1.0.0"]] -->',
  );
  const checklist = "docs/publish-checklist-v1.0.0.md";
  write(checklist, "- [x] `example@1.0.0`\n- [ ] `umbrella@1.0.0`");
  commit();
  git("tag", "v1.0.0");
  write("docs/other.md", "unshipped");
  commit();
  git("tag", "v1.2.3backup");
  assert.doesNotMatch(check(), /::warning/);

  write(checklist, "- [x] `example@1.0.0`\n- [x] `umbrella@1.0.0`");
  write(
    "extensions/example/package.json",
    JSON.stringify({ ...manifest, engines: { node: ">=24" } }),
  );
  write("README.md", "shipped automatically by npm");
  assert.match(check(), /::warning.*v1\.0\.0.*example@1\.0\.0.*umbrella@1\.0\.0/);

  write("extensions/example/package.json", JSON.stringify(manifest));
  rmSync(join(cwd, "README.md"));
  commit();
  write("extensions/example/index.js", "export default 2;");
  assert.doesNotMatch(check(), /::warning/);
});
