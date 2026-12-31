import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const webDir = path.join(repoRoot, "extensions", "annotate-last-message", "web");
const template = await readFile(path.join(webDir, "index.html"), "utf8");
const rendererSource = await readFile(path.join(webDir, "md-renderer.js"), "utf8");
const appSource = await readFile(path.join(webDir, "app.js"), "utf8");

function loadRenderer() {
  const context = vm.createContext({});
  vm.runInContext(rendererSource, context, { filename: "md-renderer.js" });
  return context.__tlhMdRenderer;
}

function makeElement(tag) {
  return {
    _tag: tag,
    className: "",
    dataset: {},
    style: { cssText: "" },
    hidden: false,
    disabled: false,
    value: "",
    _text: "",
    _children: [],
    _listeners: new Map(),
    get textContent() {
      return this._text;
    },
    set textContent(value) {
      this._text = String(value);
      this._children = [];
    },
    append(...nodes) {
      this._children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this._children = [...nodes];
    },
    addEventListener(type, listener) {
      this._listeners.set(type, listener);
    },
    emit(type, event = {}) {
      this._listeners.get(type)?.(event);
    },
    focus() {},
  };
}

function runApp(data) {
  const elements = new Map();
  for (const [, tag, id] of template.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"/g)) {
    elements.set(id, makeElement(tag));
  }
  elements.get("annotate-last-message-data").textContent = JSON.stringify(data);

  const document = {
    getElementById(id) {
      assert.ok(elements.has(id), `Missing #${id} in annotation template`);
      return elements.get(id);
    },
    createElement: (tag) => makeElement(tag),
    createTextNode: (text) => ({ _type: "text", _text: String(text) }),
    addEventListener() {},
  };
  const sentPayloads = [];
  const window = {
    glimpse: {
      send(payload) {
        sentPayloads.push(payload);
      },
      close() {
        assert.fail("The host must accept a submission before closing the draft");
      },
    },
  };
  const context = vm.createContext({ document, window });
  vm.runInContext(rendererSource, context, { filename: "md-renderer.js" });
  vm.runInContext(appSource, context, { filename: "app.js" });
  return { elements, renderer: context.__tlhMdRenderer, sentPayloads };
}

function jsonValue(value) {
  return JSON.parse(JSON.stringify(value));
}

test("annotation status reflects feedback in the template controls", () => {
  const { elements } = runApp({ lines: [], sections: [] });
  const status = elements.get("status");
  assert.equal(status.textContent, "Add any feedback you want to send to the agent.");
  assert.equal(elements.get("submit-button").disabled, true);
  const overall = elements.get("overall-comment");
  overall.value = "Clarify the last example";
  overall.emit("input");
  assert.equal(status.textContent, "Ready to submit 1 feedback item.");
  assert.equal(status.dataset.state, "ready");
  assert.equal(elements.get("submit-button").disabled, false);
});

test("markdown renderer classifies representative blocks and keeps unsafe content inert", () => {
  const { classifyLine, tokenizeLine } = loadRenderer();

  assert.deepEqual(jsonValue(classifyLine("# Heading")), {
    type: "heading",
    level: 1,
    text: "Heading",
  });
  assert.deepEqual(jsonValue(classifyLine("- item")), {
    type: "ul",
    indent: "",
    bullet: "-",
    separator: " ",
    text: "item",
  });
  assert.deepEqual(jsonValue(tokenizeLine("**bold** and *italic* with `code`")), [
    { type: "bold", children: [{ type: "text", text: "bold" }] },
    { type: "text", text: " and " },
    { type: "italic", children: [{ type: "text", text: "italic" }] },
    { type: "text", text: " with " },
    { type: "code", text: "code" },
  ]);

  const htmlTokens = jsonValue(tokenizeLine("<img src=x onerror=alert(1)>"));
  assert.deepEqual(htmlTokens, [{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
  const linkTokens = jsonValue(tokenizeLine("[unsafe](javascript:alert)"));
  assert.equal(linkTokens[0].type, "link");
  assert.equal(linkTokens[0].url, "javascript:alert");
});

test("inline links preserve nested, adjacent, and escaped labels", () => {
  const { tokenizeLine } = loadRenderer();

  assert.deepEqual(
    jsonValue(tokenizeLine("[outer [inner](inner-url)](outer-url)[adjacent](adjacent-url)")),
    [
      {
        type: "link",
        labelTokens: [
          { type: "text", text: "outer " },
          { type: "link", labelTokens: [{ type: "text", text: "inner" }], url: "inner-url" },
        ],
        url: "outer-url",
      },
      { type: "link", labelTokens: [{ type: "text", text: "adjacent" }], url: "adjacent-url" },
    ],
  );

  assert.deepEqual(jsonValue(tokenizeLine("[escaped \\[label\\]](escaped-url)")), [
    {
      type: "link",
      labelTokens: [{ type: "text", text: "escaped [label]" }],
      url: "escaped-url",
    },
  ]);
});

test("balanced and escaped URL parentheses stay inside an inert destination", () => {
  const { tokenizeLine } = loadRenderer();
  for (const url of ["a(b)c", "https://example.test/a(b(c))/_c_", "a\\)b", "a\\(b"]) {
    assert.deepEqual(jsonValue(tokenizeLine("[doc](" + url + ") after")), [
      { type: "link", labelTokens: [{ type: "text", text: "doc" }], url },
      { type: "text", text: " after" },
    ]);
  }
  assert.deepEqual(jsonValue(tokenizeLine("[doc](a(b)")), [{ type: "text", text: "[doc](a(b)" }]);
  const url = "https://example.test/a(b)/_c_";
  const { elements } = runApp({ lines: [{ number: 1, text: "[doc](" + url + ")" }], sections: [] });
  const [label, destination] =
    elements.get("message-lines")._children[0]._children[0]._children[1]._children;
  assert.equal(label.href, undefined);
  assert.equal(destination.className, "md-link-url");
  assert.equal(destination.textContent, " (" + url + ")");
});

test("escaped brackets and code spans inside labels cannot change their nesting", () => {
  const { tokenizeLine } = loadRenderer();
  for (const bracket of ["[", "]"]) {
    const escaped = jsonValue(tokenizeLine(`[a \\${bracket}b](u)`));
    assert.deepEqual(escaped, [
      { type: "link", labelTokens: [{ type: "text", text: `a ${bracket}b` }], url: "u" },
    ]);
    const [link] = jsonValue(tokenizeLine("[a `" + bracket + "` b](u)"));
    assert.equal(link.url, "u");
    assert.deepEqual(link.labelTokens[1], { type: "code", text: bracket });
  }
  assert.equal(tokenizeLine("\\\\[a](u)")[1].type, "link");
});

test("unmatched backtick runs stay literal and later independent code spans still match", () => {
  const { tokenizeLine } = loadRenderer();
  assert.deepEqual(jsonValue(tokenizeLine("x ``a`b`")), [
    { type: "text", text: "x ``a" },
    { type: "code", text: "b" },
  ]);
  assert.deepEqual(jsonValue(tokenizeLine("x `a``b`")), [
    { type: "text", text: "x " },
    { type: "code", text: "a``b" },
  ]);
});

test("emphasis and strikethrough ignore markers in code and respect unmatched backticks", () => {
  const { tokenizeLine } = loadRenderer();
  assert.deepEqual(jsonValue(tokenizeLine("~~a `~~` b~~")), [
    {
      type: "strikethrough",
      children: [
        { type: "text", text: "a " },
        { type: "code", text: "~~" },
        { type: "text", text: " b" },
      ],
    },
  ]);
  assert.deepEqual(jsonValue(tokenizeLine("~~a \\~~ b~~")), [
    { type: "strikethrough", children: [{ type: "text", text: "a ~~ b" }] },
  ]);
  assert.deepEqual(jsonValue(tokenizeLine("*a `b*")), [
    { type: "italic", children: [{ type: "text", text: "a `b" }] },
  ]);
  const [em] = jsonValue(tokenizeLine("*a `x```*y` b*"));
  assert.equal(em.type, "italic");
  assert.deepEqual(em.children[1], { type: "code", text: "x```*y" });
});

test("emphasis after literal markers keeps valid suffixes and respects word boundaries", () => {
  const { tokenizeLine } = loadRenderer();
  for (const mark of ["*", "_"]) {
    assert.deepEqual(jsonValue(tokenizeLine("x " + mark.repeat(4) + "bold" + mark.repeat(2))), [
      { type: "text", text: "x " + mark.repeat(2) },
      { type: "bold", children: [{ type: "text", text: "bold" }] },
    ]);
  }
  assert.deepEqual(jsonValue(tokenizeLine("foo_bar_baz ___a___ *b* *c*")), [
    { type: "text", text: "foo_bar_baz " },
    { type: "boldItalic", children: [{ type: "text", text: "a" }] },
    { type: "text", text: " " },
    { type: "italic", children: [{ type: "text", text: "b" }] },
    { type: "text", text: " " },
    { type: "italic", children: [{ type: "text", text: "c" }] },
  ]);
});

test("large delimiter runs preserve literal tokens within a generous bound", () => {
  const { tokenizeLine } = loadRenderer();
  const cases = [
    { name: "unmatched asterisks", text: "x " + "*".repeat(80_000) },
    { name: "unmatched underscores", text: "x " + "_".repeat(80_000) },
    { name: "unmatched backticks", text: "x " + "`".repeat(80_000) },
    { name: "unclosed destinations", text: "[a](".repeat(20_000) },
    { name: "unmatched brackets", text: "[".repeat(80_000) },
    {
      name: "balanced nested brackets without a destination",
      text: "[".repeat(40_000) + "]".repeat(40_000),
    },
  ];
  const started = performance.now();

  for (const { name, text } of cases) {
    const tokens = tokenizeLine(text);
    assert.equal(tokens.length, 1, `${name} should stay one literal token`);
    assert.equal(tokens[0].type, "text", `${name} should stay plain text`);
    assert.equal(tokens[0].text, text, `${name} should preserve every source character`);
  }

  const elapsed = performance.now() - started;
  assert.ok(elapsed < 5_000, `delimiter matching took ${elapsed.toFixed(1)}ms`);
});

test("tabs protect literal block markers and list separators survive both views", () => {
  const { classifyLine } = loadRenderer();
  for (const indent of ["\t", " \t", "    "]) {
    for (const text of ["# Heading", "> Quote", "---"]) {
      assert.deepEqual(jsonValue(classifyLine(indent + text)), {
        type: "plain",
        text: indent + text,
      });
    }
  }
  assert.equal(classifyLine("   # Heading").type, "heading");
  const source = ["    -   item", "    1.\titem"];
  const { elements } = runApp({
    lines: source.map((text, index) => ({ number: index + 1, text })),
    sections: [{ id: "s", index: 1, startLine: 1, endLine: 2 }],
  });
  const rows = elements.get("message-lines")._children.map((row) => row._children[0]._children[1]);
  const preview = elements
    .get("section-comments")
    ._children[0]._children.find((child) => child.className.startsWith("section-preview"));
  for (const view of [rows, preview._children]) {
    assert.deepEqual(
      view.map((line) => line._children.map((child) => child._text).join("")),
      source,
    );
  }
});

test("backticks in an opening info string cannot put subsequent sections in a fence", () => {
  const { applyFenceState, tokenizeLine } = loadRenderer();
  const types = (...lines) => Array.from(applyFenceState(lines), (line) => line.lineType);
  assert.deepEqual(types("```word```", "", "# Next", "*more*"), Array(4).fill("plain"));
  assert.deepEqual(jsonValue(tokenizeLine("```word```")), [{ type: "code", text: "word" }]);
  assert.deepEqual(types("  ```a`b", "# Next"), ["plain", "plain"]);
  assert.deepEqual(types("~~~a`b", "text", "~~~"), ["fence-open", "fence-body", "fence-close"]);
  assert.deepEqual(types("```js", "```word```", "# still code"), [
    "fence-open",
    "fence-body",
    "fence-body",
  ]);
});

test("full-message fence metadata preserves rows, coordinates, and section context across blank lines", () => {
  const lines = [
    "# Heading **bold**",
    "```ts",
    "const value = '<script>';",
    "",
    "const other = 1;",
    "```",
    "",
    "- [unsafe **link**](javascript:alert)",
    "<img src=x onerror=alert(1)>",
  ];
  const data = {
    lines: lines.map((text, index) => ({ number: index + 1, text })),
    sections: [
      {
        id: "section-1",
        index: 1,
        startLine: 1,
        endLine: 1,
        lineRange: "line 1",
        preview: "# Heading",
      },
      {
        id: "section-2",
        index: 2,
        startLine: 2,
        endLine: 3,
        lineRange: "lines 2-3",
        preview: "```ts",
      },
      {
        id: "section-3",
        index: 3,
        startLine: 5,
        endLine: 6,
        lineRange: "lines 5-6",
        preview: "const other = 1;",
      },
      {
        id: "section-4",
        index: 4,
        startLine: 8,
        endLine: 9,
        lineRange: "lines 8-9",
        preview: "- unsafe",
      },
    ],
  };

  const { elements, renderer } = runApp(data);
  const fenceState = jsonValue(renderer.applyFenceState(lines));
  assert.deepEqual(
    fenceState.map(({ lineType }) => lineType),
    [
      "plain",
      "fence-open",
      "fence-body",
      "fence-body",
      "fence-body",
      "fence-close",
      "plain",
      "plain",
      "plain",
    ],
  );

  const messageLines = elements
    .get("message-lines")
    ._children.filter((element) => element.className === "message-line");
  assert.equal(
    messageLines.length,
    lines.length,
    "there is one rendered row for every source line",
  );
  assert.deepEqual(
    messageLines.map(
      (wrapper) =>
        wrapper._children
          .find((child) => child.className === "message-line-row")
          ._children.find((child) => child.className === "line-number").textContent,
    ),
    lines.map((_, index) => String(index + 1)),
    "rendering does not renumber or drop source lines",
  );

  const sectionCards = elements
    .get("section-comments")
    ._children.filter((element) => element.className === "section-card");
  assert.equal(sectionCards.length, data.sections.length);
  const sectionThreePreview = sectionCards[2]._children.find(
    (element) => element.className === "section-preview markdown-content",
  );
  assert.match(
    sectionThreePreview._children[0].style.cssText,
    /border-left/,
    "section body inherits the full-message fence state",
  );
  assert.equal(
    sectionThreePreview._children[1]._children[0]._tag,
    "span",
    "section closer remains a fence delimiter",
  );

  const unsafeRow = messageLines[8]._children.find(
    (child) => child.className === "message-line-row",
  );
  const unsafeText = unsafeRow._children.find(
    (child) => child.className === "line-text markdown-content",
  );
  assert.deepEqual(unsafeText._children, [
    { _type: "text", _text: "<img src=x onerror=alert(1)>" },
  ]);

  const linkRow = messageLines[7]._children.find((child) => child.className === "message-line-row");
  const linkText = linkRow._children.find(
    (child) => child.className === "line-text markdown-content",
  );
  const link = linkText._children.find((child) => child._tag === "a");
  assert.ok(link, "link labels render as text-bearing anchors");
  assert.equal(link._children.length, 2);
  assert.deepEqual(link._children[0], { _type: "text", _text: "unsafe " });
  assert.equal(link._children[1]._tag, "strong");
  assert.deepEqual(link._children[1]._children, [{ _type: "text", _text: "link" }]);
  assert.equal("href" in link, false, "untrusted URLs remain inert and are never assigned to href");
  const url = linkText._children.find((child) => child.className === "md-link-url");
  assert.equal(url.textContent, " (javascript:alert)");
});

test("blank and whitespace-only rows retain inline controls, editors, and line coordinates", () => {
  const lines = ["before", "", " \t", "```ts", "body", "", " \t", "```", "after"];
  const { elements, sentPayloads } = runApp({
    lines: lines.map((text, index) => ({ number: index + 1, text })),
    sections: [],
  });

  const messageLines = elements
    .get("message-lines")
    ._children.filter((element) => element.className === "message-line");
  assert.equal(messageLines.length, lines.length);
  for (const [index, wrapper] of messageLines.entries()) {
    const row = wrapper._children.find((child) => child.className === "message-line-row");
    const toggle = row._children.find((child) => child.className === "inline-toggle");
    const editor = wrapper._children.find((child) => child.className === "inline-editor");
    assert.ok(toggle, `line ${index + 1} retains an inline-note control`);
    assert.ok(editor, `line ${index + 1} retains an inline editor`);
    assert.equal(editor.hidden, true);
    const textarea = editor._children.find((child) => child._tag === "textarea");
    assert.equal(
      textarea.placeholder,
      "Explain what should change here, what is unclear, or what planning detail is missing.",
    );
  }

  const blankFenceBody = messageLines[5];
  const blankFenceRow = blankFenceBody._children.find(
    (child) => child.className === "message-line-row",
  );
  const blankFenceToggle = blankFenceRow._children.find(
    (child) => child.className === "inline-toggle",
  );
  const blankFenceEditor = blankFenceBody._children.find(
    (child) => child.className === "inline-editor",
  );
  const blankFenceTextarea = blankFenceEditor._children.find((child) => child._tag === "textarea");
  blankFenceToggle.emit("click");
  assert.equal(blankFenceEditor.hidden, false);
  blankFenceTextarea.value = "Review this blank fence-body line";
  blankFenceTextarea.emit("input");
  elements.get("submit-button").emit("click");

  assert.deepEqual(jsonValue(sentPayloads), [
    {
      type: "submit",
      overallComment: "",
      inlineComments: [{ line: 6, body: "Review this blank fence-body line" }],
      sectionComments: [],
    },
  ]);
});
