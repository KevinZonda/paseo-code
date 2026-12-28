import { findSession } from "../src/core/selection.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { parseCli, readPrompt, runPrompt } from "../src/cli/args.ts";
import type { Agent } from "../src/core/model.ts";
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

test("positional directories resolve from the invoking shell", () => {
  const here = process.cwd();
  const project = join(here, "my project");
  assert.equal(parseCli(["."]).cwd, here);
  assert.equal(parseCli([".."]).cwd, dirname(here));
  assert.equal(parseCli(["./my project"]).cwd, project);
  assert.equal(parseCli(["-c", project]).cwd, project);
  assert.equal(parseCli(["--", "-S"]).cwd, join(here, "-S"));
  assert.equal(parseCli(["--cwd", "/srv/project"]).cwd, "/srv/project");
  const options = parseCli([".", "-c"]);
  assert.equal(options.continue, true);
  assert.equal(
    findSession([agent("local", here, 1)], {
      cwd: options.cwd!,
      continue: options.continue,
    })?.id,
    "local",
  );
});

test("optional session and prompt values preserve the next option", () => {
  for (const flag of ["-S", "-r", "--resume", "--session"]) {
    assert.equal(parseCli([flag, "--demo"]).session, "");
    assert.equal(parseCli(["--yolo", flag]).session, "");
    assert.equal(parseCli([flag, "--yolo"]).yolo, true);
    assert.equal(parseCli([flag, "abc", "-p", "hi"]).session, "abc");
  }
  assert.equal(parseCli(["-p", "--stdin", "-c"]).continue, true);
  assert.equal(
    parseCli(["--prompt", "--file", "path with spaces"]).file,
    "path with spaces",
  );
  assert.equal(parseCli(["--prompt=-example"]).prompt, "-example");
  assert.equal(parseCli(["--model", "codex/gpt-5.5"]).model, "codex/gpt-5.5");
  assert.equal(parseCli(["-w", "-p", "hi"]).worktree, "");
  const tree = parseCli(["--worktree", "my-fix", "--worktree-base", "main"]);
  assert.equal(tree.worktree, "my-fix");
  assert.equal(tree.worktreeBase, "main");
  assert.equal(parseCli(["-p", "hi"]).outputFormat, "text");
  assert.equal(
    parseCli(["--output-format=stream-json", "-p", "--stdin"]).outputFormat,
    "stream-json",
  );
});

test("reject conflicting or incomplete commands before connecting", async () => {
  for (const argv of [
    ["-S", "-p", "hi"],
    ["--yolo", "-S", "-p", "hi"],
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
    ["--url", "", "-p", "hi"],
    ["--url=", "--check"],
    ["--url", "   "],
    ["--host", "   "],
    ["--output-format", "text"],
    ["-p", "hi", "--output-format", "json"],
    ["--check", "-w"],
    ["--worktree-base", "main"],
    ["--worktree", "feature", "-c"],
    ["-w", "-S", "abc"],
    [" "],
    [".", ".."],
    ["./project", "--cwd", "/srv/project"],
    ["--check", "--yolo"],
    ["-yolo", "--yolo"],
    ["-y"],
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

test("one-shot worktrees inherit the source model and run in the new checkout", async () => {
  const calls: string[][] = [];
  const host = {
    state: () => "demo",
    async create(model: string, cwd: string) {
      calls.push([model, cwd]);
      return "fresh";
    },
    async run(id: string, prompt: string) {
      calls.push([id, prompt]);
      return "ok";
    },
  };
  const launch = { cwd: "/repo", worktree: "my-fix", worktreeBase: "main" };
  await assert.rejects(runPrompt(host, [], launch, "hi"), /PASEO_MODEL/);
  await runPrompt(host, agents, launch, "hi");
  assert.deepEqual(calls, [
    ["codex/gpt-5.5", "/repo-my-fix"],
    ["fresh", "hi"],
  ]);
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
test("npm exposes only paseo-code and pcode and help advertises both", () => {
  assert.deepEqual(Object.keys(pkg.bin).sort(), ["paseo-code", "pcode"]);
  assert.equal(pkg.bin.pcode, pkg.bin["paseo-code"]);
  const help = cli(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^Usage: paseo-code .*\bpcode\b/);
  assert.match(help.stdout, /start a new session in this directory/);
  assert.match(help.stdout, /--yolo[\s\S]*without approval[\s\S]*stderr/);
  assert.doesNotMatch(help.stdout, /\b(ptui|paseo-tui|paseocode)\b/);
});

test("CLI keeps stdout clean for scripts and reports failures on stderr", () => {
  const version = cli(["-V"]);
  assert.equal(version.stdout.trim(), pkg.version, version.stderr);
  const piped = cli([".", "-c", "-p", "--stdin"], "你\n好");
  assert.equal(piped.status, 0, piped.stderr);
  assert.match(piped.stdout.trim(), /^演示已收到 3 个字符.*进程中。$/);
  const file = cli(["-p", "--file", "package.json", "--output-format", "text"]);
  assert.equal(file.status, 0, file.stderr);
  assert.match(file.stdout, /演示已收到/);
  const pending = cli(["-S", "2", "-p", "hi"]);
  assert.equal(pending.status, 1);
  assert.equal(pending.stdout, "");
  assert.match(pending.stderr, /approval/);
});

test("stream-json CLI emits JSON records only, including the resume hint", () => {
  const result = cli([
    "-c", "--yolo", "-p", "hello", "--output-format", "stream-json",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /YOLO.*May skip approval.*full-access/);
  const records = result.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(records.length, 2);
  assert.equal(records[0].role, "assistant");
  assert.match(records[0].content, /演示已收到/);
  assert.equal(records[1].type, "session.resume_hint");
  assert.equal(records[1].session_id, "1");
});
