import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { watchTimeline } from "../src/paseo/timeline.ts";

type Timeline = Parameters<typeof watchTimeline>[0];

test("timeline coalesces updates, resyncs after reconnect and ignores late results after switching", async () => {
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
  await wait(10);
  for (let i = 0; i < 20; i++) emit({ event: { type: "timeline" } });
  await wait(350);
  assert.deepEqual(messages, ["1", "2"]);
  emit({ event: { type: "subscription_restored" } });
  await wait(350);
  assert.equal(count, 3);
  stop();
  release();
  await wait(10);
  assert.ok(closed);
  assert.deepEqual(messages, ["1", "2"]);
  assert.deepEqual(errors, []);
});
