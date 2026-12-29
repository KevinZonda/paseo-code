import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { frame } from "./render.ts";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { DemoHost, demoCwd } from "../src/paseo/demo.ts";
import { PaseoHost } from "../src/paseo/client.ts";
import { Session } from "../src/core/session.ts";
import { SessionStore } from "../src/core/storage.ts";
import { resumeCommand } from "../src/core/selection.ts";
import { parseCli } from "../src/cli/args.ts";
import { hostCommand, target, local, workingDirectory } from "../src/cli/hosts.ts";
import { parseHostTarget } from "@getpaseo/client/node";
import { ownReply } from "../src/paseo/timeline.ts";
import type { Host, Listener, Line } from "../src/core/model.ts";
import { changedPaths, diffLines } from "../src/features/git.ts";

const root = mkdtempSync(join(tmpdir(), "paseo-flow-"));
beforeEach(() => {
  delete process.env.PASEO_TUI_NO_HISTORY;
  delete process.env.PASEO_MODEL;
  process.env.PASEO_TUI_HOME = mkdtempSync(join(root, "run-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

class Fake extends DemoHost {
  store = new SessionStore("lab");
  sent: string[][] = [];
  override async send(id: string, text: string) {
    this.sent.push([id, text]);
    await super.send(id, text, [], "queue");
  }
}
async function fixture(
  host = new Fake(),
  cwd = "/project",
  switchHost?: ConstructorParameters<typeof App>[5],
  session?: string,
) {
  const term = new VirtualTerminal(110, 34, { matchVisibleWidth: true });
  const app = new App(
    term,
    host,
    () => {},
    undefined,
    { cwd, session },
    switchHost,
  );
  const key = (s: string) => term.sendInput(s);
  const paste = (s: string) => key("\x1b[200~" + s + "\x1b[201~");
  const view = (expected?: RegExp) => frame(app.ui, term, expected);
  const submit = async (s: string) => {
    paste(s);
    key("\r");
    return view();
  };
  await app.start();
  await view();
  return { host, app, term, key, paste, view, submit };
}

const farewells = [
  "Bye!",
  "See ya!",
  "Cheers!",
  "Catch you later!",
  "Until next time!",
];

test("random farewells keep the same resume command", async (t) => {
  for (const [index, expected] of farewells.entries()) {
    const host = new Fake();
    host.state = () => "connected";
    const { app, term } = await fixture(host, demoCwd, undefined, "1");
    const random = t.mock.method(Math, "random", () => (index + 0.5) / farewells.length);
    await app.stop({ farewell: true });
    random.mock.restore();
    assert.deepEqual((await term.flushAndGetViewport()).filter(Boolean), [
      expected,
      "恢复此会话：pcode -r 1",
    ]);
  }
});

test("interactive exit prints the selected session after restoring the terminal", async () => {
  const host = new Fake();
  host.state = () => "connected";
  const term = new VirtualTerminal(110, 34, { matchVisibleWidth: true });
  let closing: Promise<void> | undefined;
  const app = new App(
    term,
    host,
    () => {
      closing = app.stop({ farewell: true });
    },
    undefined,
    { cwd: demoCwd, session: "1", hostName: "office" },
  );
  try {
    await app.start();
    await frame(app.ui, term);
    term.sendInput("\x1b[200~/language en\x1b[201~");
    term.sendInput("\r");
    await frame(app.ui, term, /Welcome to Paseo/);
    term.sendInput("\x1b[Z");
    await frame(app.ui, term, /离线草稿/);
    term.sendInput("\x11");
    assert.ok(closing);
    await closing;
    await app.stop({ farewell: true });
    const [goodbye, ...lines] = (await term.flushAndGetViewport()).filter(Boolean);
    assert.equal(term.isAlternateScreen(), false);
    assert.ok(farewells.includes(goodbye));
    assert.deepEqual(lines, ["To resume this session: pcode --host office -r 3"]);
  } finally {
    await app.stop();
  }
});

test("exit hints respect connection type and session availability", async () => {
  for (const scenario of ["demo", "empty", "switch", "url", "unsafe"]) {
    const host = new Fake();
    if (scenario !== "demo") host.state = () => "connected";
    const id = scenario === "unsafe" ? "x; echo bad" : "1";
    if (scenario === "unsafe") {
      const connect = host.connect.bind(host);
      host.connect = (list) =>
        connect((agents) => list([{ ...agents[0], id }]));
      host.watch = () => () => {};
    }
    const { app, term } = await fixture(
      host,
      "/empty",
      undefined,
      scenario === "empty" ? undefined : id,
    );
    if (scenario === "switch") await app.stop();
    else await app.stop({ farewell: true, explicitUrl: scenario === "url" });
    const lines = (await term.flushAndGetViewport()).filter(Boolean);
    if (scenario === "switch") {
      assert.deepEqual(lines, []);
      continue;
    }
    assert.ok(farewells.includes(lines[0]));
    assert.deepEqual(
      lines.slice(1),
      scenario === "url" ? ['恢复此会话：pcode --url "<URL>" -r 1'] : [],
    );
  }
});

test("exiting a draft never creates or archives a session or prints a resume command", async (t) => {
  const host = new Fake();
  host.state = () => "connected";
  const create = t.mock.method(host, "create");
  const archive = t.mock.method(host, "archive");
  const f = await fixture(host, demoCwd);
  await f.submit("/title Draft");
  await f.submit("/new codex/test /next");
  await f.app.stop({ farewell: true });
  assert.equal(create.mock.callCount(), 0);
  assert.equal(archive.mock.callCount(), 0);
  const lines = (await f.term.flushAndGetViewport()).filter(Boolean);
  assert.equal(lines.length, 1);
  assert.ok(farewells.includes(lines[0]));
});

test("title, model, effort and permissions follow the draft until its first message", async (t) => {
  const host = new Fake();
  const create = t.mock.method(host, "create");
  const f = await fixture(host);
  try {
    await f.submit("/title Login fix");
    await f.submit("/model codex/gpt-5.5");
    await f.submit("/effort high");
    await f.submit("/permission read-only");
    f.paste("first message");
    f.key("\t");
    assert.match(await f.view(), /怎么在终端/);
    f.key("\x1b[Z");
    const draft = await f.view();
    assert.match(draft, /first message/);
    assert.match(draft, /Login fix/);
    assert.match(draft, /gpt-5\.5.*high/);
    assert.equal(create.mock.callCount(), 0);
    f.key("\r");
    await f.view();
    assert.deepEqual(create.mock.calls[0].arguments, [
      "codex/gpt-5.5",
      "/project",
      "read-only",
      {
        prompt: "first message",
        images: [],
        title: "Login fix",
        thinkingOptionId: "high",
      },
    ]);
    await f.submit("second message");
    assert.equal(create.mock.callCount(), 1);
    assert.deepEqual(host.sent, [
      ["4", "first message"],
      ["4", "second message"],
    ]);
    assert.equal(host.store.read("cwd:/project").text, "");
    await f.submit("/new");
    await f.submit("another");
    assert.equal(create.mock.calls[1].arguments[2], undefined);
    assert.equal(create.mock.calls[1].arguments[3]?.title, undefined);
    assert.equal(
      create.mock.calls[1].arguments[3]?.thinkingOptionId,
      undefined,
    );
  } finally {
    await f.app.stop();
  }
});

test("a pending provider switch follows its session and retries the same prompt with images", async (t) => {
  const host = new PaseoHost("ws://127.0.0.1:6767/ws");
  t.after(() => host.close());
  const send = t.mock.method(host, "send", async () => {});
  const change = t.mock.method(host.daemon, "switchAgentProvider", async () => {
    if (!change.mock.callCount()) throw Error("Denied");
    return { deliveryStatus: "queued" as const };
  });
  const session = new Session(host);
  const target = { provider: "claude", model: "sonnet" };
  const images = [{ data: "aQ==", mimeType: "image/png" as const }];
  const base = {
    cwd: "/work", title: "Test", provider: "codex", model: "test",
    status: "running" as const, updatedAt: new Date().toISOString(), pendingPermissions: [],
  };
  session.update([{ ...base, id: "one" }, { ...base, id: "two" }]);
  session.select("one", base.cwd);
  session.setPendingSwitch(target);
  await session.sendCommand("one", "/compact");
  session.select("two", base.cwd);
  await session.send("two", "other", [], "queue");
  assert.equal(send.mock.callCount(), 2);
  session.select("one", base.cwd);
  await assert.rejects(session.send("one", "review", images, "queue"), /Denied/);
  assert.deepEqual(session.pendingSwitch, target);
  await session.send("one", "review", images, "queue");
  assert.equal(session.pendingSwitch, undefined);
  assert.deepEqual(change.mock.calls[1].arguments, [
    "one", { ...target, text: "review", images, activeTurnBehavior: "queue" },
  ]);
  assert.equal(send.mock.callCount(), 2);
});

test("Paseo receives the first message and presets in one create request", async (t) => {
  const host = new PaseoHost("ws://127.0.0.1:6767/ws");
  t.after(() => host.close());
  const create = t.mock.method(host.sdk.agents, "create", async () => ({
    id: "new",
  }));
  const images = [{ data: "aQ==", mimeType: "image/png" as const }];
  const id = await host.create("codex/test", "/work", "read-only", {
    title: "Login fix",
    thinkingOptionId: "high",
    prompt: "review",
    images,
  });
  assert.equal(id, "new");
  assert.deepEqual(create.mock.calls[0].arguments, [
    {
      config: {
        provider: "codex/test",
        modeId: "read-only",
        thinkingOptionId: "high",
      },
      cwd: "/work",
      title: "Login fix",
      prompt: "review",
      images,
    },
  ]);
});

test("a delayed catalog update holds follow-ups after the initial prompt", async () => {
  class Late extends Fake {
    release?: () => void;
    override async connect(cb: Listener) {
      await super.connect((agents) => {
        if (agents.length > 3) this.release = () => cb(agents);
        else cb(agents);
      });
    }
  }
  const host = new Late(),
    f = await fixture(host, demoCwd, undefined, "1");
  try {
    await f.submit("/new codex/test /next");
    await f.submit("first");
    await f.submit("keep this draft");
    assert.deepEqual(host.sent, [["4", "first"]]);
    host.release!();
    assert.match(await f.view(), /keep this draft/);
    f.key("\r");
    await f.view();
    assert.deepEqual(host.sent, [["4", "first"], ["4", "keep this draft"]]);
  } finally {
    await f.app.stop();
  }
});

test("a known directory supplies a default model without opening its old draft", async () => {
  const host = new Fake();
  host.store.write("agent:1", "old draft", []);
  const f = await fixture(host, demoCwd);
  try {
    const screen = await f.view();
    assert.match(screen, /新会话/);
    assert.doesNotMatch(screen, /old draft|怎么在终端/);
    assert.deepEqual(host.sent, []);
    await f.submit("new prompt");
    assert.deepEqual(host.sent, [["4", "new prompt"]]);
    assert.equal(host.store.read("agent:1").text, "old draft");
  } finally {
    await f.app.stop();
  }
});

test("first prompt picks a model, later projects remember it, cancel preserves input", async () => {
  const f = await fixture();
  try {
    assert.match(await f.submit("first prompt"), /选择模型/);
    f.key("\x1b");
    assert.match(await f.view(), /first prompt/);
    assert.equal(f.host.sent.length, 0);
    f.key("\r");
    await f.view();
    f.key("\r");
    await f.view();
    assert.deepEqual(f.host.sent, [["4", "first prompt"]]);
    assert.ok(f.host.store.model);
  } finally {
    await f.app.stop();
  }
  const g = await fixture(new Fake(), "/other");
  try {
    assert.match(await g.view(), /新会话/);
    await g.submit("next prompt");
    assert.deepEqual(g.host.sent, [["4", "next prompt"]]);
  } finally {
    await g.app.stop();
  }
});
test("text drafts, history, pins and favorites survive restart and are server specific", async () => {
  const cwd = "~/BetterPaseo/paseo-code",
    f = await fixture(new Fake(), cwd, undefined, "1");
  try {
    await f.submit("/pin");
    await f.submit("/favorite");
    await f.submit("history entry");
    f.paste("unsent");
    await f.view();
  } finally {
    await f.app.stop();
  }
  const g = await fixture(new Fake(), cwd, undefined, "1");
  try {
    assert.match(await g.view(), /unsent/);
    assert.ok(g.host.store.read("agent:1").history.includes("history entry"));
    assert.deepEqual(g.host.store.ids("pinned"), ["1"]);
    assert.deepEqual(g.host.store.ids("favorites"), ["1"]);
    assert.equal(new SessionStore("other").read("agent:1").text, "");
  } finally {
    await g.app.stop();
  }
});
test("external archive never replaces the current draft with the launch directory draft", async () => {
  const host = new Fake();
  host.store.remember("codex/test");
  host.store.write("cwd:/start", "older draft", []);
  const id = await host.create("codex/test", "/working");
  const f = await fixture(host, "/start", undefined, id);
  try {
    f.paste("current draft");
    assert.match(await f.view(), /current draft/);
    await host.archive(id);
    f.key("\r");
    const screen = await f.view();
    assert.match(screen, /current draft/);
    assert.doesNotMatch(screen, /older draft/);
    assert.deepEqual(host.sent, []);
    f.key("\x13");
    await f.view();
    assert.deepEqual(host.sent, []);
    await host.restore(id);
    assert.match(await f.view(), /current draft/);
    f.key("\r");
    await f.view();
    assert.deepEqual(host.sent, [[id, "current draft"]]);
    assert.equal(host.store.read("cwd:/start").text, "older draft");
  } finally {
    await f.app.stop();
  }
});
test("archive, restore and fork operate on selected identities", async () => {
  const f = await fixture(new Fake(), demoCwd, undefined, "1");
  try {
    await f.submit("/archive");
    f.key("\x1b[B");
    f.key("\r");
    await f.view();
    assert.equal((await f.host.archived()).length, 1);
    await f.submit("/restore 1");
    assert.equal((await f.host.archived()).length, 0);
    await f.submit("/fork new direction");
    f.key("\x1b[B");
    f.key("\r");
    await f.view();
    assert.deepEqual(f.host.sent, [["4", "new direction"]]);
  } finally {
    await f.app.stop();
  }
});
test("saved hosts select direct and pairing routes without printing credentials", async () => {
  const uri =
    "relay://127.0.0.1:12345/demo?key=" +
    encodeURIComponent(Buffer.alloc(32, 7).toString("base64"));
  const pair = "https://app.paseo.sh/#connect=" + encodeURIComponent(uri);
  process.env.PCODE_LAB_SECRET = "example-host-password";
  await hostCommand([
    "add",
    "home",
    "localhost:6767",
    "--password-env",
    "PCODE_LAB_SECRET",
  ]);
  await hostCommand(["add", "away", pair, "--cwd", "/srv/app"]);
  await hostCommand(["use", "away"]);
  assert.throws(() => target(undefined, ""), /non-empty/);
  assert.throws(() => target(undefined, "   "), /non-empty/);
  assert.throws(() => target(""), /non-empty/);
  assert.equal(target().cwd, "/srv/app");
  assert.equal(local(target().connection), false);
  assert.equal(parseHostTarget(target().connection).kind, "socket");
  assert.equal(target("home").password, "example-host-password");
  assert.equal(target(undefined, "localhost:123").connection, "localhost:123");
  assert.doesNotMatch(
    await hostCommand(["list"]),
    /key|connect|example-host-password/i,
  );
  await assert.rejects(
    hostCommand(["add", "other", uri + "&password=hidden"]),
    /from-env/,
  );
  assert.doesNotMatch(
    readFileSync(join(process.env.PASEO_TUI_HOME!, "hosts.json"), "utf8"),
    /example-host-password|hidden/,
  );
  await hostCommand(["remove", "away"]);
  assert.equal(target().name, undefined);
  await assert.rejects(hostCommand(["use", "missing"]));
});
test("a verified prompt only returns output from the matching turn", () => {
  const entries = [
    {
      seqStart: 1,
      turnId: "a",
      item: { type: "user_message", messageId: "mine" },
    },
    {
      seqStart: 2,
      turnId: "a",
      item: { type: "assistant_message", text: "correct" },
    },
    {
      seqStart: 3,
      turnId: "b",
      item: { type: "assistant_message", text: "foreign" },
    },
  ];
  const page = { entries } as unknown as Parameters<typeof ownReply>[0];
  assert.equal(ownReply(page, "mine"), "correct");
  assert.throws(() => ownReply(page, "absent"));
});
test("review opens the host diff and only counts successful write tools", async () => {
  const f = await fixture(new Fake(), demoCwd, undefined, "1");
  try {
    assert.match(await f.submit("/review"), /README.md/);
    f.key("\x1b");
    assert.match(await f.submit("/git"), /README.md/);
    f.key("\x1b");
    assert.match(await f.submit("/cd"), /使用此目录/);
  } finally {
    await f.app.stop();
  }
  assert.deepEqual(
    changedPaths(
      ["completed", "failed"].map((status) => ({
        tool: { status, detail: { type: "edit", filePath: status } },
      })) as unknown as Line[],
    ),
    ["completed"],
  );
  assert.match(
    diffLines({
      path: "image.png",
      status: "binary",
      hunks: [],
      additions: 0,
      deletions: 0,
      isNew: true,
      isDeleted: false,
    }).join(""),
    /二进制|Binary/,
  );
});

test("local --cwd . and positional . agree, remote paths follow the selected host", async () => {
  const here = target(undefined, "127.0.0.1:6767");
  for (const args of [
    ["--cwd", ".", "-c"],
    [".", "-c"],
  ])
    assert.equal(workingDirectory(here, parseCli(args).pathArg), process.cwd());
  const away = target(undefined, "ws://lab.example.com/ws");
  assert.equal(workingDirectory(away), "~");
  assert.equal(
    workingDirectory({ ...away, cwd: "/srv/project" }, "."),
    "/srv/project",
  );
  assert.equal(
    workingDirectory({ ...away, cwd: "/srv/project" }, "../repo"),
    "/srv/repo",
  );
  assert.equal(
    workingDirectory({ ...away, cwd: "D:\\project" }, "sub"),
    "D:\\project\\sub",
  );
  assert.equal(workingDirectory(away, "/srv/app"), "/srv/app");
  assert.throws(() => parseCli(["--host", "home", "--url", "localhost:6767"]));
  assert.throws(() => parseCli(["--host", "home", "--demo"]));
});

test("switching via the TUI resolves an alias without changing the CLI default", async () => {
  await hostCommand(["add", "primary", "localhost:6767"]);
  await hostCommand(["add", "secondary", "example.com:6767"]);
  await hostCommand(["use", "primary"]);
  const seen: string[] = [];
  const f = await fixture(undefined, undefined, async (route, current) => {
    if (current()) seen.push(route.name!);
  });
  try {
    assert.match(await f.submit("/host"), /secondary/);
    f.key("\x1b");
    await f.view();
    await f.submit("/host secondary");
    assert.deepEqual(seen, ["secondary"]);
    assert.equal(target().name, "primary");
  } finally {
    await f.app.stop();
  }
});

test("the host picker routes by server ID and keeps the origin separate from the remote directory", async () => {
  const origin = { connection: "localhost:6767", name: "office", cwd: "C:\\work" };
  const registered = {
    registrationId: "one",
    serverId: "srv_remote",
    label: "Build",
    source: { id: "test", key: "test" },
    metadata: {},
    enabled: true,
    status: "online" as const,
    targetDescription: "Relay",
    lastOnlineAt: null,
    nextRetryAt: null,
    error: null,
  };
  const host = new Fake();
  const directory: Host["connectedHosts"] = async () => ({
    origin,
    routed: true,
    hosts: [registered, { ...registered, serverId: "srv_offline", status: "offline" }],
  });
  const seen: (string | undefined)[] = [];
  const f = await fixture(Object.assign(host, { connectedHosts: directory }), demoCwd, async (route) => {
    assert.equal(route.connection, origin.connection);
    assert.equal(route.name, origin.name);
    seen.push(route.serverId);
    if (route.serverId) assert.equal(workingDirectory(route, "project"), "~/project");
  });
  try {
    await f.submit("/host");
    const screen = await f.view(/@srv_remote/);
    assert.match(screen, /@srv_offline/);
    assert.match(screen, /@origin/);
    f.key("\x1b");
    await f.view();
    await f.submit("/host @srv_offline");
    assert.equal(seen.length, 0);
    f.key("\x03");
    await f.view();
    await f.submit("/host @srv_remote");
    await f.submit("/host @origin");
    assert.deepEqual(seen, ["srv_remote", undefined]);
  } finally {
    await f.app.stop();
  }
});

test("routed sessions resume through the same origin without exposing the connection", () => {
  const launch = { cwd: "~", hostName: "office", serverId: "srv_remote" };
  const command = resumeCommand("abc", launch);
  assert.equal(command, "pcode --host office --server srv_remote -r abc");
  const values = parseCli(command.split(" ").slice(1));
  assert.equal(values.server, launch.serverId);
  assert.equal(values.host, launch.hostName);
  assert.equal(values.session, "abc");
  assert.equal(resumeCommand("abc", { cwd: "~", serverId: "srv_remote", explicitUrl: true }),
    'pcode --url "<URL>" --server srv_remote -r abc');
  assert.throws(() => parseCli(["--demo", "--server", "srv_remote"]));
  assert.throws(() => parseCli(["--server", "bad;command"]));
});

test("history opt-out skips both reading and writing text while preserving preferences", () => {
  const store = new SessionStore("lab");
  store.write("alpha", "first", ["!secret", "hello"]);
  process.env.PASEO_TUI_NO_HISTORY = "1";
  store.write("alpha", "next", ["entry"]);
  assert.deepEqual(store.read("alpha"), { text: "", history: [] });
  store.remember("provider/model");
  delete process.env.PASEO_TUI_NO_HISTORY;
  assert.equal(store.model, "provider/model");
  assert.deepEqual(store.read("alpha"), { text: "first", history: ["hello"] });
});
test("credentials referenced by environment name are read at connection time", async () => {
  process.env.PCODE_TEST_ROUTE = "ws://example.com/ws?password=sensitive";
  await hostCommand(["add", "env", "--from-env", "PCODE_TEST_ROUTE"]);
  assert.doesNotMatch(
    readFileSync(join(process.env.PASEO_TUI_HOME!, "hosts.json"), "utf8"),
    /sensitive/,
  );
  assert.equal(target("env").connection, process.env.PCODE_TEST_ROUTE);
  delete process.env.PCODE_TEST_ROUTE;
  assert.throws(() => target("env"), /Missing environment variable/);
});
