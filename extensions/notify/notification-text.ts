import { basename } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { joinAssistantText } from "./assistant-message.ts";

// UTF-16 units take at most 3 bytes in UTF-8, so a title and a body together stay well under the
// 2048 bytes that Ghostty buffers for one OSC sequence and that Kitty allows in one OSC 99 payload.
const MAX_TITLE_LENGTH = 80;
const MAX_BODY_LENGTH = 240;
// Bounds the work that the inline patterns below do on one hostile line.
const MAX_LINE_LENGTH = 4_000;

const READY = "Ready for input";
const ABORTED = "Stopped before finishing";
const FAILED = "Stopped by an error";

// OSC and other string sequences with their content, then CSI sequences, then two-character ones.
// Node's stripVTControlCharacters takes minutes on a long run of unfinished sequences.
const TERMINAL_SEQUENCE =
  /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\n]*(?:\x07|\x1b\\|\x9c)?|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?|\x1b[ -/]*[0-~]?/g;

// Zero-width characters except the joiners that emoji and some scripts need, and the bidirectional
// controls that can make text read differently from what it is.
const INVISIBLE =
  /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|\p{Cs}|\p{Noncharacter_Code_Point}/gu;

/** Removes terminal sequences, control characters and invisible characters, but keeps line breaks. */
function stripControls(text: string): string {
  return text
    .replace(TERMINAL_SEQUENCE, "")
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n]/gu, " ")
    .replace(INVISIBLE, "");
}

/** At most `maxLength` units, never ending inside a character that takes several. */
function cutAtCharacter(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return text.slice(0, graphemes.segment(text).containing(maxLength)!.index);
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let cut = cutAtCharacter(text, maxLength - 1);
  if (text[cut.length] !== " ") {
    const lastSpace = cut.lastIndexOf(" ");
    // A last word that takes more than half of the space, such as a long path or Chinese text, is
    // cut between two characters: dropping it would leave too little to read.
    if (lastSpace > maxLength / 2) cut = cut.slice(0, lastSpace);
  }
  cut = cut.replace(/[\s.,;:•–—-]+$/u, "");
  return cut && `${cut}…`;
}

/**
 * Leaves out HTML comments, also when one started on an earlier line or goes on after this one.
 * Outside a comment, "<!--" in inline code or after a backslash is text; inside one, only its end
 * counts. Reads the line once, however long it is.
 */
function removeComments(line: string, startsInComment: boolean) {
  let inComment = startsInComment;
  if (!inComment && !line.includes("<!--")) return { text: line, inComment };

  const lastTicks = new Map<number, number>();
  for (const { 0: ticks, index } of line.matchAll(/`+/g)) lastTicks.set(ticks.length, index);

  const commentEnd = /--!?>/g;
  const mark = /<!--|\\[!-~]|`+/g;
  let text = "";
  let position = 0;
  while (true) {
    if (inComment) {
      const end = commentEnd.exec(line);
      if (!end) return { text, inComment };
      inComment = false;
      position = mark.lastIndex = commentEnd.lastIndex;
    }
    const found = mark.exec(line);
    if (!found) return { text: text + line.slice(position), inComment };
    if (found[0] === "<!--") {
      text += line.slice(position, found.index);
      inComment = true;
      // "<!-->" is a whole comment, so its end may share the dashes.
      commentEnd.lastIndex = found.index + 2;
    } else if (found[0].startsWith("`")) {
      const ticks = found[0].length;
      if ((lastTicks.get(ticks) ?? -1) <= found.index) continue;
      // Code goes on to the next run of as many backticks, which exists.
      while (true) {
        const next = /`+/g;
        next.lastIndex = mark.lastIndex;
        const run = next.exec(line)!;
        mark.lastIndex = next.lastIndex;
        if (run[0].length === ticks) break;
      }
    }
  }
}

/** Join wrapped links before splitting lines, but strip destinations only after protecting code. */
function inlineLinks(text: string, mode: "unwrap" | "label"): string {
  if (!text.includes("](") || (mode === "unwrap" && !text.includes("\n"))) return text;

  // Index escapes and balanced groups once. Even a long run of unfinished links stays linear.
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (const { 0: mark, index } of text.matchAll(/\\[\\()]|[()\n]/g)) {
    if (mark.startsWith("\\")) pairs.set(index, index + 1);
    else if (mark === "\n") stack.length = 0;
    else if (mark === "(") stack.push(index);
    else if (stack.length) pairs.set(stack.pop()!, index);
  }

  const opening = /!?\[([^[\]\n]*)\]\( *(?:\n *)?/g;
  const angleDestination = /<(?:\\[^\n]|[^<>\\\n])*>/y;
  const ending =
    /(?:(?: +| *\n *)(?:"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*'|\((?:\\[^\n]|[^()\\\n])*\)))? *(?:\n *)?\)/y;

  function linkEnd(start: number): number | undefined {
    if (mode === "unwrap" && (text[start] === ")" || text[start] === "\n")) return;
    angleDestination.lastIndex = start;
    if (angleDestination.test(text)) {
      ending.lastIndex = angleDestination.lastIndex;
      if (ending.test(text)) return ending.lastIndex;
    }
    for (let i = start; i < text.length; i++) {
      const close = pairs.get(i);
      if (close !== undefined) i = close;
      else if (text[i] === "(") return;
      else if (text[i] === ")") return i + 1;
      else if (text[i] === " " || text[i] === "\n") {
        ending.lastIndex = i;
        if (ending.test(text)) return ending.lastIndex;
        if (mode === "unwrap") return;
      }
    }
    // Hide an unfinished destination only on its own line.
    if (mode === "label") return text.length;
  }

  const enclosingLink = /\]\( *(?:\n *)?/y;
  let result = "";
  let from = 0;
  let match;
  while ((match = opening.exec(text))) {
    let start = match.index;
    let end = linkEnd(opening.lastIndex);
    if (end === undefined) continue;
    if (match[0].startsWith("!") && text[start - 1] === "[") {
      enclosingLink.lastIndex = end;
      if (enclosingLink.test(text)) {
        const outerEnd = linkEnd(enclosingLink.lastIndex);
        if (outerEnd !== undefined) {
          start--;
          end = outerEnd;
        }
      }
    }
    const link = text.slice(start, end);
    if (mode === "unwrap" && /\n *(?:~~~|```)/.test(link)) continue;
    result += text.slice(from, start);
    result += mode === "unwrap" ? link.replaceAll("\n", " ") : match[1];
    from = opening.lastIndex = end;
  }
  return result + text.slice(from);
}

function plainInline(markdown: string): string {
  // Controls are gone by now. Only breaks and block tags count as spaces when parsing emphasis.
  const blockSpace = "\x01";
  const literals: string[] = [];
  const keep = (text: string) => `\0${literals.push(text) - 1}\0`;

  const protectedText = markdown
    .replace(
      /\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)(.+?)(?<!`)\2(?!`)/g,
      (_, character: string | undefined, _ticks, code: string) => keep(character ?? code.trim()),
    )
    .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, address: string) => keep(address))
    .replace(
      /<\/?(?:(br|details|div|hr|li|ol|p|pre|summary|ul)|a|b|code|em|i|img|kbd|span|strong|sub|sup|u)(?:\s[^<>]*)?\/?>/gi,
      (_, block) => (block ? blockSpace : keep(" ")),
    )
    .replace(/\[\^[^[\]]*\]/g, "");

  return inlineLinks(protectedText, "label")
    .replaceAll(blockSpace, " ")
    .replace(/!?\[([^[\]]*)\]\[[^[\]]*\]/g, "$1")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
    .replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])/g, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/\0(\d+)\0/g, (_, index: string) => literals[Number(index)]);
}

const THEMATIC_BREAK = /^([-*_])(?:\s*\1){2,}$/;
const LIST_ITEM = /^ *(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/;
const HTML_BLOCK_START =
  /^<(?:!--|\?|![a-z]|!\[CDATA\[|\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?=\s|\/?>|$))/i;

// Controls are already gone. Protect escaped pipes through inline parsing, including in code spans.
const ESCAPED_PIPE = "\x02";

function tableCells(line: string): string[] {
  const cells = line
    .replace(/\\[\\|]/g, (pair) => (pair === "\\|" ? ESCAPED_PIPE : pair))
    .split("|");
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells;
}

function tableDepth(raw: string, listIndent: number): number | undefined {
  if (!raw.startsWith(" ".repeat(listIndent))) return;
  let offset = listIndent;
  let depth = 0;
  while (true) {
    const start = offset;
    while (raw[offset] === " ") offset++;
    if (offset - start > 3) return;
    if (raw[offset] !== ">") return depth;
    depth++;
    offset += raw[offset + 1] === " " ? 2 : 1;
  }
}

function isTableHeader(line: string, next: string, depth: number, listIndent: number): boolean {
  if (!line || !next.includes("|") || tableDepth(next, listIndent) !== depth) return false;
  const divider = next.replace(/^[\s>]+/, "").trimEnd();
  if (divider.length > MAX_LINE_LENGTH) return false;
  const columns = tableCells(divider);
  return (
    columns.length > 0 &&
    columns.every((cell) => /^:?-+:?$/.test(cell.trim())) &&
    columns.length === tableCells(line).length
  );
}

function plainLine(line: string, inTable: boolean): string {
  if (THEMATIC_BREAK.test(line) || /^(?:=+|--)$/.test(line)) return "";
  if (/^\[[^\]]+\]:\s/.test(line)) return "";
  if (inTable || line.startsWith("|")) {
    if (/^[\s|:-]+$/.test(line)) return "";
    const cells = tableCells(line).map((cell) => plainInline(cell.trim()).trim());
    return cells.filter(Boolean).join(", ").replaceAll(ESCAPED_PIPE, "|");
  }

  const heading = /^#{1,6}\s+(.*?)(?:\s+#+)?$/.exec(line)?.[1] ?? /^\*\*[^*]+\*\*$/.exec(line)?.[0];
  if (heading !== undefined) {
    const text = plainInline(heading).trim();
    return /[\p{L}\p{N}`)\]"']$/u.test(text) ? `${text}:` : text;
  }

  const item = /^[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
  return item ? `• ${plainInline(item[1])}` : plainInline(line);
}

/** The start of a Markdown text as one plain line. Code blocks only count when there is nothing else. */
export function plainExcerpt(markdown: string, maxLength = MAX_BODY_LENGTH): string {
  const source = inlineLinks(stripControls(markdown), "unwrap");
  let prose = "";
  let code = "";
  let fence: string | undefined;
  let inComment = false;
  let canStartIndentedCode = true;
  const listIndents: number[] = [];

  const lines = source.split("\n");
  let tableQuoteDepth: number | undefined;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const previousTableDepth = tableQuoteDepth;
    tableQuoteDepth = undefined;
    const line = rawLine.replace(/^[\s>]+/, "").trimEnd();
    if (!line) {
      canStartIndentedCode = true;
      continue;
    }
    let heading = false;
    if (!fence && !inComment) {
      const indent = rawLine.length - rawLine.trimStart().length;
      const previousIndent = listIndents.at(-1) ?? 0;
      while (indent < (listIndents.at(-1) ?? 0)) listIndents.pop();
      const codeIndent = (listIndents.at(-1) ?? 0) + 4;
      if (canStartIndentedCode && indent >= codeIndent) {
        if (code.length <= maxLength) code += ` ${rawLine.trim()}`;
        continue;
      }
      const setextUnderline =
        !canStartIndentedCode &&
        indent >= previousIndent &&
        indent < codeIndent &&
        /^(?:=+|-+)$/.test(line);
      if (THEMATIC_BREAK.test(line) || setextUnderline) {
        canStartIndentedCode = true;
        continue;
      }
      const item = LIST_ITEM.exec(rawLine);
      if (item) listIndents.push(item[0].length);
      heading =
        indent < codeIndent && /^#{1,6}(?: |$)/.test(item ? rawLine.slice(item[0].length) : line);
    }
    canStartIndentedCode = heading;
    const marker = inComment ? undefined : /^(?:`{3,}|~{3,})/.exec(line)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line) {
        fence = undefined;
        canStartIndentedCode = true;
      } else if (code.length <= maxLength) code += ` ${line}`;
      continue;
    }
    if (marker && (marker.startsWith("~") || !line.slice(marker.length).includes("`"))) {
      fence = marker;
      continue;
    }

    const visible = removeComments(line, inComment);
    inComment = visible.inComment;
    const content = cutAtCharacter(visible.text.trim(), MAX_LINE_LENGTH);
    if (!heading && !LIST_ITEM.test(content) && !HTML_BLOCK_START.test(line)) {
      const listIndent = listIndents.at(-1) ?? 0;
      const depth = tableDepth(rawLine, listIndent);
      if (previousTableDepth === depth) tableQuoteDepth = depth;
      else if (
        depth !== undefined &&
        isTableHeader(content, lines[i + 1] ?? "", depth, listIndent)
      ) {
        tableQuoteDepth = depth;
        i++;
      }
    }
    const text = plainLine(content, tableQuoteDepth !== undefined)
      .replace(/\s+/g, " ")
      .trim();
    if (text) prose += `${prose && " "}${text}`;
    if (prose.length > maxLength) break;
  }

  return truncate(prose || code.replace(/\s+/g, " ").trim(), maxLength);
}

type SessionSource = Pick<ExtensionContext["sessionManager"], "getBranch" | "getSessionName">;

/** The last assistant message of the run that just ended, never one of an earlier run. */
function lastAssistantMessage(session: SessionSource | undefined) {
  const branch = session?.getBranch() ?? [];
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== "message") continue;
    if (entry.message.role === "assistant") return entry.message;
    if (entry.message.role === "user") return undefined;
  }
  return undefined;
}

export function automaticTitle(cwd: string, session: SessionSource | undefined): string {
  for (const name of [session?.getSessionName(), basename(cwd)]) {
    const title = truncate(
      stripControls(name ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      MAX_TITLE_LENGTH,
    );
    if (title) return title;
  }
  return "Pi";
}

export function automaticBody(
  session: SessionSource | undefined,
  { aborted, includeAnswer }: { aborted: boolean; includeAnswer: boolean },
): string {
  const message = lastAssistantMessage(session);
  if (aborted || message?.stopReason === "aborted") return ABORTED;
  if (message?.stopReason === "error") return FAILED;
  if (!includeAnswer) return READY;
  return plainExcerpt(joinAssistantText(message?.content, "\n\n")) || READY;
}
