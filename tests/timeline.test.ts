import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { project, watchTimeline } from "../src/paseo/timeline.ts";

type Timeline = Parameters<typeof watchTimeline>[0];

test("task progress shows the current step only when reported by the host", () => {
  const items = [
    { text: "Read", completed: true },
    {
      text: "Test",
      completed: false,
      status: "in_progress",
      activeForm: "Running tests",
    },
  ];
  const page = {
    entries: [
      { seqStart: 1, turnId: "a", item: { type: "todo", items } },
      { seqStart: 2, turnId: "b", item: { type: "todo", items: [items[0]] } },
    ],
  } as Parameters<typeof project>[0];
  const rows = project(page);
  assert.match(rows[0].text, /1 \/ 2 · Running tests/);
  assert.match(rows[1].text, /1 \/ 1$/);
});

test("timeline coalesces updates, resyncs after reconnect and ignores late results after switching", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let emit: (event: { event: { type: string } }) => void = () => {};
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let count = 0,
    closed = false;
  const fake = {
    subscribe(listener: typeof emit) {
      emit = listener;
      return Object.assign(
        () => {
          closed = true;
        },
        { ready: Promise.resolve() },
      );
    },
    async refetch() {
      const n = ++count;
      if (n === 3) await gate;
      return {
        entries: [{ item: { type: "assistant_message", text: String(n) } }],
      };
    },
  };
  const messages: string[] = [],
    errors: unknown[] = [];
  const stop = watchTimeline(
    fake as unknown as Timeline,
    (rows) => messages.push(rows[0].text),
    (e) => errors.push(e),
  );
  await flush();
  for (let i = 0; i < 20; i++) emit({ event: { type: "timeline" } });
  t.mock.timers.runAll();
  await flush();
  assert.deepEqual(messages, ["1", "2"]);
  emit({ event: { type: "subscription_restored" } });
  t.mock.timers.runAll();
  await flush();
  assert.equal(count, 3);
  stop();
  release();
  await flush();
  assert.ok(closed);
  assert.deepEqual(messages, ["1", "2"]);
  assert.deepEqual(errors, []);
});
