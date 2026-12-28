import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { parseCli, runPrompt } from "../src/cli/args.ts";
import { enableYolo } from "../src/core/permissions.ts";
import type { Agent } from "../src/core/model.ts";
import { DemoHost, demoCwd } from "../src/paseo/demo.ts";
import { remote } from "./remote.ts";
import { frame } from "./render.ts";

const old = process.env.PASEO_TUI_HOME;
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pcode-yolo-"));
  process.env.PASEO_TUI_HOME = home;
});
afterEach(() => {
  if (old === undefined) delete process.env.PASEO_TUI_HOME;
  else process.env.PASEO_TUI_HOME = old;
  rmSync(home, { recursive: true, force: true });
});

test("both YOLO spellings work without interpreting literal prompt or path text", () => {
  for (const flag of ["--yolo", "-yolo"]) {
    assert.equal(parseCli([flag]).yolo, true);
    assert.equal(parseCli([".", flag, "-c"]).yolo, true);
    assert.equal(parseCli(["-p", "hi", flag]).yolo, true);
    assert.equal(parseCli(["--", flag]).yolo, undefined);
    assert.equal(parseCli(["--prompt=" + flag]).yolo, undefined);
  }
});

const agent: Agent = {
  id: "first",
  provider: "codex",
  model: "test",
  cwd: "/project",
  title: "Test",
  status: "idle",
  updatedAt: new Date().toISOString(),
  pendingPermissions: [],
};

test("select the host's unattended mode before creating or resuming, never auto-answer approvals", async () => {
  const calls: unknown[] = [];
  const host = remote({
    sdk: {
      providers: {
        async listModes(provider: string, options: object) {
          calls.push([provider, options]);
          return {
            modes: [
              { id: "full-access", label: "Full", isUnattended: false },
              { id: "custom-mode", label: "Custom", isUnattended: true },
            ],
          };
        },
      },
    },
    daemon: {
      async setAgentMode(...args: unknown[]) {
        calls.push(args);
      },
    },
  });
  host.create = async (...args) => {
    calls.push(args);
    return "new";
  };
  host.run = async (id) => {
    calls.push(["run", id]);
    return "ok";
  };
  const launch = { cwd: agent.cwd, yolo: true };
  await runPrompt(host, [agent], launch, "hello");
  await runPrompt(host, [agent], { ...launch, continue: true }, "more");
  assert.deepEqual(calls, [
    ["codex", { cwd: agent.cwd }],
    ["codex/test", agent.cwd, "custom-mode"],
    ["run", "new"],
    ["codex", { cwd: agent.cwd }],
    ["first", "custom-mode", { expectedProvider: "codex" }],
    ["run", "first"],
  ]);
});

test("unsupported, busy, stale or denied YOLO sessions never receive a prompt", async () => {
  const host = remote({
    sdk: {
      providers: {
        listModes: async () => ({ modes: [{ id: "auto", label: "Auto" }] }),
      },
    },
    daemon: {
      setAgentMode: async () => ({ type: "error", message: "Denied" }),
    },
  });
  host.run = async () => assert.fail("unexpected send");
  host.create = async () => assert.fail("unexpected creation");
  const launch = { cwd: agent.cwd, yolo: true };
  await assert.rejects(runPrompt(host, [agent], launch, "hi"), /--yolo/);
  const supported = {
    ...agent,
    availableModes: [{ id: "custom", label: "Custom", isUnattended: true }],
  };
  await assert.rejects(
    runPrompt(host, [supported], { ...launch, continue: true }, "hi"),
    /Denied/,
  );
  await assert.rejects(
    enableYolo(host, supported, () => undefined),
    /changed/,
  );
  await assert.rejects(
    enableYolo(host, { ...supported, status: "running" }),
    /busy/,
  );
});

test("YOLO belongs to the launch session, including deferred creation, and does not follow Tab", async () => {
  for (const launch of [
    { cwd: demoCwd, session: "1" },
    { cwd: demoCwd },
    { cwd: demoCwd, model: "codex/gpt-5.5" },
    { cwd: "/empty" },
  ]) {
    const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
    const app = new App(term, new DemoHost(), () => {}, undefined, {
      ...launch,
      yolo: true,
    });
    try {
      await app.start();
      const screen = await frame(app.ui, term, /YOLO/);
      assert.match(screen, /YOLO · 可能免审批/);
      if (launch.cwd === "/empty") {
        assert.match(screen, /新会话待选模型/);
        assert.doesNotMatch(screen, /完全自动/);
        term.sendInput("\x1b[200~/new codex/gpt-5.5\x1b[201~");
        term.sendInput("\r");
        assert.match(await frame(app.ui, term, /新会话/), /YOLO.*full-access/);
      } else assert.match(screen, /full-access/);
      if (launch.cwd === demoCwd && !launch.session)
        assert.match(screen, /新会话/);
      assert.match(await frame(app.ui, term), /完全自动 +codex \/ gpt-5\.5/);
      term.sendInput("\t");
      assert.doesNotMatch(await frame(app.ui, term), /YOLO|完全自动/);
    } finally {
      await app.stop();
    }
  }
});

test("the footer reports the provider's unattended scope and clears it on a mode change", async () => {
  const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
  const host = new DemoHost();
  const connect = host.connect.bind(host);
  host.connect = (list) =>
    connect((agents) => {
      agents[0].availableModes = [
        { id: "default", label: "Default" },
        {
          id: "custom",
          label: "Project access",
          description: "Writes only\ninside the project",
          isUnattended: true,
        },
      ];
      list(agents);
    });
  const app = new App(term, host, () => {}, undefined, {
    cwd: demoCwd,
    session: "1",
    yolo: true,
  });
  try {
    await app.start();
    const screen = await frame(app.ui, term);
    assert.match(
      screen,
      /YOLO.*Project access \(custom\).*Writes only inside the project/,
    );
    term.sendInput("\x1b[200~/permission default\x1b[201~");
    term.sendInput("\r");
    assert.doesNotMatch(await frame(app.ui, term, /default/), /YOLO|完全自动/);
  } finally {
    await app.stop();
  }
});

test("Never Ask precedes the model only for the active unattended mode", async () => {
  const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
  const host = new DemoHost();
  const connect = host.connect.bind(host);
  host.connect = (list) =>
    connect((agents) => {
      agents[0].currentModeId = "auto";
      agents[0].availableModes = [
        { id: "auto", label: "Auto", isUnattended: false },
        { id: "custom", label: "Custom", isUnattended: true },
      ];
      list(agents);
    });
  const app = new App(term, host, () => {});
  const submit = (command: string) => {
    term.sendInput("\x1b[200~" + command + "\x1b[201~");
    term.sendInput("\r");
  };
  try {
    await app.start();
    submit("/language en");
    const initial = await frame(app.ui, term, /Welcome to Paseo/);
    assert.doesNotMatch(initial, /Never Ask/);
    submit("/permission custom");
    const screen = await frame(app.ui, term, /custom/);
    assert.match(screen, /Never Ask +codex \/ gpt-5\.5/);
    const lines = screen.split("\n");
    const row = lines.findIndex((line) => line.includes("Never Ask"));
    const column = lines[row].indexOf("Never Ask");
    assert.equal(term.getCell(column, row).bold, true);
  } finally {
    await app.stop();
  }
});
