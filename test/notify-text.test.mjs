import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createExtensionHarness,
  getHandler,
  loadFreshExtension,
} from "./extension-test-helpers.mjs";
import { setAgentDirEnv, setEnv } from "./support/environment.mjs";
import { plainExcerpt } from "../extensions/notify/notification-text.ts";

const require = createRequire(import.meta.url);

const user = (text) => ({ type: "message", message: { role: "user", content: text } });
const assistant = (content, stopReason = "stop") => ({
  type: "message",
  message: {
    role: "assistant",
    content: typeof content === "string" ? [{ type: "text", text: content }] : content,
    stopReason,
  },
});
const toolResult = (text) => ({
  type: "message",
  message: { role: "toolResult", content: [{ type: "text", text }] },
});

/** Settles one run and returns what would have reached the terminal and the desktop. */
async function settle(
  t,
  { config = {}, branch = [], name, aborted = false, cwd = "/work/pi-extensions" } = {},
) {
  const agentDir = mkdtempSync(path.join(os.tmpdir(), "notify-text-test-"));
  t.after(() => rmSync(agentDir, { recursive: true, force: true }));
  mkdirSync(path.join(agentDir, "extensions"));
  writeFileSync(
    path.join(agentDir, "extensions", "notify.json"),
    JSON.stringify({
      ...config,
      channels: { bell: false, ...config.channels },
      terminal: { backend: "osc777", tmuxPassthrough: "never", ...config.terminal },
      desktop: { backend: "linux", ...config.desktop },
    }),
  );
  setAgentDirEnv(t, agentDir);

  const childProcess = require("node:child_process");
  const originalExecFile = childProcess.execFile;
  const originalWrite = process.stdout.write;
  const commands = [];
  const writes = [];
  childProcess.execFile = (command, args, _options, callback) => {
    commands.push([command, ...args]);
    callback(null, "", "");
  };
  syncBuiltinESMExports();
  process.stdout.write = function (chunk) {
    if (typeof chunk !== "string") return originalWrite.apply(this, arguments);
    writes.push(chunk);
    return true;
  };
  try {
    const harness = createExtensionHarness();
    (await loadFreshExtension("extensions/notify/index.ts"))(harness.pi);
    await getHandler(harness, "agent_settled")(
      { type: "agent_settled", aborted },
      {
        cwd,
        hasUI: true,
        isProjectTrusted: () => false,
        sessionManager: { getBranch: () => branch, getSessionName: () => name },
      },
    );
  } finally {
    process.stdout.write = originalWrite;
    childProcess.execFile = originalExecFile;
    syncBuiltinESMExports();
  }
  return { terminal: writes, command: commands[0] };
}

const osc777 = (title, body) => [`\x1b]777;notify;${title};${body}\x07`];

test("notify shows the session's name and the start of the last answer", async (t) => {
  const { terminal, command } = await settle(t, {
    name: "Genealogy",
    branch: [
      user("remove the numbers"),
      assistant([
        { type: "thinking", thinking: "secret thought" },
        {
          type: "text",
          text: "## Done\n\nThe **A-numbers** are gone from [the tree](https://x.test).",
        },
        { type: "toolCall", id: "1", name: "bash", arguments: { command: "secret command" } },
      ]),
      toolResult("secret output"),
    ],
  });
  assert.deepEqual(terminal, osc777("Genealogy", "Done: The A-numbers are gone from the tree."));
  assert.deepEqual(command, [
    "notify-send",
    "--",
    "Genealogy",
    "Done: The A-numbers are gone from the tree.",
  ]);
});

for (const [kind, answer, expected] of [
  [
    "nested bullets",
    "- Build\n\n    - Compile\n    - Package\n\n- Ship",
    "• Build • Compile • Package • Ship",
  ],
  ["ordered list prose", "1. Build\n\n    Compiled.\n\n2. Ship", "1. Build Compiled. 2. Ship"],
  ["code within a list", "- Build\n\n      compile()\n\n- Ship", "• Build • Ship"],
  [
    "a return to the parent item",
    "- Build\n\n    - Compile\n\n      details\n\n    Packaged.",
    "• Build • Compile details Packaged.",
  ],
  ["code after a list", "- Build\n\nDone.\n\n    code()", "• Build Done."],
  ["code after a star rule", "Done.\n\n* * *\n\n    sample()\n\nNext.", "Done. Next."],
  ["code after a dash rule", "Done.\n\n- - -\n    sample()\n\nNext.", "Done. Next."],
  ["indented code", "Ready.\n\n    one()\n    two()\n\nNext.", "Ready. Next."],
  ["code after a heading", "## Build\n    compile()\n\nDone.", "Build: Done."],
  ["code after a Setext heading", "Build\n===\n    compile()\n\nDone.", "Build Done."],
  ["code after a one-dash underline", "Build\n-\n    compile()\n\nDone.", "Build Done."],
  ["a new list item with text on the next line", "- Build\n-\n    Ship", "• Build - Ship"],
  ["an isolated dash", "Done.\n\n-\n\nNext.", "Done. - Next."],
  ["code after a short underline", "Build\n--\n    compile()\n\nDone.", "Build Done."],
  ["a deeply indented underline in prose", "One\n    ===\n    two", "One two"],
  ["code after a list heading", "- ## Build\n      compile()\n\nDone.", "• ## Build Done."],
  ["a deeply indented hash in prose", "One\n    # Bar\n    two", "One Bar: two"],
  ["a hash-prefixed paragraph", "#123\n    is ready.", "#123 is ready."],
  ["code alone", "    **literal**\n    two()", "**literal** two()"],
  ["adjacent blocks", "~~~js\none()\n~~~\n    two()\n\nNext.", "Next."],
  ["a paragraph continuation", "One\n    two", "One two"],
  ["globs in separate table cells", "| src/*.ts | test/*.ts |", "src/*.ts, test/*.ts"],
  ["an unfinished link in a table cell", "| [Build](url | **failed** |", "Build, failed"],
  ["a table cell with only a break", "| <br> | done |", "done"],
  ["an over-indented divider", "a | b\n    ---|---\nx | y", "a | b ---|--- x | y"],
  [
    "a comment ending a table",
    "a | b\n---|---\nx | y\n<!-- note -->\nRun build | tee log.",
    "a, b x, y Run build | tee log.",
  ],
  [
    "an HTML block ending a table",
    'a | b\n---|---\nx | y\n<div class="note">\nRun build | tee log.\n</div>',
    "a, b x, y Run build | tee log.",
  ],
  [
    "a table without outer pipes",
    "Job | Status\n:--- | ---:\n[Build](url | **failed**\nsrc/*.ts | test/*.ts",
    "Job, Status Build, failed src/*.ts, test/*.ts",
  ],
  [
    "mixed table borders and escaped pipes",
    "| A\\|B | State |\n---|---\n[Build](url | **failed** |\n| test | done\n\nRun build | tee log.",
    "A|B, State Build, failed test, done Run build | tee log.",
  ],
  [
    "a row without a leading pipe under a bordered header",
    "| Job | Status |\n| --- | --- |\n[Build](url | **failed**",
    "Job, Status Build, failed",
  ],
  ["a tag after literal asterisks", "Math: 2**<br>3**4.", "Math: 2** 3**4."],
  ["a tag before literal tildes", "Keep ~~x<br/>~~ here.", "Keep ~~x ~~ here."],
  ["a block tag beside literal marks", "Keep **<hr>text** here.", "Keep ** text** here."],
  ["bold around inline HTML", "Result: **<em>bold</em>** done.", "Result: bold done."],
  ["bold around HTML code", "**<code>npm test</code>** passed.", "npm test passed."],
  ["strikethrough around HTML", "Keep ~~<b>old</b>~~ here.", "Keep old here."],
  ["tilde fences with backticks", "Ready.\n~~~lang`x`\none()\n~~~\nNext.", "Ready. Next."],
]) {
  test(`notify handles ${kind} in the answer`, async (t) => {
    const { terminal, command } = await settle(t, { branch: [assistant(answer)] });
    assert.deepEqual(terminal, osc777("pi-extensions", expected));
    assert.equal(command.at(-1), expected);
  });
}

test("notify titles fall back to the project folder and then to Pi", async (t) => {
  const branch = [user("q"), assistant("Answer.")];
  assert.deepEqual((await settle(t, { branch })).terminal, osc777("pi-extensions", "Answer."));
  assert.deepEqual((await settle(t, { branch, cwd: "/" })).terminal, osc777("Pi", "Answer."));
  assert.deepEqual(
    (await settle(t, { branch, name: "\x1b[31m\u202e \x07" })).terminal,
    osc777("pi-extensions", "Answer."),
  );
});

test("notify never shows an answer from an earlier run", async (t) => {
  const earlier = [user("first"), assistant("Old answer.")];
  for (const last of [
    [user("second")],
    [user("second"), assistant([{ type: "thinking", thinking: "hidden" }])],
    [user("second"), assistant("  \n")],
  ]) {
    const { terminal } = await settle(t, { branch: [...earlier, ...last] });
    assert.deepEqual(terminal, osc777("pi-extensions", "Ready for input"));
  }
});

test("notify says when a run was aborted or failed", async (t) => {
  const cases = [
    [{ aborted: true, branch: [user("q")] }, "Stopped before finishing"],
    [{ branch: [user("q"), assistant("Partial", "aborted")] }, "Stopped before finishing"],
    [{ branch: [user("q"), assistant("Partial", "error")] }, "Stopped by an error"],
  ];
  for (const [run, body] of cases) {
    for (const includeLastAssistantMessage of [true, false]) {
      const { terminal } = await settle(t, { ...run, config: { includeLastAssistantMessage } });
      assert.deepEqual(terminal, osc777("pi-extensions", body));
    }
  }
});

test("notify keeps a configured title and body exactly, however the run ended", async (t) => {
  const branch = [user("q"), assistant("Answer.")];
  for (const aborted of [false, true]) {
    const both = await settle(t, {
      branch,
      aborted,
      name: "Named",
      config: { title: "Pi", body: "A <b>bold</b> & C:\\\\x; \u{1f389}" },
    });
    assert.deepEqual(both.terminal, osc777("Pi", "A <b>bold</b> & C:\\\\x; \u{1f389}"));
    assert.equal(both.command.at(-1), "A <b>bold</b> & C:\\\\x; \u{1f389}");
  }
  const blank = await settle(t, { branch, config: { body: "" } });
  assert.deepEqual(blank.terminal, osc777("pi-extensions", ""));
  const titled = await settle(t, { branch, name: "Named", config: { title: "Mine" } });
  assert.deepEqual(titled.terminal, osc777("Mine", "Answer."));
});

test("notify keeps wrapped link destinations out of both previews", async (t) => {
  const { terminal, command } = await settle(t, {
    branch: [
      assistant("Read [the notes](\n  https://example.test/a_(b)\n). Then [reply](\n/ticket)."),
    ],
  });
  assert.deepEqual(terminal, osc777("pi-extensions", "Read the notes. Then reply."));
  assert.equal(command.at(-1), "Read the notes. Then reply.");
});

for (const [kind, link] of [
  ["an angle destination with an open parenthesis", "[notes](<docs/a(b> (Title))"],
  ["an angle destination with a close parenthesis", "[notes](<docs/a)b>)"],
  ["a wrapped angle destination with spaces", '[notes](\n  <docs/one two)>\n  "title"\n)'],
  ["an escaped angle in a destination", "[notes](<docs/a\\>b(c> 'Title')"],
  ["a nested destination", "[notes](https://example.test/a_(b_(c_(d))))"],
  ["an HTML-like destination with a title", '[notes](<a b(c> "title ) here")'],
  ["a wrapped HTML-like destination", "[notes](\n <span foo>\n 'title ) here'\n)"],
  ["a wrapped nested destination", "[notes](\n  https://example.test/a_(b_(c))\n)"],
  ["a wrapped escaped opening parenthesis", "[notes](\n  https://example.test/a\\(b\n)"],
  ["a wrapped escaped closing parenthesis and title", "[notes](\n  /a\\)b\n  (Read me)\n)"],
  ["a nested image destination and title", '![notes](/a_(b_(c\\)d)) "Read ) here")'],
  ["a linked image", "[![notes](badge.svg)](https://ci.test/run)"],
  ["a wrapped linked image", "[![notes](\n  badge.svg\n)](\n  /run_(a_(b))\n  'Title'\n)"],
  ["a linked image with a title", '[![notes](badge.svg "status")](/run "Result")'],
  ["a wrapped nested destination and title", "[notes](/a_(b_(c))\n  'Read ( here')"],
]) {
  test(`notify keeps ${kind} out of both previews`, async (t) => {
    const { terminal, command } = await settle(t, { branch: [assistant(`See ${link} today.`)] });
    assert.deepEqual(terminal, osc777("pi-extensions", "See notes today."));
    assert.equal(command.at(-1), "See notes today.");
  });
}

for (const title of [
  "'Read me'",
  "(Read me)",
  "'Ava\\'s guide'",
  '"Read \\"this\\""',
  "(open \\( here)",
  "'Read ( here'",
  '"Read ) here"',
]) {
  test(`notify omits the wrapped destination and title ${title} in both previews`, async (t) => {
    const { terminal, command } = await settle(t, {
      branch: [assistant(`See [notes](\n  https://example.test/a_(b)\n  ${title}\n) today.`)],
    });
    assert.deepEqual(terminal, osc777("pi-extensions", "See notes today."));
    assert.equal(command.at(-1), "See notes today.");
  });
}

test("includeLastAssistantMessage false keeps the answer out", async (t) => {
  const { terminal, command } = await settle(t, {
    branch: [user("q"), assistant("Private answer.")],
    name: "Named",
    config: { includeLastAssistantMessage: false },
  });
  assert.deepEqual(terminal, osc777("Named", "Ready for input"));
  assert.equal(command.at(-1), "Ready for input");
});

test("the example config changes no default", async (t) => {
  const example = JSON.parse(readFileSync("extensions/notify/notify.example.json", "utf8"));
  const { terminal } = await settle(t, {
    branch: [user("q"), assistant("Answer.")],
    config: { ...example, channels: { bell: false }, terminal: {}, desktop: {} },
  });
  assert.deepEqual(terminal, osc777("pi-extensions", "Answer."));
});

// Escape sequences that end the notification early or act on the terminal, C1 forms included.
const HOSTILE =
  "-u critical; \x1b]52;c;ZXZpbA==\x07x\x1b\\\x9c\x9d0;t\x07 \x1b[2Jy\x00\x08 " +
  '\u202eevil\u2066 \'; calc; \' \u2019; calc; \u2018 \u201a\u201b " & do shell script "id" \\ ' +
  "<img src=file:///x> <x> `$(id)` \\n $env:X \ud83d end";

test("hostile text cannot leave an OSC 777 sequence or add a field to it", async (t) => {
  for (const tmuxPassthrough of ["never", "always"]) {
    const { terminal } = await settle(t, {
      name: HOSTILE,
      branch: [user("q"), assistant(HOSTILE)],
      config: { terminal: { tmuxPassthrough } },
    });
    assert.equal(terminal.length, 1);
    const [start, end] =
      tmuxPassthrough === "always"
        ? ["\x1bPtmux;\x1b\x1b]777;", "\x07\x1b\\"]
        : ["\x1b]777;", "\x07"];
    assert.ok(terminal[0].startsWith(start) && terminal[0].endsWith(end));
    const payload = terminal[0].slice(start.length, -end.length);
    assert.doesNotMatch(payload, /[\p{Cc}\p{Cs}\u202e\u2066]/u);
    assert.equal(payload.split(";").length, 3);
  }
});

test("hostile text cannot leave an OSC 99 payload", async (t) => {
  for (const tmuxPassthrough of ["never", "always"]) {
    const { terminal } = await settle(t, {
      name: HOSTILE,
      branch: [user("q"), assistant(HOSTILE)],
      config: { terminal: { backend: "osc99", tmuxPassthrough } },
    });
    assert.equal(terminal.length, 2);
    for (const sequence of terminal) {
      const inner =
        tmuxPassthrough === "always"
          ? /^\x1bPtmux;(.*)\x1b\\$/su.exec(sequence)[1].replaceAll("\x1b\x1b", "\x1b")
          : sequence;
      const payload = /^\x1b\]99;[^;]+;(.*)\x1b\\$/su.exec(inner)[1];
      assert.doesNotMatch(payload, /[\p{Cc}\p{Cs}]/u);
      assert.ok(Buffer.byteLength(payload) <= 2048);
    }
  }
});

test("hostile text stays inside the AppleScript strings", async (t) => {
  const { command } = await settle(t, {
    name: HOSTILE,
    branch: [user("q"), assistant(HOSTILE)],
    config: { desktop: { backend: "macos" } },
  });
  assert.deepEqual(command.slice(0, 2), ["osascript", "-e"]);
  // AppleScript only escapes with a backslash, and only knows \\ and \" of what is left here.
  assert.match(
    command[2],
    /^display notification "(?:[^"\\]|\\["\\])*" with title "(?:[^"\\]|\\["\\])*"$/u,
  );
});

test("hostile text stays inside the PowerShell strings", async (t) => {
  const { command } = await settle(t, {
    name: HOSTILE,
    branch: [user("q"), assistant(HOSTILE)],
    config: { desktop: { backend: "windows-toast" } },
  });
  assert.deepEqual(command.slice(0, 3), ["powershell.exe", "-NoProfile", "-Command"]);
  // As PowerShell reads it: any of these quotes ends a string unless another one follows.
  const code = command[3].replace(
    /['\u2018-\u201b](?:[^'\u2018-\u201b]|['\u2018-\u201b]{2})*['\u2018-\u201b]/g,
    "''",
  );
  assert.doesNotMatch(code, /['\u2018-\u201b]{3}|calc|critical|evil/);
  assert.equal(code.match(/CreateTextNode\(''\)/g).length, 2);
});

test("hostile text is neither an option, an escape nor markup for notify-send", async (t) => {
  const { command } = await settle(t, {
    name: "--help",
    branch: [user("q"), assistant("--icon=/x <b>`<img src=x>`</b> & C:\\new")],
  });
  assert.deepEqual(command, [
    "notify-send",
    "--",
    "--help",
    "--icon=/x &lt;img src=x&gt; &amp; C:\\\\new",
  ]);
});

for (const [name, markdown, expected] of [
  ["heading", "# All done!\n## Summary ##\nIt works.", "All done! Summary: It works."],
  ["bold heading", "**Result**\n\nIt works.", "Result: It works."],
  ["emphasis", "***a*** **b** __c__ *d* _e_ ~~f~~", "a b c d e f"],
  [
    "marks that are not emphasis",
    "2 * 3 * 4, snake_case_name, a ** b",
    "2 * 3 * 4, snake_case_name, a ** b",
  ],
  [
    "inline code",
    "Use `**kwargs` and ``a`b`` in **`my_file_name`**",
    "Use **kwargs and a`b in my_file_name",
  ],
  ["escaped marks", "\\*not emphasis\\*", "*not emphasis*"],
  [
    "links",
    '[docs](https://a.test/b_(c) "T"), ![chart](data:x), [ref][1], <https://b.test/x_y_z>[^1]\n\n[1]: https://c.test',
    "docs, chart, ref, https://b.test/x_y_z",
  ],
  ["a fence after an unfinished link", "Intro [x](\n~~~\n)\ncode\n~~~\nNext.", "Intro x Next."],
  ["an unfinished link before a new paragraph", 'See [one](x\n\n  "two")', 'See one "two")'],
  ["wrapped image", "![chart](\nimage.png\n) is ready.", "chart is ready."],
  ["wrapped title", '[notes](https://a.test\n  "title") here', "notes here"],
  ["quoted parenthesis", "See [notes](/a 'part ) two') today.", "See notes today."],
  ["literal link and title", "Use `[notes](/a 'part ) two')`.", "Use [notes](/a 'part ) two')."],
  ["a link beside a new paragraph", "See [one](x).\n\n(two)", "See one. (two)"],
  ["code that looks like a link", "`list[i](x)` works", "list[i](x) works"],
  [
    "a wrapped link after an unfinished link in code",
    "Use `[x]((` and [notes](\n/a_(b_(c))\n) today.",
    "Use [x](( and notes today.",
  ],
  ["lists", "Fixed:\n- one\n* [x] two\n  1. three", "Fixed: • one • two 1. three"],
  ["quote and rules", "> quoted\n\n---\n* * *\nTitle\n===\ntext", "quoted Title text"],
  ["table", "| a | b |\n|---|:-:|\n| `c` | |", "a, b c"],
  ["pipes in prose", "Choose A | B.\nRun build | tee log.", "Choose A | B. Run build | tee log."],
  ["mismatched columns", "a | b | c\n---|---\nx | y", "a | b | c ---|--- x | y"],
  ["a heading ends a table", "a | b\n---|---\nx | y\n# Done\nA | B", "a, b x, y Done: A | B"],
  ["a quoted table", "> a | b\n> ---|---\n> x | y\nA | B", "a, b x, y A | B"],
  ["an uppercase HTML block ending a table", "a | b\n---|---\n<HR/>\nA | B", "a, b A | B"],
  ["three spaces before a divider", "a | b\n   ---|---\nx | y", "a, b x, y"],
  ["an indented quoted divider", "> a | b\n>    ---|---\n> x | y", "a, b x, y"],
  ["an over-indented quoted divider", "> a | b\n>     ---|---\n> x | y", "a | b ---|--- x | y"],
  ["a divider in a list", "- A\n\n  a | b\n     ---|---\n  x | y", "• A a, b x, y"],
  [
    "an over-indented divider in a list",
    "- A\n\n  a | b\n      ---|---\n  x | y",
    "• A a | b ---|--- x | y",
  ],
  [
    "inline HTML and comments in a table",
    "a | b\n---|---\n<span>x</span> | y\nz <!-- note --> | w\nu | v",
    "a, b x, y z, w u, v",
  ],
  ["one table column", "Job\n|---|\n**failed**", "Job failed"],
  ["a short table row", "a | b\n---|---\n**failed**\nc | d", "a, b failed c, d"],
  ["a list ends a table", "a | b\n---|---\nx | y\n- A | B", "a, b x, y • A | B"],
  ["a fence ends a table", "a | b\n---|---\n~~~\nx | y\n~~~\nA | B", "a, b A | B"],
  [
    "escaped pipes in table headings, cells and inline code",
    [
      String.raw`| A\|B | Kind |`,
      "| --- | --- |",
      "| `x\\|y` | code |",
      String.raw`| a\|\|b | \| |`,
    ].join("\n"),
    "A|B, Kind x|y, code a||b, |",
  ],
  [
    "escaped pipes and separators after escaped backslashes in a table",
    String.raw`| path\\| x\\\|y |`,
    String.raw`path\, x\|y`,
  ],
  ["backslashes in code outside a table", "Use `x\\|y`.", String.raw`Use x\|y.`],
  [
    "HTML",
    "<details><summary>More</summary>x<br/>y <!-- z --></details> Array<string>",
    "More x y Array<string>",
  ],
  ["code block", "Run it:\n```sh\nnpm test\n```\nThen restart.", "Run it: Then restart."],
  ["nested fences", "a\n````md\n```js\nx\n```\n````\nb", "a b"],
  ["only a code block", "```js\nconst a = 1;\n```", "const a = 1;"],
  ["unclosed code block", "a\n~~~\nb", "a"],
  ["whitespace", " a\r\n\r\n\tb\u00a0\u2028c ", "a b c"],
  [
    "terminal sequences",
    "\x1b[1;31mred\x1b[0m \x9b2Ja\x1b]0;t\x1b\\b\x1bPq\x9cc\x1b(Bd\x1b",
    "red abcd",
  ],
  ["comments over several lines", "a <!-- x\nhidden\n```\n--> b\n<!--\ny --!>c", "a b c"],
  ["a comment mark in code", "Write `<!--` first.\nThen text.", "Write <!-- first. Then text."],
  [
    "marks inside a comment",
    "<!-- `-->`\nVisible <!-- \\-->\nand <!--> shown",
    "` Visible and shown",
  ],
  ["comments beside code", "a `` ` <!-- `` b <!-- ` --> c `d`", "a ` <!-- b c d"],
  ["an escaped comment mark", "a \\<!-- b\nc", "a <!-- b c"],
  ["a comment mark in a code block", "```html\n<!--\n```\nText.", "Text."],
  ["an unclosed comment", "a\n<!-- x\nhidden", "a"],
  ["nothing", "\n---\n<!-- x -->", ""],
]) {
  test(`plainExcerpt reads ${name}`, () => assert.equal(plainExcerpt(markdown), expected));
}

test("plainExcerpt cuts at a word and never inside a character", () => {
  assert.equal(plainExcerpt("one two three four", 14), "one two three…");
  assert.equal(plainExcerpt("one two, three four", 11), "one two…");
  assert.equal(plainExcerpt("one two", 7), "one two");

  // A long last word is cut rather than dropped, so that a path or an address stays recognizable.
  assert.equal(plainExcerpt(`Updated ${"a".repeat(300)}`), `Updated ${"a".repeat(231)}…`);

  const family = "👨‍👩‍👧‍👦";
  assert.equal(plainExcerpt(family.repeat(3), family.length * 2 + 3), `${family.repeat(2)}…`);
  const chinese = plainExcerpt("漢".repeat(500));
  assert.equal(chinese, `${"漢".repeat(239)}…`);
  assert.equal(plainExcerpt(`a${"\u0301".repeat(5_000)}`), "");
});

test("plainExcerpt keeps characters whole at its limit for one line", () => {
  const family = "👨‍👩‍👧‍👦";
  for (const character of ["😀", family]) {
    for (let length = 3_988; length <= 4_000; length++) {
      assert.equal(plainExcerpt(" ".repeat(length) + character), character);
      const comment = `<!--${"x".repeat(length - 7)}-->`;
      assert.equal(plainExcerpt(comment + character), character);
    }
  }
  assert.equal(plainExcerpt(`${"<b>".repeat(1_333)}😀`), "");
  for (let length = 3_990; length <= 4_000; length++) {
    assert.equal(plainExcerpt(`<!--${"x".repeat(length)}-->\nvisible`), "visible");
  }
  assert.equal(plainExcerpt(`<!--${"x".repeat(5_000)}--> <!--\nhidden\n--> visible`), "visible");
});

// Work that grows with the square of the length takes half a minute here, the rest milliseconds.
test("plainExcerpt stays quick on long hostile text", () => {
  for (const unit of [
    "**a ",
    "*a",
    "_a ",
    "`",
    "``a`",
    "[a](( ",
    "[a](\npath_(x)\n",
    "[a](path                 ",
    "[",
    "<a ",
    "<!--",
    "<!--\n",
    "<!-- ` -->",
    "<!-- --> `` ",
    "<!-- --> `a` ``` ",
    "<!-- `a`\n-->",
    `<!--${"x".repeat(5_000)}\n`,
    "\\",
    "- ",
    "| ",
    "\x1b]",
    "\n",
  ]) {
    const start = performance.now();
    const excerpt = plainExcerpt(unit.repeat(Math.ceil(200_000 / unit.length)));
    assert.ok(performance.now() - start < 2_000, JSON.stringify(unit));
    assert.ok(excerpt.length <= 240);
  }
});
