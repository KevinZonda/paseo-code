import { test } from "node:test";
import assert from "node:assert/strict";
import { watchSession } from "../src/core/connection.ts";
import type { Line } from "../src/core/model.ts";
test("unsubscribing revokes stale timeline and queue callbacks even for the same ID", () => {
  let timeline!: (v: Line[]) => void;
  let queue!: (v: string[]) => void;
  const output: string[] = [];
  let releases = 0;
  const stop = watchSession(
    {
      watch(_id, cb) {
        timeline = cb;
        return () => {
          releases++;
        };
      },
      watchQueue(_id, cb) {
        queue = cb;
        return () => {
          releases++;
        };
      },
    },
    "a",
    {
      rows: (rows) => output.push(rows[0].text),
      queue: (items) => output.push(...items),
      error: (e) => assert.fail(String(e)),
      timelineError: (e) => assert.fail(String(e)),
    },
  );
  queue(["before"]);
  stop();
  stop();
  timeline([{ role: "user", text: "late" }]);
  queue(["late"]);
  assert.equal(releases, 2);
  assert.deepEqual(output, ["before"]);
});
