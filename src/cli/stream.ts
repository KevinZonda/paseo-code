import type {
  PaseoAgentTimelineEvent,
  PaseoAgentTimelineHandle,
} from "@getpaseo/client";
import type { Tool } from "../core/model.ts";
import { resumeCommand, type Launch } from "../core/selection.ts";

interface ToolCall {
  type: "function";
  id: string;
  function: { name: string; arguments: string };
}

// Match Kimi's line-delimited chat messages. Paseo provides normalized tool
// details, so providers need not expose the raw arguments from the model.
export type StreamEvent =
  | { role: "assistant"; content?: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string }
  | {
      role: "meta";
      type: "session.resume_hint";
      session_id: string;
      command: string;
      content: string;
    };

function toolInput(detail: Tool["detail"]) {
  switch (detail.type) {
    case "unknown":
      return detail.input;
    case "shell":
      return { command: detail.command, cwd: detail.cwd };
    case "read":
      return {
        filePath: detail.filePath,
        offset: detail.offset,
        limit: detail.limit,
      };
    case "search":
      return { query: detail.query };
    case "fetch":
      return { url: detail.url, prompt: detail.prompt };
    default:
      return detail;
  }
}

function toolResult(item: Tool) {
  const { detail, status, error } = item;
  if (status !== "completed") return JSON.stringify({ status, error, detail });
  if (detail.type === "unknown")
    return typeof detail.output === "string"
      ? detail.output
      : JSON.stringify(detail.output ?? null);
  if (detail.type === "read" && detail.content !== undefined)
    return detail.content;
  return JSON.stringify(detail);
}

export async function streamPrompt(
  id: string,
  timeline: Pick<PaseoAgentTimelineHandle, "subscribe"> | undefined,
  run: () => Promise<string>,
  emit: (message: StreamEvent) => void,
  messageId: string,
  launch?: Launch,
) {
  const command = resumeCommand(id, launch);
  let active = false;
  let pending = "";
  let lastSeq = -1;
  let turnId: string | undefined;
  const calls = new Set<string>();
  const results = new Set<string>();
  const failure = Promise.withResolvers<never>();
  const receive = (update: PaseoAgentTimelineEvent) => {
    if (!active || update.agentId !== id) return;
    const { event } = update;
    if (event.type === "error") throw Error(event.error);
    // Never present a gap or a rewound timeline as a complete event stream.
    if (
      event.type === "subscription_restored" ||
      event.type === "replacement" ||
      event.type === "rewind"
    )
      throw Error("Timeline changed. Check " + command);
    if (event.type === "turn_canceled" && turnId && turnId === event.turnId)
      throw Error("Canceled: " + event.reason);
    if (event.type !== "timeline") return;
    // Session subscriptions include other windows. Bind only at our own message.
    if (
      event.item.type === "user_message" &&
      event.item.messageId === messageId
    )
      turnId = event.turnId;
    if (!turnId || event.turnId !== turnId) return;
    if ("seq" in update && update.seq !== undefined) {
      if (update.seq <= lastSeq) return;
      lastSeq = update.seq;
    }
    const { item } = event;
    if (item.type === "assistant_message") pending += item.text;
    if (item.type !== "tool_call") return;
    if (!calls.has(item.callId)) {
      calls.add(item.callId);
      const input = toolInput(item.detail);
      emit({
        role: "assistant",
        ...(pending ? { content: pending } : {}),
        tool_calls: [
          {
            type: "function",
            id: item.callId,
            function: {
              name: item.name,
              arguments:
                typeof input === "string" ? input : JSON.stringify(input ?? {}),
            },
          },
        ],
      });
      pending = "";
    }
    if (item.status !== "running" && !results.has(item.callId)) {
      results.add(item.callId);
      emit({
        role: "tool",
        tool_call_id: item.callId,
        content: toolResult(item),
      });
    }
  };
  const unsubscribe = timeline?.subscribe((update) => {
    try {
      receive(update);
    } catch (e) {
      active = false;
      failure.reject(e);
    }
  });
  try {
    await unsubscribe?.ready;
    active = true;
    const answer = await Promise.race([
      failure.promise,
      Promise.resolve().then(run),
    ]);
    // run() supplies the verified answer, including any final deltas
    // still in transit. Don't print a second copy from the live subscription.
    emit({ role: "assistant", content: answer });
    emit({
      role: "meta",
      type: "session.resume_hint",
      session_id: id,
      command,
      content: "To resume this session: " + command,
    });
    return answer;
  } finally {
    active = false;
    await unsubscribe?.release();
  }
}
