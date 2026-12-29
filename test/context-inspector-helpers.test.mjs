import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");
const contextInspectorModule = await import(
  pathToFileURL(path.join(repoRoot, "extensions/context-inspector/index.ts")).href
);
const { analyzeEntries, buildReportData } = contextInspectorModule.__testing;

function createPi({
  tools = [],
  activeTools = tools.map((tool) => tool.name),
  thinkingLevel = "high",
} = {}) {
  return {
    getActiveTools() {
      return activeTools;
    },
    getAllTools() {
      return tools;
    },
    getThinkingLevel() {
      return thinkingLevel;
    },
  };
}

function createContext({
  branchEntries,
  currentEntries = branchEntries,
  sessionProjection,
  exposeSessionProjection = sessionProjection !== undefined,
  usage,
  systemPrompt = "",
  cwd = "/repo",
  model,
} = {}) {
  const sessionManager = {
    getBranch() {
      return branchEntries;
    },
    buildContextEntries() {
      return currentEntries;
    },
    getSessionId() {
      return "session-123";
    },
    getSessionName() {
      return "main";
    },
    getSessionFile() {
      return "/repo/.pi/sessions/main.json";
    },
  };
  if (exposeSessionProjection) {
    sessionManager.buildSessionProjection = () => sessionProjection;
  }

  return {
    cwd,
    model: model ?? {
      provider: "anthropic",
      id: "claude-opus-4-8",
      contextWindow: 100,
    },
    getSystemPrompt() {
      return systemPrompt;
    },
    getContextUsage() {
      return usage;
    },
    sessionManager,
  };
}

function createClassificationEntries() {
  return [
    {
      type: "message",
      id: "user-1",
      timestamp: "2024-01-01T00:00:00.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
        content: [{ type: "text", text: "Need repo status" }],
      },
    },
    {
      type: "message",
      id: "assistant-1",
      timestamp: "2024-01-01T00:00:01.000Z",
      message: {
        role: "assistant",
        timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
        content: [
          { type: "thinking", thinking: "Check git first" },
          {
            type: "toolCall",
            name: "bash",
            id: "call-1",
            arguments: {
              path: "/tmp/secret.txt",
              command: "git status --short",
            },
          },
          { type: "text", text: "Running it now." },
        ],
      },
    },
    {
      type: "message",
      id: "tool-result-1",
      timestamp: "2024-01-01T00:00:02.000Z",
      message: {
        role: "toolResult",
        timestamp: Date.parse("2024-01-01T00:00:02.000Z"),
        toolName: "bash",
        toolCallId: "call-1",
        content: [{ type: "text", text: " M src/index.ts" }],
        details: {
          truncation: { truncated: true },
          fullOutputPath: "/tmp/full-output.txt",
        },
      },
    },
    {
      type: "message",
      id: "bash-1",
      timestamp: "2024-01-01T00:00:03.000Z",
      message: {
        role: "bashExecution",
        timestamp: Date.parse("2024-01-01T00:00:03.000Z"),
        command: "cat secret.txt",
        output: "top-secret",
        excludeFromContext: true,
      },
    },
    {
      type: "custom_message",
      id: "custom-1",
      timestamp: "2024-01-01T00:00:04.000Z",
      customType: "workspace",
      display: false,
      content: [{ type: "text", text: "Repository hints" }],
    },
    {
      type: "branch_summary",
      id: "branch-1",
      timestamp: "2024-01-01T00:00:05.000Z",
      summary: "Branch summary text",
      fromId: "fork-1",
    },
    {
      type: "compaction",
      id: "compact-1",
      timestamp: "2024-01-01T00:00:06.000Z",
      summary: "Compacted summary text",
      tokensBefore: 4321,
    },
  ];
}

test("context-inspector classifies context segments and preserves useful metadata", () => {
  const { segments, messageCount } = analyzeEntries(createClassificationEntries(), false);

  assert.equal(messageCount, 7);
  assert.deepEqual(
    segments.map((segment) => `${segment.category}:${segment.label}`),
    [
      "user:User message",
      "thinking:Assistant thinking",
      "toolCalls:Tool call: bash",
      "assistant:Assistant response",
      "toolResults:Tool result: bash",
      "bash:User bash execution",
      "custom:Custom context: workspace",
      "summaries:Branch summary",
      "summaries:Compaction summary",
    ],
  );

  const toolCall = segments.find((segment) => segment.category === "toolCalls");
  assert.equal(toolCall.path, "/tmp/secret.txt");
  assert.equal(toolCall.command, "git status --short");
  assert.match(toolCall.preview, /bash\(/);

  const toolResult = segments.find((segment) => segment.category === "toolResults");
  assert.match(toolResult.note, /Result was truncated before entering context\./);
  assert.match(toolResult.note, /Full output: \/tmp\/full-output\.txt/);

  const bashSegment = segments.find((segment) => segment.category === "bash");
  assert.equal(bashSegment.excluded, true);
  assert.match(bashSegment.note, /excludeFromContext/);

  const customSegment = segments.find((segment) => segment.category === "custom");
  assert.equal(customSegment.displayOnly, true);
  assert.match(customSegment.note, /Hidden in TUI/);

  const compactionSegment = segments.find((segment) => segment.label === "Compaction summary");
  assert.match(compactionSegment.note, /4\.3k earlier tokens/);
});

test("context-inspector excludes bounded nested-call metadata from attribution", () => {
  const entries = [
    {
      type: "message",
      id: "assistant-parent",
      message: {
        role: "assistant",
        content: [{ type: "toolCall", name: "codemode", id: "parent-call", arguments: {} }],
      },
    },
    {
      type: "message",
      id: "parent-result",
      message: {
        role: "toolResult",
        toolName: "codemode",
        toolCallId: "parent-call",
        content: [{ type: "text", text: "parent result only" }],
        nestedCalls: {
          complete: false,
          calls: [
            { id: "parent-call/1", name: "read", arguments: { path: "/secret" }, status: "ok" },
          ],
        },
      },
    },
  ];
  const parentOnly = structuredClone(entries);
  delete parentOnly[1].message.nestedCalls;
  const attribution = (segments) => segments.map(({ category, tokens }) => ({ category, tokens }));
  const result = analyzeEntries(entries, false);
  assert.deepEqual(
    attribution(result.segments),
    attribution(analyzeEntries(parentOnly, false).segments),
  );
  assert.doesNotMatch(JSON.stringify(result.segments), /\/secret/);
  const toolResults = result.segments.filter((segment) => segment.category === "toolResults");
  assert.equal(toolResults.length, 1);
  assert.match(toolResults[0].detail, /parent result only/);
  assert.match(toolResults[0].note, /bounded nested tool call.*incompletely/);
});

test("context-inspector redacts segment text and metadata consistently", () => {
  const unredacted = analyzeEntries(createClassificationEntries(), false).segments;
  const { segments } = analyzeEntries(createClassificationEntries(), true);

  const originalToolCall = unredacted.find((segment) => segment.category === "toolCalls");
  const toolCall = segments.find((segment) => segment.category === "toolCalls");
  assert.equal(
    toolCall.preview,
    `[redacted ${originalToolCall.detail.length.toLocaleString()} chars]`,
  );
  assert.equal(
    toolCall.detail,
    `[redacted ${originalToolCall.detail.length.toLocaleString()} characters]`,
  );
  assert.equal(toolCall.entryId, "[redacted entry]");
  assert.equal(toolCall.timestamp, "[redacted timestamp]");
  assert.equal(toolCall.toolCallId, "[redacted tool call]");
  assert.equal(toolCall.path, "[redacted path]");
  assert.equal(toolCall.command, "[redacted command]");

  const bashSegment = segments.find((segment) => segment.category === "bash");
  assert.equal(bashSegment.command, "[redacted command]");
  assert.equal(bashSegment.note, "[redacted note]");
});

test("context-inspector current context applies projection omissions and replacements while full history stays raw", () => {
  const keptEntry = {
    type: "message",
    id: "kept-user",
    timestamp: "2024-01-01T00:00:00.000Z",
    message: {
      role: "user",
      timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
      content: [{ type: "text", text: "kept model context" }],
    },
  };
  const omittedEntry = {
    type: "message",
    id: "omitted-user",
    timestamp: "2024-01-01T00:00:01.000Z",
    message: {
      role: "user",
      timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
      content: [{ type: "text", text: "omitted from model context" }],
    },
  };
  const replacedEntry = {
    type: "message",
    id: "replaced-user",
    timestamp: "2024-01-01T00:00:02.000Z",
    message: {
      role: "user",
      timestamp: Date.parse("2024-01-01T00:00:02.000Z"),
      content: [{ type: "text", text: "original content only in history" }],
    },
  };
  const omissionEdit = {
    type: "context_edit",
    id: "omit-edit",
    parentId: "omitted-user",
    timestamp: "2024-01-01T00:00:03.000Z",
    targetId: "omitted-user",
    replacement: null,
  };
  const replacementEdit = {
    type: "context_edit",
    id: "replace-edit",
    parentId: "replaced-user",
    timestamp: "2024-01-01T00:00:04.000Z",
    targetId: "replaced-user",
    replacement: { content: [{ type: "text", text: "replacement content used by model" }] },
  };
  const replacementMessage = {
    ...replacedEntry.message,
    content: [{ type: "text", text: "replacement content used by model" }],
  };
  const branchEntries = [keptEntry, omittedEntry, replacedEntry, omissionEdit, replacementEdit];
  const sessionProjection = {
    entries: [
      { sourceEntry: keptEntry, messages: [keptEntry.message] },
      { sourceEntry: omittedEntry, messages: [] },
      { sourceEntry: replacedEntry, messages: [replacementMessage] },
      { sourceEntry: omissionEdit, messages: [] },
      { sourceEntry: replacementEdit, messages: [] },
    ],
    messages: [keptEntry.message, replacementMessage],
    thinkingLevel: "high",
    model: { provider: "anthropic", modelId: "claude-opus-4-8" },
  };

  const report = buildReportData(
    createPi(),
    createContext({ branchEntries, sessionProjection, usage: { tokens: 20, contextWindow: 100 } }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  const currentText = report.datasets.current.segments.map((segment) => segment.detail).join("\n");
  const fullText = report.datasets.full.segments.map((segment) => segment.detail).join("\n");

  assert.equal(report.datasets.current.stats.messageCount, 2);
  assert.equal(report.datasets.full.stats.messageCount, 3);
  assert.match(currentText, /kept model context/);
  assert.match(currentText, /replacement content used by model/);
  assert.doesNotMatch(currentText, /omitted from model context/);
  assert.doesNotMatch(currentText, /original content only in history/);
  assert.match(fullText, /omitted from model context/);
  assert.match(fullText, /original content only in history/);
  assert.doesNotMatch(fullText, /replacement content used by model/);
  assert.equal(
    report.datasets.current.segments.find((segment) =>
      segment.preview.includes("replacement content used by model"),
    ).entryId,
    "replaced-user",
  );
});

test("context-inspector attributes schema overhead only to active tools", () => {
  const active = {
    name: "lookup",
    parameters: { type: "object", properties: { queryMarker: { type: "string" } } },
  };
  const inactive = {
    name: "archive",
    parameters: { type: "object", properties: { archiveMarker: { type: "string" } } },
  };
  const current = (tools) =>
    buildReportData(
      createPi({ tools, activeTools: [active.name] }),
      createContext({ branchEntries: [] }),
      { defaultDataset: "current", redact: false },
    ).datasets.current;
  const { segments, stats } = current([inactive, active]);
  const schemas = segments.filter((segment) => segment.category === "toolSchemas");
  assert.equal(schemas.length, 1);
  assert.match(schemas[0].detail, /queryMarker/);
  assert.doesNotMatch(JSON.stringify(segments), /archiveMarker/);
  const schemaTokens = (stats) => stats.categories.find(({ id }) => id === "toolSchemas")?.tokens;
  assert.ok(schemaTokens(stats) > 0);
  assert.equal(schemaTokens(stats), schemaTokens(current([active]).stats));
});

test("context-inspector projection uses Pi 0.87 compaction provenance without double-counting system overhead or stale summaries", () => {
  const systemMessage = {
    role: "system",
    timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
    content: [{ type: "text", text: "persisted system message should not be analyzed separately" }],
  };
  const latestSummaryMessage = {
    role: "compactionSummary",
    timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
    summary: "latest projected compaction summary",
    tokensBefore: 4321,
  };
  const userMessage = {
    role: "user",
    timestamp: Date.parse("2024-01-01T00:00:02.000Z"),
    content: [{ type: "text", text: "message retained after compaction" }],
  };
  const latestCompaction = {
    type: "compaction",
    id: "latest-compaction",
    timestamp: "2024-01-01T00:00:03.000Z",
    summary: "latest projected compaction summary",
    tokensBefore: 4321,
  };
  const staleCompaction = {
    type: "compaction",
    id: "stale-compaction",
    timestamp: "2024-01-01T00:00:04.000Z",
    summary: "stale summary must stay out of current context",
    tokensBefore: 1234,
  };
  const retainedEntry = {
    type: "message",
    id: "retained-user",
    timestamp: "2024-01-01T00:00:05.000Z",
    message: userMessage,
  };
  const branchEntries = [latestCompaction, staleCompaction, retainedEntry];
  const sessionProjection = {
    entries: [
      { sourceEntry: latestCompaction, messages: [systemMessage, latestSummaryMessage] },
      { sourceEntry: staleCompaction, messages: [] },
      { sourceEntry: retainedEntry, messages: [userMessage] },
    ],
    messages: [systemMessage, latestSummaryMessage, userMessage],
    thinkingLevel: "high",
    model: { provider: "anthropic", modelId: "claude-opus-4-8" },
  };

  const report = buildReportData(
    createPi(),
    createContext({
      branchEntries,
      sessionProjection,
      systemPrompt: "active system prompt represented by overhead",
      usage: { tokens: null, contextWindow: 100 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  const current = report.datasets.current;
  const currentText = current.segments.map((segment) => segment.detail).join("\n");
  const fullText = report.datasets.full.segments.map((segment) => segment.detail).join("\n");
  const systemSegments = current.segments.filter((segment) => segment.category === "system");
  const systemCategory = current.stats.categories.find((category) => category.id === "system");

  assert.equal(
    current.stats.messageCount,
    2,
    "system overhead is not counted as a projected conversation message",
  );
  assert.equal(
    systemSegments.length,
    1,
    "the projected persisted system message is not double-counted",
  );
  assert.equal(systemSegments[0].detail, "active system prompt represented by overhead");
  assert.equal(systemCategory.segments, 1);
  assert.equal(systemCategory.tokens, systemSegments[0].tokens);
  assert.equal(current.stats.providerDeltaTokens, 0);
  assert.match(currentText, /latest projected compaction summary/);
  assert.match(currentText, /message retained after compaction/);
  assert.doesNotMatch(currentText, /stale summary must stay out of current context/);
  assert.doesNotMatch(currentText, /persisted system message should not be analyzed separately/);
  assert.match(fullText, /stale summary must stay out of current context/);
});

test("context-inspector rejects malformed projection provenance or roles and falls back to raw current entries", () => {
  const projectedEntry = {
    type: "message",
    id: "projected-entry",
    timestamp: "2024-01-01T00:00:00.000Z",
    message: {
      role: "user",
      timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
      content: [{ type: "text", text: "projection should be rejected" }],
    },
  };
  const fallbackEntry = {
    type: "message",
    id: "fallback-entry",
    timestamp: "2024-01-01T00:00:01.000Z",
    message: {
      role: "user",
      timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
      content: [{ type: "text", text: "raw fallback current context" }],
    },
  };
  const malformedProjection = {
    entries: [{ sourceEntry: { ...projectedEntry, id: 42 }, messages: [projectedEntry.message] }],
    messages: [projectedEntry.message],
  };
  const report = buildReportData(
    createPi(),
    createContext({
      branchEntries: [projectedEntry],
      currentEntries: [fallbackEntry],
      sessionProjection: malformedProjection,
      usage: { tokens: 10, contextWindow: 100 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  const currentText = report.datasets.current.segments.map((segment) => segment.detail).join("\n");
  assert.match(currentText, /raw fallback current context/);
  assert.doesNotMatch(currentText, /projection should be rejected/);

  const malformedRoleReport = buildReportData(
    createPi(),
    createContext({
      branchEntries: [projectedEntry],
      currentEntries: [fallbackEntry],
      sessionProjection: {
        entries: [{ sourceEntry: projectedEntry, messages: [{ content: "missing role" }] }],
      },
      usage: { tokens: 10, contextWindow: 100 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  const malformedRoleText = malformedRoleReport.datasets.current.segments
    .map((segment) => segment.detail)
    .join("\n");
  assert.match(malformedRoleText, /raw fallback current context/);
});

test("context-inspector report data falls back to buildContextEntries when projection is unavailable", () => {
  const branchEntries = [
    {
      type: "message",
      id: "user-branch",
      timestamp: "2024-01-01T00:00:00.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
        content: [
          { type: "text", text: "branch-only text that should stay out of current context" },
        ],
      },
    },
  ];
  const currentEntries = [
    {
      type: "message",
      id: "user-current",
      timestamp: "2024-01-01T00:00:01.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
        content: [{ type: "text", text: "current-context text" }],
      },
    },
  ];

  const report = buildReportData(
    createPi(),
    createContext({
      branchEntries,
      currentEntries,
      exposeSessionProjection: false,
      usage: { tokens: 10, contextWindow: 100 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );

  assert.equal(report.datasets.current.stats.messageCount, 1);
  assert.equal(report.datasets.full.stats.messageCount, 1);
  assert.ok(
    report.datasets.current.stats.topSegments.some((segment) =>
      segment.preview.includes("current-context text"),
    ),
  );
  assert.ok(
    report.datasets.full.stats.topSegments.some((segment) =>
      segment.preview.includes("branch-only text"),
    ),
  );
  assert.ok(
    report.datasets.full.stats.topSegments.every(
      (segment) => !segment.preview.includes("current-context text"),
    ),
  );
});

test("context-inspector report data uses buildContextEntries for compacted current context while full history stays on the branch", () => {
  const branchEntries = [
    {
      type: "message",
      id: "user-early",
      timestamp: "2024-01-01T00:00:00.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
        content: [{ type: "text", text: "early user message" }],
      },
    },
    {
      type: "message",
      id: "assistant-early",
      timestamp: "2024-01-01T00:00:01.000Z",
      message: {
        role: "assistant",
        timestamp: Date.parse("2024-01-01T00:00:01.000Z"),
        content: [{ type: "text", text: "early assistant response" }],
      },
    },
    {
      type: "message",
      id: "kept-user",
      timestamp: "2024-01-01T00:00:02.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:02.000Z"),
        content: [{ type: "text", text: "kept user message" }],
      },
    },
    {
      type: "compaction",
      id: "compaction-1",
      firstKeptEntryId: "kept-user",
      timestamp: "2024-01-01T00:00:03.000Z",
      summary: "compacted branch summary",
      tokensBefore: 200,
    },
    {
      type: "message",
      id: "assistant-late",
      timestamp: "2024-01-01T00:00:04.000Z",
      message: {
        role: "assistant",
        timestamp: Date.parse("2024-01-01T00:00:04.000Z"),
        content: [{ type: "text", text: "latest assistant response" }],
      },
    },
  ];
  const currentEntries = [branchEntries[3], branchEntries[2], branchEntries[4]];

  const report = buildReportData(
    createPi(),
    createContext({ branchEntries, currentEntries, usage: { tokens: 20, contextWindow: 100 } }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );

  assert.equal(report.datasets.current.stats.messageCount, 3);
  assert.equal(report.datasets.full.stats.messageCount, 5);
  assert.ok(
    report.datasets.current.stats.topSegments.some(
      (segment) => segment.label === "Compaction summary",
    ),
  );
  assert.ok(
    report.datasets.current.stats.topSegments.some((segment) =>
      segment.preview.includes("kept user message"),
    ),
  );
  assert.ok(
    report.datasets.current.stats.topSegments.every(
      (segment) => !segment.preview.includes("early user message"),
    ),
  );
  assert.ok(
    report.datasets.full.stats.topSegments.some((segment) =>
      segment.preview.includes("early user message"),
    ),
  );
  assert.ok(
    report.datasets.full.stats.topSegments.some((segment) =>
      segment.preview.includes("early assistant response"),
    ),
  );
});

test("context-inspector reports virtual selection and latest routed physical identity without inferring its limit", () => {
  const routedAssistant = {
    role: "assistant",
    provider: "anthropic",
    model: "claude-routed",
    content: [{ type: "text", text: "routed response" }],
  };
  const branchEntries = [
    {
      type: "message",
      id: "routed-assistant",
      message: routedAssistant,
    },
  ];
  const model = {
    provider: "router",
    api: "pi-virtual",
    id: "virtual-selection",
    contextWindow: 1_000_000,
  };
  const report = buildReportData(
    createPi(),
    createContext({
      branchEntries,
      model,
      usage: { tokens: 40, contextWindow: 128_000, percent: 0.03125 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );

  assert.equal(report.model.virtual, true);
  assert.deepEqual(report.model.routed, { provider: "anthropic", id: "claude-routed" });
  assert.equal(report.model.contextWindow, 1_000_000);
  assert.equal(report.contextUsage.contextWindow, 128_000);
  assert.ok(
    report.notes.some((note) =>
      note.includes("Latest routed physical response: anthropic/claude-routed"),
    ),
  );

  const virtualReply = {
    role: "assistant",
    provider: model.provider,
    model: model.id,
    api: model.api,
    stopReason: "stop",
    content: [{ type: "text", text: "virtual response" }],
  };
  const unknownUsage = buildReportData(
    createPi(),
    createContext({
      branchEntries: [
        ...branchEntries,
        { type: "message", id: "virtual-reply", message: virtualReply },
      ],
      model,
      usage: { tokens: null, contextWindow: null },
    }),
    { defaultDataset: "current", redact: false },
  );
  assert.equal(unknownUsage.contextUsage.contextWindow, null);
  assert.deepEqual(unknownUsage.model.routed, { provider: "anthropic", id: "claude-routed" });
});

test("context-inspector ignores failed or virtual responses and only labels routed identity for virtual selections", () => {
  const failedVirtualResponse = {
    role: "assistant",
    provider: "router",
    model: "virtual-selection",
    api: "pi-virtual",
    stopReason: "error",
    content: [{ type: "text", text: "routing failed" }],
  };
  const failedReport = buildReportData(
    createPi(),
    createContext({
      branchEntries: [{ type: "message", id: "failed-route", message: failedVirtualResponse }],
      model: {
        provider: "router",
        api: "pi-virtual",
        id: "virtual-selection",
        contextWindow: 1_000_000,
      },
      usage: { tokens: 40, contextWindow: 128_000, percent: 0.03125 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  assert.equal(failedReport.model.routed, undefined);
  assert.ok(
    failedReport.notes.some((note) => note.includes("no provider context window is inferred")),
  );

  const physicalReport = buildReportData(
    createPi(),
    createContext({
      branchEntries: [
        {
          type: "message",
          id: "physical-response",
          message: {
            role: "assistant",
            provider: "anthropic",
            model: "previous-physical",
            content: [{ type: "text", text: "normal switch" }],
          },
        },
      ],
      model: {
        provider: "openai",
        api: "openai-responses",
        id: "new-physical",
        contextWindow: 200_000,
      },
      usage: { tokens: 40, contextWindow: 200_000, percent: 0.02 },
    }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  assert.equal(physicalReport.model.virtual, false);
  assert.equal(physicalReport.model.routed, undefined);
  assert.ok(
    physicalReport.notes.every((note) => !note.includes("Latest routed physical response")),
  );
});

test("context-inspector skips physical error and aborted responses after an earlier routed response", () => {
  const successfulRoutedResponse = {
    role: "assistant",
    provider: "anthropic",
    model: "successful-physical",
    api: "anthropic-messages",
    content: [{ type: "text", text: "successful response" }],
  };

  for (const stopReason of ["error", "aborted"]) {
    const failedPhysicalResponse = {
      role: "assistant",
      provider: "openai",
      model: "failed-physical",
      api: "openai-responses",
      stopReason,
      content: [{ type: "text", text: `${stopReason} response` }],
    };
    const report = buildReportData(
      createPi(),
      createContext({
        branchEntries: [
          { type: "message", id: "successful-route", message: successfulRoutedResponse },
          { type: "message", id: `${stopReason}-physical-route`, message: failedPhysicalResponse },
        ],
        model: {
          provider: "router",
          api: "pi-virtual",
          id: "virtual-selection",
          contextWindow: 1_000_000,
        },
        usage: { tokens: 40, contextWindow: 128_000, percent: 0.03125 },
      }),
      { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
    );

    assert.deepEqual(report.model.routed, { provider: "anthropic", id: "successful-physical" });
    assert.ok(
      report.notes.some((note) =>
        note.includes("Latest routed physical response: anthropic/successful-physical"),
      ),
    );
  }
});

test("context-inspector report data handles unknown usage, estimator overage, provider delta, and redacted session info", (t) => {
  const branchEntries = [
    {
      type: "message",
      id: "user-1",
      timestamp: "2024-01-01T00:00:00.000Z",
      message: {
        role: "user",
        timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
        content: [{ type: "text", text: "x".repeat(40) }],
      },
    },
  ];
  const pi = createPi();

  const ctx = createContext({ branchEntries, usage: { tokens: null, contextWindow: null } });
  const getters = ["getSessionId", "getSessionName", "getSessionFile"].map((name) =>
    t.mock.method(ctx.sessionManager, name),
  );
  const unknownUsage = buildReportData(pi, ctx, {
    open: false,
    keep: false,
    redact: true,
    defaultDataset: "current",
    help: false,
  });
  for (const getter of getters) assert.equal(getter.mock.callCount(), 0, getter.name);
  assert.equal(unknownUsage.cwd, "[redacted cwd]");
  assert.deepEqual(unknownUsage.session, {
    id: "[redacted session]",
    name: "[redacted session name]",
    file: "[redacted session file]",
  });
  assert.match(unknownUsage.notes.join("\n"), /Current context usage is unknown/);

  const unredacted = buildReportData(pi, ctx, { redact: false });
  for (const getter of getters) assert.ok(getter.mock.callCount() > 0, getter.name);
  assert.deepEqual(unredacted.session, {
    id: "session-123",
    name: "main",
    file: "/repo/.pi/sessions/main.json",
  });

  const overage = buildReportData(
    pi,
    createContext({ branchEntries, usage: { tokens: 5, contextWindow: 100 } }),
    { open: false, keep: false, redact: false, defaultDataset: "current", help: false },
  );
  assert.equal(overage.datasets.current.stats.estimatorOverageTokens, 5);
  assert.equal(overage.datasets.current.stats.providerDeltaTokens, 0);
  assert.ok(overage.notes.some((note) => note.includes("scaled down proportionally")));

  const providerDelta = buildReportData(
    pi,
    createContext({ branchEntries, usage: { tokens: 20, contextWindow: 100 } }),
    { open: false, keep: false, redact: false, defaultDataset: "full", help: false },
  );
  assert.equal(providerDelta.options.defaultDataset, "full");
  assert.equal(providerDelta.datasets.current.stats.providerDeltaTokens, 10);
  assert.ok(
    providerDelta.datasets.current.stats.categories.some(
      (category) => category.id === "providerDelta",
    ),
  );
  assert.ok(
    providerDelta.notes.some((note) => note.includes("unattributed provider/serialization delta")),
  );
});

test("context-inspector mirrors Pi bash truncation notes for all branches", () => {
  const bashSegment = (extra) => {
    const { segments } = analyzeEntries(
      [
        {
          type: "message",
          id: "bash-t",
          timestamp: "2024-01-01T00:00:00.000Z",
          message: {
            role: "bashExecution",
            timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
            command: "yes",
            output: "y",
            truncated: true,
            ...extra,
          },
        },
      ],
      false,
    );
    return segments.find((segment) => segment.category === "bash");
  };
  const text = (segment) => JSON.stringify(segment);

  assert.match(
    text(bashSegment({ fullOutputPath: "/tmp/full.txt", fullOutputError: "ignored" })),
    /\[Output truncated\. Full output: \/tmp\/full\.txt\]/,
  );
  assert.match(
    text(bashSegment({ fullOutputError: "disk full" })),
    /\[Output truncated\. Could not save the full output: disk full\]/,
  );
  assert.match(text(bashSegment({})), /\[Output truncated\]/);
});

test("context-inspector notes fullOutputError on tool results", () => {
  const { segments } = analyzeEntries(
    [
      {
        type: "message",
        id: "tr-err",
        timestamp: "2024-01-01T00:00:00.000Z",
        message: {
          role: "toolResult",
          timestamp: Date.parse("2024-01-01T00:00:00.000Z"),
          toolName: "bash",
          toolCallId: "call-1",
          content: [{ type: "text", text: "out" }],
          details: { truncation: { truncated: true }, fullOutputError: "disk full" },
        },
      },
    ],
    false,
  );
  const seg = segments.find((s) => s.category === "toolResults");
  assert.match(seg.note, /Full output not saved: disk full/);
});

function renderReport(data) {
  const html = contextInspectorModule.__testing.buildHtml(data);
  const elements = new Map();
  function createElement(tag) {
    return {
      tag,
      value: "",
      style: {},
      children: [],
      classList: { toggle() {} },
      replaceChildren(...children) {
        this.children = children;
      },
      append(child) {
        this.children.push(child);
      },
      addEventListener(type, handler) {
        this[type] = () => handler({ target: this });
      },
      setAttribute(key, value) {
        this[key] = value;
      },
    };
  }
  for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g))
    elements.set(id, createElement(tag));
  const getElementById = (id) => elements.get(id);
  function scriptBody(openingTag) {
    const start = html.indexOf(openingTag);
    assert.notEqual(start, -1, openingTag);
    const end = html.indexOf("</script>", start);
    assert.ok(end > start);
    return html.slice(start + openingTag.length, end);
  }
  getElementById("report-data").textContent = scriptBody(
    '<script id="report-data" type="application/json">',
  );
  vm.runInNewContext(scriptBody("<script>"), {
    document: { createElement, getElementById },
  });
  return getElementById;
}

function userEntry(content) {
  return { type: "message", message: { role: "user", content } };
}

test("the context card stays on the current estimate while viewing full history", () => {
  const currentEntries = [userEntry("abcd")];
  const branchEntries = [userEntry("earlier text"), ...currentEntries];
  for (const tokens of [null, 8]) {
    const data = buildReportData(
      createPi(),
      createContext({ currentEntries, branchEntries, usage: { tokens } }),
      { defaultDataset: "full" },
    );
    const get = renderReport(data);
    const [context, full] = get("cards").children;
    assert.equal(full.children[1].textContent, "4");
    assert.equal(context.children[1].textContent, String(tokens ?? 1));
    if (tokens === null) assert.match(context.children[2].textContent, /estimat/i);
    get("dataset-current").click();
    assert.equal(get("cards").children[0].children[1].textContent, String(tokens ?? 1));
  }
});

test("scaled category counts share a single rounding budget", () => {
  for (const tokens of [0, 1, 2, 3]) {
    const {
      datasets: {
        current: { stats },
      },
    } = buildReportData(
      createPi(),
      createContext({
        branchEntries: [userEntry("abcd")],
        systemPrompt: "abcd",
        usage: { tokens },
      }),
      { defaultDataset: "current" },
    );
    assert.equal(
      stats.categories.reduce((sum, c) => sum + c.displayTokens, 0),
      tokens,
    );
    assert.equal(
      Math.round(stats.categories.reduce((sum, c) => sum + c.percent, 0)),
      tokens ? 100 : 0,
    );
    assert.ok(stats.categories.every((c) => Number.isInteger(c.displayTokens)));
  }
});

function clickFilter(row) {
  row.children[1].children[1].click();
}

test("generated turn and segment filters match only their own field and exact key", () => {
  const branchEntries = Array.from({ length: 11 }, (_, i) =>
    userEntry(i === 3 ? "seg-1 turn:1" : "t" + i),
  );
  const get = renderReport(buildReportData(createPi(), createContext({ branchEntries }), {}));
  const rows = () => get("segments").children;
  clickFilter(
    get("top-turns").children.find((row) => row.children[0].children[0].textContent === "Turn 1"),
  );
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].children[1].children.at(-1).textContent, "t0");
  clickFilter(
    get("top-segments").children.find((row) =>
      row.children[0].children[1].textContent.endsWith("t1"),
    ),
  );
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].children[1].children.at(-1).textContent, "t1");
  get("search").input();
  assert.equal(rows().length, 3);
  get("clear-filter").click();
  assert.equal(rows().length, 11);
});

test("tool and path buttons filter matching records and reset across datasets", () => {
  const branchEntries = [
    {
      type: "message",
      message: {
        role: "assistant",
        content: ["read", "readFile"].map((name) => ({
          type: "toolCall",
          name,
          arguments: { path: "/" + name },
        })),
      },
    },
    userEntry("/read"),
  ];
  const get = renderReport(buildReportData(createPi(), createContext({ branchEntries }), {}));
  for (const key of ["top-tools", "top-paths"]) {
    clickFilter(
      get(key).children.find((row) => row.children[0].children[0].textContent.endsWith("read")),
    );
    assert.equal(get("segments").children.length, 1);
  }
  get("dataset-full").click();
  assert.equal(get("segments").children.length, 3);
  assert.equal(get("search").value, "");
});

test("legend selection follows clicks, category changes, dataset changes and clear", () => {
  const branchEntries = [userEntry("hello")];
  const get = renderReport(
    buildReportData(
      createPi(),
      createContext({ branchEntries, currentEntries: [], systemPrompt: "x" }),
      { defaultDataset: "full" },
    ),
  );
  const active = () => get("legend").children.filter((n) => n.className.includes("active"));
  const [user, system] = get("legend").children;
  user.click();
  assert.deepEqual(active(), [user]);
  const select = get("category-filter");
  select.value = "system";
  select.change();
  assert.deepEqual(active(), [system]);
  get("clear-filter").click();
  assert.deepEqual(active(), []);
  user.click();
  get("dataset-current").click();
  assert.deepEqual(active(), []);
  assert.equal(select.value, "");
  get("dataset-full").click();
  assert.deepEqual(active(), []);
});

test("provider delta stays in the chart without offering an empty drilldown", () => {
  const data = buildReportData(
    createPi(),
    createContext({ branchEntries: [userEntry("abcd")], usage: { tokens: 10 } }),
    {},
  );
  const get = renderReport(data);
  const [delta, user] = get("legend").children;
  assert.equal(delta.tag, "div");
  assert.equal(delta.click, undefined);
  assert.match(delta.children[2].textContent, /90\.0%/);
  assert.equal(
    get("category-filter").children.some((option) => option.value === "providerDelta"),
    false,
  );
  assert.equal(data.datasets.current.stats.categories[0].segments, 0);
  assert.equal(user.tag, "button");
  user.click();
  assert.equal(get("category-filter").value, user.value);
});

test("nested calls are noted once on the first emitted result segment", () => {
  const image = { type: "image", mimeType: "image/webp" };
  const text = { type: "text", text: "result" };
  for (const content of [[image], [{ type: "text", text: "" }, image, text], [text, text, image]]) {
    const entries = [
      {
        type: "message",
        message: {
          role: "toolResult",
          content,
          nestedCalls: { complete: true, calls: [{ name: "read" }] },
        },
      },
    ];
    const { segments } = analyzeEntries(entries, false);
    assert.match(segments[0].note, /1 bounded nested tool call/);
    assert.equal(segments.filter((s) => s.note?.includes("bounded nested")).length, 1);
    assert.match(segments.find((s) => s.category === "images").note, /image\/webp/);
    const redacted = analyzeEntries(entries, true);
    assert.equal(redacted.segments[0].note, "[redacted note]");
  }
});

test("custom image segments retain the same hidden display flag as their parent", () => {
  const image = { type: "image", mimeType: "image/webp" };
  for (const display of [true, false]) {
    for (const content of [[image], [{ type: "text", text: "note" }, image]]) {
      const { segments } = analyzeEntries(
        [{ type: "message", message: { role: "custom", display, content } }],
        false,
      );
      assert.ok(segments.some((s) => s.category === "images"));
      for (const segment of segments) assert.equal(segment.displayOnly, !display);
    }
  }
});

test("fallback routed model ignores omitted branch messages", () => {
  const response = (model) => ({
    type: "message",
    id: model,
    message: { role: "assistant", provider: "p", model, content: [{ type: "text", text: model }] },
  });
  const current = response("kept");
  const ctx = createContext({
    model: { provider: "p", id: "auto", api: "pi-virtual" },
    branchEntries: [current, response("omitted")],
    currentEntries: [current],
  });
  const report = buildReportData(createPi(), ctx, { defaultDataset: "current", redact: false });
  assert.equal(report.model.routed.id, "kept");
});
