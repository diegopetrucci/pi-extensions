import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

import { createExtensionHarness } from "./extension-test-helpers.mjs";
import { createModuleFixture } from "./support/module-fixture.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const transpileRoot = await createModuleFixture("annotate-command-orchestration");
let importCounter = 0;

function flushAsyncWork() {
  return new Promise((resolve) => setImmediate(resolve));
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createMockWindow(name = "window") {
  class MockWindow extends EventEmitter {
    constructor() {
      super();
      this.name = name;
      this.sendCalls = [];
      this.closeCalls = 0;
      this.closed = false;
      this.failure = null;
      this.on("error", () => {});
    }

    send(js) {
      this.sendCalls.push(js);
    }

    close() {
      this.closeCalls += 1;
      if (this.closeError != null) {
        const error = this.closeError;
        this.closeError = null;
        this.emit("error", error);
        throw error;
      }
    }
  }

  return new MockWindow();
}

function createCommandContext({
  hasUI = true,
  mode = "tui",
  editorText = "",
  branch = [],
  cwd = "/repo",
  theme = { appearance: "dark", colors: {} },
} = {}) {
  const notifications = [];
  const pasted = [];

  return {
    notifications,
    pasted,
    ctx: {
      hasUI,
      mode,
      cwd,
      ui: {
        theme,
        notify(message, level) {
          notifications.push({ message, level });
        },
        getEditorText() {
          return editorText;
        },
        pasteToEditor(text) {
          pasted.push(text);
        },
      },
      sessionManager: {
        getBranch() {
          return branch;
        },
      },
    },
  };
}

function parseReviewWindowMessage(js) {
  const match = /^window\.__reviewReceive\((.*)\);$/s.exec(js);
  assert.ok(match, `Expected review window message, got: ${js}`);
  return JSON.parse(match[1]);
}

async function importTsEntryWithStubs(relativePath, stubs, state) {
  const absolutePath = path.join(repoRoot, relativePath);
  const sourceText = await readFile(absolutePath, "utf8");
  const transpiled = ts.transpileModule(sourceText, {
    fileName: absolutePath,
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });

  const diagnostics = transpiled.diagnostics ?? [];
  assert.equal(
    diagnostics.length,
    0,
    diagnostics
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"))
      .join("\n"),
  );

  const moduleId = ++importCounter;
  const moduleDir = path.join(transpileRoot, `module-${moduleId}`);
  const entryPath = path.join(moduleDir, "index.mjs");
  const stateKey = `__annotateCommandOrchestrationState${moduleId}`;
  globalThis[stateKey] = state;

  await mkdir(moduleDir, { recursive: true });
  await writeFile(entryPath, transpiled.outputText);
  const replacements = stubs(stateKey);
  for (const { fileName } of ts.preProcessFile(transpiled.outputText).importedFiles) {
    if (!fileName.startsWith("./") || Object.hasOwn(replacements, fileName)) continue;
    const sourcePath = path.join(path.dirname(absolutePath), fileName.replace(/\.js$/, ".ts"));
    const helper = ts.transpileModule(await readFile(sourcePath, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    });
    await writeFile(path.join(moduleDir, fileName), helper.outputText);
  }

  for (const [specifier, content] of Object.entries(replacements)) {
    const stubPath = path.join(moduleDir, specifier);
    await mkdir(path.dirname(stubPath), { recursive: true });
    await writeFile(stubPath, content);
  }

  return import(`${pathToFileURL(entryPath).href}?v=${moduleId}`);
}

function createAnnotateLastMessageState(overrides = {}) {
  return {
    windows: [],
    openCalls: [],
    openGate: null,
    composeCalls: [],
    buildHtmlCalls: [],
    lookupBranches: [],
    composePromptResult: "ANNOTATE LAST MESSAGE PROMPT",
    htmlResult: "<html>annotate-last-message</html>",
    hasFeedback(payload) {
      return (
        payload.overallComment.trim().length > 0 ||
        payload.inlineComments.some((comment) => comment.body.trim().length > 0) ||
        payload.sectionComments.some((comment) => comment.body.trim().length > 0)
      );
    },
    findResult: {
      ok: true,
      entryId: "reply-a",
      data: {
        lines: [{ number: 1, text: "Latest assistant message" }],
        sections: [
          {
            id: "section-1",
            index: 1,
            startLine: 1,
            endLine: 1,
            lineRange: "line 1",
            preview: "Latest assistant message",
          },
        ],
      },
    },
    ...overrides,
  };
}

function createAnnotateGitDiffState(overrides = {}) {
  const reviewFile = {
    id: "file-1",
    path: "src/app.ts",
    worktreeStatus: "modified",
    hasWorkingTreeFile: true,
    gitDiff: {
      status: "modified",
      oldPath: "src/app.ts",
      newPath: "src/app.ts",
      displayPath: "src/app.ts",
    },
    kind: "text",
    mimeType: null,
  };

  return {
    windows: [],
    openCalls: [],
    startUiServerCalls: [],
    uiServers: [],
    disposedUiServers: 0,
    composeCalls: [],
    clipboardReads: [],
    clipboardWrites: [],
    getReviewWindowDataCalls: [],
    commitFilesCalls: [],
    loadFileCalls: [],
    loadFileMergeBases: [],
    getReviewWindowDataResults: [
      {
        repoRoot: "/repo",
        files: [reviewFile],
        commits: [],
        branchBaseRef: "origin/main",
        branchMergeBaseSha: "abc123",
        repositoryHasHead: true,
      },
    ],
    commitFilesResults: new Map(),
    loadFileResults: new Map(),
    watchers: [],
    disposedWatchers: 0,
    composePromptResult: "ANNOTATE GIT DIFF PROMPT",
    htmlResult: "<html>annotate-git-diff</html>",
    clipboardReadResult: "clipboard text",
    clipboardWriteError: null,
    ...overrides,
  };
}

function annotateLastMessageStubs(stateKey) {
  return {
    "./quiet-glimpse.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export async function openQuietGlimpse(html, options = {}) {
        state.openCalls.push({ html, options });
        const window = state.windows.shift();
        if (!window) throw new Error('No mock window queued');
        if (state.openGate) await state.openGate;
        return window;
      }
    `,
    "./prompt.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function composeAnnotateLastMessagePrompt(sourceData, payload) {
        if (!state.hasFeedback(payload)) return "";
        state.composeCalls.push({ sourceData, payload });
        return state.composePromptResult;
      }
    `,
    "./session.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function findLastAssistantMessage(branch) {
        state.lookupBranches.push(branch);
        return state.findResult;
      }
    `,
    "./ui.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function buildAnnotateLastMessageHtml(data, theme) {
        state.buildHtmlCalls.push({ data, theme });
        return state.htmlResult;
      }
    `,
  };
}

function annotateGitDiffStubs(stateKey) {
  return {
    "./clipboard.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function readSystemClipboard() {
        state.clipboardReads.push(true);
        if (state.clipboardReadError) throw state.clipboardReadError;
        return state.clipboardReadResult;
      }
      export function writeSystemClipboard(text) {
        state.clipboardWrites.push(text);
        if (state.clipboardWriteError) throw state.clipboardWriteError;
      }
    `,
    "./git.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export async function getReviewWindowData(pi, cwd) {
        state.getReviewWindowDataCalls.push({ cwd });
        const next = state.getReviewWindowDataResults.shift();
        if (next instanceof Error) throw next;
        if (next == null) throw new Error('No mocked review data queued');
        return next;
      }
      export async function getCommitFiles(pi, repoRoot, sha) {
        state.commitFilesCalls.push({ repoRoot, sha });
        const next = state.commitFilesResults.get(sha);
        if (next instanceof Error) throw next;
        return next ?? [];
      }
      export function isWorkingTreeCommitSha(sha) {
        return sha === '__tlh_working_tree__';
      }
      export async function loadReviewFileContents(pi, repoRoot, file, scope, commitSha, branchMergeBaseSha) {
        state.loadFileCalls.push({ fileId: file.id, scope, commitSha: commitSha ?? null });
        state.loadFileMergeBases.push(branchMergeBaseSha);
        const key = [scope, commitSha ?? '', file.id].join(':');
        const next = state.loadFileResults.get(key);
        if (next instanceof Error) throw next;
        if (next == null) throw new Error('No mocked file contents queued');
        return next;
      }
    `,
    "./prompt.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function composeReviewPrompt(files, payload) {
        if (!payload.overallComment.trim() && !payload.comments.some(c=>c.body.trim())) return "";
        state.composeCalls.push({ files, payload });
        return state.composePromptResult;
      }
    `,
    "./quiet-glimpse.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export async function openQuietGlimpse(html, options = {}) {
        state.openCalls.push({ html, options });
        const window = state.windows.shift();
        if (!window) throw new Error('No mock window queued');
        return window;
      }
    `,
    "./review-server.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export async function startReviewUiServer(data) {
        state.startUiServerCalls.push(data);
        if (state.startUiServerError) throw state.startUiServerError;
        if (state.startUiServerGate) await state.startUiServerGate;
        const uiServer = {
          failure: null,
          html: state.htmlResult,
          disposed: false,
          errorListeners: new Set(),
          onError(listener) {
            uiServer.errorListeners.add(listener);
            return () => uiServer.errorListeners.delete(listener);
          },
          fail(error) {
            if (uiServer.disposed || uiServer.failure) return;
            uiServer.failure = error;
            for (const listener of uiServer.errorListeners) listener(error);
          },
          dispose() {
            if (uiServer.disposed) return;
            uiServer.disposed = true;
            uiServer.errorListeners.clear();
            state.disposedUiServers += 1;
          },
        };
        state.uiServers.push(uiServer);
        return uiServer;
      }
    `,
    "./watch.js": `
      const state = globalThis[${JSON.stringify(stateKey)}];
      export function createRepoChangeWatcher(repoRoot, onChange, options = {}) {
        const watcher = {
          repoRoot,
          onChange,
          options,
          disposed: false,
          dispose() {
            if (watcher.disposed) return;
            watcher.disposed = true;
            state.disposedWatchers += 1;
          },
        };
        state.watchers.push(watcher);
        return watcher;
      }
    `,
  };
}

async function loadAnnotateLastMessageExtension(state) {
  const module = await importTsEntryWithStubs(
    "extensions/annotate-last-message/index.ts",
    annotateLastMessageStubs,
    state,
  );
  return module.default;
}

async function loadAnnotateGitDiffExtension(state) {
  const module = await importTsEntryWithStubs(
    "extensions/annotate-git-diff/index.ts",
    annotateGitDiffStubs,
    state,
  );
  return module.default;
}

function createReviewUiElement(id) {
  const listeners = new Map();
  const controls = new Map();
  return {
    id,
    textContent: "",
    set innerHTML(html) {
      this.markup = html;
      this.children = [];
      controls.clear();
    },
    get innerHTML() {
      return this.markup ?? "";
    },
    value: "",
    style: {},
    dataset: {},
    children: [],
    disabled: false,
    hidden: false,
    className: "",
    addEventListener(type, listener) {
      const callbacks = listeners.get(type) ?? [];
      callbacks.push(listener);
      listeners.set(type, callbacks);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
    },
    click() {
      this.dispatchEvent({ type: "click" });
    },
    remove() {
      this.parent.children = this.parent.children.filter((child) => child !== this);
    },
    appendChild(child) {
      child.parent = this;
      this.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      this[name] = value;
    },
    focus() {},
    contains(target) {
      return target === this || [...controls.values()].includes(target);
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((fn) => fn !== listener),
      );
    },
    querySelector(selector) {
      if (selector.startsWith("#")) {
        if (!this.innerHTML.includes('id="' + selector.slice(1) + '"')) return null;
      } else if (selector !== "textarea" && selector !== "[data-action='delete']") return null;
      if (!controls.has(selector)) controls.set(selector, createReviewUiElement(selector));
      return controls.get(selector);
    },
    getBoundingClientRect() {
      return { top: 0, left: 0, width: 0, height: 0 };
    },
  };
}

async function loadAnnotateGitDiffUiFixture(initialReviewData, windowOverrides = {}) {
  const appSource = await readFile(
    path.join(repoRoot, "extensions/annotate-git-diff/web/app.js"),
    "utf8",
  );
  const elementIds = [
    "annotate-git-diff-data",
    "sidebar",
    "sidebar-title",
    "sidebar-search-input",
    "toggle-sidebar-button",
    "scope-branch-button",
    "scope-commits-button",
    "scope-all-button",
    "commit-picker",
    "commit-list",
    "window-title",
    "repo-root",
    "file-tree",
    "summary",
    "current-file-label",
    "mode-hint",
    "previous-notes",
    "previous-notes-list",
    "file-comments-container",
    "editor-container",
    "diff-editor-host",
    "single-editor-host",
    "refresh-review-button",
    "submit-button",
    "cancel-button",
    "overall-comment-button",
    "file-comment-button",
    "file-collapse-button",
    "toggle-reviewed-button",
    "toggle-unchanged-button",
    "toggle-wrap-button",
    "file-status-badge",
    "file-diff-stats",
    "editor-cover",
    "binary-preview",
    "asset-failure-panel",
    "asset-failure-title",
    "asset-failure-message",
    "asset-failure-detail",
    "paste-error",
  ];
  const elements = new Map(elementIds.map((id) => [id, createReviewUiElement(id)]));
  elements.get("annotate-git-diff-data").textContent = JSON.stringify(initialReviewData);
  const createdElements = [];
  const sentPayloads = [];
  const windowListeners = new Map();
  const window = {
    __reviewAssetConfig: {},
    ...windowOverrides,
    glimpse: {
      send(payload) {
        sentPayloads.push(payload);
      },
      close() {},
    },
    addEventListener(type, listener) {
      const callbacks = windowListeners.get(type) ?? [];
      callbacks.push(listener);
      windowListeners.set(type, callbacks);
    },
  };
  const document = {
    ...createReviewUiElement("document"),
    documentElement: { clientWidth: 1024 },
    body: createReviewUiElement("body"),
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    createElement(tagName) {
      const element = createReviewUiElement(`${tagName}-${createdElements.length}`);
      createdElements.push(element);
      return element;
    },
    querySelectorAll() {
      return [];
    },
  };
  const context = vm.createContext({
    window,
    document,
    alert() {},
    requestAnimationFrame(callback) {
      callback();
    },
    ResizeObserver: undefined,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(appSource, context, { filename: "annotate-git-diff/web/app.js" });
  return {
    context,
    window,
    document,
    elements,
    unload() {
      for (const type of ["beforeunload", "pagehide"]) {
        for (const listener of windowListeners.get(type) ?? []) listener();
      }
    },
    sentPayloads,
    state: vm.runInContext("state", context),
  };
}

async function loadMonacoReview(
  t,
  data = createAnnotateGitDiffState().getReviewWindowDataResults[0],
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let ready;
  let fail;
  function loader(_modules, onReady, onError) {
    ready = onReady;
    fail = onError;
  }
  loader.config = () => {};
  const ui = await loadAnnotateGitDiffUiFixture(data, {
    __reviewAssetConfig: { monacoVsBaseUrl: "/vs" },
    require: loader,
  });
  const pane = {
    onMouseMove() {},
    onMouseLeave() {},
    onMouseDown() {},
    updateOptions() {},
    deltaDecorations: () => [],
    layout() {},
  };
  const diff = {
    getOriginalEditor: () => pane,
    getModifiedEditor: () => pane,
    updateOptions() {},
    layout() {},
    setModel: t.mock.fn(),
    dispose: t.mock.fn(),
  };
  const single = { ...pane, dispose: t.mock.fn() };
  const editor = {
    defineTheme() {},
    setTheme() {},
    createDiffEditor: () => diff,
    create: () => single,
    createModel: () => ({ dispose() {} }),
  };
  ui.window.monaco = { editor };
  return { ...ui, ready, fail, editor, diff, single };
}

for (const stage of ["createDiffEditor", "create", "createModel", "setModel"]) {
  test(`Monaco startup reports a ${stage} failure and keeps the review disabled`, async (t) => {
    const { editor, ready, fail, elements, sentPayloads, window, context, diff, single } =
      await loadMonacoReview(t);
    const target = stage === "setModel" ? diff : editor;
    target[stage] = vm.runInContext('() => { throw new Error("editor startup failed") }', context);
    ready();
    assert.equal(elements.get("editor-container").dataset.assetFailure, "true");
    assert.equal(elements.get("asset-failure-panel")["aria-hidden"], "false");
    assert.match(elements.get("asset-failure-detail").textContent, /editor startup failed/);
    assert.equal(elements.get("submit-button").disabled, true);
    assert.equal(elements.get("file-comment-button").disabled, true);
    if (stage !== "createDiffEditor") assert.equal(diff.dispose.mock.callCount(), 1);
    if (stage === "createModel" || stage === "setModel") {
      assert.equal(single.dispose.mock.callCount(), 1);
      const request = sentPayloads.find((payload) => payload.type === "request-file");
      assert.ok(request);
      window.__reviewReceive({ ...request, type: "file-error", message: "late reply" });
    }
    fail("late loader error");
    t.mock.timers.tick(10000);
    assert.match(elements.get("asset-failure-detail").textContent, /editor startup failed/);
    assert.equal(elements.get("submit-button").disabled, true);
  });
}

test("Monaco reports a missing editor API after the loader signals success", async (t) => {
  const { ready, window, elements } = await loadMonacoReview(t);
  delete window.monaco;
  ready();
  assert.match(elements.get("asset-failure-detail").textContent, /editor API/);
  assert.equal(elements.get("submit-button").disabled, true);
});

test("Monaco ignores a late load after the startup timeout", async (t) => {
  const { ready, elements, diff } = await loadMonacoReview(t);
  t.mock.timers.tick(10000);
  ready();
  assert.match(elements.get("asset-failure-message").textContent, /timed out/);
  assert.equal(diff.setModel.mock.callCount(), 0);
  assert.equal(elements.get("submit-button").disabled, true);
});

test("Monaco mounts the review once and ignores late loader callbacks", async (t) => {
  const { ready, fail, diff, elements } = await loadMonacoReview(t);
  ready();
  fail("late loader error");
  ready();
  t.mock.timers.tick(10000);
  assert.equal(diff.setModel.mock.callCount(), 1);
  assert.equal(elements.get("submit-button").disabled, false);
  assert.match(elements.get("current-file-label").innerHTML, /app\.ts/);
});

for (const removed of [false, true]) {
  test(`working-tree feedback survives refresh when changes ${removed ? "vanish" : "remain"}`, async (t) => {
    const { composeReviewPrompt } = await import("../extensions/annotate-git-diff/prompt.ts");
    const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
    const [file] = data.files;
    const working = {
      sha: "__tlh_working_tree__",
      shortSha: "WT",
      kind: "working-tree",
      subject: "Uncommitted changes",
    };
    const snapshot = { ...data, files: [], commits: [working] };
    const ui = await loadMonacoReview(t, snapshot);
    ui.ready();
    const { state, elements, window, sentPayloads } = ui;
    assert.equal(elements.get("submit-button").disabled, false);
    window.__reviewReceive({
      type: "commit-data",
      sha: working.sha,
      requestId: state.commitRequestIds[working.sha],
      files: [file],
    });
    assert.equal(state.activeFileId, file.id);
    const note = {
      scope: "commits",
      fileId: file.id,
      commitSha: working.sha,
      commitKind: working.kind,
      commitShort: "WT",
    };
    state.comments = [
      { ...note, id: "file", side: "file", startLine: null, endLine: null, body: "Keep file" },
      { ...note, id: "line", side: "modified", startLine: 2, endLine: 2, body: "Keep line" },
    ];
    elements.get("refresh-review-button").click();
    const response = {
      ...snapshot,
      type: "review-data",
      requestId: state.reviewDataRequestId,
      commits: removed ? [] : [working],
    };
    window.__reviewReceive({ ...response, requestId: "stale" });
    assert.equal(state.comments.length, 2);
    window.__reviewReceive(response);
    if (!removed) {
      window.__reviewReceive({
        type: "commit-data",
        sha: working.sha,
        requestId: state.commitRequestIds[working.sha],
        files: [file],
      });
      assert.equal(elements.get("file-comments-container").children.length, 0);
    }
    const list = elements.get("previous-notes-list");
    assert.equal(list.children.length, 2);
    assert.match(list.children[1].innerHTML, /src\/app\.ts/);
    const field = list.children[1].querySelector("textarea");
    field.value = "Revised line";
    field.dispatchEvent({ type: "input" });
    if (removed) list.children[0].querySelector("[data-action='delete']").click();
    else elements.get("submit-button").click();
    ui.unload();
    const submissions = sentPayloads.filter((p) => p.type === "submit");
    assert.equal(submissions.length, 1);
    const [payload] = submissions;
    assert.equal(payload.draft, removed);
    assert.deepEqual(
      Array.from(payload.comments, (c) => c.body),
      removed ? ["Revised line"] : ["Keep file", "Revised line"],
    );
    const prompt = composeReviewPrompt([file], payload);
    assert.match(prompt, /working tree changes.*before refresh.*src\/app\.ts:2 \(new\)/i);
  });
}

function openReviewNote(ui, kind, value) {
  ui.elements.get(kind + "-comment-button").click();
  const popover = ui.document.body.children.at(-1);
  const field = popover.querySelector("#review-popover-text");
  field.value = value;
  field.dispatchEvent({ type: "input" });
  return popover;
}

for (const kind of ["overall", "file"]) {
  test(`Submit keeps an unsaved ${kind} note open and close recovers it as a draft`, async (t) => {
    const ui = await loadMonacoReview(t);
    ui.ready();
    assert.equal(ui.elements.get(kind + "-comment-button").disabled, false);
    assert.equal(ui.elements.get("submit-button").disabled, false);
    ui.sentPayloads.length = 0;
    ui.state.overallComment = "saved";
    const popover = openReviewNote(ui, kind, "pending");
    const submit = ui.elements.get("submit-button");
    ui.document.dispatchEvent({ type: "mousedown", target: submit });
    submit.click();
    assert.equal(ui.sentPayloads.length, 0);
    assert.equal(ui.document.body.children[0], popover);
    assert.match(popover.querySelector("#review-popover-warning").textContent, /Save or cancel/);
    ui.unload();
    assert.equal(ui.sentPayloads.length, 1);
    const [draft] = ui.sentPayloads;
    assert.equal(draft.draft, true);
    assert.equal(draft.overallComment, kind === "overall" ? "pending" : "saved");
    if (kind === "file") assert.equal(draft.comments[0].body, "pending");
  });
}

for (const action of ["cancel", "save"]) {
  test(`explicit popover ${action} settles edits before Submit`, async (t) => {
    const ui = await loadMonacoReview(t);
    ui.ready();
    assert.equal(ui.elements.get("submit-button").disabled, false);
    ui.sentPayloads.length = 0;
    ui.state.overallComment = "old";
    openReviewNote(ui, "overall", "new")
      .querySelector("#review-popover-" + action)
      .click();
    ui.elements.get("submit-button").click();
    ui.unload();
    assert.equal(ui.sentPayloads.length, 1);
    assert.equal(ui.sentPayloads[0].draft, false);
    assert.equal(ui.sentPayloads[0].overallComment, action === "save" ? "new" : "old");
  });
}

test("close shortcut recovers an unfinished note even without an unload event", async (t) => {
  const ui = await loadClipboardReview(t);
  openReviewNote(ui, "overall", "unfinished");
  const draft = ui.press("w");
  assert.equal(draft?.draft, true);
  assert.equal(draft.overallComment, "unfinished");
  ui.unload();
  assert.equal(ui.sentPayloads.filter((p) => p.type === "submit").length, 1);
});

test("recovery keeps the original file target when refresh changes the selected commit", async (t) => {
  const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
  const wt = {
    sha: "__tlh_working_tree__",
    shortSha: "WT",
    kind: "working-tree",
    subject: "Uncommitted changes",
  };
  const ui = await loadMonacoReview(t, { ...data, files: [], commits: [wt] });
  ui.ready();
  ui.window.__reviewReceive({
    type: "commit-data",
    sha: wt.sha,
    requestId: ui.state.commitRequestIds[wt.sha],
    files: data.files,
  });
  ui.elements.get("refresh-review-button").click();
  assert.equal(ui.elements.get("file-comment-button").disabled, false);
  openReviewNote(ui, "file", "check target");
  ui.window.__reviewReceive({
    ...data,
    type: "review-data",
    requestId: ui.state.reviewDataRequestId,
    commits: [{ sha: "abc", kind: "commit", subject: "other" }],
  });
  ui.unload();
  const draft = ui.sentPayloads.find((p) => p.type === "submit");
  assert.equal(draft?.comments[0].commitSha, wt.sha);
  assert.equal(draft.comments[0].beforeRefresh, true);
});

test("the unfiltered tree opens both sides of file/directory replacements", async () => {
  const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
  for (const [first, second] of [
    ["deleted", "added"],
    ["added", "deleted"],
  ]) {
    const files = ["x", "x/y"].map((path, i) => ({
      ...data.files[0],
      id: "id-" + path,
      path,
      gitDiff: { displayPath: path, status: i ? second : first },
    }));
    for (const order of [files, files.toReversed()]) {
      const ui = await loadAnnotateGitDiffUiFixture({ ...data, files: order });
      const rows = () => ui.elements.get("file-tree").children;
      const leaves = () => rows().filter((row) => row.dataset.selected != null);
      assert.equal(leaves().length, 2);
      for (const path of ["x/y", "x"]) {
        const label = path.split("/").at(-1);
        leaves()
          .find((row) => row.innerHTML.includes(">" + label + "</span>"))
          .click();
        assert.equal(ui.state.activeFileId, "id-" + path);
        assert.equal(leaves().filter((row) => row.dataset.selected === "true").length, 1);
      }
      assert.deepEqual(
        ui.sentPayloads.filter((p) => p.type === "request-file").map((p) => p.fileId),
        ["id-x/y", "id-x"],
      );
      rows()[0].click();
      assert.equal(leaves().length, 1);
      assert.match(leaves()[0].innerHTML, />x<\/span>/);
    }
  }
});

for (const modifier of ["ctrlKey", "metaKey"]) {
  test(`the note hint matches ${modifier}+Enter and plain Enter stays multiline`, async (t) => {
    const ui = await loadMonacoReview(t);
    ui.ready();
    assert.equal(ui.elements.get("overall-comment-button").disabled, false);
    const popover = openReviewNote(ui, "overall", "line one\nline two");
    const enter = (keys) => {
      const event = new Event("keydown", { cancelable: true });
      ui.document.dispatchEvent(Object.assign(event, { key: "Enter", ...keys }));
      return event.defaultPrevented;
    };
    assert.equal(enter({}), false);
    assert.equal(enter({ shiftKey: true }), false);
    assert.equal(ui.state.overallComment, "");
    assert.equal(enter({ [modifier]: true }), true);
    assert.equal(ui.state.overallComment, "line one\nline two");
    assert.match(popover.innerHTML, /Ctrl\/⌘ \+ Enter to save/);
  });
}

test("diff badges count terminated lines without discarding real blank lines", async (t) => {
  const { ready, state, window, elements, sentPayloads } = await loadMonacoReview(t);
  ready();
  const request = sentPayloads.find((p) => p.type === "request-file");
  const stats = elements.get("file-diff-stats");
  for (const [originalContent, modifiedContent, expected] of [
    ["a", "", "−1"],
    ["a\n", "", "−1"],
    ["a\r\n", "", "−1"],
    ["\n", "", "−1"],
    ["a\n\n", "", "−2"],
    ["", "", null],
    ["a", "a\n", null],
    ["a\n", "a\n\n", "+1"],
  ]) {
    state.pendingRequestIds["branch:" + request.fileId] = request.requestId;
    window.__reviewReceive({
      ...request,
      type: "file-data",
      kind: "text",
      originalContent,
      modifiedContent,
    });
    assert.equal(stats.style.display === "none", expected === null);
    if (expected !== null) {
      const sign = expected.startsWith("+") ? "plus" : "minus";
      assert.equal(stats.innerHTML, `<span class="gh-diff-stats-${sign}">${expected}</span>`);
    }
  }
});

for (const stage of ["frame", "timer"]) {
  test(`late diff ${stage} cannot reveal a replacement model or dispose its listener`, async (t) => {
    const { diff, ready, sentPayloads, window, context, elements } = await loadMonacoReview(t);
    const frames = [];
    context.requestAnimationFrame = (callback) => frames.push(callback);
    const flushFrames = () => {
      while (frames.length) frames.shift()();
    };
    const listeners = [];
    diff.onDidUpdateDiff = (notify) => {
      const listener = { notify, dispose: t.mock.fn() };
      listeners.push(listener);
      return listener;
    };
    ready();
    const [placeholder] = listeners;
    placeholder.notify();
    if (stage === "timer") flushFrames();
    const request = sentPayloads.find((p) => p.type === "request-file");
    window.__reviewReceive({
      ...request,
      type: "file-data",
      kind: "text",
      originalContent: "old",
      modifiedContent: "new",
    });
    const current = listeners[1];
    assert.equal(placeholder.dispose.mock.callCount(), 1);
    flushFrames();
    t.mock.timers.tick(100);
    if (stage === "frame") {
      current.notify();
      flushFrames();
      t.mock.timers.tick(39);
    } else {
      t.mock.timers.tick(499);
    }
    const cover = elements.get("editor-cover");
    assert.equal(cover.dataset.active, "true");
    assert.equal(current.dispose.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.equal(cover.dataset.active, "false");
    assert.equal(current.dispose.mock.callCount(), 1);
  });
}

test("added files restore both scroll axes independently of the diff and All Files panes", async (t) => {
  const { diff, single, ready, elements, context, state } = await loadMonacoReview(t);
  const files = vm.runInContext("reviewData.files", context);
  const [base] = files;
  const added = {
    ...base,
    id: "added",
    path: "new.txt",
    gitDiff: { status: "added", displayPath: "new.txt" },
  };
  files.push(added);
  for (const scope of ["branch", "all"]) {
    for (const file of files)
      state.fileContents[scope + ":" + file.id] = {
        kind: "text",
        originalContent: "old",
        modifiedContent: "new",
      };
  }
  function scrollable(pane) {
    return Object.assign(pane, {
      top: 0,
      left: 0,
      getScrollTop() {
        return this.top;
      },
      getScrollLeft() {
        return this.left;
      },
      setScrollTop(value) {
        this.top = value;
      },
      setScrollLeft(value) {
        this.left = value;
      },
      setModel() {
        this.top = 0;
        this.left = 0;
      },
    });
  }
  const modified = scrollable(diff.getModifiedEditor());
  scrollable(single);
  let onSizeChange;
  single.onDidContentSizeChange = (listener) => {
    onSizeChange = listener;
    return {
      dispose() {
        onSizeChange = undefined;
      },
    };
  };
  single.setScrollLeft = (value) => {
    single.left = single.measured ? value : 0;
  };
  state.wrapLines = false;
  diff.setModel = () => modified.setModel();
  const pick = (index) =>
    elements
      .get("file-tree")
      .children.filter((row) => row.dataset.selected != null)
      [index].click();
  vm.runInContext("renderTree()", context);
  ready();
  modified.top = 406;
  modified.left = 81;
  pick(1);
  assert.equal(state.activeFileId, "added");
  single.top = 712;
  single.left = 104;
  pick(0);
  assert.deepEqual([modified.top, modified.left], [406, 81]);
  pick(1);
  t.mock.timers.tick(100);
  single.measured = true;
  onSizeChange?.({ contentWidthChanged: true });
  assert.deepEqual([single.top, single.left], [712, 104]);
  assert.equal(onSizeChange, undefined);
  elements.get("scope-all-button").click();
  pick(1);
  assert.deepEqual([modified.top, modified.left], [0, 0]);
});

test("file collapse announces the action available after each toggle", async (t) => {
  const { ready, elements } = await loadMonacoReview(t);
  ready();
  const button = elements.get("file-collapse-button");
  for (const expanded of [false, true, false, true]) {
    button.click();
    const action = expanded ? "Collapse file" : "Expand file";
    assert.equal(elements.get("editor-container").style.display !== "none", expanded);
    assert.equal(button.title, action);
    assert.equal(button["aria-label"], action);
    assert.equal(button["aria-expanded"], String(expanded));
  }
});

test("packaged Tailwind generates the selected scope and popover colors", async (t) => {
  const ui = await loadMonacoReview(t);
  ui.ready();
  const popover = openReviewNote(ui, "overall", "note");
  const classes = [
    ui.elements.get("scope-branch-button").className,
    ui.elements.get("scope-all-button").className,
    ...Array.from(popover.innerHTML.matchAll(/class="([^"]+)"/g), (m) => m[1]),
  ];
  const html = await readFile(
    path.join(repoRoot, "extensions/annotate-git-diff/web/index.html"),
    "utf8",
  );
  const styles = Array.from(
    html.matchAll(/<style type="text\/tailwindcss">([\s\S]*?)<\/style>/g),
    (m) => ({ textContent: m[1] }),
  );
  const output = {};
  const document = {
    head: { append() {} },
    documentElement: {},
    createElement: () => output,
    querySelectorAll(selector) {
      if (selector === 'style[type="text/tailwindcss"]') return styles;
      if (selector === "[class]")
        return classes.map((value) => ({ classList: value.split(/\s+/) }));
      return [];
    },
  };
  const runtime = await readFile(
    path.join(repoRoot, "node_modules/@tailwindcss/browser/dist/index.global.js"),
    "utf8",
  );
  vm.runInNewContext(runtime, {
    document,
    MutationObserver: class {
      observe() {}
    },
    performance,
    console,
    URL,
    TextEncoder,
    TextDecoder,
    Node: { ELEMENT_NODE: 1 },
  });
  await flushAsyncWork();
  const css = output.textContent;
  assert.ok(css.includes(".text-white"));
  for (const rule of [
    ".text-review-success ",
    ".bg-review-success-emphasis ",
    ".bg-review-success-emphasis\\/15",
    ".border-review-success-emphasis\\/40",
    ".text-review-subtle ",
  ])
    assert.ok(css.includes(rule), rule);

  // Tailwind 4.3.2 nests &:hover around the media query. 4.3.3 flattens the selector.
  const rules = css.replace(/\s+/g, " ");
  for (const color of ["success", "panel-hover"]) {
    const selector = `.hover\\:bg-review-${color}`;
    const background = `background-color: var(--color-review-${color});`;
    assert.ok(
      rules.includes(`${selector}:hover { ${background}`) ||
        rules.includes(`${selector} { &:hover { @media (hover: hover) { ${background}`),
      `Expected ${selector} to apply ${background} on hover`,
    );
  }
});

async function loadClipboardReview(t) {
  const ui = await loadMonacoReview(t);
  ui.ready();
  const html = await readFile(
    path.join(repoRoot, "extensions/annotate-git-diff/web/index.html"),
    "utf8",
  );
  const bridge = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].find(
    ([, source]) => source.includes("clipboard-write"),
  );
  assert.ok(bridge, "Missing clipboard script in the review template");
  class Textarea extends EventTarget {
    value = "keep this review";
    selectionStart = 5;
    selectionEnd = 10;
    isConnected = true;
  }
  const field = new Textarea();
  const input = t.mock.fn();
  field.addEventListener("input", input);
  ui.document.activeElement = field;
  Object.assign(ui.context, {
    HTMLTextAreaElement: Textarea,
    HTMLInputElement: class {},
    Event,
    navigator: {},
  });
  vm.runInContext(bridge[1], ui.context);
  function press(key = "x") {
    const index = ui.sentPayloads.length;
    const event = new Event("keydown", { cancelable: true });
    ui.document.dispatchEvent(Object.assign(event, { key, metaKey: true }));
    assert.ok(event.defaultPrevented);
    return ui.sentPayloads[index];
  }
  function reply(request, result) {
    if (request.type === "clipboard-read") {
      ui.window.__reviewReceive({
        type: "clipboard-data",
        requestId: request.requestId,
        text: result,
      });
      return;
    }
    ui.window.__reviewReceive({
      type: "clipboard-write-result",
      requestId: request.requestId,
      success: result,
    });
  }
  return { ...ui, Textarea, field, input, press, reply };
}

test("Cut waits for the host write and preserves a comment on failure", async (t) => {
  const win = createMockWindow();
  const state = createAnnotateGitDiffState({
    windows: [win],
    clipboardWriteError: new Error("denied"),
  });
  const { pi, commands } = createExtensionHarness();
  const extension = await loadAnnotateGitDiffExtension(state);
  extension(pi);
  const { ctx } = createCommandContext();
  await commands.get("annotate-git-diff").handler({}, ctx);
  t.after(() => win.emit("message", { type: "cancel" }));
  const { field, input, press, window } = await loadClipboardReview(t);
  for (const success of [false, true]) {
    if (success) state.clipboardWriteError = null;
    const request = press();
    assert.equal(field.value, "keep this review");
    win.emit("message", request);
    assert.equal(state.clipboardWrites.at(-1), "this ");
    const response = parseReviewWindowMessage(win.sendCalls.at(-1));
    assert.equal(response.requestId, request.requestId);
    assert.equal(response.success, success);
    window.__reviewReceive(response);
    await flushAsyncWork();
    assert.equal(field.value, success ? "keep review" : "keep this review");
    assert.equal(input.mock.callCount(), success ? 1 : 0);
  }
  assert.equal(field.selectionStart, 5);
  assert.equal(field.selectionEnd, 5);
});

test("Cut ignores superseded, malformed and expired write confirmations", async (t) => {
  const { field, input, press, reply } = await loadClipboardReview(t);
  const first = press();
  const second = press();
  assert.notEqual(first.requestId, second.requestId);
  reply(first, true);
  reply(second, "true");
  await flushAsyncWork();
  const beforeCopy = press();
  const copy = press("c");
  assert.equal(copy.text, "this ");
  assert.equal(copy.requestId, undefined);
  reply(beforeCopy, true);
  const expired = press();
  t.mock.timers.tick(30000);
  reply(expired, true);
  await flushAsyncWork();
  assert.equal(field.value, "keep this review");
  assert.equal(input.mock.callCount(), 0);
});

for (const [action, key, result] of [
  ["Cut", "x", true],
  ["Paste", "v", "new text"],
]) {
  test(`${action} leaves both comments alone if focus moves before the reply`, async (t) => {
    const { Textarea, field, document, press, reply, input } = await loadClipboardReview(t);
    const request = press(key);
    const other = new Textarea();
    other.addEventListener("input", input);
    document.activeElement = other;
    reply(request, result);
    await flushAsyncWork();
    assert.equal(field.value, "keep this review");
    assert.equal(other.value, "keep this review");
    assert.equal(input.mock.callCount(), 0);
  });

  test(`${action} ignores a reply if the field or selection changed`, async (t) => {
    const { Textarea, document, press, reply } = await loadClipboardReview(t);
    for (const change of [
      { value: "keep this change" },
      { selectionStart: 0 },
      { selectionEnd: 12 },
      { readOnly: true },
      { disabled: true },
      { isConnected: false },
    ]) {
      const target = new Textarea();
      document.activeElement = target;
      const request = press(key);
      Object.assign(target, change);
      reply(request, result);
      await flushAsyncWork();
      assert.equal(target.value, change.value ?? "keep this review");
    }
  });
}

test("Paste accepts a delayed host reply within the clipboard command time limit", async (t) => {
  const { field, input, press, reply, elements } = await loadClipboardReview(t);
  const request = press("v");
  assert.equal(request.type, "clipboard-read");
  t.mock.timers.tick(14_900);
  assert.equal(field.value, "keep this review");
  reply(request, "my ");
  await flushAsyncWork();
  t.mock.timers.tick(2_000);
  await flushAsyncWork();
  assert.equal(elements.get("paste-error").textContent, "");
  assert.equal(field.value, "keep my review");
  assert.equal(field.selectionStart, 8);
  assert.equal(field.selectionEnd, 8);
  assert.equal(input.mock.callCount(), 1);
});

test("Paste reports a timeout and ignores a reply that arrives after it", async (t) => {
  const { field, input, press, reply, elements } = await loadClipboardReview(t);
  const request = press("v");
  t.mock.timers.tick(16_000);
  await flushAsyncWork();
  assert.match(elements.get("paste-error").textContent, /timed out/i);
  reply(request, "too late");
  await flushAsyncWork();
  assert.equal(field.value, "keep this review");
  assert.equal(input.mock.callCount(), 0);
  t.mock.timers.tick(8_000);
  assert.equal(elements.get("paste-error").textContent, "");
});

test("Paste shows the host error and stays silent on an empty clipboard", async (t) => {
  const { field, input, press, reply, window, elements } = await loadClipboardReview(t);
  const { requestId } = press("v");
  window.__reviewReceive({
    type: "clipboard-data",
    requestId,
    text: "",
    message: "Permission denied",
  });
  await flushAsyncWork();
  const error = elements.get("paste-error");
  assert.match(error.textContent, /Permission denied/);
  reply(press("v"), "");
  await flushAsyncWork();
  assert.equal(error.textContent, "");
  assert.equal(field.value, "keep this review");
  assert.equal(input.mock.callCount(), 0);
});

test("Paste reports a browser permission rejection without changing the selection", async (t) => {
  const { context, field, input, press, window, elements } = await loadClipboardReview(t);
  delete window.glimpse;
  context.navigator.clipboard = {
    readText: async () => {
      throw new Error("Permission denied");
    },
  };
  press("v");
  await flushAsyncWork();
  assert.match(elements.get("paste-error").textContent, /Permission denied/);
  assert.equal(field.value, "keep this review");
  assert.equal(field.selectionStart, 5);
  assert.equal(field.selectionEnd, 10);
  assert.equal(input.mock.callCount(), 0);
});

test("Paste reports unavailable browser access and times out a stalled browser read", async (t) => {
  const { context, field, input, press, window, elements } = await loadClipboardReview(t);
  delete window.glimpse;
  const error = elements.get("paste-error");
  press("v");
  await flushAsyncWork();
  assert.match(error.textContent, /unavailable/i);
  const read = createDeferred();
  context.navigator.clipboard = { readText: () => read.promise };
  press("v");
  t.mock.timers.tick(16_000);
  await flushAsyncWork();
  assert.match(error.textContent, /timed out/i);
  read.resolve("too late");
  await flushAsyncWork();
  assert.equal(field.value, "keep this review");
  assert.equal(input.mock.callCount(), 0);
});

test("Paste from the browser clipboard only inserts at an unchanged caret", async (t) => {
  const { context, field, input, press, window } = await loadClipboardReview(t);
  delete window.glimpse;
  field.selectionEnd = field.selectionStart;
  const read = createDeferred();
  context.navigator.clipboard = { readText: () => read.promise };
  press("v");
  field.selectionStart = field.selectionEnd = 0;
  read.resolve("please ");
  await flushAsyncWork();
  assert.equal(field.value, "keep this review");
  assert.equal(input.mock.callCount(), 0);
  press("v");
  await flushAsyncWork();
  assert.equal(field.value, "please keep this review");
  assert.equal(input.mock.callCount(), 1);
});

test("Paste into editable content checks the original caret before inserting", async (t) => {
  const { document, window, press, reply } = await loadClipboardReview(t);
  const node = { textContent: "review" };
  document.activeElement = {
    isContentEditable: true,
    isConnected: true,
    textContent: node.textContent,
    contains: (child) => child === node,
  };
  const selection = {
    rangeCount: 1,
    anchorNode: node,
    focusNode: node,
    anchorOffset: 0,
    focusOffset: 0,
    toString: () => "",
  };
  window.getSelection = () => selection;
  const commands = [];
  document.execCommand = (...args) => commands.push(args);
  const request = press("v");
  selection.anchorOffset = selection.focusOffset = 2;
  reply(request, "stale");
  await flushAsyncWork();
  assert.deepEqual(commands, []);
  reply(press("v"), "new");
  await flushAsyncWork();
  assert.deepEqual(commands, [["insertText", false, "new"]]);
});

test("Cut only removes text after the browser clipboard write resolves", async (t) => {
  const { context, field, press, window } = await loadClipboardReview(t);
  delete window.glimpse;
  press();
  assert.equal(field.value, "keep this review");
  for (const success of [false, true]) {
    const write = createDeferred();
    context.navigator.clipboard = { writeText: () => write.promise };
    press();
    assert.equal(field.value, "keep this review");
    if (success) write.resolve();
    else write.reject(new Error("denied"));
    await flushAsyncWork();
    assert.equal(field.value, success ? "keep review" : "keep this review");
  }
});

test(
  "annotate-last-message command orchestration covers UI guards, shutdown cleanup, and prompt flows",
  { concurrency: false },
  async (t) => {
    await t.test(
      "guards UI access, blocks concurrent windows, and suppresses late results after shutdown",
      async () => {
        const firstWindow = createMockWindow("first-window");
        const secondWindow = createMockWindow("second-window");
        const state = createAnnotateLastMessageState({
          windows: [firstWindow, secondWindow],
        });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx: noUiCtx, notifications: noUiNotifications } = createCommandContext({
          hasUI: false,
          mode: "rpc",
        });
        const { ctx: rpcCtx, notifications: rpcNotifications } = createCommandContext({
          hasUI: true,
          mode: "rpc",
        });
        const { ctx, notifications, pasted } = createCommandContext({ editorText: "Seed prompt" });

        await handler({}, noUiCtx);
        await handler({}, rpcCtx);
        assert.deepEqual(noUiNotifications, [
          { message: "annotate-last-message requires interactive mode.", level: "error" },
        ]);
        assert.deepEqual(rpcNotifications, [
          { message: "annotate-last-message requires interactive mode.", level: "error" },
        ]);
        assert.equal(state.openCalls.length, 0);

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 1);
        assert.deepEqual(state.openCalls[0], {
          html: "<html>annotate-last-message</html>",
          options: { width: 1440, height: 980, title: "annotate last message" },
        });
        assert.equal(state.buildHtmlCalls.length, 1);
        assert.equal(state.buildHtmlCalls[0].data, state.findResult.data);
        assert.equal(state.buildHtmlCalls[0].theme, ctx.ui.theme);
        assert.deepEqual(notifications, [
          { message: "Opened native annotation window.", level: "info" },
        ]);

        await handler({}, ctx);
        assert.deepEqual(notifications.at(-1), {
          message: "A last-message annotation window is already open.",
          level: "warning",
        });

        await shutdownHandler({}, ctx);
        assert.equal(firstWindow.closeCalls, 1);

        firstWindow.emit("message", {
          type: "submit",
          overallComment: "late feedback",
          inlineComments: [],
          sectionComments: [],
        });
        await flushAsyncWork();
        assert.deepEqual(sentUserMessages, []);
        assert.deepEqual(pasted, []);
        assert.equal(notifications.length, 2);

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 2);
        secondWindow.emit("message", { type: "cancel" });
        await flushAsyncWork();
        assert.equal(secondWindow.closeCalls, 1);
        assert.deepEqual(notifications.slice(-2), [
          { message: "Opened native annotation window.", level: "info" },
          { message: "Annotation cancelled.", level: "info" },
        ]);
      },
    );

    await t.test(
      "releases a closed window after 250 ms and accepts one final submission during grace",
      async (t) => {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const closedWindow = createMockWindow("closed-window");
        const reopened = createMockWindow("reopened-window");
        const state = createAnnotateLastMessageState({ windows: [closedWindow, reopened] });
        const { pi, commands, sentUserMessages } = createExtensionHarness();
        (await loadAnnotateLastMessageExtension(state))(pi);
        const handler = commands.get("annotate-last-message").handler;
        const { ctx, pasted } = createCommandContext();
        const feedback = {
          type: "submit",
          overallComment: "Final note",
          inlineComments: [],
          sectionComments: [],
        };

        await handler({}, ctx);
        closedWindow.emit("closed");
        t.mock.timers.tick(250);
        await flushAsyncWork();
        assert.equal(closedWindow.listenerCount("message"), 0);
        assert.equal(closedWindow.listenerCount("closed"), 0);
        closedWindow.emit("message", feedback);
        await flushAsyncWork();
        assert.deepEqual(sentUserMessages, []);
        assert.deepEqual(pasted, []);

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 2);
        reopened.emit("closed");
        t.mock.timers.tick(249);
        reopened.emit("message", feedback);
        reopened.emit("message", feedback);
        t.mock.timers.tick(1);
        await flushAsyncWork();
        assert.equal(reopened.listenerCount("message"), 0);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE LAST MESSAGE PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(pasted, []);
      },
    );

    await t.test(
      "suppresses a settled explicit result when shutdown races its delivery",
      async () => {
        const raceWindow = createMockWindow("settled-before-shutdown-window");
        const state = createAnnotateLastMessageState({ windows: [raceWindow] });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        raceWindow.emit("message", {
          type: "submit",
          overallComment: "The result settled before shutdown.",
          inlineComments: [],
          sectionComments: [],
        });
        const shutdown = shutdownHandler({}, ctx);
        await shutdown;
        await flushAsyncWork();

        assert.equal(raceWindow.closeCalls, 1);
        assert.deepEqual(sentUserMessages, []);
        assert.deepEqual(pasted, []);
        assert.deepEqual(notifications, [
          { message: "Opened native annotation window.", level: "info" },
        ]);
      },
    );

    await t.test(
      "settles accepted last-message submits before synchronous native close failures",
      async () => {
        const window = createMockWindow("sync-close-error-last-message-window");
        window.closeError = new Error("native close failed");
        const state = createAnnotateLastMessageState({ windows: [window] });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const { ctx, notifications } = createCommandContext();
        await handler({}, ctx);
        window.emit("message", {
          type: "submit",
          overallComment: "Accepted despite close failure.",
          inlineComments: [],
          sectionComments: [],
        });
        await flushAsyncWork();

        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE LAST MESSAGE PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.equal(
          notifications.some((notification) => notification.level === "error"),
          false,
        );
      },
    );

    await t.test("keeps stale drafts open until the original reply is current again", async () => {
      const window = createMockWindow();
      const state = createAnnotateLastMessageState({ windows: [window] });
      const { pi, commands, sentUserMessages } = createExtensionHarness();
      (await loadAnnotateLastMessageExtension(state))(pi);
      const source = state.findResult;
      const originalBranch = [{ id: source.entryId }];
      const otherBranch = [{ id: "reply-b" }];
      const { ctx } = createCommandContext({ branch: originalBranch });
      await commands.get("annotate-last-message").handler({}, ctx);
      assert.deepEqual(state.lookupBranches, [originalBranch]);
      const submit = {
        type: "submit",
        overallComment: "Shorten it",
        inlineComments: [],
        sectionComments: [],
      };
      for (const [branch, result] of [
        [otherBranch, { ...source, entryId: "reply-b" }],
        [[], { ok: false, code: "missing" }],
      ]) {
        ctx.sessionManager.getBranch = () => branch;
        state.findResult = result;
        window.emit("message", submit);
        await flushAsyncWork();
        assert.equal(window.closeCalls, 0);
        assert.equal(sentUserMessages.length, 0);
        assert.match(window.sendCalls.at(-1), /original reply/);
      }
      ctx.sessionManager.getBranch = () => originalBranch;
      state.findResult = source;
      window.emit("message", submit);
      await flushAsyncWork();
      assert.deepEqual(state.lookupBranches, [originalBranch, otherBranch, [], originalBranch]);
      assert.equal(window.closeCalls, 1);
      assert.equal(sentUserMessages.length, 1);
      assert.equal(state.composeCalls[0].payload.overallComment, "Shorten it");
    });

    await t.test(
      "sends composed prompts once via follow-up and reports blank submits without editing",
      async () => {
        const submitWindow = createMockWindow("submit-window");
        const blankWindow = createMockWindow("blank-window");
        const invalidWindow = createMockWindow("invalid-window");
        const state = createAnnotateLastMessageState({
          windows: [submitWindow, blankWindow, invalidWindow],
        });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        submitWindow.emit("message", {
          type: "submit",
          overallComment: "Tighten the recommendation.",
          inlineComments: [],
          sectionComments: [],
        });
        await flushAsyncWork();
        submitWindow.emit("message", {
          type: "submit",
          overallComment: "Duplicate feedback must not send.",
          inlineComments: [],
          sectionComments: [],
        });
        await flushAsyncWork();

        assert.equal(submitWindow.closeCalls, 1);
        assert.deepEqual(pasted, []);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE LAST MESSAGE PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(state.composeCalls, [
          {
            sourceData: state.findResult.data,
            payload: {
              type: "submit",
              overallComment: "Tighten the recommendation.",
              inlineComments: [],
              sectionComments: [],
            },
          },
        ]);
        assert.deepEqual(notifications.slice(-2), [
          { message: "Opened native annotation window.", level: "info" },
          { message: "Annotation feedback sent to the agent.", level: "info" },
        ]);

        await handler({}, ctx);
        blankWindow.emit("message", {
          type: "submit",
          overallComment: "   ",
          inlineComments: [],
          sectionComments: [],
        });
        await flushAsyncWork();

        assert.equal(blankWindow.closeCalls, 1);
        assert.deepEqual(pasted, []);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE LAST MESSAGE PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(notifications.slice(-2), [
          { message: "Opened native annotation window.", level: "info" },
          { message: "No annotation feedback submitted.", level: "info" },
        ]);

        await handler({}, ctx);
        invalidWindow.emit("message", {
          type: "submit",
          overallComment: "Invalid inline comment must be ignored.",
          inlineComments: [{ body: "missing line number" }],
          sectionComments: [],
        });
        await flushAsyncWork();
        assert.equal(invalidWindow.closeCalls, 0);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE LAST MESSAGE PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(pasted, []);

        await shutdownHandler({}, ctx);
      },
    );

    await t.test(
      "surfaces lookup, launch, and runtime errors without editing the editor",
      async () => {
        const runtimeWindow = createMockWindow("runtime-window");
        const state = createAnnotateLastMessageState({
          windows: [runtimeWindow],
          findResult: {
            ok: false,
            code: "empty",
            message: "Latest assistant message has no text to annotate.",
          },
        });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        assert.deepEqual(notifications, [
          { message: "Latest assistant message has no text to annotate.", level: "error" },
        ]);
        assert.deepEqual(pasted, []);
        assert.equal(state.openCalls.length, 0);

        state.findResult = createAnnotateLastMessageState().findResult;
        await handler({}, ctx);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Opened native annotation window.", level: "info" },
        ]);

        runtimeWindow.emit("error", new Error("native window crashed"));
        await flushAsyncWork();

        assert.equal(runtimeWindow.closeCalls, 1);
        assert.deepEqual(pasted, []);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Annotation failed: native window crashed", level: "error" },
        ]);

        state.windows.length = 0;
        await handler({}, ctx);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Annotation failed: No mock window queued", level: "error" },
        ]);
      },
    );

    await t.test(
      "blocks concurrent native startup and closes a window that opens after shutdown",
      async () => {
        const gate = createDeferred();
        const startupWindow = createMockWindow("delayed-startup-window");
        const state = createAnnotateLastMessageState({
          windows: [startupWindow],
          openGate: gate.promise,
        });
        const extension = await loadAnnotateLastMessageExtension(state);
        const { pi, commands, handlers } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-last-message").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext();
        const opening = handler({}, ctx);
        await flushAsyncWork();

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 1);
        assert.deepEqual(notifications, [
          { message: "A last-message annotation window is already open.", level: "warning" },
        ]);

        await shutdownHandler({}, ctx);
        gate.resolve();
        await opening;

        assert.equal(startupWindow.closeCalls, 1);
        assert.deepEqual(pasted, []);
        assert.deepEqual(notifications, [
          { message: "A last-message annotation window is already open.", level: "warning" },
        ]);
      },
    );
  },
);

test(
  "annotate-git-diff command orchestration covers guards, watcher cleanup, prompts, and window helpers",
  { concurrency: false },
  async (t) => {
    await t.test(
      "guards UI access, blocks concurrent review windows, and cleans up watchers on shutdown",
      async () => {
        const firstReviewWindow = createMockWindow("first-review-window");
        const secondReviewWindow = createMockWindow("second-review-window");
        const state = createAnnotateGitDiffState({
          windows: [firstReviewWindow, secondReviewWindow],
          getReviewWindowDataResults: [
            {
              repoRoot: "/repo",
              files: [
                {
                  id: "file-1",
                  path: "src/app.ts",
                  worktreeStatus: "modified",
                  hasWorkingTreeFile: true,
                  gitDiff: {
                    status: "modified",
                    oldPath: "src/app.ts",
                    newPath: "src/app.ts",
                    displayPath: "src/app.ts",
                  },
                  kind: "text",
                  mimeType: null,
                },
              ],
              commits: [],
              branchBaseRef: "origin/main",
              branchMergeBaseSha: "abc123",
              repositoryHasHead: true,
            },
            {
              repoRoot: "/repo",
              files: [
                {
                  id: "file-2",
                  path: "src/feature.ts",
                  worktreeStatus: "modified",
                  hasWorkingTreeFile: true,
                  gitDiff: {
                    status: "modified",
                    oldPath: "src/feature.ts",
                    newPath: "src/feature.ts",
                    displayPath: "src/feature.ts",
                  },
                  kind: "text",
                  mimeType: null,
                },
              ],
              commits: [],
              branchBaseRef: "origin/main",
              branchMergeBaseSha: "def456",
              repositoryHasHead: true,
            },
          ],
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx: noUiCtx, notifications: noUiNotifications } = createCommandContext({
          hasUI: false,
          mode: "rpc",
        });
        const { ctx: rpcCtx, notifications: rpcNotifications } = createCommandContext({
          hasUI: true,
          mode: "rpc",
        });
        const { ctx, notifications, pasted } = createCommandContext();

        await handler({}, noUiCtx);
        await handler({}, rpcCtx);
        assert.deepEqual(noUiNotifications, [
          { message: "annotate-git-diff requires interactive mode.", level: "error" },
        ]);
        assert.deepEqual(rpcNotifications, [
          { message: "annotate-git-diff requires interactive mode.", level: "error" },
        ]);
        assert.equal(state.openCalls.length, 0);

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 1);
        assert.deepEqual(state.openCalls[0], {
          html: "<html>annotate-git-diff</html>",
          options: { width: 1680, height: 1020, title: "annotate-git-diff" },
        });
        assert.deepEqual(notifications, [
          { message: "Opened native review window.", level: "info" },
        ]);
        assert.equal(state.watchers.length, 1);
        assert.equal(state.watchers[0].repoRoot, "/repo");
        assert.equal(state.watchers[0].disposed, false);

        await handler({}, ctx);
        assert.deepEqual(notifications.at(-1), {
          message: "A review window is already open.",
          level: "warning",
        });

        await shutdownHandler({}, ctx);
        assert.equal(firstReviewWindow.closeCalls, 1);
        assert.equal(state.disposedWatchers, 1);
        assert.equal(state.disposedUiServers, 1);
        assert.equal(state.uiServers[0].disposed, true);
        assert.equal(state.watchers[0].disposed, true);

        firstReviewWindow.emit("message", {
          type: "submit",
          overallComment: "late feedback",
          comments: [],
          draft: false,
        });
        await flushAsyncWork();
        assert.deepEqual(pasted, []);
        assert.deepEqual(sentUserMessages, []);
        assert.equal(notifications.length, 2);

        await handler({}, ctx);
        assert.equal(state.openCalls.length, 2);
        secondReviewWindow.emit("message", { type: "cancel" });
        await flushAsyncWork();
        assert.equal(secondReviewWindow.closeCalls, 1);
        assert.equal(state.disposedUiServers, 2);
        assert.equal(state.uiServers[1].disposed, true);
        assert.deepEqual(notifications.slice(-2), [
          { message: "Opened native review window.", level: "info" },
          { message: "Review cancelled.", level: "info" },
        ]);
      },
    );

    await t.test(
      "suppresses a settled explicit result when shutdown races its delivery",
      async () => {
        const raceWindow = createMockWindow("settled-before-shutdown-window");
        const state = createAnnotateGitDiffState({ windows: [raceWindow] });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        raceWindow.emit("message", {
          type: "submit",
          overallComment: "The result settled before shutdown.",
          comments: [],
          draft: false,
        });
        const shutdown = shutdownHandler({}, ctx);
        await shutdown;
        await flushAsyncWork();

        assert.equal(raceWindow.closeCalls, 1);
        assert.deepEqual(sentUserMessages, []);
        assert.deepEqual(pasted, []);
        assert.deepEqual(notifications, [
          { message: "Opened native review window.", level: "info" },
        ]);
      },
    );

    await t.test(
      "settles accepted review submits before synchronous native close failures",
      async () => {
        const window = createMockWindow("sync-close-error-review-window");
        window.closeError = new Error("native close failed");
        const state = createAnnotateGitDiffState({ windows: [window] });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx, notifications } = createCommandContext();
        await handler({}, ctx);
        window.emit("message", {
          type: "submit",
          overallComment: "Accepted despite close failure.",
          comments: [],
          draft: false,
        });
        await flushAsyncWork();

        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.equal(
          notifications.some((notification) => notification.level === "error"),
          false,
        );
      },
    );

    await t.test(
      "handles mocked window messages and only appends prompts for meaningful submissions",
      async () => {
        const helperWindow = createMockWindow("helper-window");
        const blankDraftWindow = createMockWindow("blank-draft-window");
        const blankSubmitWindow = createMockWindow("blank-submit-window");
        const initialReviewData = {
          repoRoot: "/repo",
          files: [
            {
              id: "file-1",
              path: "src/app.ts",
              worktreeStatus: "modified",
              hasWorkingTreeFile: true,
              gitDiff: {
                status: "modified",
                oldPath: "src/app.ts",
                newPath: "src/app.ts",
                displayPath: "src/app.ts",
              },
              kind: "text",
              mimeType: null,
            },
          ],
          commits: [],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "abc123",
          repositoryHasHead: true,
        };
        const refreshedReviewData = {
          repoRoot: "/repo",
          files: [
            {
              id: "file-2",
              path: "src/refreshed.ts",
              worktreeStatus: "modified",
              hasWorkingTreeFile: true,
              gitDiff: {
                status: "modified",
                oldPath: "src/refreshed.ts",
                newPath: "src/refreshed.ts",
                displayPath: "src/refreshed.ts",
              },
              kind: "text",
              mimeType: null,
            },
          ],
          commits: [
            {
              sha: "abc123",
              shortSha: "abc123",
              subject: "Refresh review data",
              authorName: "TLH",
              authorDate: "2026-06-29",
              kind: "commit",
            },
          ],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "refresh456",
          repositoryHasHead: true,
        };
        const blankReviewData = {
          repoRoot: "/repo",
          files: [
            {
              id: "file-3",
              path: "src/blank.ts",
              worktreeStatus: "modified",
              hasWorkingTreeFile: true,
              gitDiff: {
                status: "modified",
                oldPath: "src/blank.ts",
                newPath: "src/blank.ts",
                displayPath: "src/blank.ts",
              },
              kind: "text",
              mimeType: null,
            },
          ],
          commits: [],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "blank789",
          repositoryHasHead: true,
        };
        const state = createAnnotateGitDiffState({
          windows: [helperWindow, blankDraftWindow, blankSubmitWindow],
          getReviewWindowDataResults: [
            initialReviewData,
            refreshedReviewData,
            blankReviewData,
            blankReviewData,
          ],
          clipboardWriteError: new Error("clipboard unavailable"),
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);

        helperWindow.emit("message", {
          type: "request-file",
          requestId: "missing-file",
          fileId: "unknown-file",
          scope: "branch",
          commitSha: null,
        });
        helperWindow.emit("message", { type: "clipboard-read", requestId: "clipboard-read-1" });
        helperWindow.emit("message", { type: "clipboard-write", text: "copy this review" });
        helperWindow.emit("message", { type: "request-review-data", requestId: "refresh-1" });
        await flushAsyncWork();

        assert.deepEqual(state.clipboardReads, [true]);
        assert.deepEqual(state.clipboardWrites, ["copy this review"]);
        assert.deepEqual(notifications.slice(0, 2), [
          { message: "Opened native review window.", level: "info" },
          { message: "Failed to copy from review window: clipboard unavailable", level: "warning" },
        ]);

        const sentMessages = helperWindow.sendCalls.map(parseReviewWindowMessage);
        assert.deepEqual(sentMessages[0], {
          type: "file-error",
          requestId: "missing-file",
          fileId: "unknown-file",
          scope: "branch",
          commitSha: null,
          message: "Unknown file requested.",
        });
        assert.deepEqual(sentMessages[1], {
          type: "clipboard-data",
          requestId: "clipboard-read-1",
          text: "clipboard text",
        });
        assert.deepEqual(sentMessages[2], {
          type: "review-data",
          requestId: "refresh-1",
          files: refreshedReviewData.files,
          commits: refreshedReviewData.commits,
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "refresh456",
          repositoryHasHead: true,
        });

        helperWindow.emit("message", {
          type: "submit",
          overallComment: "Please tighten the review summary.",
          comments: [],
        });
        await flushAsyncWork();

        assert.equal(helperWindow.closeCalls, 1);
        assert.deepEqual(pasted, ["\n\nANNOTATE GIT DIFF PROMPT"]);
        assert.equal(state.disposedUiServers, 1);
        assert.deepEqual(state.composeCalls, [
          {
            files: [...initialReviewData.files, ...refreshedReviewData.files],
            payload: {
              type: "submit",
              overallComment: "Please tighten the review summary.",
              comments: [],
              draft: true,
            },
          },
        ]);
        assert.deepEqual(sentUserMessages, []);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Appended review feedback to the editor.", level: "info" },
        ]);

        for (const [window, draft] of [
          [blankDraftWindow, true],
          [blankSubmitWindow, false],
        ]) {
          await handler({}, ctx);
          window.emit("message", {
            type: "submit",
            overallComment: "   ",
            comments: [],
            draft,
          });
          await flushAsyncWork();

          assert.equal(window.closeCalls, 1);
          assert.deepEqual(sentUserMessages, []);
          assert.deepEqual(pasted, ["\n\nANNOTATE GIT DIFF PROMPT"]);
          assert.deepEqual(notifications.slice(-1), [
            { message: "Opened native review window.", level: "info" },
          ]);
        }
        assert.equal(state.disposedUiServers, 3);

        await shutdownHandler({}, ctx);
      },
    );

    await t.test(
      "sends explicit submissions once and keeps invalid or draft payloads editor-only",
      async () => {
        const explicitWindow = createMockWindow("explicit-submit-window");
        const malformedDraftWindow = createMockWindow("malformed-draft-window");
        const invalidWindow = createMockWindow("invalid-submit-window");
        const draftWindow = createMockWindow("draft-submit-window");
        const reviewData = createAnnotateGitDiffState().getReviewWindowDataResults[0];
        const state = createAnnotateGitDiffState({
          windows: [explicitWindow, malformedDraftWindow, invalidWindow, draftWindow],
          getReviewWindowDataResults: [reviewData, reviewData, reviewData, reviewData],
          composePromptResult: "ANNOTATE GIT DIFF EXPLICIT PROMPT",
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        explicitWindow.emit("message", {
          type: "submit",
          overallComment: "Send this review.",
          comments: [],
          draft: false,
        });
        await flushAsyncWork();
        explicitWindow.emit("message", {
          type: "submit",
          overallComment: "Duplicate review must not send.",
          comments: [],
          draft: false,
        });
        await flushAsyncWork();

        assert.deepEqual(pasted, []);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF EXPLICIT PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.equal(notifications.at(-1)?.message, "Review feedback sent to the agent.");

        await handler({}, ctx);
        malformedDraftWindow.emit("message", {
          type: "submit",
          overallComment: "Malformed draft discriminator must stay local.",
          comments: [],
          draft: "false",
        });
        await flushAsyncWork();
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF EXPLICIT PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(pasted, ["\n\nANNOTATE GIT DIFF EXPLICIT PROMPT"]);

        await handler({}, ctx);
        invalidWindow.emit("message", {
          type: "submit",
          overallComment: "Invalid comment shape must be ignored.",
          comments: [{ body: "missing required fields" }],
          draft: false,
        });
        await flushAsyncWork();
        assert.equal(invalidWindow.closeCalls, 0);
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF EXPLICIT PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(pasted, ["\n\nANNOTATE GIT DIFF EXPLICIT PROMPT"]);

        await shutdownHandler({}, ctx);
        await handler({}, ctx);
        draftWindow.emit("message", {
          type: "submit",
          overallComment: "Explicit draft payload must stay local.",
          comments: [],
          draft: true,
        });
        await flushAsyncWork();
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF EXPLICIT PROMPT", options: { deliverAs: "followUp" } },
        ]);
        assert.deepEqual(pasted, [
          "\n\nANNOTATE GIT DIFF EXPLICIT PROMPT",
          "\n\nANNOTATE GIT DIFF EXPLICIT PROMPT",
        ]);

        await shutdownHandler({}, ctx);
      },
    );

    await t.test(
      "cleans up local UI servers when native startup fails and reports asset startup errors",
      async () => {
        const state = createAnnotateGitDiffState();
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx, notifications } = createCommandContext();

        await handler({}, ctx);
        assert.deepEqual(notifications, [
          { message: "Review failed: No mock window queued", level: "error" },
        ]);
        assert.equal(state.uiServers.length, 1);
        assert.equal(state.uiServers[0].disposed, true);
        assert.equal(state.disposedUiServers, 1);
        assert.equal(state.watchers.length, 0);

        state.getReviewWindowDataResults.push(state.startUiServerCalls[0]);
        state.startUiServerError = new Error("packaged Monaco assets unavailable");
        await handler({}, ctx);

        assert.deepEqual(notifications.slice(-1), [
          { message: "Review failed: packaged Monaco assets unavailable", level: "error" },
        ]);
        assert.equal(state.uiServers.length, 1);
        assert.equal(state.disposedUiServers, 1);
        assert.equal(state.watchers.length, 0);
      },
    );

    await t.test(
      "blocks concurrent startup and disposes a server that finishes opening during shutdown",
      async () => {
        const gate = createDeferred();
        const state = createAnnotateGitDiffState({ startUiServerGate: gate.promise });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const shutdownHandler = handlers.get("session_shutdown");
        const { ctx, notifications } = createCommandContext();

        const opening = handler({}, ctx);
        await flushAsyncWork();
        await handler({}, ctx);
        assert.deepEqual(notifications, [
          { message: "A review window is already open.", level: "warning" },
        ]);
        assert.equal(state.startUiServerCalls.length, 1);

        await shutdownHandler({}, ctx);
        gate.resolve();
        await opening;

        assert.equal(state.openCalls.length, 0);
        assert.equal(state.uiServers.length, 1);
        assert.equal(state.uiServers[0].disposed, true);
        assert.equal(state.disposedUiServers, 1);
        assert.equal(state.watchers.length, 0);
        assert.deepEqual(notifications, [
          { message: "A review window is already open.", level: "warning" },
        ]);
      },
    );

    await t.test(
      "closes the native window and watcher when the local UI server fails after startup",
      async () => {
        const window = createMockWindow("server-failure-window");
        const state = createAnnotateGitDiffState({ windows: [window] });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx, notifications, pasted } = createCommandContext();
        await handler({}, ctx);

        state.uiServers[0].fail(new Error("loopback listener failed"));
        await flushAsyncWork();

        assert.equal(window.closeCalls, 1);
        assert.equal(state.uiServers[0].disposed, true);
        assert.equal(state.watchers[0].disposed, true);
        assert.deepEqual(pasted, []);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Review failed: loopback listener failed", level: "error" },
        ]);
      },
    );

    await t.test(
      "validates request fields and authorizes only advertised revisions before side effects",
      async () => {
        const window = createMockWindow("request-validation-window");
        const baseReviewData = createAnnotateGitDiffState().getReviewWindowDataResults[0];
        const reviewFile = baseReviewData.files[0];
        const branchOnlyFile = {
          ...reviewFile,
          id: "branch-only-file",
          path: "src/branch-only.ts",
        };
        const commitOnlyFile = {
          ...reviewFile,
          id: "commit-only-file",
          path: "src/commit-only.ts",
        };
        const advertisedCommit = {
          sha: "advertised-commit",
          shortSha: "advertis",
          subject: "Advertised commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const advertisedWorkingTree = {
          sha: "__tlh_working_tree__",
          shortSha: "WT",
          subject: "Uncommitted changes",
          authorName: "",
          authorDate: "",
          kind: "working-tree",
        };
        const otherAdvertisedCommit = {
          sha: "other-advertised-commit",
          shortSha: "other-ad",
          subject: "Other advertised commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const refreshedCommit = {
          sha: "refreshed-commit",
          shortSha: "refresh",
          subject: "Refreshed commit",
          authorName: "TLH",
          authorDate: "2026-01-02",
          kind: "commit",
        };
        const refreshedReviewData = {
          ...baseReviewData,
          commits: [refreshedCommit],
          branchMergeBaseSha: "refreshed-base",
        };
        const fileContents = {
          originalContent: "before",
          modifiedContent: "after",
          kind: "text",
          mimeType: null,
          originalExists: true,
          modifiedExists: true,
          originalPreviewUrl: null,
          modifiedPreviewUrl: null,
        };
        const state = createAnnotateGitDiffState({
          windows: [window],
          getReviewWindowDataResults: [
            {
              ...baseReviewData,
              files: [reviewFile, branchOnlyFile],
              commits: [advertisedCommit, otherAdvertisedCommit, advertisedWorkingTree],
            },
            refreshedReviewData,
          ],
          commitFilesResults: new Map([
            [advertisedCommit.sha, [reviewFile]],
            [otherAdvertisedCommit.sha, [commitOnlyFile]],
            [advertisedWorkingTree.sha, [reviewFile]],
            [refreshedCommit.sha, [reviewFile]],
          ]),
          loadFileResults: new Map([
            [`commits:${advertisedCommit.sha}:file-1`, fileContents],
            [`commits:${otherAdvertisedCommit.sha}:commit-only-file`, fileContents],
            [`commits:${advertisedWorkingTree.sha}:file-1`, fileContents],
            [`commits:${refreshedCommit.sha}:file-1`, fileContents],
            ["branch::file-1", fileContents],
            ["all::file-1", fileContents],
          ]),
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx } = createCommandContext();
        await handler({}, ctx);

        const initialMessageCount = window.sendCalls.length;
        const maliciousSha = "--output=/tmp/annotate-git-diff-sentinel";
        for (const message of [
          [],
          {
            type: "request-file",
            requestId: 42,
            fileId: "file-1",
            scope: "branch",
            commitSha: null,
          },
          {
            type: "request-file",
            requestId: "file-array",
            fileId: [],
            scope: "branch",
            commitSha: null,
          },
          {
            type: "request-file",
            requestId: "scope-array",
            fileId: "file-1",
            scope: [],
            commitSha: null,
          },
          {
            type: "request-file",
            requestId: "sha-array",
            fileId: "file-1",
            scope: "branch",
            commitSha: [],
          },
          { type: "request-commit", requestId: "commit-array", sha: [] },
          { type: "request-review-data", requestId: [] },
          { type: "clipboard-read", requestId: [] },
          { type: "clipboard-write", requestId: [], text: "invalid request" },
          { type: "clipboard-write", text: [] },
        ]) {
          window.emit("message", message);
        }
        await flushAsyncWork();

        assert.equal(window.sendCalls.length, initialMessageCount);
        assert.deepEqual(state.commitFilesCalls, []);
        assert.deepEqual(state.loadFileCalls, []);
        assert.deepEqual(state.clipboardReads, []);
        assert.deepEqual(state.clipboardWrites, []);

        window.emit("message", {
          type: "request-commit",
          requestId: "unadvertised-commit",
          sha: maliciousSha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "unadvertised-file",
          fileId: "file-1",
          scope: "commits",
          commitSha: maliciousSha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "branch-with-commit",
          fileId: "file-1",
          scope: "branch",
          commitSha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "all-with-commit",
          fileId: "file-1",
          scope: "all",
          commitSha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "missing-commit",
          fileId: "file-1",
          scope: "commits",
          commitSha: null,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "advertised-commit",
          sha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "advertised-working-tree-commit",
          sha: advertisedWorkingTree.sha,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "other-advertised-commit",
          sha: otherAdvertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "branch-file",
          fileId: "file-1",
          scope: "branch",
        });
        window.emit("message", {
          type: "request-file",
          requestId: "all-file",
          fileId: "file-1",
          scope: "all",
        });
        await flushAsyncWork();

        // Commit-scoped file reads are authorized only after the exact commit's
        // file map has been loaded; a branch/global file id is not sufficient.
        window.emit("message", {
          type: "request-file",
          requestId: "advertised-file",
          fileId: "file-1",
          scope: "commits",
          commitSha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "advertised-working-tree-file",
          fileId: "file-1",
          scope: "commits",
          commitSha: advertisedWorkingTree.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "cross-scope-file-id",
          fileId: branchOnlyFile.id,
          scope: "commits",
          commitSha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "wrong-commit-file-id",
          fileId: reviewFile.id,
          scope: "commits",
          commitSha: otherAdvertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "cross-scope-commit-file-id",
          fileId: commitOnlyFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-file",
          requestId: "other-commit-file",
          fileId: commitOnlyFile.id,
          scope: "commits",
          commitSha: otherAdvertisedCommit.sha,
        });
        await flushAsyncWork();

        assert.deepEqual(state.commitFilesCalls, [
          { repoRoot: "/repo", sha: advertisedCommit.sha },
          { repoRoot: "/repo", sha: advertisedWorkingTree.sha },
          { repoRoot: "/repo", sha: otherAdvertisedCommit.sha },
        ]);
        assert.deepEqual(state.loadFileCalls, [
          { fileId: "file-1", scope: "branch", commitSha: null },
          { fileId: "file-1", scope: "all", commitSha: null },
          { fileId: "file-1", scope: "commits", commitSha: advertisedCommit.sha },
          { fileId: "file-1", scope: "commits", commitSha: advertisedWorkingTree.sha },
          { fileId: commitOnlyFile.id, scope: "commits", commitSha: otherAdvertisedCommit.sha },
        ]);

        const messages = window.sendCalls.map(parseReviewWindowMessage);
        assert.deepEqual(
          messages.filter((message) => message.type === "commit-error"),
          [
            {
              type: "commit-error",
              requestId: "unadvertised-commit",
              sha: maliciousSha,
              message: "Unknown commit requested.",
            },
          ],
        );
        assert.deepEqual(
          messages
            .filter((message) => message.type === "file-error")
            .map(({ requestId, commitSha, message }) => ({ requestId, commitSha, message })),
          [
            {
              requestId: "unadvertised-file",
              commitSha: maliciousSha,
              message: "Unknown commit requested.",
            },
            {
              requestId: "branch-with-commit",
              commitSha: advertisedCommit.sha,
              message: "A commit SHA is only valid for commit-scoped file requests.",
            },
            {
              requestId: "all-with-commit",
              commitSha: advertisedCommit.sha,
              message: "A commit SHA is only valid for commit-scoped file requests.",
            },
            {
              requestId: "missing-commit",
              commitSha: null,
              message: "A commit SHA is required for commit-scoped file requests.",
            },
            {
              requestId: "cross-scope-file-id",
              commitSha: advertisedCommit.sha,
              message: "Unknown file requested.",
            },
            {
              requestId: "wrong-commit-file-id",
              commitSha: otherAdvertisedCommit.sha,
              message: "Unknown file requested.",
            },
            {
              requestId: "cross-scope-commit-file-id",
              commitSha: null,
              message: "Unknown file requested.",
            },
          ],
        );

        window.emit("message", { type: "request-review-data", requestId: "refresh-1" });
        await flushAsyncWork();
        window.emit("message", {
          type: "request-commit",
          requestId: "old-after-refresh",
          sha: advertisedCommit.sha,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "new-after-refresh",
          sha: refreshedCommit.sha,
        });
        window.emit("message", {
          type: "request-file",
          requestId: "working-tree-after-refresh",
          fileId: "file-1",
          scope: "commits",
          commitSha: advertisedWorkingTree.sha,
        });
        await flushAsyncWork();

        assert.deepEqual(state.commitFilesCalls, [
          { repoRoot: "/repo", sha: advertisedCommit.sha },
          { repoRoot: "/repo", sha: advertisedWorkingTree.sha },
          { repoRoot: "/repo", sha: otherAdvertisedCommit.sha },
          { repoRoot: "/repo", sha: refreshedCommit.sha },
        ]);
        const refreshedMessages = window.sendCalls.map(parseReviewWindowMessage);
        assert.deepEqual(
          refreshedMessages.filter((message) => message.requestId === "old-after-refresh"),
          [
            {
              type: "commit-error",
              requestId: "old-after-refresh",
              sha: advertisedCommit.sha,
              message: "Unknown commit requested.",
            },
          ],
        );
        assert.deepEqual(
          refreshedMessages.filter((message) => message.requestId === "working-tree-after-refresh"),
          [
            {
              type: "file-error",
              requestId: "working-tree-after-refresh",
              fileId: "file-1",
              scope: "commits",
              commitSha: advertisedWorkingTree.sha,
              message: "Unknown commit requested.",
            },
          ],
        );
        assert.deepEqual(state.clipboardReads, []);
        assert.deepEqual(state.clipboardWrites, []);

        await handlers.get("session_shutdown")?.({}, ctx);
      },
    );

    await t.test(
      "isolates deferred reads across refresh while retaining immutable commit loads",
      async () => {
        const window = createMockWindow("snapshot-refresh-window");
        const oldRemovedContents = createDeferred();
        const oldSharedContents = createDeferred();
        const newSharedContents = createDeferred();
        const keptCommitFiles = createDeferred();
        const workingTreeCommitFiles = createDeferred();
        const makeFile = (id, filePath, inGitDiff = true) => ({
          id,
          path: filePath,
          worktreeStatus: inGitDiff ? "modified" : null,
          hasWorkingTreeFile: true,
          gitDiff: inGitDiff
            ? {
                status: "modified",
                oldPath: filePath,
                newPath: filePath,
                displayPath: filePath,
              }
            : null,
          kind: "text",
          mimeType: null,
        });
        const contents = (text) => ({
          originalContent: `${text}-before`,
          modifiedContent: `${text}-after`,
          kind: "text",
          mimeType: null,
          originalExists: true,
          modifiedExists: true,
          originalPreviewUrl: null,
          modifiedPreviewUrl: null,
        });
        const oldRemovedFile = makeFile("removed-file", "src/removed.ts");
        const oldSharedFile = makeFile("shared-file", "src/old-path.ts");
        const newSharedFile = makeFile("shared-file", "src/new-path.ts");
        const keptCommit = {
          sha: "kept-commit",
          shortSha: "kept-co",
          subject: "Kept immutable commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const workingTreeCommit = {
          sha: "__tlh_working_tree__",
          shortSha: "WT",
          subject: "Uncommitted changes",
          authorName: "",
          authorDate: "",
          kind: "working-tree",
        };
        const keptCommitFile = makeFile("kept-commit-file", "src/kept.ts");
        const workingTreeFile = makeFile("working-tree-file", "src/live.ts");
        const initialReviewData = {
          repoRoot: "/repo",
          files: [oldRemovedFile, oldSharedFile],
          commits: [keptCommit, workingTreeCommit],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "old-base",
          repositoryHasHead: true,
        };
        const refreshedReviewData = {
          ...initialReviewData,
          files: [newSharedFile],
          commits: [keptCommit],
          branchMergeBaseSha: "new-base",
        };
        const state = createAnnotateGitDiffState({
          windows: [window],
          getReviewWindowDataResults: [initialReviewData, refreshedReviewData],
          commitFilesResults: new Map([
            [keptCommit.sha, keptCommitFiles.promise],
            [workingTreeCommit.sha, workingTreeCommitFiles.promise],
          ]),
          loadFileResults: new Map([
            ["branch::removed-file", oldRemovedContents.promise],
            ["branch::shared-file", oldSharedContents.promise],
          ]),
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers, sentUserMessages } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx } = createCommandContext();
        await handler({}, ctx);

        window.emit("message", {
          type: "request-file",
          requestId: "old-removed-file",
          fileId: oldRemovedFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-file",
          requestId: "old-shared-file",
          fileId: oldSharedFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "kept-before-refresh",
          sha: keptCommit.sha,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "working-tree-before-refresh",
          sha: workingTreeCommit.sha,
        });
        await flushAsyncWork();

        window.emit("message", { type: "request-review-data", requestId: "refresh-1" });
        await flushAsyncWork();
        state.loadFileResults.set("branch::shared-file", newSharedContents.promise);
        window.emit("message", {
          type: "request-file",
          requestId: "new-shared-file",
          fileId: newSharedFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-file",
          requestId: "removed-after-refresh",
          fileId: oldRemovedFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "kept-after-refresh",
          sha: keptCommit.sha,
        });
        await flushAsyncWork();

        oldRemovedContents.resolve(contents("removed-old"));
        oldSharedContents.reject(new Error("stale shared read failed"));
        newSharedContents.resolve(contents("shared-new"));
        keptCommitFiles.resolve([keptCommitFile]);
        workingTreeCommitFiles.resolve([workingTreeFile]);
        await flushAsyncWork();

        const messages = window.sendCalls.map(parseReviewWindowMessage);
        assert.equal(
          messages.some((message) => message.requestId === "old-removed-file"),
          false,
        );
        assert.equal(
          messages.some((message) => message.requestId === "old-shared-file"),
          false,
        );
        assert.equal(
          messages.some((message) => message.requestId === "working-tree-before-refresh"),
          false,
        );
        assert.deepEqual(
          messages.find((message) => message.requestId === "removed-after-refresh"),
          {
            type: "file-error",
            requestId: "removed-after-refresh",
            fileId: oldRemovedFile.id,
            scope: "branch",
            commitSha: null,
            message: "Unknown file requested.",
          },
        );
        assert.deepEqual(
          messages.find((message) => message.requestId === "new-shared-file"),
          {
            type: "file-data",
            requestId: "new-shared-file",
            fileId: newSharedFile.id,
            scope: "branch",
            commitSha: null,
            ...contents("shared-new"),
          },
        );
        assert.equal(
          messages.filter(
            (message) => message.type === "commit-data" && message.sha === keptCommit.sha,
          ).length,
          2,
        );
        assert.deepEqual(state.commitFilesCalls, [
          { repoRoot: "/repo", sha: keptCommit.sha },
          { repoRoot: "/repo", sha: workingTreeCommit.sha },
        ]);
        assert.deepEqual(state.loadFileCalls, [
          { fileId: oldRemovedFile.id, scope: "branch", commitSha: null },
          { fileId: oldSharedFile.id, scope: "branch", commitSha: null },
          { fileId: newSharedFile.id, scope: "branch", commitSha: null },
        ]);

        window.emit("message", {
          type: "submit",
          overallComment: "",
          comments: [
            {
              id: "historical-comment",
              fileId: oldSharedFile.id,
              scope: "branch",
              commitSha: null,
              commitShort: null,
              commitKind: null,
              side: "modified",
              startLine: 2,
              endLine: 2,
              body: "Keep the historical path.",
            },
          ],
          draft: false,
        });
        await flushAsyncWork();
        assert.equal(state.composeCalls.length, 1);
        assert.equal(
          state.composeCalls[0].files.find((file) => file.id === oldSharedFile.id)?.path,
          oldSharedFile.path,
        );
        assert.deepEqual(sentUserMessages, [
          { message: "ANNOTATE GIT DIFF PROMPT", options: { deliverAs: "followUp" } },
        ]);

        await handlers.get("session_shutdown")?.({}, ctx);
      },
    );

    await t.test(
      "keeps the newest overlapping refresh snapshot and branch merge base",
      async () => {
        const window = createMockWindow("overlapping-refresh-window");
        const staleRefresh = createDeferred();
        const newestRefresh = createDeferred();
        const oldFile = {
          ...createAnnotateGitDiffState().getReviewWindowDataResults[0].files[0],
          id: "overlap-file",
          path: "src/old.ts",
        };
        const newestFile = { ...oldFile, path: "src/new.ts" };
        const fileContents = {
          originalContent: "old base",
          modifiedContent: "new contents",
          kind: "text",
          mimeType: null,
          originalExists: true,
          modifiedExists: true,
          originalPreviewUrl: null,
          modifiedPreviewUrl: null,
        };
        const baseReviewData = {
          repoRoot: "/repo",
          files: [oldFile],
          commits: [],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "initial-base",
          repositoryHasHead: true,
        };
        const staleReviewData = { ...baseReviewData, branchMergeBaseSha: "stale-base" };
        const newestReviewData = {
          ...baseReviewData,
          files: [newestFile],
          branchMergeBaseSha: "newest-base",
        };
        const state = createAnnotateGitDiffState({
          windows: [window],
          getReviewWindowDataResults: [baseReviewData, staleRefresh.promise, newestRefresh.promise],
          loadFileResults: new Map([["branch::overlap-file", fileContents]]),
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx } = createCommandContext();
        await handler({}, ctx);

        window.emit("message", { type: "request-review-data", requestId: "stale-refresh" });
        window.emit("message", { type: "request-review-data", requestId: "newest-refresh" });
        newestRefresh.resolve(newestReviewData);
        await flushAsyncWork();
        staleRefresh.resolve(staleReviewData);
        await flushAsyncWork();

        const refreshMessages = window.sendCalls.map(parseReviewWindowMessage);
        assert.deepEqual(
          refreshMessages.filter((message) => message.type === "review-data"),
          [
            {
              type: "review-data",
              requestId: "newest-refresh",
              files: newestReviewData.files,
              commits: newestReviewData.commits,
              branchBaseRef: newestReviewData.branchBaseRef,
              branchMergeBaseSha: newestReviewData.branchMergeBaseSha,
              repositoryHasHead: newestReviewData.repositoryHasHead,
            },
          ],
        );

        window.emit("message", {
          type: "request-file",
          requestId: "newest-file",
          fileId: newestFile.id,
          scope: "branch",
        });
        await flushAsyncWork();
        assert.equal(state.loadFileMergeBases.at(-1), "newest-base");
        assert.deepEqual(
          window.sendCalls
            .map(parseReviewWindowMessage)
            .find((message) => message.requestId === "newest-file"),
          {
            type: "file-data",
            requestId: "newest-file",
            fileId: newestFile.id,
            scope: "branch",
            commitSha: null,
            ...fileContents,
          },
        );

        await handlers.get("session_shutdown")?.({}, ctx);
      },
    );

    await t.test(
      "retries rejected file and immutable commit loads without stale replacement eviction",
      async () => {
        const window = createMockWindow("retry-refresh-window");
        const oldFileContents = createDeferred();
        const replacementFileContents = createDeferred();
        const retainedCommitFailure = createDeferred();
        const removedCommitFailure = createDeferred();
        const replacementCommitFiles = createDeferred();
        const makeFile = (id, filePath) => ({
          id,
          path: filePath,
          worktreeStatus: "modified",
          hasWorkingTreeFile: true,
          gitDiff: {
            status: "modified",
            oldPath: filePath,
            newPath: filePath,
            displayPath: filePath,
          },
          kind: "text",
          mimeType: null,
        });
        const oldFile = makeFile("retry-file", "src/old-retry.ts");
        const refreshedFile = makeFile("retry-file", "src/new-retry.ts");
        const retainedCommit = {
          sha: "retained-immutable",
          shortSha: "retained",
          subject: "Retained immutable commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const removedCommit = {
          sha: "removed-then-readded",
          shortSha: "removed",
          subject: "Removed and re-added commit",
          authorName: "TLH",
          authorDate: "2026-01-02",
          kind: "commit",
        };
        const commitFile = makeFile("commit-file", "src/commit.ts");
        const initialReviewData = {
          repoRoot: "/repo",
          files: [oldFile],
          commits: [retainedCommit, removedCommit],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "old-base",
          repositoryHasHead: true,
        };
        const removedReviewData = {
          ...initialReviewData,
          files: [refreshedFile],
          commits: [retainedCommit],
          branchMergeBaseSha: "refreshed-base",
        };
        const readdedReviewData = {
          ...removedReviewData,
          commits: [retainedCommit, removedCommit],
          branchMergeBaseSha: "readded-base",
        };
        const successfulFileContents = {
          originalContent: "before retry",
          modifiedContent: "after retry",
          kind: "text",
          mimeType: null,
          originalExists: true,
          modifiedExists: true,
          originalPreviewUrl: null,
          modifiedPreviewUrl: null,
        };
        const state = createAnnotateGitDiffState({
          windows: [window],
          getReviewWindowDataResults: [initialReviewData, removedReviewData, readdedReviewData],
          commitFilesResults: new Map([
            [retainedCommit.sha, retainedCommitFailure.promise],
            [removedCommit.sha, removedCommitFailure.promise],
          ]),
          loadFileResults: new Map([["branch::retry-file", oldFileContents.promise]]),
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands, handlers } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx } = createCommandContext();
        await handler({}, ctx);

        // Start old file and commit reads before replacing their authorization snapshot.
        window.emit("message", {
          type: "request-file",
          requestId: "old-file-retry",
          fileId: oldFile.id,
          scope: "branch",
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "retained-commit-failure",
          sha: retainedCommit.sha,
        });
        window.emit("message", {
          type: "request-commit",
          requestId: "removed-commit-old",
          sha: removedCommit.sha,
        });
        await flushAsyncWork();

        window.emit("message", { type: "request-review-data", requestId: "remove-commit" });
        await flushAsyncWork();
        state.loadFileResults.set("branch::retry-file", replacementFileContents.promise);
        const requestFile = (requestId) =>
          window.emit("message", {
            type: "request-file",
            requestId,
            fileId: refreshedFile.id,
            scope: "branch",
          });
        requestFile("replacement-file-retry");

        oldFileContents.reject(new Error("old file rejection"));
        retainedCommitFailure.reject(new Error("retained commit rejection"));
        await flushAsyncWork();
        requestFile("shared-replacement");
        await flushAsyncWork();
        assert.deepEqual(state.loadFileMergeBases, ["old-base", "refreshed-base"]);
        replacementFileContents.resolve(successfulFileContents);
        await flushAsyncWork();

        // Re-add the removed commit so a replacement promise can occupy its cache key.
        window.emit("message", { type: "request-review-data", requestId: "readd-commit" });
        await flushAsyncWork();
        state.commitFilesResults.set(removedCommit.sha, replacementCommitFiles.promise);
        window.emit("message", {
          type: "request-commit",
          requestId: "removed-commit-replacement",
          sha: removedCommit.sha,
        });
        await flushAsyncWork();
        removedCommitFailure.reject(new Error("old removed commit rejection"));
        replacementCommitFiles.resolve([commitFile]);
        await flushAsyncWork();

        // A failure of the current read, in contrast, must allow an immediate retry.
        state.loadFileResults.set("branch::retry-file", new Error("current read failed"));
        requestFile("current-failure");
        await flushAsyncWork();
        state.loadFileResults.set("branch::retry-file", successfulFileContents);
        requestFile("current-retry");
        await flushAsyncWork();

        const messages = window.sendCalls.map(parseReviewWindowMessage);
        assert.equal(
          messages.some((message) => message.requestId === "old-file-retry"),
          false,
        );
        assert.equal(
          messages.some((message) => message.requestId === "removed-commit-old"),
          false,
        );
        const fileResponse = { fileId: refreshedFile.id, scope: "branch", commitSha: null };
        for (const requestId of ["replacement-file-retry", "shared-replacement", "current-retry"]) {
          assert.deepEqual(
            messages.filter((message) => message.requestId === requestId),
            [{ type: "file-data", requestId, ...fileResponse, ...successfulFileContents }],
          );
        }
        assert.deepEqual(
          messages.find((message) => message.requestId === "current-failure"),
          {
            type: "file-error",
            requestId: "current-failure",
            ...fileResponse,
            message: "current read failed",
          },
        );
        assert.deepEqual(
          messages.find((message) => message.requestId === "retained-commit-failure"),
          {
            type: "commit-error",
            requestId: "retained-commit-failure",
            sha: retainedCommit.sha,
            message: "retained commit rejection",
          },
        );
        assert.deepEqual(
          messages.find((message) => message.requestId === "removed-commit-replacement"),
          {
            type: "commit-data",
            requestId: "removed-commit-replacement",
            sha: removedCommit.sha,
            files: [commitFile],
          },
        );

        // Both rejection paths evicted only their current promise, so a fresh
        // request for the rejected retained commit can succeed.
        state.commitFilesResults.set(retainedCommit.sha, [commitFile]);
        window.emit("message", {
          type: "request-commit",
          requestId: "retained-commit-retry",
          sha: retainedCommit.sha,
        });
        await flushAsyncWork();
        assert.deepEqual(
          messages
            .concat(window.sendCalls.map(parseReviewWindowMessage))
            .find((message) => message.requestId === "retained-commit-retry"),
          {
            type: "commit-data",
            requestId: "retained-commit-retry",
            sha: retainedCommit.sha,
            files: [commitFile],
          },
        );

        await handlers.get("session_shutdown")?.({}, ctx);
      },
    );

    await t.test(
      "blocks closed and shutdown completions while preserving late draft recovery",
      async () => {
        const closedWindow = createMockWindow("closed-grace-window");
        const lateCommitFiles = createDeferred();
        const lateRefresh = createDeferred();
        const lateCommit = {
          sha: "late-commit",
          shortSha: "late-com",
          subject: "Late commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const lateFile = {
          id: "late-file",
          path: "src/late.ts",
          worktreeStatus: null,
          hasWorkingTreeFile: false,
          gitDiff: null,
          kind: "text",
          mimeType: null,
        };
        const initialReviewData = {
          repoRoot: "/repo",
          files: [],
          commits: [lateCommit],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "initial-base",
          repositoryHasHead: true,
        };
        const lateReviewData = {
          ...initialReviewData,
          files: [lateFile],
          branchMergeBaseSha: "late-base",
        };
        const closedState = createAnnotateGitDiffState({
          windows: [closedWindow],
          getReviewWindowDataResults: [initialReviewData, lateRefresh.promise],
          commitFilesResults: new Map([[lateCommit.sha, lateCommitFiles.promise]]),
        });
        const closedExtension = await loadAnnotateGitDiffExtension(closedState);
        const closedHarness = createExtensionHarness();
        closedExtension(closedHarness.pi);
        const closedHandler = closedHarness.commands.get("annotate-git-diff").handler;
        const { ctx: closedCtx, pasted } = createCommandContext();
        await closedHandler({}, closedCtx);

        closedWindow.emit("message", {
          type: "request-commit",
          requestId: "late-commit-load",
          sha: lateCommit.sha,
        });
        closedWindow.emit("message", { type: "request-review-data", requestId: "late-refresh" });
        await flushAsyncWork();
        const sendsBeforeClose = closedWindow.sendCalls.length;
        const commitCallsBeforeClose = closedState.commitFilesCalls.length;
        const reviewCallsBeforeClose = closedState.getReviewWindowDataCalls.length;

        closedWindow.exited = true;
        closedWindow.emit("message", { type: "clipboard-write", text: "late write during drain" });
        assert.deepEqual(closedState.clipboardWrites, []);

        closedWindow.closed = true;
        closedWindow.emit("closed");
        closedWindow.emit("message", {
          type: "request-commit",
          requestId: "rejected-after-close",
          sha: lateCommit.sha,
        });
        closedWindow.emit("message", {
          type: "request-review-data",
          requestId: "rejected-refresh-after-close",
        });
        closedWindow.emit("message", {
          type: "clipboard-read",
          requestId: "rejected-clipboard-after-close",
        });
        closedWindow.emit("message", {
          type: "clipboard-write",
          text: "must not write after close",
        });
        lateCommitFiles.resolve([lateFile]);
        lateRefresh.resolve(lateReviewData);
        await flushAsyncWork();

        assert.equal(closedWindow.sendCalls.length, sendsBeforeClose);
        assert.equal(closedState.commitFilesCalls.length, commitCallsBeforeClose);
        assert.equal(closedState.getReviewWindowDataCalls.length, reviewCallsBeforeClose);
        assert.deepEqual(closedState.clipboardReads, []);
        assert.deepEqual(closedState.clipboardWrites, []);

        closedWindow.emit("message", {
          type: "submit",
          overallComment: "",
          comments: [
            {
              id: "late-draft-comment",
              fileId: lateFile.id,
              scope: "commits",
              commitSha: lateCommit.sha,
              commitShort: lateCommit.shortSha,
              commitKind: lateCommit.kind,
              side: "modified",
              startLine: 1,
              endLine: 1,
              body: "Recover this draft after native close.",
            },
          ],
          draft: true,
        });
        await flushAsyncWork();
        assert.deepEqual(closedState.composeCalls, [
          {
            files: [],
            payload: {
              type: "submit",
              overallComment: "",
              comments: [
                {
                  id: "late-draft-comment",
                  fileId: lateFile.id,
                  scope: "commits",
                  commitSha: lateCommit.sha,
                  commitShort: lateCommit.shortSha,
                  commitKind: lateCommit.kind,
                  side: "modified",
                  startLine: 1,
                  endLine: 1,
                  body: "Recover this draft after native close.",
                },
              ],
              draft: true,
            },
          },
        ]);
        assert.deepEqual(pasted, ["ANNOTATE GIT DIFF PROMPT"]);
        assert.deepEqual(closedHarness.sentUserMessages, []);

        const shutdownWindow = createMockWindow("shutdown-grace-window");
        const shutdownCommitFiles = createDeferred();
        const shutdownCommit = { ...lateCommit, sha: "shutdown-commit" };
        const shutdownState = createAnnotateGitDiffState({
          windows: [shutdownWindow],
          getReviewWindowDataResults: [{ ...initialReviewData, commits: [shutdownCommit] }],
          commitFilesResults: new Map([[shutdownCommit.sha, shutdownCommitFiles.promise]]),
        });
        const shutdownExtension = await loadAnnotateGitDiffExtension(shutdownState);
        const shutdownHarness = createExtensionHarness();
        shutdownExtension(shutdownHarness.pi);
        const shutdownHandler = shutdownHarness.commands.get("annotate-git-diff").handler;
        const shutdown = shutdownHarness.handlers.get("session_shutdown");
        const { ctx: shutdownCtx } = createCommandContext();
        await shutdownHandler({}, shutdownCtx);
        shutdownWindow.emit("message", {
          type: "request-commit",
          requestId: "shutdown-commit-load",
          sha: shutdownCommit.sha,
        });
        await flushAsyncWork();
        await shutdown({}, shutdownCtx);
        shutdownWindow.emit("message", {
          type: "submit",
          overallComment: "Must not send after shutdown.",
          comments: [],
          draft: false,
        });
        shutdownCommitFiles.resolve([lateFile]);
        await flushAsyncWork();

        assert.deepEqual(shutdownState.commitFilesCalls, [
          { repoRoot: "/repo", sha: shutdownCommit.sha },
        ]);
        assert.deepEqual(shutdownState.composeCalls, []);
        assert.deepEqual(shutdownHarness.sentUserMessages, []);
        assert.deepEqual(shutdownWindow.sendCalls, []);
      },
    );

    await t.test("shows a failed snapshot until a successful refresh retries it", async () => {
      const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
      const sha = "__tlh_working_tree__";
      data.commits = [
        { sha, shortSha: "WT", subject: "Uncommitted changes", kind: "working-tree" },
      ];
      const { elements, sentPayloads, window } = await loadAnnotateGitDiffUiFixture(data);
      const tree = elements.get("file-tree");
      elements.get("scope-commits-button").click();
      const filter = elements.get("sidebar-search-input");
      filter.value = "app.ts";
      filter.dispatchEvent({ type: "input" });
      const request = sentPayloads.find((payload) => payload.type === "request-commit");
      window.__reviewReceive({
        type: "commit-error",
        sha,
        requestId: request.requestId,
        message: "Failed to add <nested>",
      });
      assert.match(tree.innerHTML, /Failed to add &lt;nested&gt;/);
      assert.doesNotMatch(elements.get("summary").textContent, /0 file|0 shown/);

      elements.get("refresh-review-button").click();
      const refresh = sentPayloads.find((payload) => payload.type === "request-review-data");
      window.__reviewReceive({ type: "review-data", requestId: refresh.requestId, ...data });
      const retry = sentPayloads.findLast((payload) => payload.type === "request-commit");
      assert.notEqual(retry.requestId, request.requestId);
      window.__reviewReceive({
        type: "commit-data",
        sha,
        requestId: retry.requestId,
        files: data.files,
      });
      assert.match(elements.get("summary").textContent, /1 file.*1 shown/);
      assert.doesNotMatch(tree.innerHTML, /Failed to add/);
    });

    await t.test(
      "All Files labels a missing HEAD snapshot and leaves an empty blob blank",
      async () => {
        for (const exists of [false, true]) {
          const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
          const [file] = data.files;
          file.hasWorkingTreeFile = false;
          file.worktreeStatus = "deleted";
          const { elements, sentPayloads, window, context } =
            await loadAnnotateGitDiffUiFixture(data);
          elements.get("scope-all-button").click();
          const request = sentPayloads.find(
            (payload) => payload.type === "request-file" && payload.scope === "all",
          );
          window.__reviewReceive({
            ...request,
            type: "file-data",
            kind: "text",
            originalContent: "",
            modifiedContent: "",
            originalExists: exists,
            modifiedExists: exists,
          });
          const displayed = vm.runInContext(
            "getMountedContents(activeFile()).modifiedContent",
            context,
          );
          if (exists) assert.equal(displayed, "");
          else assert.match(displayed, /absent from HEAD/);
        }
      },
    );

    await t.test("distinguishes an image without a preview from a missing image", async () => {
      const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
      const [file] = data.files;
      file.kind = "image";
      file.mimeType = "image/png";
      const { context, elements } = await loadAnnotateGitDiffUiFixture(data);
      context.contents = {
        originalExists: true,
        originalPreviewUrl: null,
        modifiedExists: false,
        modifiedPreviewUrl: null,
      };
      vm.runInContext("renderBinaryPreview(activeFile(), contents)", context);
      const html = elements.get("binary-preview").innerHTML;
      assert.match(html, /present<\/span>[\s\S]*No image preview available/);
      assert.match(html, /absent<\/span>[\s\S]*Not present/);
      assert.doesNotMatch(html, /<img/);
    });

    await t.test("shows a T badge for a file type change", async () => {
      const [data] = createAnnotateGitDiffState().getReviewWindowDataResults;
      data.files[0].gitDiff.status = "type-changed";
      data.files[0].worktreeStatus = "type-changed";
      const { elements } = await loadAnnotateGitDiffUiFixture(data);
      const badge = elements.get("file-status-badge");
      assert.equal(badge.textContent, "T");
      assert.equal(badge.title, "Type changed");
      assert.match(elements.get("file-tree").children.at(-1).innerHTML, />T<\/span>/);
    });

    await t.test(
      "reconciles removed commit UI state through the live review-data handler while preserving comments",
      async () => {
        const removedCommit = {
          sha: "ui-removed-commit",
          shortSha: "ui-remove",
          subject: "Removed UI commit",
          authorName: "TLH",
          authorDate: "2026-01-01",
          kind: "commit",
        };
        const retainedCommit = {
          sha: "ui-retained-commit",
          shortSha: "ui-retain",
          subject: "Retained UI commit",
          authorName: "TLH",
          authorDate: "2026-01-02",
          kind: "commit",
        };
        const removedFile = {
          id: "ui-removed-file",
          path: "src/removed-ui.ts",
          kind: "text",
        };
        const retainedFile = {
          id: "ui-retained-file",
          path: "src/retained-ui.ts",
          kind: "text",
        };
        const initialReviewData = {
          repoRoot: "/repo",
          files: [],
          commits: [removedCommit, retainedCommit],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "ui-initial-base",
          repositoryHasHead: true,
        };
        const ui = await loadAnnotateGitDiffUiFixture(initialReviewData);
        const { state } = ui;
        const removedCommitFileKey = `commits:${removedCommit.sha}:${removedFile.id}`;
        const retainedCommitFileKey = `commits:${retainedCommit.sha}:${retainedFile.id}`;
        const retainedContents = {
          originalContent: "retained-before",
          modifiedContent: "retained-after",
          kind: "text",
          mimeType: null,
          originalExists: true,
          modifiedExists: true,
          originalPreviewUrl: null,
          modifiedPreviewUrl: null,
        };
        const historicalComment = {
          id: "ui-historical-comment",
          fileId: removedFile.id,
          scope: "commits",
          commitSha: removedCommit.sha,
          commitShort: removedCommit.shortSha,
          commitKind: removedCommit.kind,
          side: "modified",
          startLine: 2,
          endLine: 2,
          body: "Keep this comment after the commit disappears.",
        };

        state.commitFilesBySha[removedCommit.sha] = [removedFile];
        state.commitErrors[removedCommit.sha] = "removed commit failed";
        state.commitRequestIds[removedCommit.sha] = "removed-pending";
        state.fileContents[removedCommitFileKey] = { ...retainedContents };
        state.fileErrors[removedCommitFileKey] = "removed file failed";
        state.pendingRequestIds[removedCommitFileKey] = "removed-file-pending";
        state.reviewedFiles[removedFile.id] = true;
        state.scrollPositions[removedCommitFileKey] = { originalTop: 10, modifiedTop: 20 };

        state.commitFilesBySha[retainedCommit.sha] = [retainedFile];
        state.commitErrors[retainedCommit.sha] = "retained commit can retry";
        state.commitRequestIds[retainedCommit.sha] = "retained-pending";
        state.fileContents[retainedCommitFileKey] = retainedContents;
        state.fileErrors[retainedCommitFileKey] = "retained file can retry";
        state.pendingRequestIds[retainedCommitFileKey] = "retained-file-pending";
        state.comments = [historicalComment];
        state.selectedCommitSha = removedCommit.sha;
        state.currentScope = "commits";

        ui.elements.get("refresh-review-button").click();
        const requestId = state.reviewDataRequestId;
        assert.ok(requestId);
        ui.window.__reviewReceive({
          type: "review-data",
          requestId,
          files: [],
          commits: [retainedCommit],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "ui-new-base",
          repositoryHasHead: true,
        });

        assert.equal(state.commitFilesBySha[removedCommit.sha], undefined);
        assert.equal(state.commitErrors[removedCommit.sha], undefined);
        assert.equal(state.commitRequestIds[removedCommit.sha], undefined);
        assert.equal(state.fileContents[removedCommitFileKey], undefined);
        assert.equal(state.fileErrors[removedCommitFileKey], undefined);
        assert.equal(state.pendingRequestIds[removedCommitFileKey], undefined);
        assert.equal(state.reviewedFiles[removedFile.id], undefined);
        assert.equal(state.scrollPositions[removedCommitFileKey], undefined);
        assert.deepEqual(state.commitFilesBySha[retainedCommit.sha], [retainedFile]);
        assert.equal(state.commitErrors[retainedCommit.sha], undefined);
        assert.equal(state.commitRequestIds[retainedCommit.sha], "retained-pending");
        assert.deepEqual(state.fileContents[retainedCommitFileKey], retainedContents);
        assert.equal(state.fileErrors[retainedCommitFileKey], undefined);
        assert.equal(state.pendingRequestIds[retainedCommitFileKey], "retained-file-pending");
        assert.deepEqual(state.comments, [historicalComment]);
        assert.equal(state.selectedCommitSha, retainedCommit.sha);
      },
    );

    await t.test(
      "surfaces repository, request, watcher, and runtime errors while cleaning up watchers",
      async () => {
        const failingReviewWindow = createMockWindow("failing-review-window");
        const initialReviewData = {
          repoRoot: "/repo",
          files: [
            {
              id: "file-1",
              path: "src/app.ts",
              worktreeStatus: "modified",
              hasWorkingTreeFile: true,
              gitDiff: {
                status: "modified",
                oldPath: "src/app.ts",
                newPath: "src/app.ts",
                displayPath: "src/app.ts",
              },
              kind: "text",
              mimeType: null,
            },
          ],
          commits: [
            {
              sha: "deadbeef",
              shortSha: "deadbee",
              subject: "Fixture commit",
              authorName: "TLH",
              authorDate: "2026-01-01",
              kind: "commit",
            },
          ],
          branchBaseRef: "origin/main",
          branchMergeBaseSha: "abc123",
          repositoryHasHead: true,
        };
        const state = createAnnotateGitDiffState({
          windows: [failingReviewWindow],
          getReviewWindowDataResults: [new Error("git metadata unavailable")],
        });
        const extension = await loadAnnotateGitDiffExtension(state);
        const { pi, commands } = createExtensionHarness();
        extension(pi);

        const handler = commands.get("annotate-git-diff").handler;
        const { ctx, notifications, pasted } = createCommandContext({
          editorText: "Existing editor text",
        });

        await handler({}, ctx);
        assert.deepEqual(notifications, [
          { message: "Review failed: git metadata unavailable", level: "error" },
        ]);
        assert.deepEqual(pasted, []);
        assert.equal(state.watchers.length, 0);

        state.getReviewWindowDataResults.push(initialReviewData, new Error("refresh unavailable"));
        state.loadFileResults.set("branch::file-1", new Error("file contents unavailable"));
        state.commitFilesResults.set("deadbeef", new Error("commit metadata unavailable"));
        state.clipboardReadError = new Error("clipboard denied");

        await handler({}, ctx);
        assert.equal(state.watchers.length, 1);

        failingReviewWindow.emit("message", {
          type: "request-file",
          requestId: "file-error-1",
          fileId: "file-1",
          scope: "branch",
          commitSha: null,
        });
        failingReviewWindow.emit("message", {
          type: "request-commit",
          requestId: "commit-error-1",
          sha: "deadbeef",
        });
        failingReviewWindow.emit("message", {
          type: "request-review-data",
          requestId: "refresh-error-1",
        });
        failingReviewWindow.emit("message", {
          type: "clipboard-read",
          requestId: "clipboard-error-1",
        });
        await flushAsyncWork();

        const sentMessages = failingReviewWindow.sendCalls.map(parseReviewWindowMessage);
        assert.deepEqual(
          sentMessages.find((message) => message.type === "file-error"),
          {
            type: "file-error",
            requestId: "file-error-1",
            fileId: "file-1",
            scope: "branch",
            commitSha: null,
            message: "file contents unavailable",
          },
        );
        assert.deepEqual(
          sentMessages.find((message) => message.type === "commit-error"),
          {
            type: "commit-error",
            requestId: "commit-error-1",
            sha: "deadbeef",
            message: "commit metadata unavailable",
          },
        );
        assert.deepEqual(
          sentMessages.find((message) => message.type === "review-data-error"),
          {
            type: "review-data-error",
            requestId: "refresh-error-1",
            message: "refresh unavailable",
          },
        );
        assert.deepEqual(
          sentMessages.find((message) => message.type === "clipboard-data"),
          {
            type: "clipboard-data",
            requestId: "clipboard-error-1",
            text: "",
            message: "clipboard denied",
          },
        );

        state.watchers[0].options.onError(new Error("fs watch unavailable"));
        state.watchers[0].options.onError(new Error("ignored duplicate"));
        assert.deepEqual(notifications.slice(-1), [
          { message: "Review change watcher failed: fs watch unavailable", level: "warning" },
        ]);
        assert.equal(
          notifications.filter((notification) =>
            notification.message.startsWith("Review change watcher failed:"),
          ).length,
          1,
        );

        failingReviewWindow.emit("error", new Error("native host crashed"));
        await flushAsyncWork();

        assert.equal(failingReviewWindow.closeCalls, 1);
        assert.deepEqual(pasted, []);
        assert.equal(state.disposedWatchers, 1);
        assert.equal(state.disposedUiServers, 1);
        assert.equal(state.watchers[0].disposed, true);
        assert.deepEqual(notifications.slice(-1), [
          { message: "Review failed: native host crashed", level: "error" },
        ]);

        state.watchers[0].options.onError(new Error("late watcher error"));
        assert.equal(
          notifications.filter((notification) =>
            notification.message.startsWith("Review change watcher failed:"),
          ).length,
          1,
        );
      },
    );
  },
);

test("shutdown retires an opening window without disturbing a subsequent attempt", async () => {
  const { createWindowLifecycle } = await import("../shared/window-result/window-result.ts");
  const windows = createWindowLifecycle();
  const closed = [];
  const first = windows.begin();
  windows.close();
  const second = windows.begin();
  const late = {
    close() {
      closed.push(1);
      throw new Error("exited");
    },
  };
  assert.equal(windows.attach(first, late), false);
  windows.finishOpening(first);
  assert.equal(windows.busy, true);
  const current = {
    close() {
      closed.push(2);
    },
  };
  assert.equal(windows.attach(second, current), true);
  windows.finishOpening(second);
  assert.equal(windows.release(late), false);
  assert.equal(windows.active, current);
  assert.equal(windows.isCurrent(first), false);
  assert.equal(windows.release(current), true);
  assert.equal(windows.isCurrent(second), true);
  assert.equal(windows.busy, false);
  assert.deepEqual(closed, [1]);
});
