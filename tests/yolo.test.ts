import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { parseCli, runPrompt } from "../src/cli/args.ts";
import { activeUnattendedMode, enableYolo } from "../src/core/permissions.ts";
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

test("resume resolves missing session mode metadata from the provider for this directory", async () => {
  const full = { id: "full-access", label: "Full Access", isUnattended: true };
  const changes: unknown[] = [];
  const host = remote({
    sdk: {
      providers: {
        async listModes(provider: string, options: object) {
          assert.equal(provider, agent.provider);
          assert.deepEqual(options, { cwd: agent.cwd });
          return { modes: [{ ...full, id: "other" }, full] };
        },
      },
    },
    daemon: {
      async setAgentMode(...args: unknown[]) {
        changes.push(args);
      },
    },
  });
  const session: Agent = {
    ...agent,
    currentModeId: "full-access",
    availableModes: [
      { id: "auto", label: "Default Permissions" },
      { id: "full-access", label: "Full Access" },
    ],
  };
  const mode = await enableYolo(host, session);
  assert.deepEqual(mode, full);
  assert.deepEqual(activeUnattendedMode(host, session, mode), full);
  assert.deepEqual(changes, []);
  session.currentModeId = "auto";
  assert.equal(activeUnattendedMode(host, session, mode), undefined);
  await enableYolo(host, session);
  assert.deepEqual(changes, [
    [agent.id, full.id, { expectedProvider: agent.provider }],
  ]);
  const restricted = {
    ...session,
    currentModeId: full.id,
    availableModes: [
      { id: "auto", label: "Default" },
      { ...full, isUnattended: false },
    ],
  };
  assert.equal(activeUnattendedMode(host, restricted, mode), undefined);
  await assert.rejects(enableYolo(host, restricted), /--yolo/);
  await assert.rejects(enableYolo(host, session, () => restricted), /changed/);
  assert.equal(changes.length, 1);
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

test("the startup picker scopes sessions to the directory and applies YOLO only after selection", async () => {
  for (const yolo of [false, true]) {
    const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
    const app = new App(term, new DemoHost(), () => {}, undefined, {
      cwd: demoCwd + "/",
      session: "",
      yolo,
    });
    try {
      await app.start();
      const local = await frame(app.ui, term, /终端输入与剪贴板/);
      assert.doesNotMatch(local, /离线草稿|YOLO/);
      term.sendInput("\x01");
      await frame(app.ui, term, /离线草稿/);
      term.sendInput("\x01");
      assert.doesNotMatch(await frame(app.ui, term), /离线草稿/);
      term.sendInput("\r");
      const selected = await frame(app.ui, term, /怎么在终端/);
      assert.equal(/YOLO +codex/.test(selected), yolo);
    } finally {
      await app.stop();
    }
  }
});

test("cancelling --yolo -S leaves later session choices alone", async () => {
  const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
  const app = new App(term, new DemoHost(), () => {}, undefined, {
    cwd: demoCwd,
    session: "",
    yolo: true,
  });
  try {
    await app.start();
    term.sendInput("\x1b");
    await frame(app.ui, term);
    term.sendInput("\x1bOR");
    await frame(app.ui, term, /离线草稿/);
    term.sendInput("\r");
    assert.doesNotMatch(await frame(app.ui, term, /怎么在终端/), /YOLO/);
  } finally {
    await app.stop();
  }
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
      if (launch.cwd === "/empty") {
        assert.match(screen, /YOLO · 新会话待选模型/);
        assert.doesNotMatch(screen, /YOLO +Paseo/);
        term.sendInput("\x1b[200~/new codex/gpt-5.5\x1b[201~");
        term.sendInput("\r");
        await frame(app.ui, term, /YOLO +codex/);
      }
      if (launch.cwd === demoCwd && !launch.session)
        assert.match(screen, /新会话/);
      assert.match(await frame(app.ui, term), /YOLO +codex \/ gpt-5\.5/);
      term.sendInput("\t");
      assert.doesNotMatch(await frame(app.ui, term), /YOLO/);
    } finally {
      await app.stop();
    }
  }
});

test("--yolo and -m stage the first turn and respect an explicit permission change", async (t) => {
  for (const override of [false, true]) {
    const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
    const host = new DemoHost();
    const create = t.mock.method(host, "create");
    const app = new App(term, host, () => {}, undefined, {
      cwd: demoCwd,
      model: "codex/gpt-5.5",
      yolo: true,
    });
    const submit = (text: string) => {
      term.sendInput("\x1b[200~" + text + "\x1b[201~");
      term.sendInput("\r");
      return frame(app.ui, term);
    };
    try {
      await app.start();
      assert.match(await frame(app.ui, term), /YOLO +codex/);
      if (override) {
        await submit("/permission read-only");
        assert.doesNotMatch(
          await submit("/model codex/gpt-5.4"),
          /YOLO/,
        );
      }
      assert.equal(create.mock.callCount(), 0);
      await submit("hello");
      assert.equal(create.mock.callCount(), 1);
      const [model, cwd, mode, initial] = create.mock.calls[0].arguments;
      assert.equal(model, override ? "codex/gpt-5.4" : "codex/gpt-5.5");
      assert.equal(cwd, demoCwd);
      assert.equal(mode, override ? "read-only" : "full-access");
      assert.equal(initial?.prompt, "hello");
    } finally {
      await app.stop();
    }
  }
});

test("the footer shows one unattended badge and keeps scope details in the permission picker", async () => {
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
    assert.equal(screen.match(/YOLO/g)?.length, 1);
    assert.doesNotMatch(screen, /Project access|Writes only/);
    assert.match(screen.split("\n").at(-1)!, /离线演示 · 终端输入与剪贴板/);
    term.sendInput("\x1b[200~/permission\x1b[201~");
    term.sendInput("\r");
    await frame(app.ui, term, /Writes only inside the project/);
    term.sendInput("\x1b");
    await frame(app.ui, term, /离线演示/);
    term.sendInput("\x1b[200~/permission default\x1b[201~");
    term.sendInput("\r");
    assert.doesNotMatch(await frame(app.ui, term, /default/), /YOLO/);
  } finally {
    await app.stop();
  }
});

test("YOLO precedes the model only for the active unattended mode", async () => {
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
    assert.doesNotMatch(initial, /YOLO/);
    submit("/permission custom");
    const screen = await frame(app.ui, term, /custom/);
    assert.match(screen, /YOLO +codex \/ gpt-5\.5/);
    assert.doesNotMatch(screen, /Never Ask|May skip approval/);
    const lines = screen.split("\n");
    const row = lines.findIndex((line) => line.includes("YOLO"));
    const column = lines[row].indexOf("YOLO");
    assert.equal(term.getCell(column, row).bold, true);
  } finally {
    await app.stop();
  }
});
