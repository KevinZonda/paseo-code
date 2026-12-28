import { remote } from "./remote.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import type { Component } from "@moonshot-ai/pi-tui";
import type { FeatureContext } from "../src/features/feature.ts";
import {
  editDraft,
  editorArgs,
  isEditingDraft,
  shell,
} from "../src/features/shell-actions.ts";
import { safe } from "../src/ui/view.ts";

function fixture(cwd = "/srv/project") {
  let panel: (Component & { dispose(): Promise<void> }) | undefined;
  let text = "草稿\nsecond line";
  const events: string[] = [];
  const ctx = {
    cwd,
    agent: { workspaceId: "workspace-id" },
    current: () => true,
    host: { state: () => "demo" },
    terminal: { rows: 18, columns: 100 },
    show: (p?: typeof panel) => {
      panel = p;
    },
    ui: {
      stop: () => events.push("stop"),
      start: () => events.push("start"),
      setFocus: () => events.push("focus"),
      requestRender: () => events.push("render"),
    },
    editor: {
      getExpandedText: () => text,
      setText: (next: string) => {
        text = next;
      },
    },
    error: (error: unknown) => assert.fail(String(error)),
  } as unknown as FeatureContext;
  return {
    ctx,
    events,
    key: (s: string) => panel!.handleInput!(s),
    visible: () => safe(panel!.render(100).join("\n")),
    panel: () => panel!,
  };
}

test("shell runs once on the active host after explicit confirmation, sanitizes output and releases its own PTY", async () => {
  const { ctx, key, visible, panel } = fixture();
  const calls: string[] = [];
  let marker = "";
  ctx.host = remote({
    daemon: {
      async createTerminal(
        cwd: string,
        _name: string,
        _id: unknown,
        options: { workspaceId: string; command: string; args: string[] },
      ) {
        calls.push(
          cwd,
          options.workspaceId,
          options.command,
          options.args.at(-1)!,
        );
        marker = options.args[1].match(/pcode-[a-f0-9-]+-/)![0];
        return { terminal: { id: "mine" } };
      },
      async captureTerminal(id: string) {
        calls.push("capture " + id);
        return {
          lines: ["\x1b[2Jresult", marker + "3", "", ""],
          totalLines: 4,
        };
      },
      async killTerminal(id: string) {
        calls.push("kill " + id);
        return { success: true };
      },
    },
  });
  await shell(ctx, "git status");
  assert.match(visible(), /git status/);
  key("\x1b[200~y\x1b[201~");
  key("\r");
  assert.deepEqual(calls, []);
  key("y");
  key("Y");
  await setImmediate();
  assert.match(visible(), /result/);
  assert.doesNotMatch(visible(), /pcode-/);
  assert.match(visible(), /3/);
  await panel().dispose();
  assert.deepEqual(calls, [
    "/srv/project",
    "workspace-id",
    "/bin/sh",
    "git status",
    "capture mine",
    "kill mine",
  ]);
});

test("an in-flight remote terminal is cleaned up even if dismissed before creation", async () => {
  const { ctx, key, panel } = fixture("C:\\My Project");
  const log: string[] = [];
  ctx.host = remote({
    daemon: {
      async createTerminal(
        _cwd: string,
        _name: string,
        _id: unknown,
        spec: { command: string },
      ) {
        log.push(spec.command);
        await setImmediate();
        return { terminal: { id: "late" } };
      },
      async killTerminal(id: string) {
        log.push(id);
        return { success: true };
      },
    },
  });
  await shell(ctx, "Get-Location");
  const active = panel();
  key("Y");
  key("\x1b");
  await active.dispose();
  assert.deepEqual(log, ["powershell.exe", "late"]);
});

test("unsafe input is rejected and demo never runs commands", async () => {
  const { ctx, key, visible } = fixture();
  for (const command of [
    "",
    "ls\ncat secret",
    "ls\u202eabc",
    "ls\u001b[0m",
    "z".repeat(4097),
  ]) {
    await assert.rejects(shell(ctx, command));
  }
  await shell(ctx, "pwd");
  key("y");
  await setImmediate();
  assert.match(visible(), /离线演示|Offline demo/);
});

test("editor command parser preserves paths and flags", () => {
  assert.deepEqual(editorArgs('"C:\\Program Files\\Code.exe" --wait'), [
    "C:\\Program Files\\Code.exe",
    "--wait",
  ]);
  assert.deepEqual(editorArgs("vim -c 'set ft=markdown'"), [
    "vim",
    "-c",
    "set ft=markdown",
  ]);
  assert.throws(() => editorArgs("  "));
  assert.throws(() => editorArgs('"abc'));
});

test("external editor round trips the expanded draft, cleans up and always restores the TUI", async (t) => {
  const { ctx, events } = fixture();
  const oldEditor = process.env.EDITOR,
    oldVisual = process.env.VISUAL;
  t.after(() => {
    if (oldEditor === undefined) delete process.env.EDITOR;
    else process.env.EDITOR = oldEditor;
    if (oldVisual === undefined) delete process.env.VISUAL;
    else process.env.VISUAL = oldVisual;
  });
  process.env.EDITOR = '"' + process.execPath + '" -e "process.exit(2)"';
  process.env.VISUAL =
    '"' +
    process.execPath +
    "\" -e \"require('node:fs').appendFileSync(process.argv[1], '\\r\\n'+process.argv[1]+'\\r\\n')\"";
  const opened = editDraft(ctx);
  assert.equal(isEditingDraft(), true);
  await opened;
  const changed = ctx.editor.getExpandedText();
  assert.match(changed, /^草稿\nsecond line\n.+prompt\.md$/);
  assert.equal(existsSync(changed.split("\n").at(-1)!), false);
  assert.deepEqual(events, ["stop", "start", "focus", "render"]);
  events.length = 0;
  delete process.env.VISUAL;
  await assert.rejects(editDraft(ctx), /\(2\)/);
  assert.equal(isEditingDraft(), false);
  assert.equal(ctx.editor.getExpandedText(), changed);
  assert.deepEqual(events, ["stop", "start", "focus", "render"]);
});
