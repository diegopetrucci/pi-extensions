// Each suite owns its timeline, even when several suites run in one process.
export function createPruningMessages() {
  let timestamp = 0;
  const nextTs = () => ++timestamp;

  function userMsg(text) {
    return { role: "user", content: text, timestamp: nextTs() };
  }

  function assistantToolCall(id, name, args) {
    return {
      role: "assistant",
      content: [{ type: "toolCall", id, name, arguments: args }],
      timestamp: nextTs(),
    };
  }

  function toolCallTurn(toolCallId, toolName, args, resultText, isError = false) {
    return [
      userMsg("turn for " + toolCallId),
      assistantToolCall(toolCallId, toolName, args),
      {
        role: "toolResult",
        toolCallId,
        toolName,
        content: [{ type: "text", text: resultText }],
        isError,
        timestamp: nextTs(),
      },
    ];
  }

  function plainTurn(label) {
    return [
      userMsg("user says " + label),
      { role: "assistant", content: [{ type: "text", text: "ok " + label }], timestamp: nextTs() },
    ];
  }

  return { nextTs, userMsg, assistantToolCall, toolCallTurn, plainTurn };
}
