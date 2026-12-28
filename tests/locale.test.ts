import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { frame } from "./render.ts";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { DemoHost } from "../src/paseo/demo.ts";
import { tr } from "../src/core/locale.ts";
import type { Agent } from "../src/core/model.ts";
import { notifyChanges } from "../src/ui/notifications.ts";
import { readSettings, saveSettings } from "../src/ui/preferences.ts";
import { createShell, syncSession } from "../src/ui/shell.ts";
import { help } from "../src/ui/view.ts";

const home = mkdtempSync(join(tmpdir(), "paseo-locales-"));
const original = process.env.PASEO_TUI_HOME;
beforeEach(() => {
  process.env.PASEO_TUI_HOME = mkdtempSync(join(home, "run-"));
});
after(() => {
  if (original === undefined) delete process.env.PASEO_TUI_HOME;
  else process.env.PASEO_TUI_HOME = original;
  rmSync(home, { recursive: true, force: true });
});

test("older preferences retain their values and opt out of notifications", () => {
  writeFileSync(
    join(process.env.PASEO_TUI_HOME!, "settings.json"),
    '{"theme":"dark","sidebar":true}',
  );
  const p = readSettings();
  assert.equal(p.sidebar, true);
  assert.equal(p.theme, "dark");
  assert.equal(p.language, "zh");
  assert.equal(p.notifications, false);
  const next = { ...p, language: "en" as const, notifications: true };
  saveSettings(next);
  assert.deepEqual(readSettings(), next);
});

test("the live footer follows provider settings and the selected language", () => {
  const p = readSettings();
  const { state } = createShell(new VirtualTerminal(100, 32), p);
  assert.match(help[0].text, /快捷键/);
  const a: Agent = {
    id: "agent",
    cwd: "/dev",
    title: "Example",
    provider: "codex",
    model: "test",
    updatedAt: new Date().toISOString(),
    pendingPermissions: [],
    status: "idle",
    options: { plan_mode: true },
    thinkingOptionId: "medium",
  };
  syncSession(state, a, { ...p, language: "en" });
  assert.equal(state.appState.planMode, true);
  assert.equal(state.appState.thinkingEffort, "medium");
  assert.equal(tr("界面设置", "Settings"), "Settings");
  assert.match(help[0].text, /Shortcuts/);
  syncSession(state, { ...a, options: {}, currentModeId: "provider#plan" }, p);
  assert.equal(state.appState.planMode, true);
  syncSession(state, undefined, p);
  assert.equal(state.appState.planMode, false);
  assert.equal(state.appState.thinkingEffort, "off");
});

test("desktop notifications cover transitions and do not replay initial state or host escape codes", async () => {
  const term = new VirtualTerminal(100, 32);
  const p = { ...readSettings(), language: "en" as const };
  const { state } = createShell(term, p);
  const output: string[] = [];
  term.write = (chunk) => output.push(chunk);
  state.terminalState.supportsOsc9 = true;
  state.terminalState.insideTmux = false;
  const host = new DemoHost();
  let agents: Agent[] = [];
  await host.connect((items) => {
    agents = items;
  });
  const idle = { ...agents[0], title: "Build\x1b]52;c;secret\x07" };
  const running: Agent = { ...idle, status: "running" };
  const pending = {
    ...running,
    pendingPermissions: agents[1].pendingPermissions,
  };
  notifyChanges(state, [running], [idle]);
  syncSession(state, idle, { ...p, notifications: true });
  notifyChanges(state, [], [pending]);
  notifyChanges(state, [pending], [pending]);
  notifyChanges(state, [idle], [running]);
  assert.deepEqual(output, []);
  notifyChanges(state, [running], [pending]);
  notifyChanges(state, [running], [idle]);
  notifyChanges(state, [running], [{ ...idle, status: "error" }]);
  assert.equal(output.length, 3);
  assert.match(output[0], /Needs input/);
  assert.match(output[1], /Turn finished/);
  assert.match(output[2], /Turn failed/);
  for (const entry of output) {
    assert.match(entry, /^\x1b\]9;Paseo Code[^\x1b\x07]+Build[^\x1b\x07]*\x07$/);
    assert.doesNotMatch(entry, /secret/);
  }
  state.terminalState.supportsOsc9 = false;
  notifyChanges(state, [running], [idle]);
  assert.equal(output[3], "\x07");
  await host.close();
});

test("the running TUI can change languages and notification preferences", async () => {
  const term = new VirtualTerminal(116, 36, { matchVisibleWidth: true });
  const app = new App(term, new DemoHost(), () => {});
  const submit = async (command: string) => {
    term.sendInput("\x1b[200~" + command + "\x1b[201~");
    term.sendInput("\r");
    await frame(app.ui, term);
  };
  try {
    await app.start();
    await submit("/language en");
    assert.equal(readSettings().language, "en");
    assert.match(
      (await term.flushAndGetViewport()).join("\n"),
      /Welcome to Paseo/,
    );
    term.sendInput("\x1bOQ");
    await frame(app.ui, term);
    assert.match((await term.flushAndGetViewport()).join("\n"), /Settings/);
    term.sendInput("\x1b");
    await submit("/notifications on");
    assert.equal(readSettings().notifications, true);
    await submit("/language zh");
    assert.equal(readSettings().language, "zh");
    assert.match(
      (await term.flushAndGetViewport()).join("\n"),
      /欢迎使用 Paseo/,
    );
  } finally {
    await app.stop();
  }
});
