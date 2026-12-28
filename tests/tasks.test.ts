import { remote } from "./remote.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Component } from "@moonshot-ai/pi-tui";
import type { Agent } from "../src/core/model.ts";
import type { FeatureContext } from "../src/features/feature.ts";
import { setLocale } from "../src/ui/kimi.ts";
import { tasks } from "../src/features/tasks.ts";
import { safe } from "../src/ui/view.ts";

function fixture(handles?: object, daemon?: object) {
  setLocale("en");
  const agent: Agent = {
    id: "abc",
    title: "Session",
    cwd: "/work",
    provider: "codex",
    model: "gpt-5.5",
    updatedAt: new Date().toISOString(),
    pendingPermissions: [],
    status: "idle",
    lastUsage: { inputTokens: 154, outputTokens: 0 },
  };
  let panel: Component | undefined;
  let current = true;
  const notices: string[] = [];
  const errors: unknown[] = [];
  const ctx = {
    host:
      handles || daemon
        ? remote({
            sdk: {
              agents: {
                ref(id: string) {
                  assert.equal(id, agent.id);
                  return handles;
                },
              },
            },
            daemon,
          })
        : { state: () => "demo" },
    agent,
    terminal: { rows: 42 },
    current: () => current,
    refresh: () => {},
    show(next?: Component) {
      panel = next;
    },
    notify(message: string) {
      notices.push(message);
    },
    error(error: unknown) {
      errors.push(error);
    },
  } as unknown as FeatureContext;
  return {
    agent,
    notices,
    errors,
    leave: () => {
      current = false;
    },
    run: (cmd: string, arg = "") => tasks(ctx, cmd, arg),
    view: () => safe(panel?.render(100).join("\n") ?? ""),
    key: (...keys: string[]) => {
      for (const key of keys) {
        assert.ok(panel?.handleInput);
        panel.handleInput(key);
      }
    },
  };
}
const enter = "\r",
  down = "\x1b[B";

test("stopping a job requires explicit selection and preserves the stop token", async () => {
  const item = {
    id: "job",
    kind: "shell",
    command: "npm test",
    startedAt: "now",
    canStop: true,
    stopToken: "hidden",
  };
  const stopped: unknown[] = [];
  const f = fixture({
    backgroundWork: {
      list: async () => [item],
      stop: async (job: unknown) => stopped.push(job),
    },
  });
  await f.run("/tasks");
  f.key(enter);
  assert.match(f.view(), /Confirm stop/);
  assert.doesNotMatch(f.view(), /hidden/);
  f.key(enter);
  await flush();
  assert.equal(stopped.length, 0);
  f.key(enter, down, enter);
  await flush();
  assert.deepEqual(stopped, [item]);
  item.canStop = false;
  await f.run("/tasks");
  f.key(enter);
  assert.doesNotMatch(f.view(), /Confirm stop/);
});

test("queue promotion identifies the FIFO prefix, withdraw handles stale items", async () => {
  const items = ["aa", "bb"].map((id, i) => ({
    id,
    seq: i + 1,
    state: "queued",
    text: "prompt " + id,
    enqueuedAt: "now",
  }));
  const calls: string[][] = [];
  const f = fixture({
    queue: {
      list: async () => ({ items }),
      promote: async (...args: string[]) => {
        calls.push(args);
        return { promoted: true };
      },
      withdraw: async (...args: string[]) => {
        calls.push(args);
        return { withdrawn: false, reason: "already_dispatching" };
      },
    },
  });
  await f.run("/queue");
  f.key(down, enter);
  assert.match(f.view(), /Promote · 2/);
  f.key(down, enter);
  await flush();
  assert.deepEqual(calls, [["bb", "steer"]]);
  await f.run("/queue");
  f.key(enter, down, down, enter);
  await flush();
  assert.deepEqual(calls.at(-1), ["aa"]);
  assert.match(String(f.errors[0]), /already dispatching/);
  items[0].state = "dispatching";
  await f.run("/queue");
  f.key(enter);
  assert.doesNotMatch(f.view(), /Promote|Withdraw/);
});

test("a delayed remote listing never opens over a different session", async () => {
  const f = fixture({ backgroundWork: { list: async () => [{ id: "late" }] } });
  const ready = f.run("/tasks");
  f.leave();
  await ready;
  assert.equal(f.view(), "");
});

test("session title, status and usage are scoped and sanitized", async () => {
  const calls: unknown[] = [];
  const f = fixture(
    {},
    {
      updateAgent: async (...args: unknown[]) => calls.push(args),
      listUsageReports: async (options: unknown) => {
        calls.push(options);
        return {
          reports: [
            {
              sourceLabel: "Account",
              report: {
                status: "available",
                windows: [{ label: "Weekly", usedPct: 23 }],
              },
            },
          ],
        };
      },
    },
  );
  await f.run("/title");
  assert.equal(f.notices[0], "Session");
  await f.run("/title", "  New\x1b[2J title ");
  await f.run("/usage");
  assert.deepEqual(calls, [["abc", { name: "New title" }], { agentId: "abc" }]);
  assert.match(f.view(), /154/);
  assert.match(f.view(), /77.0% remaining/);
  await f.run("/status");
  assert.match(f.view(), /codex\/gpt-5.5/);
  assert.match(f.view(), /\/work/);
});

test("demo mutations persist on the selected session", async () => {
  const f = fixture();
  await f.run("/title", "Demo title");
  assert.equal(f.agent.title, "Demo title");
  await f.run("/tasks");
  f.key(enter, down, enter);
  await f.run("/tasks");
  assert.equal(f.notices.at(-1), "No background tasks");
  await f.run("/queue");
  f.key(enter, down, down, enter);
  await f.run("/queue");
  assert.match(f.view(), /Message queue · 1/);
});
