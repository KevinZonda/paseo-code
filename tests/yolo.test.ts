import assert from "node:assert/strict";
import { test } from "node:test";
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

test("YOLO belongs to the launch session, including deferred creation, and does not follow Tab", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "pcode-yolo-"));
  const old = process.env.PASEO_TUI_HOME;
  process.env.PASEO_TUI_HOME = home;
  t.after(() => {
    if (old === undefined) delete process.env.PASEO_TUI_HOME;
    else process.env.PASEO_TUI_HOME = old;
    rmSync(home, { recursive: true, force: true });
  });
  for (const launch of [
    { cwd: demoCwd, session: "1" },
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
      await frame(app.ui, term, /YOLO/);
      if (launch.cwd === "/empty") {
        term.sendInput("\x1b[200~/new codex/gpt-5.5\x1b[201~");
        term.sendInput("\r");
        assert.match(await frame(app.ui, term, /新会话/), /YOLO/);
      }
      term.sendInput("\t");
      assert.doesNotMatch(await frame(app.ui, term), /YOLO/);
    } finally {
      await app.stop();
    }
  }
});
