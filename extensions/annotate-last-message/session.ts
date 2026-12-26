import type { SessionEntry, SessionMessageEntry } from "@earendil-works/pi-coding-agent";

import type {
  LastAssistantMessageData,
  LastAssistantMessageLookupResult,
  LastAssistantMessageSection,
} from "./types.js";

const SECTION_PREVIEW_LIMIT = 96;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function truncateExcerpt(value: string, limit: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  const cut = graphemes.segment(normalized).containing(limit - 1);
  return `${normalized.slice(0, cut?.index ?? 0).trimEnd()}…`;
}

function assistantMessageText(
  messageEntry: SessionMessageEntry,
): { kind: "assistant"; text: string } | { kind: "incomplete"; stopReason: string } | null {
  const { message } = messageEntry;
  if (!("role" in message) || message.role !== "assistant") {
    return null;
  }
  if (message.stopReason !== "stop") {
    return { kind: "incomplete", stopReason: String(message.stopReason) };
  }
  if (!Array.isArray(message.content)) {
    return { kind: "assistant", text: "" };
  }
  return {
    kind: "assistant",
    text: message.content
      .filter(
        (part): part is { type: "text"; text: string } =>
          part.type === "text" && typeof part.text === "string",
      )
      .map((part) => part.text)
      .join("\n")
      .replace(/\r\n?/g, "\n"),
  };
}

function buildSections(lines: string[]): LastAssistantMessageSection[] {
  const sections: LastAssistantMessageSection[] = [];
  let startIndex: number | null = null;

  const flushSection = (endIndex: number): void => {
    if (startIndex == null) return;
    const startLine = startIndex + 1;
    const endLine = endIndex + 1;
    sections.push({
      id: `section-${sections.length + 1}`,
      index: sections.length + 1,
      startLine,
      endLine,
      lineRange: startLine === endLine ? `line ${startLine}` : `lines ${startLine}-${endLine}`,
      preview: truncateExcerpt(lines[startIndex], SECTION_PREVIEW_LIMIT),
    });
    startIndex = null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim().length === 0) {
      flushSection(index - 1);
      continue;
    }
    if (startIndex == null) {
      startIndex = index;
    }
  }

  flushSection(lines.length - 1);
  return sections;
}

export function findLastAssistantMessage(branch: SessionEntry[]): LastAssistantMessageLookupResult {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry.type !== "message") {
      continue;
    }
    const extracted = assistantMessageText(entry);
    if (extracted == null) {
      continue;
    }
    if (extracted.kind === "incomplete") {
      return {
        ok: false,
        code: "incomplete",
        message: `Latest assistant message is incomplete (${extracted.stopReason}). Wait for it to finish, then try again.`,
      };
    }

    const text = extracted.text;
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return {
        ok: false,
        code: "empty",
        message: "Latest assistant message has no text to annotate.",
      };
    }

    const lines = text.split("\n");
    const data: LastAssistantMessageData = {
      lines: lines.map((line, lineIndex) => ({ number: lineIndex + 1, text: line })),
      sections: buildSections(lines),
    };
    return { ok: true, entryId: entry.id, data };
  }

  return {
    ok: false,
    code: "missing",
    message: "No assistant messages found on the current session branch.",
  };
}
