import assert from "node:assert/strict";
import { test } from "node:test";
import { frame } from "./render.ts";
import { setImmediate as flush } from "node:timers/promises";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import type { Component } from "@moonshot-ai/pi-tui";
import { DemoHost } from "../src/paseo/demo.ts";
import type { FeatureContext } from "../src/features/feature.ts";
import { history, undoChoices } from "../src/features/history.ts";
import type { Agent, Line } from "../src/core/model.ts";
import { readHistory, watchTimeline } from "../src/paseo/timeline.ts";
import { createShell } from "../src/ui/shell.ts";
import { Transcript } from "../src/ui/transcript.ts";
import { readSettings } from "../src/ui/preferences.ts";

type Timeline = Parameters<typeof watchTimeline>[0];
function fixture(newest = 6) {
  let emit = (_event: { event: { type: string } }) => {};
  const calls: number[] = [];
  const timeline = {
    subscribe(handler: typeof emit) {
      emit = handler;
      return Object.assign(() => {}, { ready: Promise.resolve() });
    },
    async refetch(options: { direction: string; cursor?: { seq: number } }) {
      const last = options.cursor ? options.cursor.seq - 1 : newest;
      const first = last - 1;
      calls.push(last);
      const epoch = "test";
      // On an empty timeline Paseo 0.22.4 reports hasOlder for a cursorless before.
      if (!newest)
        return {
          epoch,
          startCursor: null,
          endCursor: null,
          hasOlder: options.direction === "before",
          entries: [],
        };
      assert.equal(options.direction, options.cursor ? "before" : "tail");
      return {
        epoch,
        startCursor: { seq: first, epoch },
        endCursor: { seq: last, epoch },
        hasOlder: first > 1,
        entries: [first, last].map((seq) => ({
          seqStart: seq,
          item: {
            type: "user_message",
            text: String(seq),
            messageId: "msg-" + seq,
          },
        })),
      };
    },
  } as unknown as Timeline;
  return {
    timeline,
    calls,
    advance() {
      newest += 2;
      emit({ event: { type: "timeline" } });
    },
  };
}

test("a new session loads empty history and receives its first messages", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { timeline, advance, calls } = fixture(0);
  const updates: Line[][] = [];
  const errors: unknown[] = [];
  const reader = watchTimeline(
    timeline,
    (rows) => updates.push(rows),
    (error) => errors.push(error),
  );
  try {
    await flush();
    assert.deepEqual(errors, []);
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0], []);
    await reader.older();
    assert.deepEqual(calls, [0]);
    const snapshot = await readHistory(timeline, () => true);
    assert.deepEqual(snapshot.rows, []);
    assert.equal(snapshot.head, null);
    advance();
    t.mock.timers.runAll();
    await flush();
    assert.deepEqual(errors, []);
    assert.deepEqual(updates[1].map((row) => row.seq), [1, 2]);
  } finally {
    reader();
  }
});

test("scroll pages deduplicate, survive live updates, and stop at the beginning", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { timeline, calls, advance } = fixture();
  let rows: Line[] = [];
  const reader = watchTimeline(
    timeline,
    (next) => {
      rows = next;
    },
    (e) => assert.fail(String(e)),
  );
  try {
    await flush();
    await Promise.all([reader.older(), reader.older()]);
    assert.deepEqual(calls, [6, 4]);
    assert.deepEqual(
      rows.map((r) => r.seq),
      [3, 4, 5, 6],
    );
    advance();
    t.mock.timers.runAll();
    await flush();
    assert.deepEqual(
      rows.map((r) => r.seq),
      [3, 4, 5, 6, 7, 8],
    );
    await reader.older(true);
    await reader.older();
    assert.deepEqual(
      rows.map((r) => r.seq),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.equal(rows[0].messageId, "msg-1");
  } finally {
    reader();
  }
});
test("complete snapshots reject stale history cursors", async () => {
  const { timeline } = fixture();
  const snapshot = await readHistory(timeline, () => true);
  assert.equal(snapshot.rows.length, 6);
  const original = timeline.refetch;
  timeline.refetch = async (options) => ({
    ...(await original(options)),
    staleCursor: !!options?.cursor,
  });
  await assert.rejects(readHistory(timeline, () => true));
});
test("rewind choices stay inside the current provider and count from the end", () => {
  const rows: Line[] = [
    { role: "user", seq: 1, text: "prior provider", messageId: "before" },
    { role: "user", seq: 3, text: "undo me", messageId: "after" },
    { role: "assistant", seq: 4, text: "reply" },
    { role: "user", seq: 5, text: "unavailable" },
  ];
  assert.deepEqual(
    undoChoices(rows, 2).map((r) => [r.id, r.count]),
    [["after", 2]],
  );
});
test("export never overwrites files and numeric /undo requires explicit confirmation", async () => {
  const host = new DemoHost();
  let agent: Agent | undefined,
    rows: Line[] = [];
  await host.connect((agents) => {
    agent = agents[0];
  });
  host.watch("1", (next) => {
    rows = next;
  });
  await host.send("1", "target", [], "queue");
  let panel: Component | undefined;
  const ctx = {
    agent,
    host,
    rows,
    current: () => true,
    show: (p?: Component) => {
      panel = p;
    },
    refresh: () => {},
    notify: () => {},
    error: assert.fail,
  } as unknown as FeatureContext;
  const dir = await mkdtemp(join(tmpdir(), "paseo-export-"));
  try {
    const file = join(dir, "my export.md");
    await history(ctx, "/export", file);
    assert.match(await readFile(file, "utf8"), /## User\n\ntarget/);
    await assert.rejects(history(ctx, "/export-md", file), /EEXIST/);
    await history(ctx, "/undo", "1");
    panel?.handleInput?.("\r");
    assert.ok(rows.some((r) => r.text === "target"));
    await history(ctx, "/undo", "1");
    panel?.handleInput?.("\x1b[B");
    panel?.handleInput?.("\r");
    await flush();
    assert.ok(!rows.some((r) => r.text === "target"));
  } finally {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test("the primary transcript scroll loads older rows and keeps its reading position", async () => {
  const term = new VirtualTerminal(100, 28, { matchVisibleWidth: true });
  const { ui, state } = createShell(
    term,
    readSettings(() => {}),
  );
  const transcript = new Transcript(ui, state);
  const rows: Line[] = Array.from({ length: 60 }, (_, seq) => ({
    role: "user",
    text: "match " + seq,
    seq,
  }));
  let count = 0;
  transcript.onOlder = () => {
    count++;
    transcript.set(rows);
    ui.requestRender();
  };
  ui.start();
  try {
    transcript.set(rows.slice(30));
    ui.scrollToBottom();
    await frame(ui, term);
    await term.flush();
    assert.ok(ui.viewportTop > 0);
    ui.scrollToTop();
    for (let i = 0; i < 50 && (!count || !ui.viewportTop); i++)
      await frame(ui, term);
    await term.flush();
    assert.equal(count, 1);
    assert.ok(ui.viewportTop > 0);
    term.sendInput("\x06");
    term.sendInput("match");
    await frame(ui, term, /\/60/);
    assert.match((await term.flushAndGetViewport()).join("\n"), /\/60/);
  } finally {
    state.footer.dispose();
    ui.stop({ preserveScreen: true });
  }
});
