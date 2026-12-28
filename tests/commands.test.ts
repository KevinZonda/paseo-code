import { test } from "node:test";
import assert from "node:assert/strict";
import {
  localCommands,
  parseInput,
  commandHelp,
} from "../src/core/commands.ts";

test("every suggested command and alias resolves to the same documented action", () => {
  const seen = new Set<string>();
  const help = commandHelp();
  for (const { name, aliases } of localCommands()) {
    for (const token of [name, ...(aliases ?? [])]) {
      assert.ok(!seen.has(token));
      seen.add(token);
      assert.ok(help.includes("/" + token));
      const intent = parseInput("/" + token);
      if (name === "steer")
        assert.deepEqual(intent, { kind: "message", text: "", mode: "steer" });
      else {
        assert.equal(intent.kind, "command");
        if (intent.kind === "command") assert.equal(intent.name, name);
      }
    }
  }
});
test("escaped commands, provider commands, and shell requests retain their destinations", () => {
  for (const [input, text] of [
    ["//new", "/new"],
    ["!!echo", "!echo"],
    ["//provider cmd", "/provider cmd"],
    ["/provider-command", "/provider-command"],
  ])
    assert.deepEqual(parseInput(input), {
      kind: "message",
      text,
      mode: "queue",
    });
  assert.deepEqual(parseInput("/provider claude"), {
    kind: "command",
    name: "provider",
    arg: "claude",
    recovery: undefined,
  });
  assert.deepEqual(parseInput("!git status"), {
    kind: "shell",
    text: "git status",
  });
  assert.deepEqual(parseInput("/steer slow down"), {
    kind: "message",
    text: "slow down",
    mode: "steer",
  });
});
