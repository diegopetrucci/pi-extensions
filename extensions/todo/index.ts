import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type, type TUnsafe } from "typebox";

// Local helper: pi-ai 1.5 StringEnum no longer returns a TypeBox schema, which breaks Static inference.
function StringEnum<const T extends readonly string[]>(
  values: T,
  options: { description?: string; default?: T[number] } = {},
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: [...values],
    ...(options.description !== undefined && { description: options.description }),
    ...(options.default !== undefined && { default: options.default }),
  });
}

interface Todo {
  id: number;
  text: string;
  done: boolean;
}

interface TodoDetails {
  action: "list" | "add" | "toggle" | "clear";
  todos: Todo[];
  nextId: number;
  error?: string;
}

const cloneTodos = (items: Todo[]): Todo[] => items.map((todo) => ({ ...todo }));

function isTodoSnapshot(value: unknown): value is Pick<TodoDetails, "todos" | "nextId"> {
  const details = value as Partial<TodoDetails> | undefined;
  if (!Array.isArray(details?.todos) || details.error) return false;
  const { todos, nextId } = details;
  if (typeof nextId !== "number" || !Number.isSafeInteger(nextId) || nextId < 1) return false;

  const ids = new Set<number>();
  for (const todo of todos) {
    if (!Number.isSafeInteger(todo?.id) || todo.id < 1 || todo.id >= nextId || ids.has(todo.id)) {
      return false;
    }
    if (typeof todo.text !== "string" || typeof todo.done !== "boolean") return false;
    ids.add(todo.id);
  }
  return true;
}

const TodoParams = Type.Object({
  action: StringEnum(["list", "add", "toggle", "clear"] as const),
  text: Type.Optional(Type.String({ description: "Todo text (for add)" })),
  id: Type.Optional(Type.Number({ description: "Todo ID (for toggle)" })),
});

class TodoListComponent {
  private todos: Todo[];
  private theme: Theme;
  private onClose: () => void;
  private cachedWidth?: number;
  private cachedLines?: string[];

  constructor(todos: Todo[], theme: Theme, onClose: () => void) {
    this.todos = todos;
    this.theme = theme;
    this.onClose = onClose;
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      this.onClose();
    }
  }

  render(width: number): string[] {
    if (this.cachedLines && this.cachedWidth === width) {
      return this.cachedLines;
    }

    const lines: string[] = [];
    const th = this.theme;

    lines.push("");
    const title = th.fg("accent", " Todos ");
    const headerLine =
      th.fg("borderMuted", "─".repeat(3)) +
      title +
      th.fg("borderMuted", "─".repeat(Math.max(0, width - 10)));
    lines.push(truncateToWidth(headerLine, width));
    lines.push("");

    if (this.todos.length === 0) {
      lines.push(
        truncateToWidth(`  ${th.fg("dim", "No todos yet. Ask the agent to add some!")}`, width),
      );
    } else {
      const done = this.todos.filter((t) => t.done).length;
      const total = this.todos.length;
      lines.push(truncateToWidth(`  ${th.fg("muted", `${done}/${total} completed`)}`, width));
      lines.push("");

      for (const todo of this.todos) {
        const check = todo.done ? th.fg("success", "✓") : th.fg("dim", "○");
        const id = th.fg("accent", `#${todo.id}`);
        const text = todo.done ? th.fg("dim", todo.text) : th.fg("text", todo.text);
        lines.push(truncateToWidth(`  ${check} ${id} ${text}`, width));
      }
    }

    lines.push("");
    lines.push(truncateToWidth(`  ${th.fg("dim", "Press Escape to close")}`, width));
    lines.push("");

    this.cachedWidth = width;
    this.cachedLines = lines;
    return lines;
  }

  invalidate(): void {
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }
}

export default function (pi: ExtensionAPI) {
  let todos: Todo[] = [];
  let nextId = 1;

  const reconstructState = (ctx: ExtensionContext) => {
    const branch = ctx.sessionManager.getBranch();
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      if (entry.type !== "message") continue;
      const msg = entry.message;
      if (msg.role !== "toolResult" || msg.toolName !== "todo" || msg.isError) continue;
      if (!isTodoSnapshot(msg.details)) continue;

      todos = cloneTodos(msg.details.todos);
      nextId = msg.details.nextId;
      return;
    }
    todos = [];
    nextId = 1;
  };

  pi.on("session_start", async (_event, ctx) => reconstructState(ctx));
  pi.on("session_tree", async (_event, ctx) => reconstructState(ctx));

  pi.registerTool({
    name: "todo",
    label: "Todo",
    description: "Manage a todo list. Actions: list, add (text), toggle (id), clear",
    parameters: TodoParams,

    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      switch (params.action) {
        case "list":
          return {
            content: [
              {
                type: "text",
                text: todos.length
                  ? todos.map((t) => `[${t.done ? "x" : " "}] #${t.id}: ${t.text}`).join("\n")
                  : "No todos",
              },
            ],
            details: { action: "list", todos: cloneTodos(todos), nextId } as TodoDetails,
          };

        case "add": {
          if (!params.text) {
            return {
              isError: true,
              content: [{ type: "text", text: "Error: text required for add" }],
              details: {
                action: "add",
                todos: cloneTodos(todos),
                nextId,
                error: "text required",
              } as TodoDetails,
            };
          }
          const newTodo: Todo = { id: nextId++, text: params.text, done: false };
          todos = [...todos, newTodo];
          return {
            content: [{ type: "text", text: `Added todo #${newTodo.id}: ${newTodo.text}` }],
            details: { action: "add", todos: cloneTodos(todos), nextId } as TodoDetails,
          };
        }

        case "toggle": {
          if (params.id === undefined) {
            return {
              isError: true,
              content: [{ type: "text", text: "Error: id required for toggle" }],
              details: {
                action: "toggle",
                todos: cloneTodos(todos),
                nextId,
                error: "id required",
              } as TodoDetails,
            };
          }
          const targetId = params.id;
          const todo = todos.find((t) => t.id === targetId);
          if (!todo) {
            return {
              isError: true,
              content: [{ type: "text", text: `Todo #${targetId} not found` }],
              details: {
                action: "toggle",
                todos: cloneTodos(todos),
                nextId,
                error: `#${targetId} not found`,
              } as TodoDetails,
            };
          }
          todos = todos.map((t) => (t.id === targetId ? { ...t, done: !t.done } : t));
          const updated = todos.find((t) => t.id === targetId)!;
          return {
            content: [
              {
                type: "text",
                text: `Todo #${updated.id} ${updated.done ? "completed" : "uncompleted"}`,
              },
            ],
            details: { action: "toggle", todos: cloneTodos(todos), nextId } as TodoDetails,
          };
        }

        case "clear": {
          const count = todos.length;
          todos = [];
          nextId = 1;
          return {
            content: [{ type: "text", text: `Cleared ${count} todos` }],
            details: { action: "clear", todos: [], nextId: 1 } as TodoDetails,
          };
        }

        default:
          return {
            isError: true,
            content: [{ type: "text", text: `Unknown action: ${params.action}` }],
            details: {
              action: "list",
              todos: cloneTodos(todos),
              nextId,
              error: `unknown action: ${params.action}`,
            } as TodoDetails,
          };
      }
    },

    renderCall(args, theme, _context) {
      let text = theme.fg("toolTitle", theme.bold("todo ")) + theme.fg("muted", args.action);
      if (args.text) text += ` ${theme.fg("dim", `"${args.text}"`)}`;
      if (args.id !== undefined) text += ` ${theme.fg("accent", `#${args.id}`)}`;
      return new Text(text, 0, 0);
    },

    renderResult(result, { expanded }, theme, _context) {
      const details = result.details as TodoDetails | undefined;
      if (details?.error) {
        return new Text(theme.fg("error", `Error: ${details.error}`), 0, 0);
      }

      const raw = result.content[0];
      const message = raw?.type === "text" ? raw.text : "";
      if (!isTodoSnapshot(details)) return new Text(message, 0, 0);
      const todoList = details.todos;

      switch (details.action) {
        case "list": {
          if (todoList.length === 0) {
            return new Text(theme.fg("dim", "No todos"), 0, 0);
          }
          let listText = theme.fg("muted", `${todoList.length} todo(s):`);
          const display = expanded ? todoList : todoList.slice(0, 5);
          for (const t of display) {
            const check = t.done ? theme.fg("success", "✓") : theme.fg("dim", "○");
            const itemText = t.done ? theme.fg("dim", t.text) : theme.fg("muted", t.text);
            listText += `\n${check} ${theme.fg("accent", `#${t.id}`)} ${itemText}`;
          }
          if (!expanded && todoList.length > 5) {
            listText += `\n${theme.fg("dim", `... ${todoList.length - 5} more`)}`;
          }
          return new Text(listText, 0, 0);
        }

        case "add": {
          const added = todoList.at(-1);
          if (!added) return new Text(message, 0, 0);
          return new Text(
            theme.fg("success", "✓ Added ") +
              theme.fg("accent", `#${added.id}`) +
              " " +
              theme.fg("muted", added.text),
            0,
            0,
          );
        }

        case "toggle": {
          return new Text(theme.fg("success", "✓ ") + theme.fg("muted", message), 0, 0);
        }

        case "clear":
          return new Text(theme.fg("success", "✓ ") + theme.fg("muted", "Cleared all todos"), 0, 0);

        default:
          return new Text(message, 0, 0);
      }
    },
  });

  pi.registerCommand("todos", {
    description: "Show all todos on the current branch",
    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/todos requires interactive mode", "error");
        return;
      }

      await ctx.ui.custom<void>((_tui, theme, _kb, done) => {
        return new TodoListComponent(todos, theme, () => done());
      });
    },
  });
}
