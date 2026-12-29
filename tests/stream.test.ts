import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PaseoAgentTimelineEvent,
  PaseoAgentTimelineHandle,
} from "@getpaseo/client";
import { streamPrompt, type StreamEvent } from "../src/cli/stream.ts";

function fixture() {
  const ready = Promise.withResolvers<void>();
  const messages: StreamEvent[] = [];
  let notify!: (event: PaseoAgentTimelineEvent) => void;
  let released = 0;
  const timeline: Pick<PaseoAgentTimelineHandle, "subscribe"> = {
    subscribe(listener) {
      notify = listener;
      const dispose = () => {
        released++;
      };
      return Object.assign(dispose, {
        ready: ready.promise,
        subscriptionId: "test",
        release: async () => dispose(),
      });
    },
  };
  const run = (send: () => Promise<string>) =>
    streamPrompt(
      "a",
      timeline,
      send,
      (message) => messages.push(message),
      "mine",
    );
  const publish = (event: PaseoAgentTimelineEvent["event"], seq = 1) => {
    if (event.type === "timeline")
      notify({ agentId: "a", timestamp: "2026-12-27T00:00:00Z", event, seq });
    else if (event.type === "error") notify({ agentId: "a", event });
    else throw Error("Unsupported test event");
  };
  const push = (
    item: Extract<
      PaseoAgentTimelineEvent["event"],
      { type: "timeline" }
    >["item"],
    seq: number,
    turnId = "turn",
  ) =>
    publish(
      {
        type: "timeline",
        provider: "codex",
        turnId,
        item,
      },
      seq,
    );
  return { ready, messages, run, push, publish, released: () => released };
}

test("subscribe before prompting, emit tool calls and results live, finish with one merged answer", async () => {
  const f = fixture();
  const call = {
    type: "tool_call",
    callId: "tool-1",
    name: "Read",
    detail: { type: "read", filePath: "hello.txt" },
    error: null,
  } as const;
  let sent = false;
  const done = f.run(async () => {
    sent = true;
    f.push(
      { type: "user_message", text: "other", messageId: "other" },
      0,
      "other",
    );
    f.push({ ...call, status: "running", callId: "foreign" }, 1, "other");
    f.push({ type: "user_message", text: "do not echo", messageId: "mine" }, 1);
    f.push({ type: "reasoning", text: "private" }, 2);
    f.push({ type: "assistant_message", text: "Let " }, 3);
    f.push({ type: "assistant_message", text: "Let " }, 3);
    f.push({ type: "assistant_message", text: "me read." }, 4);
    f.push({ ...call, status: "running" }, 5);
    f.push({ ...call, status: "running" }, 6);
    f.push(
      {
        ...call,
        status: "completed",
        detail: { ...call.detail, content: "hello\nworld" },
      },
      7,
    );
    f.push({ ...call, status: "completed" }, 8);
    f.push({ type: "assistant_message", text: "half" }, 9);
    f.push(
      { ...call, callId: "wrong", status: "running" },
      10,
      "different-turn",
    );
    assert.deepEqual(f.messages, [
      {
        role: "assistant",
        content: "Let me read.",
        tool_calls: [
          {
            id: "tool-1",
            type: "function",
            function: { name: "Read", arguments: '{"filePath":"hello.txt"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "tool-1", content: "hello\nworld" },
    ]);
    return "half and half";
  });
  await Promise.resolve();
  assert.equal(sent, false);
  f.push({ type: "assistant_message", text: "stale" }, 0);
  f.ready.resolve();
  assert.equal(await done, "half and half");
  assert.equal(f.released(), 1);
  f.push({ ...call, callId: "late", status: "running" }, 11);
  assert.equal(f.messages.length, 4);
  assert.deepEqual(f.messages[2], {
    role: "assistant",
    content: "half and half",
  });
  assert.deepEqual(f.messages[3], {
    role: "meta",
    type: "session.resume_hint",
    session_id: "a",
    command: "pcode -r a",
    content: "To resume this session: pcode -r a",
  });
});

test("release timeline on failure without printing a successful response", async () => {
  const failed = fixture();
  const done = failed.run(async () =>
    assert.fail("must not send before ready"),
  );
  failed.ready.reject(Error("offline"));
  await assert.rejects(done, /offline/);
  assert.equal(failed.released(), 1);
  assert.deepEqual(failed.messages, []);

  const busy = fixture();
  busy.ready.resolve();
  await assert.rejects(
    busy.run(async () => {
      throw Error("permission");
    }),
    /permission/,
  );
  assert.equal(busy.released(), 1);
  assert.deepEqual(busy.messages, []);

  const broken = fixture();
  broken.ready.resolve();
  await assert.rejects(
    broken.run(async () => {
      broken.publish({ type: "error", error: "lost stream" });
      return new Promise<string>(() => {});
    }),
    /lost stream/,
  );
  assert.equal(broken.released(), 1);
  assert.deepEqual(broken.messages, []);
});

test("resume hints target the saved host", async () => {
  const events: StreamEvent[] = [];
  await streamPrompt(
    "abc",
    undefined,
    async () => "done",
    (e) => events.push(e),
    "mine",
    { cwd: "/work", hostName: "office" },
  );
  const hint = events.at(-1);
  assert.ok(hint?.role === "meta");
  assert.equal(hint.command, "pcode --host office -r abc");
});
