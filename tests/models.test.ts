import { remote } from "./remote.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Component } from "@moonshot-ai/pi-tui";
import type { FeatureContext } from "../src/features/feature.ts";
import type { Agent, Host } from "../src/core/model.ts";
import { models } from "../src/features/models.ts";

function fixture() {
  const agent: Agent = {
    id: "test",
    cwd: "/host/project",
    title: "Test",
    provider: "codex",
    model: "gpt-5.5",
    updatedAt: new Date().toISOString(),
    status: "idle",
    pendingPermissions: [],
  };
  let panel: Component | undefined;
  const created: string[][] = [];
  const ctx = {
    agent,
    host: {} as Host,
    cwd: agent.cwd,
    terminal: { rows: 30 },
    current: () => true,
    show: (p?: Component) => {
      panel = p;
    },
    refresh: () => {},
    notify: () => {},
    error: (e: unknown) => assert.fail(String(e)),
    selectModel: async (name: string, cwd: string) => {
      created.push([name, cwd]);
    },
  } as unknown as FeatureContext;
  function key(data: string) {
    assert.ok(panel?.handleInput);
    panel.handleInput(data);
  }
  return {
    ctx,
    agent,
    created,
    key,
    get panel() {
      return panel;
    },
  };
}

test("Kimi selector chooses a model in the host directory and switches the active model", async () => {
  const f = fixture();
  await models(f.ctx, "/new", "");
  assert.match(f.panel!.render(100).join("\n"), /GPT-5.5/);
  for (const char of "sonnet") f.key(char);
  f.key("\r");
  assert.deepEqual(f.created, [["claude/sonnet", "/host/project"]]);
  assert.equal(f.panel, undefined);
  await models(f.ctx, "/model", "");
  f.key("\x1b[B");
  f.key("\r");
  assert.equal(f.agent.model, "gpt-5.4");
  await models(f.ctx, "/effort", "high");
  assert.equal(f.agent.thinkingOptionId, "high");
  await models(f.ctx, "/permission", "read-only");
  assert.equal(f.agent.currentModeId, "read-only");
  await models(f.ctx, "/plan", "");
  assert.equal(f.agent.options?.plan_mode, true);
});

test("the draft picker starts on All and keeps the preselected model highlighted", async () => {
  const f = fixture();
  f.ctx.agent = undefined;
  f.ctx.preset = { cwd: f.ctx.cwd, model: "claude/opus" };
  await models(f.ctx, "/model", "");
  assert.match(f.panel!.render(100).join("\n"), /GPT-5.5/);
  f.key("\r");
  assert.deepEqual(f.created, [["claude/opus", f.ctx.cwd]]);
});

test("/provider selects a provider before a model and supports a direct name", async () => {
  const f = fixture();
  f.ctx.agent = undefined;
  f.ctx.preset = { cwd: f.ctx.cwd, model: "codex/gpt-5.5" };
  await models(f.ctx, "/provider", "");
  f.key("\x1b[B");
  f.key("\r");
  assert.match(f.panel!.render(100).join("\n"), /Sonnet/);
  assert.equal(f.created.length, 0);
  f.key("\r");
  await models(f.ctx, "/provider", "claude");
  f.key("\x1b[B");
  f.key("\r");
  assert.deepEqual(f.created, [
    ["claude/sonnet", f.ctx.cwd],
    ["claude/opus", f.ctx.cwd],
  ]);
  await assert.rejects(models(f.ctx, "/provider", "missing"));
});

test("live choices use provider metadata and guard writes against a provider switch", async () => {
  const { ctx, agent } = fixture();
  const actions: unknown[][] = [];
  const record = async (...values: unknown[]) => {
    actions.push(values);
  };
  const modelsList = [
    {
      provider: "codex",
      id: "primary",
      label: "Primary",
      aliases: ["gpt-5.5"],
      thinkingOptions: [{ id: "deep", label: "Deep" }],
    },
    { provider: "codex", id: "hidden", label: "Hidden", isSelectable: false },
  ];
  ctx.host = remote({
    sdk: { providers: { listModels: async () => ({ models: modelsList }) } },
    daemon: {
      setAgentThinkingOption: record,
      setAgentOptions: record,
      setAgentMode: record,
      setAgentModel: record,
    },
  });
  agent.availableModes = [{ id: "ask", label: "Ask" }];
  agent.controls = [{ type: "toggle", key: "plan_mode", label: "Plan" }];
  agent.options = { plan_mode: true };
  await models(ctx, "/effort", "deep");
  await models(ctx, "/permission", "ask");
  await models(ctx, "/plan", "");
  await models(ctx, "/model", "codex/primary");
  await assert.rejects(models(ctx, "/model", "hidden"));
  await assert.rejects(models(ctx, "/permission", "full-access"));
  await assert.rejects(models(ctx, "/effort", "low"));
  const guard = { expectedProvider: "codex" };
  assert.deepEqual(actions, [
    ["test", "deep", guard],
    ["test", "ask", guard],
    ["test", { plan_mode: false }, guard],
    ["test", "primary", guard],
  ]);
});

test("leaving an exclusive plan mode asks for a replacement instead of granting permissions", async () => {
  const f = fixture();
  const writes: string[] = [];
  f.ctx.host = remote({
    sdk: {},
    daemon: {
      setAgentMode: async (_id: string, mode: string) => {
        writes.push(mode);
      },
    },
  });
  f.agent.availableModes = [
    { id: "custom#plan", label: "Plan" },
    { id: "ask", label: "Ask" },
  ];
  await models(f.ctx, "/plan", "on");
  f.agent.currentModeId = "custom#plan";
  await models(f.ctx, "/plan", "off");
  f.key(" ");
  assert.deepEqual(writes, ["custom#plan"]);
  f.key("\r");
  assert.deepEqual(writes, ["custom#plan", "ask"]);
});

test("late lookups and stale picker callbacks cannot target a different session", async () => {
  const f = fixture();
  await models(f.ctx, "/new", "");
  f.ctx.current = () => false;
  f.key("\r");
  assert.deepEqual(f.created, []);
  const old = f.panel;
  await models(f.ctx, "/model", "");
  assert.equal(f.panel, old);
});

test("new session picker handles partial host discovery and skips disabled providers", async () => {
  const f = fixture();
  f.ctx.agent = undefined;
  f.ctx.host = remote({
    sdk: {
      providers: {
        waitForReady: async () => {
          throw Error("Discovery timed out");
        },
        snapshot: async ({ cwd }: { cwd: string }) => {
          assert.equal(cwd, "/host/project");
          return {
            entries: [
              { status: "loading" },
              {
                status: "ready",
                enabled: false,
                models: [{ id: "disabled", provider: "offline" }],
              },
              {
                status: "ready",
                enabled: true,
                models: [{ id: "y/z", provider: "x", label: "Y" }],
              },
            ],
          };
        },
      },
    },
  });
  await models(f.ctx, "/new", "");
  f.key("\r");
  assert.deepEqual(f.created, [["x/y/z", "/host/project"]]);
});

test("provider errors are never shown as successful changes", async () => {
  const { ctx, agent } = fixture();
  const messages: string[] = [];
  ctx.notify = (message) => messages.push(message);
  agent.availableModes = [{ id: "default", label: "Default" }];
  ctx.host = remote({
    sdk: {},
    daemon: {
      setAgentMode: async () => ({ type: "error", message: "Denied" }),
    },
  });
  await assert.rejects(models(ctx, "/permission", "default"), /Denied/);
  await assert.rejects(models(ctx, "/plan", "on"));
  assert.deepEqual(messages, []);
});
