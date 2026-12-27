import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { findSession, parseCli, readPrompt, runPrompt } from "../src/cli.ts";
import type { Agent } from "../src/model.ts";
import pkg from "../package.json" with { type: "json" };

function agent(id: string, cwd: string, day: number): Agent {
  return {
    id,
    title: id,
    cwd,
    provider: "codex",
    model: "gpt-5.5",
    status: "idle",
    updatedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
    pendingPermissions: [],
  };
}
const agents = [
  agent("abc1", "/repo", 1),
  agent("abc2", "/repo", 2),
  agent("xyz", "/Repo", 3),
];

test("optional session and prompt values preserve the next option", () => {
  for (const flag of ["-S", "-r", "--resume", "--session"]) {
    assert.equal(parseCli([flag, "--demo"]).session, "");
    assert.equal(parseCli([flag, "abc", "-p", "hi"]).session, "abc");
  }
  assert.equal(parseCli(["-p", "--stdin", "-c"]).continue, true);
  assert.equal(
    parseCli(["--prompt", "--file", "path with spaces"]).file,
    "path with spaces",
  );
  assert.equal(parseCli(["--prompt=-example"]).prompt, "-example");
  assert.equal(parseCli(["--model", "codex/gpt-5.5"]).model, "codex/gpt-5.5");
});

test("reject conflicting or incomplete commands before connecting", async () => {
  for (const argv of [
    ["-S", "-p", "hi"],
    ["-r", "x", "--session", "b"],
    ["-m", "codex"],
    ["-m", "a/b", "-c"],
    ["-c", "-S"],
    ["--check", "-p", "hi"],
    ["--check", "-m", "a/b"],
    ["--stdin"],
    ["--file", "input"],
    ["-p"],
    ["-p", "hi", "--stdin"],
    ["-p", "hi", "-p", "bye"],
    ["--prompt", "--stdin", "--file", "x"],
    ["--cwd", ""],
    ["--yolo"],
  ])
    assert.throws(() => parseCli(argv), argv.join(" "));
  await assert.rejects(readPrompt(parseCli(["-p", "  "])), /Empty/);
});

test("continue uses the newest exact host path and never switches projects", () => {
  assert.equal(findSession(agents, { cwd: "/repo/" })?.id, "abc2");
  assert.equal(
    findSession(agents, { cwd: "/Repo", continue: true })?.id,
    "xyz",
  );
  assert.equal(findSession(agents, { cwd: "/repo/sub" }), undefined);
  assert.throws(
    () => findSession(agents, { cwd: "/other", continue: true }),
    /No session/,
  );
  assert.equal(
    findSession([agent("win", "C:\\My Repo\\", 1)], { cwd: "c:/my repo" })?.id,
    "win",
  );
});

test("unique prefix or full ID wins across directories without guessing", () => {
  const select = (session: string) =>
    findSession(agents, { cwd: "/repo", session });
  assert.equal(select("xy")?.id, "xyz");
  assert.equal(select("abc1")?.id, "abc1");
  assert.throws(() => select("abc"), /Ambiguous/);
  assert.throws(() => select("nope"), /not found/);
});

test("one-shot prompts create by default and reuse only on request", async () => {
  const calls: string[][] = [];
  const host = {
    async create(model: string, cwd: string) {
      calls.push([model, cwd]);
      return "fresh";
    },
    async run(id: string, prompt: string) {
      calls.push([id, prompt]);
      return "response";
    },
  };
  const cwd = "/repo";
  assert.equal(await runPrompt(host, agents, { cwd }, "hello"), "response");
  await runPrompt(host, agents, { cwd, continue: true }, "more");
  await runPrompt(host, agents, { cwd, session: "xy" }, "other");
  await runPrompt(host, [], { cwd }, "default", "provider/env");
  await runPrompt(
    host,
    agents,
    { cwd, model: "provider/explicit" },
    "override",
    "provider/env",
  );
  assert.deepEqual(calls, [
    ["codex/gpt-5.5", cwd],
    ["fresh", "hello"],
    ["abc2", "more"],
    ["xyz", "other"],
    ["provider/env", cwd],
    ["fresh", "default"],
    ["provider/explicit", cwd],
    ["fresh", "override"],
  ]);
  calls.length = 0;
  await assert.rejects(runPrompt(host, [], { cwd }, "hi"), /PASEO_MODEL/);
  await assert.rejects(
    runPrompt(
      host,
      [{ ...agents[0], status: "running" }],
      { cwd, continue: true },
      "hi",
    ),
    /busy/,
  );
  assert.deepEqual(calls, []);
});

function cli(args: string[], input = "") {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/main.ts", "--demo", ...args],
    {
      input,
      encoding: "utf8",
      timeout: 20000,
      env: { ...process.env, PASEO_MODEL: "codex/gpt-5.5" },
    },
  );
}
test("CLI keeps stdout clean for scripts and reports failures on stderr", () => {
  const version = cli(["-V"]);
  assert.equal(version.stdout.trim(), pkg.version, version.stderr);
  const piped = cli(["-p", "--stdin"], "你\n好");
  assert.equal(piped.status, 0, piped.stderr);
  assert.match(piped.stdout.trim(), /^演示已收到 3 个字符.*进程中。$/);
  const file = cli(["-p", "--file", "package.json"]);
  assert.equal(file.status, 0, file.stderr);
  assert.match(file.stdout, /演示已收到/);
  const pending = cli(["-S", "2", "-p", "hi"]);
  assert.equal(pending.status, 1);
  assert.equal(pending.stdout, "");
  assert.match(pending.stderr, /approval/);
});
