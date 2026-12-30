import { relative } from "node:path";

const seconds = (ms) => (ms / 1000).toFixed(1) + "s";
const fromRoot = (file) => relative(process.cwd(), file);
const quote = (arg) => "'" + arg.replaceAll("'", "'\\''") + "'";

function rerun(file, name) {
  // A nested test is only registered when its enclosing test runs. Filtering
  // by the child's name alone can report success without exercising it.
  const path = quote(fromRoot(file));
  if (!name) return "node --test " + path;
  const pattern = name
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r");
  return "node --test --test-name-pattern=" + quote("^" + pattern + "$") + " " + path;
}

function failure(data, parent, stderr) {
  const { error } = data.details;
  const entry = data.entryFile ?? data.file;
  const name = data.entryFile && (data.nesting ? parent : data.name);
  const stack = (error.cause?.stack ?? stderr ?? error.stack ?? error.message)
    .replace(/^ +at .*node:internal\/test_runner\/.*\n?/gm, "")
    .trimEnd();
  return [
    `\nFAIL ${fromRoot(data.file)}:${data.line}  ${data.name}`,
    stack.length > 5000
      ? stack.slice(0, 4000) + "\n… see full log …\n" + stack.slice(-1000)
      : stack,
    `Rerun: ${rerun(entry, name)}\n\n`,
  ].join("\n");
}

export default async function* compact(source) {
  const active = new Map();
  const stderr = new Map();
  const start = performance.now();
  let completed = 0;
  let parent;
  let firstFile;
  const timer = setInterval(() => {
    const now = performance.now();
    const running = [...active]
      .slice(0, 4)
      .map(([file, time]) => `${fromRoot(file)} (${seconds(now - time)})`);
    if (active.size > running.length) running.push(`+${active.size - running.length} more`);
    if (running.length)
      console.error(`[test] ${seconds(now - start)} · running ${running.join(", ")}`);
  }, 5000).unref();

  try {
    for await (const { type, data } of source) {
      // The isolated runner emits its own dequeue/complete pair per file.
      // Events from tests inside those workers have an entryFile instead.
      if (type === "test:dequeue" && !data.entryFile) {
        firstFile ??= data.file;
        active.set(data.file, performance.now());
      } else if (type === "test:complete" && !data.entryFile) {
        active.delete(data.file);
        completed++;
      } else if (type === "test:stderr") {
        // Import failures and worker crashes can have only a generic error.
        stderr.set(
          data.entryFile,
          ((stderr.get(data.entryFile) ?? "") + data.message).slice(-4096),
        );
      } else if (type === "test:start" && data.nesting === 0) {
        parent = data.name;
      } else if (
        type === "test:fail" &&
        !data.todo &&
        data.details.error.failureType !== "subtestsFailed"
      ) {
        yield failure(data, parent, stderr.get(data.entryFile ?? data.file));
      } else if (type === "test:summary" && !data.file) {
        const { passed, failed, cancelled, skipped, todo } = data.counts;
        const label = completed === 1 ? fromRoot(firstFile) : `${completed} files`;
        yield `[test] ${data.success ? "PASS" : "FAIL"} ${label} in ${seconds(data.duration_ms)} · ${passed} passed, ${failed} failed, ${cancelled} cancelled, ${skipped} skipped, ${todo} todo\n`;
      }
    }
  } finally {
    clearInterval(timer);
  }
}
