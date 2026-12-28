import { remote } from "./remote.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionCompletions } from "../src/ui/editor.ts";
import { DemoHost } from "../src/paseo/demo.ts";
import type { Agent, Host } from "../src/core/model.ts";
import type { PaseoAgentCommandsResult } from "@getpaseo/client";
import type { HostOperations } from "../src/paseo/transport.ts";

const agent: Agent = {
  id: "remote",
  cwd: "/srv/projects/remote repo",
  title: "Remote",
  provider: "codex",
  model: "gpt-5.5",
  pendingPermissions: [],
  status: "idle",
  updatedAt: "2026-01-01T00:00:00Z",
};
type Files = HostOperations["getDirectorySuggestions"];
type Commands = (id: string) => Promise<PaseoAgentCommandsResult["commands"]>;

function fixture(files?: Files, commands?: Commands) {
  const host =
    !files && !commands
      ? ({ state: () => "connected" } as Host)
      : remote({
          state: () => "connected",
          daemon: files && { getDirectorySuggestions: files },
          sdk: commands && {
            agents: {
              ref: (id: string) => ({
                commands: async () => ({
                  commands: await commands(id),
                  error: null,
                }),
              }),
            },
          },
        });
  return new SessionCompletions(host, agent);
}

function suggest(
  provider: SessionCompletions,
  input: string,
  signal = new AbortController().signal,
) {
  return provider.getSuggestions([input], 0, input.length, { signal });
}

test("Kimi @ completion uses the selected agent's host and handles spaces and directories", async () => {
  const provider = fixture(async (options) => {
    assert.deepEqual(options, {
      cwd: agent.cwd,
      query: "lib",
      includeFiles: true,
      includeDirectories: true,
      limit: 50,
    });
    return {
      requestId: "q",
      error: null,
      directories: [],
      entries: [
        { path: "lib/main test.ts", kind: "file" },
        { path: "lib", kind: "directory" },
        { path: "lib/bad\x1b[2J", kind: "file" },
      ],
    };
  });
  const text = "Review @lib";
  const result = await suggest(provider, text);
  assert.ok(result);
  assert.equal(result.items.length, 2);
  const complete = (index: number) =>
    provider.applyCompletion(
      [text],
      0,
      text.length,
      result.items[index],
      result.prefix,
    ).lines[0];
  assert.equal(complete(0), 'Review @"lib/main test.ts" ');
  assert.equal(complete(1), "Review @lib/");
});

test("unavailable or failed host search never falls back to local files", async () => {
  const provider = fixture(async () => {
    throw Error("offline");
  });
  assert.equal(await suggest(provider, "@README"), null);
  assert.equal(await suggest(new SessionCompletions(), "@"), null);
  for (const text of ["./", "/model ./", "email@host", "file=../"]) {
    assert.equal(
      await provider.getSuggestions([text], 0, text.length, {
        signal: new AbortController().signal,
        force: true,
      }),
      null,
    );
  }
});

test("discover commands once, deduplicate against local aliases and complete skills inline", async () => {
  const calls: string[] = [];
  const provider = fixture(undefined, async (id) => {
    calls.push(id);
    const details = { description: "host\x1b[2J", argumentHint: "[arg]" };
    return [
      { ...details, name: "cli:review", kind: "skill" },
      { ...details, name: "cli:review", kind: "skill" },
      { ...details, name: "/summarize", kind: "command" },
      { ...details, name: "help", kind: "command" },
      { ...details, name: "sessions", kind: "command" },
      { ...details, name: "bad\ncommand", kind: "command" },
    ];
  });
  const result = await suggest(provider, "/");
  assert.ok(result);
  const names = result.items.map((item) => item.value);
  assert.deepEqual(
    names.filter((name) => name === "cli:review"),
    ["cli:review"],
  );
  assert.deepEqual(
    names.filter((name) => name === "help"),
    ["help"],
  );
  assert.ok(!names.includes("sessions") && !names.includes("bad\ncommand"));
  assert.ok(names.includes("summarize"));
  assert.equal(provider.hints.get("summarize"), "[arg]");
  assert.deepEqual([...provider.skills], ["cli:review"]);
  assert.ok(!result.items.some((i) => i.description?.includes("\x1b")));
  const text = "Use /cli";
  const inline = await suggest(provider, text);
  assert.ok(inline);
  assert.deepEqual(
    inline.items.map((i) => i.value),
    ["cli:review"],
  );
  assert.equal(
    provider.applyCompletion(
      [text],
      0,
      text.length,
      inline.items[0],
      inline.prefix,
    ).lines[0],
    "Use /cli:review ",
  );
  assert.deepEqual(calls, [agent.id]);
});

test(
  "aborted host requests release the completion queue before the RPC returns",
  { timeout: 1500 },
  async () => {
    const slow = fixture(
      () => new Promise(() => {}),
      () => new Promise(() => {}),
    );
    const fileSignal = new AbortController();
    const pendingFile = suggest(slow, "@src", fileSignal.signal);
    fileSignal.abort();
    assert.equal(await pendingFile, null);
    const signal = new AbortController();
    const ready = Promise.withResolvers<void>();
    const pending = slow.getSuggestions(["/"], 0, 1, {
      signal: signal.signal,
      onUpdate: (local) => {
        if (local?.items.some((item) => item.value === "settings"))
          ready.resolve();
      },
    });
    await ready.promise;
    signal.abort();
    assert.equal(await pending, null);
    const other = new SessionCompletions(new DemoHost(), agent);
    assert.equal((await suggest(other, "@REA"))?.items[0].value, "@README.md");
    assert.equal(
      (await suggest(other, "/review-demo"))?.items[0].value,
      "review-demo",
    );
  },
);

test("provider discovery errors leave local commands usable", async () => {
  const provider = fixture(undefined, async () => {
    throw Error("unsupported");
  });
  assert.ok(
    (await suggest(provider, "/model"))?.items.some(
      (item) => item.value === "model",
    ),
  );
});
