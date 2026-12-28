import { createWindowLifecycle, createWindowResult } from "./window-result.js";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import { openQuietGlimpse, type QuietGlimpseWindow } from "./quiet-glimpse.js";
import { composeAnnotateLastMessagePrompt } from "./prompt.js";
import { findLastAssistantMessage } from "./session.js";
import type {
  AnnotateLastMessageCancelPayload,
  AnnotateLastMessageInlineComment,
  AnnotateLastMessageSectionComment,
  AnnotateLastMessageSubmitPayload,
  AnnotateLastMessageWindowMessage as WindowMessage,
} from "./types.js";
import { buildAnnotateLastMessageHtml } from "./ui.js";

function isInlineComment(value: unknown): value is AnnotateLastMessageInlineComment {
  return (
    typeof value === "object" &&
    value != null &&
    "line" in value &&
    typeof value.line === "number" &&
    Number.isInteger(value.line) &&
    value.line > 0 &&
    "body" in value &&
    typeof value.body === "string"
  );
}

function isSectionComment(value: unknown): value is AnnotateLastMessageSectionComment {
  return (
    typeof value === "object" &&
    value != null &&
    "sectionId" in value &&
    typeof value.sectionId === "string" &&
    "body" in value &&
    typeof value.body === "string"
  );
}

function isSubmitPayload(value: unknown): value is AnnotateLastMessageSubmitPayload {
  return (
    typeof value === "object" &&
    value != null &&
    "type" in value &&
    value.type === "submit" &&
    "overallComment" in value &&
    typeof value.overallComment === "string" &&
    "inlineComments" in value &&
    Array.isArray(value.inlineComments) &&
    value.inlineComments.every(isInlineComment) &&
    "sectionComments" in value &&
    Array.isArray(value.sectionComments) &&
    value.sectionComments.every(isSectionComment)
  );
}

function isCancelPayload(value: unknown): value is AnnotateLastMessageCancelPayload {
  return typeof value === "object" && value != null && "type" in value && value.type === "cancel";
}

function registerAnnotateLastMessageCommand(pi: ExtensionAPI): void {
  const windows = createWindowLifecycle<QuietGlimpseWindow>();

  async function openAnnotationWindow(ctx: ExtensionCommandContext): Promise<void> {
    if (ctx.mode !== "tui") {
      ctx.ui.notify("annotate-last-message requires interactive mode.", "error");
      return;
    }
    if (windows.busy) {
      ctx.ui.notify("A last-message annotation window is already open.", "warning");
      return;
    }

    const messageResult = findLastAssistantMessage(ctx.sessionManager.getBranch());
    if (!messageResult.ok) {
      ctx.ui.notify(messageResult.message, "error");
      return;
    }

    const messageData = messageResult.data;
    const attempt = windows.begin();

    try {
      const html = buildAnnotateLastMessageHtml(messageData, ctx.ui.theme);
      const window = await openQuietGlimpse(html, {
        width: 1440,
        height: 980,
        title: "annotate last message",
      });
      if (!windows.attach(attempt, window)) return;
      if (window.failure != null) throw window.failure;
      if (window.closed)
        throw new Error("Glimpse closed while the annotation window was starting.");

      const terminalMessagePromise = new Promise<WindowMessage | null>((resolve, reject) => {
        const { settle, onClosed, onError } = createWindowResult<WindowMessage>(
          window,
          resolve,
          reject,
          () => {
            window.removeListener("message", onMessage);
            window.removeListener("closed", onClosed);
            window.removeListener("error", onError);
            windows.release(window);
          },
        );

        const onMessage = (data: unknown): void => {
          if (isSubmitPayload(data)) {
            if (!windows.isCurrent(attempt)) return;
            const latest = findLastAssistantMessage(ctx.sessionManager.getBranch());
            if (!latest.ok || latest.entryId !== messageResult.entryId) {
              const warning =
                "The selected reply changed. Return to the original reply to submit these notes, or copy them before closing.";
              window.send(`setStatus(${JSON.stringify(warning)}, "error")`);
              ctx.ui.notify(warning, "warning");
              return;
            }
          } else if (!isCancelPayload(data)) return;
          settle(data);
        };

        window.on("message", onMessage);
        window.on("closed", onClosed);
        window.on("error", onError);
        if (window.failure != null) onError(window.failure);
        else if (window.closed) onClosed();
      });

      void (async () => {
        try {
          const result = await terminalMessagePromise;
          if (!windows.isCurrent(attempt)) return;
          if (result == null) return;
          if (result.type === "cancel") {
            ctx.ui.notify("Annotation cancelled.", "info");
            return;
          }
          const prompt = composeAnnotateLastMessagePrompt(messageData, result);
          if (!prompt) {
            ctx.ui.notify("No annotation feedback submitted.", "info");
            return;
          }

          pi.sendUserMessage(prompt, { deliverAs: "followUp" });
          ctx.ui.notify("Annotation feedback sent to the agent.", "info");
        } catch (error) {
          if (!windows.isCurrent(attempt)) return;
          const message = error instanceof Error ? error.message : String(error);
          ctx.ui.notify(`Annotation failed: ${message}`, "error");
        }
      })();

      ctx.ui.notify("Opened native annotation window.", "info");
    } catch (error) {
      if (!windows.isCurrent(attempt)) return;
      windows.close();
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Annotation failed: ${message}`, "error");
    } finally {
      windows.finishOpening(attempt);
    }
  }

  pi.registerCommand("annotate-last-message", {
    description: "Open a native annotation window for the latest assistant message",
    handler: async (_args, ctx) => {
      await openAnnotationWindow(ctx);
    },
  });

  pi.on("session_shutdown", async () => {
    windows.close();
  });
}

export default function (pi: ExtensionAPI): void {
  registerAnnotateLastMessageCommand(pi);
}
