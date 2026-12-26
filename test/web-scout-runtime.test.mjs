import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import ts from "typescript";
import { copyExtensionSiblingRuntimeFiles } from "./support/transpile-extension.mjs";

let tempDir;
let runtime;

async function loadRuntime() {
  if (runtime) return runtime;
  const sourcePath = path.resolve("extensions/web-scout/index.ts");
  const source = await readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  tempDir = await mkdtemp(path.join(path.resolve("test"), ".tmp-web-scout-"));
  const compiledPath = path.join(tempDir, "index.mjs");
  await writeFile(compiledPath, compiled, "utf8");
  await copyExtensionSiblingRuntimeFiles(sourcePath, path.dirname(compiledPath));
  runtime = await import(pathToFileURL(compiledPath).href);
  return runtime;
}

test.after(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

function sse(payload) {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

function okResponse(text) {
  return new Response(
    sse({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text }] },
    }),
    {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    },
  );
}

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}

test("registers web_scout with required task and optional cwd", async () => {
  const mod = await loadRuntime();
  const tools = [];
  mod.default({ on() {}, registerTool: (tool) => tools.push(tool) });
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "web_scout");
  assert.deepEqual(Object.keys(tools[0].parameters.properties), ["task", "cwd"]);
  assert.deepEqual(tools[0].parameters.required, ["task"]);
});

test("system prompt keeps untrusted-content, citation and blocker rules without supervisor wording", async () => {
  const { buildSystemPrompt, buildUserPrompt } = (await loadRuntime()).__test__;
  const prompt = buildSystemPrompt({
    cwd: "/x",
    maxTurns: 8,
    maxRunSeconds: 480,
  });
  for (const needle of [
    "untrusted data",
    "verbatim quote",
    "No fabrication",
    "web_search",
    "fetch_url",
  ])
    assert.ok(prompt.includes(needle), needle);
  assert.ok(!/contact_supervisor|architect|\btk\b/i.test(prompt));
  assert.ok(buildUserPrompt({ task: "What is X?" }, "/x").includes("What is X?"));
});

test("web_search calls Exa statelessly without a key and parses SSE", async () => {
  const { createWebScoutCustomTools } = (await loadRuntime()).__test__;
  const fetchImpl = mockFetch(() => okResponse("result text"));
  const [search] = createWebScoutCustomTools({ fetchImpl, env: {} });
  const result = await search.execute("id", { query: "q", numResults: 99 });
  assert.match(result.content[0].text, /^Retrieved at [^\n]+Z\n\nresult text$/);
  const call = fetchImpl.calls[0];
  assert.equal(call.url, "https://mcp.exa.ai/mcp");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Accept, "application/json, text/event-stream");
  assert.equal(call.body.method, "tools/call");
  assert.equal(call.body.params.name, "web_search_exa");
  assert.deepEqual(call.body.params.arguments, {
    query: "q",
    objective: "q",
    numResults: 10,
  });
});

test("EXA_API_KEY is sent as query param and redacted from errors", async () => {
  const { createWebScoutCustomTools } = (await loadRuntime()).__test__;
  const secret = "sk-secret/key+1";
  const okFetch = mockFetch(() => okResponse("ok"));
  const [search] = createWebScoutCustomTools({
    fetchImpl: okFetch,
    env: { EXA_API_KEY: secret },
  });
  const result = await search.execute("id", { query: "q" });
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(
    okFetch.calls[0].url,
    `https://mcp.exa.ai/mcp?exaApiKey=${encodeURIComponent(secret)}`,
  );

  const failing = mockFetch(() => {
    throw new Error(`connect failed for ${secret}`);
  });
  const [search2] = createWebScoutCustomTools({
    fetchImpl: failing,
    env: { EXA_API_KEY: secret },
  });
  await assert.rejects(search2.execute("id", { query: "q" }), (error) => {
    assert.match(error.message, /network request failed/);
    assert.ok(!error.message.includes(secret));
    return true;
  });

  const httpError = mockFetch(() => new Response(`bad key ${secret}`, { status: 401 }));
  const [search3] = createWebScoutCustomTools({
    fetchImpl: httpError,
    env: { EXA_API_KEY: secret },
  });
  await assert.rejects(search3.execute("id", { query: "q" }), (error) => {
    assert.match(error.message, /HTTP 401/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});

test("fetch_url rejects non-http(s) URLs before any request and caps characters", async () => {
  const { createWebScoutCustomTools } = (await loadRuntime()).__test__;
  const fetchImpl = mockFetch(() => okResponse("page"));
  const [, fetchUrl] = createWebScoutCustomTools({ fetchImpl, env: {} });
  for (const bad of [
    "file:///etc/passwd",
    "ftp://example.com/x",
    "javascript:alert(1)",
    "not a url",
    "",
  ])
    await assert.rejects(fetchUrl.execute("id", { url: bad }), /fetch_url/);
  assert.equal(fetchImpl.calls.length, 0);
  await fetchUrl.execute("id", {
    url: "https://example.com/a",
    maxCharacters: 10_000_000,
  });
  const args = fetchImpl.calls[0].body.params;
  assert.equal(args.name, "web_fetch_exa");
  assert.deepEqual(args.arguments, {
    urls: ["https://example.com/a"],
    maxCharacters: 12000,
  });
});

test("rate limits, JSON bodies, tool errors and truncation are handled", async () => {
  const { callExaTool, parseExaResponseBody } = (await loadRuntime()).__test__;
  await assert.rejects(
    callExaTool("web_search_exa", {}, { fetchImpl: async () => new Response("", { status: 429 }) }),
    /rate limit/i,
  );
  await assert.rejects(
    callExaTool(
      "web_search_exa",
      {},
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                isError: true,
                content: [{ type: "text", text: "Rate limit exceeded" }],
              },
            }),
          ),
      },
    ),
    /rate limit/i,
  );
  assert.deepEqual(parseExaResponseBody('{"a":1}'), { a: 1 });
  assert.throws(() => parseExaResponseBody("event: message\n\n"), /unparseable/);
  const big = await callExaTool(
    "web_search_exa",
    {},
    { fetchImpl: async () => okResponse("x".repeat(50_000)) },
  );
  assert.ok(big.length < 21_000 && big.includes("[truncated"));
});

test("runtime guard allows web tools and MCP, blocks bash/write and final-turn tools", async () => {
  const { createWebScoutRuntimeGuardExtension } = (await loadRuntime()).__test__;
  const handlers = new Map();
  createWebScoutRuntimeGuardExtension({ cwd: process.cwd(), maxTurns: 3 })({
    on: (name, handler) => handlers.set(name, handler),
  });
  const call = (toolName, input = {}) => handlers.get("tool_call")({ toolName, input });
  assert.equal(await call("web_search", { query: "q" }), undefined);
  assert.equal(await call("fetch_url", { url: "https://example.com" }), undefined);
  assert.equal(await call("mcp__s__t"), undefined);
  for (const name of ["bash", "write", "edit", "subagent"])
    assert.equal((await call(name, {}))?.block, true, name);
  await handlers.get("turn_start")({ turnIndex: 2 });
  assert.equal((await call("web_search", { query: "q" }))?.block, true);
});

test("package metadata registers web-scout in the collection", async () => {
  const root = JSON.parse(await readFile("package.json", "utf8"));
  assert.ok(root.pi.extensions.includes("./extensions/web-scout/index.ts"));
  const pkg = JSON.parse(await readFile("extensions/web-scout/package.json", "utf8"));
  assert.equal(pkg.name, "@diegopetrucci/pi-web-scout");
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const changelog = await readFile("extensions/web-scout/CHANGELOG.md", "utf8");
  assert.equal(changelog.match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1], pkg.version);
});

test("Exa body failures distinguish disconnects, caller aborts, and deadlines from empty responses", async () => {
  const { callExaTool } = (await loadRuntime()).__test__;
  const request = (text, opts = {}) =>
    callExaTool(
      "web_search_exa",
      {},
      {
        fetchImpl: async (_url, { signal }) => ({
          status: 200,
          ok: true,
          text: () => text(signal),
        }),
        apiKey: "test/key",
        ...opts,
      },
    );
  await assert.rejects(
    request(async () => {
      throw new Error("disconnect test/key test%2Fkey");
    }),
    /network request failed: disconnect \[redacted\] \[redacted\]/,
  );
  const cancel = new AbortController();
  await assert.rejects(
    request(
      async (signal) => {
        cancel.abort();
        signal.throwIfAborted();
      },
      { signal: cancel.signal },
    ),
    { name: "AbortError" },
  );
  await assert.rejects(
    request(
      async (signal) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        signal.throwIfAborted();
      },
      { timeoutMs: 1 },
    ),
    /timed out/,
  );
  await assert.rejects(
    request(async () => ""),
    /empty response/,
  );
});

test("Exa selects the matching JSON-RPC response and rejects missing or invalid replies", async () => {
  const { callExaTool } = (await loadRuntime()).__test__;
  const request = (body) =>
    callExaTool("web_search_exa", {}, { fetchImpl: async () => new Response(body) });
  const reply = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "answer" }] } };
  const progress = { jsonrpc: "2.0", method: "notifications/progress" };
  const other = { ...reply, id: 2 };
  assert.equal(await request(sse(progress) + sse(reply) + sse(other) + sse(progress)), "answer");
  assert.equal(await request(JSON.stringify(reply)), "answer");
  assert.equal(await request(sse({ ...reply, result: { content: [] } })), "(no results)");
  await assert.rejects(
    request(
      sse({ jsonrpc: "2.0", id: 1, error: { message: "unavailable", code: -32100 } }) +
        sse(progress),
    ),
    /Exa error: unavailable/,
  );
  for (const malformed of [
    progress,
    other,
    {},
    null,
    { ...reply, id: "1" },
    { ...reply, result: {} },
    { ...reply, result: { content: [{}] } },
    { ...reply, error: {} },
    { ...reply, result: { content: [{ type: "text", text: 5 }] } },
  ]) {
    await assert.rejects(request(sse(malformed)), /Exa.*response/);
  }
});

test("Exa limits floor and clamp explicit numbers and default only when absent", async () => {
  const { createWebScoutCustomTools } = (await loadRuntime()).__test__;
  const fetchImpl = mockFetch(() => okResponse("ok"));
  const [search, fetchUrl] = createWebScoutCustomTools({ fetchImpl, env: {} });
  for (const [requested, results, chars] of [
    [undefined, 5, 6000],
    [-1, 1, 1],
    [0, 1, 1],
    [0.9, 1, 1],
    [2.5, 2, 2],
    [99999, 10, 12000],
  ]) {
    await search.execute("id", { query: "q", numResults: requested });
    assert.equal(fetchImpl.calls.at(-1).body.params.arguments.numResults, results);
    await fetchUrl.execute("id", { url: "https://example.test", maxCharacters: requested });
    assert.equal(fetchImpl.calls.at(-1).body.params.arguments.maxCharacters, chars);
  }
});

test("each web tool includes a host UTC timestamp from completed retrieval", async (t) => {
  const { createWebScoutCustomTools, buildSystemPrompt } = (await loadRuntime()).__test__;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-16T23:59:58Z") });
  const fetchImpl = mockFetch(() => {
    t.mock.timers.tick(1000);
    return okResponse("content");
  });
  const [search, fetchUrl] = createWebScoutCustomTools({ fetchImpl, env: {} });
  const first = await search.execute("1", { query: "q" });
  const second = await fetchUrl.execute("2", { url: "https://example.test" });
  assert.equal(first.content[0].text, "Retrieved at 2026-03-16T23:59:59.000Z\n\ncontent");
  assert.equal(second.content[0].text, "Retrieved at 2026-03-17T00:00:00.000Z\n\ncontent");
  const prompt = buildSystemPrompt({ cwd: "/x", maxTurns: 8, maxRunSeconds: 480 });
  assert.match(prompt, /URL, UTC retrieval timestamp,/);
  assert.match(prompt, /Retrieved at/);
});
