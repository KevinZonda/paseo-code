import { test } from "node:test";
import assert from "node:assert/strict";
import { frame } from "./render.ts";
import { setImmediate as flush } from "node:timers/promises";
import { TuiDomScreen, visibleWidth } from "@moonshot-ai/pi-tui";
import { Composer } from "../src/ui/kimi.ts";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { DemoHost } from "../src/paseo/demo.ts";
import {
  lastCode,
  lastReply,
  type Photo,
  type Line,
  type Behavior,
} from "../src/core/model.ts";
import { safe } from "../src/ui/view.ts";

import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach } from "node:test";
import { readSettings } from "../src/ui/preferences.ts";
import { currentTheme, getBuiltInPalette } from "../src/ui/kimi.ts";
import { toolCard } from "../src/ui/transcript.ts";
const home = mkdtempSync(join(tmpdir(), "paseo-ui-"));
beforeEach(() => {
  process.env.PASEO_TUI_HOME = mkdtempSync(join(home, "run-"));
});
after(() => rmSync(home, { recursive: true, force: true }));

class Fake extends DemoHost {
  sent: { id: string; text: string; images: Photo[]; mode: Behavior }[] = [];
  fail = false;
  override async send(
    id: string,
    text: string,
    images: Photo[],
    mode: Behavior,
  ) {
    if (this.fail) throw Error("断开连接");
    this.sent.push({ id, text, images, mode });
    await super.send(id, text, images, mode);
  }
}
async function fixture(
  launch?: import("../src/core/selection.ts").Launch,
  exit = () => {},
) {
  const term = new VirtualTerminal(106, 32, { matchVisibleWidth: true }),
    host = new Fake();
  const copied: string[] = [];
  const app = new App(
    term,
    host,
    exit,
    {
      copy: async (text) => {
        copied.push(text);
        return "已复制";
      },
      image: async () => ({
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        mimeType: "image/png",
      }),
    },
    launch,
  );
  await app.start();
  const key = (k: string) => term.sendInput(k);
  const paste = (s: string) => key("\x1b[200~" + s + "\x1b[201~");
  const view = (expected?: RegExp) => frame(app.ui, term, expected);
  return { app, term, host, copied, key, paste, view };
}
test("responsive layout, help and terminal restoration", async () => {
  const { app, term, key, view } = await fixture();
  try {
    assert.ok(app.ui instanceof TuiDomScreen);
    assert.ok(app.ui.getFocusedComponent() instanceof Composer);
    const screen = await view();
    if (process.env.PREVIEW) console.log(screen);
    assert.match(screen, /终端输入与剪贴板/);
    assert.match(screen, /欢迎使用 Paseo/);
    assert.match(screen, /Ctrl\+P 1 待审批/);
    assert.doesNotMatch(screen, /允许一次/);
    assert.doesNotMatch(screen, /离线草稿/);
    key("\x02");
    assert.match(await view(), /离线草稿/);
    assert.match(screen, /怎么在终端/);
    assert.ok(term.isAlternateScreen());
    term.resize(58, 18);
    const narrow = await view();
    if (process.env.PREVIEW) console.log(narrow);
    assert.doesNotMatch(narrow, /离线草稿/);
    assert.match(narrow, /终端输入/);
    key("\x1bOP");
    assert.match(await view(), /快捷键/);
    key("\x1b");
    assert.match(await view(), /这是离线演示/);
  } finally {
    await app.stop();
  }
  await term.flush();
  assert.equal(term.isAlternateScreen(), false);
});
test("the connected session is subdued while pending approvals and disconnects stay highlighted", async () => {
  const term = new VirtualTerminal(110, 32, { matchVisibleWidth: true });
  let status = "connected";
  let changed: () => void;
  const host = Object.assign(new DemoHost(), {
    state: () => status,
    onStatus(listener: () => void) {
      changed = listener;
      return () => {};
    },
  });
  const app = new App(term, host, () => {});
  const footer = async () => (await frame(app.ui, term)).split("\n").at(-1)!;
  try {
    await app.start();
    term.sendInput("\x1b[200~/language en\x1b[201~");
    term.sendInput("\r");
    const line = await footer();
    assert.match(line, /^\s*终端输入与剪贴板 · Ctrl\+P 1 pending/);
    assert.equal(term.getCell(line.indexOf("终端"), 31).bold, false);
    const pending = visibleWidth(line.slice(0, line.indexOf("Ctrl+P")));
    assert.equal(term.getCell(pending, 31).bold, true);
    status = "disconnected";
    changed!();
    const warning = await footer();
    assert.match(warning, /disconnected/);
    assert.equal(term.getCell(warning.indexOf("disconnected"), 31).bold, true);
    status = "connected";
    changed!();
    term.resize(56, 24);
    const restored = await footer();
    assert.match(restored, /^\s*终端输入与剪贴板.*context/);
    assert.equal(term.getCell(restored.indexOf("终端"), 23).bold, false);
  } finally {
    await app.stop();
  }
});
test("one blank row separates the composer from messages and the jump button", async () => {
  const { app, term, key, view } = await fixture();
  try {
    term.resize(100, 17);
    const checkGap = (screen: string, above: RegExp) => {
      const lines = screen.split("\n");
      const input = lines.findIndex((line) => line.includes("│ >"));
      assert.match(lines[input - 1], /╭─+╮/);
      assert.equal(lines[input - 2].trim(), "");
      assert.match(lines[input - 3], above);
    };
    checkGap(await view(), /这是离线演示/);
    app.ui.scrollToTop();
    checkGap(await view(/回到底部/), /回到底部/);
    key("\x02");
    checkGap(await view(/离线草稿/), /回到底部/);
    app.ui.scrollToBottom();
    checkGap(await view(), /处理第二个会话的审批/);
  } finally {
    await app.stop();
  }
});
test("Ctrl+B opens and closes the sidebar without clearing the screen", async () => {
  const { app, key, paste, view } = await fixture();
  try {
    paste("未发送的草稿");
    await view(/未发送的草稿/);
    const redraws = app.ui.fullRedraws;
    key("\x02");
    const open = await view();
    assert.match(open, /离线草稿/);
    assert.match(open, /未发送的草稿/);
    assert.equal(app.ui.fullRedraws, redraws);
    key("\x02");
    const closed = await view();
    assert.doesNotMatch(closed, /离线草稿/);
    assert.match(closed, /未发送的草稿/);
    assert.equal(app.ui.fullRedraws, redraws);
  } finally {
    await app.stop();
  }
});
test("dragging the sidebar divider saves its width on release and preserves session clicks", async () => {
  const { app, key, term, view } = await fixture();
  const width = async () => {
    const firstRow = (await view()).split("\n")[0];
    assert.match(firstRow, /│/);
    return visibleWidth(firstRow.split("│")[0]) + 1;
  };
  try {
    key("\x02");
    assert.equal(await width(), 29);
    // SGR mouse coordinates are one-based. Start on the second session's row.
    key("\x1b[<0;29;3M");
    key("\x1b[<32;43;3M");
    assert.equal(await width(), 43);
    assert.equal(readSettings().sidebarWidth, 29);
    key("\x1b[<0;43;3m");
    assert.match(await view(), /怎么在终端/);
    assert.equal(app.ui.hasActiveSelection(), false);
    assert.equal(readSettings().sidebarWidth, 43);
    term.resize(88, 32);
    assert.equal(await width(), 30);
    term.resize(80, 32);
    assert.doesNotMatch(await view(), /离线草稿/);
    term.resize(106, 32);
    assert.equal(await width(), 43);
    key("\x1b[<0;43;3M");
    key("\x1b[<32;1;3M");
    key("\x1b[<0;1;3m");
    assert.equal(await width(), 16);
    key("\x1b[<0;16;3M");
    key("\x1b[<32;106;3M");
    key("\x1b[<0;106;3m");
    assert.equal(await width(), 48);
    key("\x1b[<0;8;3M");
    key("\x1b[<0;8;3m");
    assert.match(await view(), /审批请求/);
  } finally {
    await app.stop();
  }
  const reopened = await fixture();
  try {
    const screen = await reopened.view();
    assert.equal(visibleWidth(screen.split("│")[0]) + 1, 48);
  } finally {
    await reopened.app.stop();
  }
});
test("Kitty Ctrl+B toggles once per press and stays open across updates", async () => {
  const { app, key, view, host } = await fixture();
  try {
    await view();
    key("\x1b[98;5:1u");
    assert.match(await view(), /离线草稿/);
    key("\x1b[98;5:3u");
    assert.match(await view(), /离线草稿/);
    await host.send("1", "刷新会话", [], "queue");
    assert.match(await view(/刷新会话/), /离线草稿/);
    assert.equal(readSettings().sidebar, true);

    key("\x1b[98;5:1u");
    assert.doesNotMatch(await view(), /离线草稿/);
    key("\x1b[98;5:2u");
    assert.doesNotMatch(await view(), /离线草稿/);
    key("\x1b[98;5:3u");
    assert.doesNotMatch(await view(), /离线草稿/);
    assert.equal(readSettings().sidebar, false);
  } finally {
    await app.stop();
  }
});
test("large CJK paste stays in its own draft, expands once and sends to the right agent", async () => {
  const { app, key, paste, host } = await fixture();
  try {
    const data = "示例😃\n".repeat(25000) + "结束";
    paste(data);
    key("\t");
    key("\x1b");
    paste("另一个会话");
    key("\r");
    await flush();
    key("\x1b[Z");
    key("\r");
    assert.equal(host.sent.length, 2);
    assert.equal(host.sent[0].id, "2");
    assert.equal(host.sent[1].id, "1");
    assert.ok(host.sent[1].text === data);
    assert.equal(host.sent[1].mode, "queue");
  } finally {
    await app.stop();
  }
});
test("failed send restores original text and photo and permits steer retry", async () => {
  const { app, key, paste, host, view } = await fixture();
  try {
    key("\x16");
    await flush();
    paste("/steer 请补充测试");
    host.fail = true;
    key("\r");
    const screen = await view();
    assert.match(screen, /断开连接/);
    assert.match(screen, /请补充测试/);
    host.fail = false;
    key("\r");
    await flush();
    assert.deepEqual(host.sent, [
      {
        id: "1",
        text: "请补充测试",
        mode: "steer",
        images: [
          {
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            mimeType: "image/png",
          },
        ],
      },
    ]);
  } finally {
    await app.stop();
  }
});
test("copy original code, approval confirmation and session creation", async () => {
  const { app, key, paste, host, copied, view } = await fixture();
  try {
    paste("/code");
    key("\r");
    await flush();
    assert.equal(copied[0], "npm start -- --demo");
    key("\x10");
    assert.match(await view(), /Esc 收起并保留请求/);
    paste("y");
    assert.match(await view(), /审批请求/);
    key("n");
    assert.match(await view(), /已拒绝/);
    paste("/new codex/test /tmp/space dir");
    key("\r");
    assert.match(await view(), /新会话/);
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
});
test("copy preserves raw text while screen suppresses injected control sequences", () => {
  const raw =
    "中文\n\n" +
    String.fromCharCode(96).repeat(3) +
    "ts\n  x\n" +
    String.fromCharCode(96).repeat(3);
  assert.equal(lastCode(raw), "  x");
  assert.equal(
    lastReply([
      { role: "user", text: "q" },
      { role: "assistant", text: raw },
    ]),
    raw,
  );
  assert.equal(safe("ok\x1b]52;c;YWJj\x07\x1b[31m"), "ok");
});

test("Kimi transcript groups and expands real read output and reasoning", async () => {
  const { app, key, view } = await fixture();
  try {
    assert.match(await view(), /读取 1 个文件/);
    key("\x0f");
    const expanded = await view();
    assert.match(expanded, /README.md/);
    assert.match(expanded, /检查会话切换和草稿/);
    key("\x0f");
    assert.doesNotMatch(await view(), /README.md/);
  } finally {
    await app.stop();
  }
});
test("settings picker and theme changes persist, with drafts intact", async () => {
  const { app, key, paste, view, host } = await fixture();
  try {
    paste("未发送的草稿");
    key("\x1bOQ");
    assert.match(await view(), /界面设置/);
    key("\r");
    assert.match(await view(), /选择主题/);
    key("\x1b[B");
    key("\x1b[B");
    key("\r");
    assert.match(await view(), /未发送的草稿/);
    assert.equal(readSettings().theme, "light");
    assert.deepEqual(currentTheme.palette, getBuiltInPalette("light"));
    key("\x1bOQ");
    key("\x1b[B");
    key("\r");
    assert.match(await view(), /工具调用密度/);
    key("\x1b[B");
    key("\r");
    await view();
    assert.equal(readSettings().toolCallDensity, "balanced");
    key("\x02");
    assert.match(await view(), /离线草稿/);
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
  const again = await fixture();
  try {
    assert.match(await again.view(), /离线草稿/);
    assert.deepEqual(currentTheme.palette, getBuiltInPalette("light"));
  } finally {
    await again.app.stop();
  }
});
test("theme command loads a Kimi JSON palette and rejects unknown names", async () => {
  const dir = join(process.env.PASEO_TUI_HOME!, "themes");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "lake.json"),
    JSON.stringify({
      name: "lake",
      base: "dark",
      colors: { primary: "#12abcd" },
    }),
  );
  const { app, term, paste, key, view, host } = await fixture();
  try {
    paste("/theme lake");
    key("\r");
    await frame(app.ui, term, () => readSettings().theme === "lake");
    assert.equal(currentTheme.palette.primary.toLowerCase(), "#12abcd");
    paste("/theme ../missing");
    key("\r");
    assert.match(await view(/无法加载主题/), /无法加载主题/);
    assert.equal(readSettings().theme, "lake");
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
});
test("approval panel ignores pasted choices and Esc never replies", async () => {
  const { app, paste, key, view, host } = await fixture();
  try {
    key("\x10");
    assert.match(await view(), /允许一次/);
    key("\x1b");
    await host.archive("3");
    assert.match(await view(), /Ctrl\+G 审批/);
    key("\x1b[Z");
    key("\t");
    assert.match(await view(), /Ctrl\+G 审批/);
    paste("草稿");
    key("\x1b[Z");
    key("\t");
    assert.match(await view(), /草稿/);
    key("\x07");
    paste("1");
    paste("y");
    paste("\r");
    assert.match(await view(), /允许一次/);
    key("\x1b");
    assert.match(await view(), /草稿/);
    key("\x07");
    assert.match(await view(), /允许一次/);
    key("\x1b[B");
    key("\r");
    assert.match(await view(), /已拒绝/);
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
});
test("a new approval preserves a draft and an idle session opens its next request", async () => {
  const term = new VirtualTerminal(100, 32, { matchVisibleWidth: true });
  const host = new DemoHost();
  const connect = host.connect.bind(host);
  let publish = (id: string) => {};
  host.connect = (list) =>
    connect((agents) => {
      publish = (id) => {
        list(
          agents.map((agent) =>
            agent.id === "1"
              ? {
                  ...agent,
                  pendingPermissions: [
                    { id, provider: "codex", kind: "tool", name: "Read" },
                  ],
                }
              : agent,
          ),
        );
      };
      list(agents);
    });
  const app = new App(term, host, () => {});
  try {
    await app.start();
    term.sendInput("draft");
    publish("first");
    assert.match(await frame(app.ui, term), /Ctrl\+G 审批/);
    term.sendInput("y");
    assert.match(await frame(app.ui, term), /drafty/);
    term.sendInput("\x07");
    assert.match(await frame(app.ui, term), /允许一次/);
    term.sendInput("\x1b");
    assert.match(await frame(app.ui, term), /drafty/);
    term.sendInput("\x03");
    publish("first");
    assert.match(await frame(app.ui, term), /Ctrl\+G 审批/);
    publish("next");
    assert.match(await frame(app.ui, term), /允许一次/);
    term.sendInput("\t");
    assert.match(await frame(app.ui, term), /工作区与会话切换/);
  } finally {
    await app.stop();
  }
});
test("local slash suggestions and escaped !! prompts reach Paseo verbatim", async () => {
  const { app, key, paste, host, view } = await fixture();
  try {
    key("/");
    assert.match(await view(/settings/), /settings/);
    key("\x1b");
    key("\x7f");
    paste("!!echo 保留原文");
    key("\r");
    await flush();
    assert.equal(host.sent[0]?.text, "!echo 保留原文");
    key("\x1b");
    key("\x1b");
    await flush();
    key("\r");
    await flush();
    const editor = app.ui.getFocusedComponent() as Composer;
    assert.equal(editor.getExpandedText(), "!!echo 保留原文");
    key("\r");
    await flush();
    assert.equal(host.sent[1]?.text, "!echo 保留原文");
  } finally {
    await app.stop();
  }
});
test("Paseo tool statuses, text sanitizing and diffs survive conversion", () => {
  const base = {
    callId: "call-1",
    type: "tool_call" as const,
    name: "shell",
    detail: { type: "shell" as const, command: "pwd", output: "ok\x1b[2J" },
  };
  const failed = toolCard(
    { ...base, status: "failed", error: "denied" },
    "turn",
  );
  assert.equal(failed.name, "Bash");
  assert.equal(failed.turnId, "turn");
  assert.equal(failed.result?.is_error, true);
  assert.equal(failed.result?.output, "ok\ndenied");
  assert.equal(
    toolCard({ ...base, status: "running", error: null }).result,
    undefined,
  );
  const edit = toolCard({
    ...base,
    status: "completed",
    error: null,
    detail: {
      type: "edit",
      filePath: "file.ts",
      oldString: "a",
      newString: "b",
    },
  });
  assert.deepEqual(edit.args, {
    file_path: "file.ts",
    old_string: "a",
    new_string: "b",
  });
});

test("Kimi session picker switches between independent composer drafts", async () => {
  const { app, key, view, paste, host } = await fixture();
  try {
    paste("当前草稿");
    key("\x1bOR");
    assert.match(await view(), /离线草稿/);
    key("\x1b[B");
    key("\r");
    await view();
    assert.doesNotMatch(await view(), /当前草稿/);
    key("\x1b[Z");
    assert.match(await view(), /当前草稿/);
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
});
test("Composer represents a clipboard image inline and sends only attached images", async () => {
  const { app, key, view, paste, host } = await fixture();
  try {
    key("\x16");
    const screen = await view(/image #1.*1×1/);
    assert.doesNotMatch(screen, /已附加图片|Image attached|\/clear-images/);
    key("\t");
    key("\x1b");
    paste("无图");
    key("\r");
    await view();
    key("\x1b[Z");
    paste("检查图片");
    key("\r");
    await view();
    assert.deepEqual(
      host.sent.map((s) => [s.id, s.text, s.images.length]),
      [
        ["2", "无图", 0],
        ["1", "检查图片", 1],
      ],
    );
  } finally {
    await app.stop();
  }
});

test("removing an image from the Composer never sends the deleted bytes", async () => {
  const { app, key, view, paste, host } = await fixture();
  try {
    key("\x16");
    await view();
    key("\x7f");
    key("\x7f");
    paste("文字");
    key("\r");
    await view();
    assert.deepEqual(
      host.sent.map((s) => [s.text, s.images.length]),
      [["文字", 0]],
    );
  } finally {
    await app.stop();
  }
});
test("the queue and notifications follow the selected Paseo session", async () => {
  const terminal = new VirtualTerminal(100, 32, { matchVisibleWidth: true });
  const host = new DemoHost();
  let released = false;
  const app = new App(
    terminal,
    Object.assign(host, {
      watchQueue: (id: string, items: (texts: string[]) => void) => {
        items(id === "1" ? ["测试排队消息"] : []);
        return () => {
          released = true;
        };
      },
    }),
    () => {},
  );
  const view = (expected?: RegExp) => frame(app.ui, terminal, expected);
  try {
    await app.start();
    assert.match(await view(), /测试排队消息/);
    terminal.sendInput("\t");
    const second = await view();
    assert.ok(released);
    assert.doesNotMatch(second, /测试排队消息/);
    assert.match(second, /允许一次/);
    terminal.sendInput("\x1b");
    assert.match(await view(), /Ctrl\+G 审批/);
    terminal.sendInput("\x0e");
    await view();
    assert.notEqual(app.ui.getFocusedComponent() instanceof Composer, true);
    terminal.sendInput("\x1b");
    await view();
    assert.ok(app.ui.getFocusedComponent() instanceof Composer);
  } finally {
    await app.stop();
  }
});

test("active Paseo turn mounts Kimi activity and shows real context usage", async () => {
  class BusyHost extends DemoHost {
    override async connect(list: Parameters<DemoHost["connect"]>[0]) {
      await super.connect((agents) =>
        list(
          agents.map((a) => ({
            ...a,
            status: "running",
            activeTurn: { turnId: "active", startedAt: null },
            lastUsage: {
              contextWindowUsedTokens: 125,
              contextWindowMaxTokens: 500,
            },
          })),
        ),
      );
    }
    override watch(id: string, receive: (rows: Line[]) => void) {
      return super.watch(id, (rows) => {
        const read = rows.find((row) => row.tool);
        assert.ok(read?.tool);
        receive([
          ...rows,
          {
            ...read,
            turnId: "active",
            tool: { ...read.tool, status: "running", error: null },
          },
        ]);
      });
    }
  }
  const term = new VirtualTerminal(100, 32, { matchVisibleWidth: true });
  const app = new App(term, new BusyHost(), () => {});
  try {
    await app.start();
    await frame(app.ui, term);
    const screen = (await term.flushAndGetViewport()).join("\n");
    assert.match(screen, /正在执行 Read/);
    assert.match(screen, /25%/);
    term.sendInput("\x06");
    await term.flush();
    term.sendInput("\x1b");
    await frame(app.ui, term);
    assert.match(
      (await term.flushAndGetViewport()).join("\n"),
      /正在执行 Read/,
      "Esc closes search before stopping a turn",
    );
    term.sendInput("\x1b");
    await frame(app.ui, term);
    const stopped = (await term.flushAndGetViewport()).join("\n");
    assert.doesNotMatch(stopped, /正在执行 Read/);
    assert.match(stopped, /已请求停止/);
    term.sendInput("\x1b");
    await flush();
    assert.ok(app.ui.getFocusedComponent() instanceof Composer);
  } finally {
    await app.stop();
  }
});

test("double Esc and /undo rewind on Enter and restore the selected prompt", async () => {
  const { app, key, paste, host, view } = await fixture();
  const editor = app.ui.getFocusedComponent() as Composer;
  try {
    await host.send("1", "earlier\nquestion", [], "queue");
    await host.send("1", "latest question", [], "queue");
    paste("unsent draft");
    key("\x1b");
    key("\x1b");
    assert.match(await view(), /选择要撤销的消息/);
    key("\x1b");
    assert.equal(editor.getExpandedText(), "unsent draft");

    key("\x1b\x1b");
    await flush();
    key("\r");
    assert.match(await view(), /对话已撤销/);
    assert.equal(app.ui.getFocusedComponent(), editor);
    assert.equal(editor.getExpandedText(), "latest question");
    assert.equal(host.sent.length, 2);
    editor.setText("");
    key("\x1b[A");
    assert.equal(editor.getExpandedText(), "unsent draft");

    editor.setText("/undo");
    key("\r");
    assert.match(await view(), /选择要撤销的消息/);
    key("\r");
    await flush();
    assert.equal(editor.getExpandedText(), "earlier\nquestion");
    assert.equal(host.sent.length, 2);
  } finally {
    await app.stop();
  }
});

test("rewinding to an earlier literal command keeps it editable as a message", async () => {
  const { app, host, key, view } = await fixture();
  const editor = app.ui.getFocusedComponent() as Composer;
  try {
    await host.send("1", "/new", [], "queue");
    await host.send("1", "!echo hello", [], "queue");
    key("/");
    await view(/settings/);
    key("\x1b"); // dismiss completion
    key("\x1b");
    await flush();
    assert.equal(app.ui.getFocusedComponent(), editor);
    key("\x1b");
    assert.match(await view(), /选择要撤销的消息/);
    key("\x1b[A");
    key("\r");
    assert.doesNotMatch(await view(), /!echo hello/);
    assert.equal(editor.getExpandedText(), "//new");
    key("\r");
    await flush();
    assert.equal(host.sent[2]?.text, "/new");
  } finally {
    await app.stop();
  }
});

test("only consecutive idle Esc presses within 600ms open undo", async (t) => {
  const { app, key, view } = await fixture();
  const editor = app.ui.getFocusedComponent();
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  try {
    key("\x1b");
    now += 601;
    key("\x1b");
    await flush();
    assert.equal(app.ui.getFocusedComponent(), editor);
    key("x");
    key("\x1b");
    await flush();
    assert.equal(app.ui.getFocusedComponent(), editor);
    key("\x1bOP");
    key("\x1b"); // close help
    key("\x1b[27;1:1u");
    key("\x1b[27;1:2u");
    key("\x1b[27;1:3u");
    await flush();
    assert.equal(app.ui.getFocusedComponent(), editor);
    now += 599;
    key("\x1b[27;1:1u");
    assert.match(await view(), /选择要撤销的消息/);
  } finally {
    await app.stop();
  }
});

test("a failed or dismissed rewind leaves the draft intact", async () => {
  const { app, key, paste, host, view } = await fixture();
  const editor = app.ui.getFocusedComponent() as Composer;
  try {
    paste("draft");
    host.rewind = async () => {
      throw Error("rewind failed");
    };
    key("\x1b");
    key("\x1b");
    await flush();
    key("\r");
    assert.match(await view(), /rewind failed/);
    assert.equal(editor.getExpandedText(), "draft");
    const pending = Promise.withResolvers<void>();
    host.rewind = () => pending.promise;
    key("\x1b");
    key("\x1b");
    await flush();
    key("\r");
    key("\x1b");
    paste(" text");
    pending.resolve();
    await flush();
    assert.equal(editor.getExpandedText(), "draft text");
  } finally {
    await app.stop();
  }
});

test("Ctrl+S steers the draft, and ! opens a separate shell confirmation", async () => {
  const { app, key, paste, host, view } = await fixture();
  try {
    paste("check first");
    key("\x13");
    await view();
    assert.deepEqual(host.sent, [
      { id: "1", text: "check first", images: [], mode: "steer" },
    ]);
    paste("!echo demo");
    key("\r");
    assert.match(await view(), /echo demo/);
    key("y");
    assert.match(await view(), /不会执行任何命令/);
    key("\x1b");
    assert.equal(host.sent.length, 1);
  } finally {
    await app.stop();
  }
});

test("provider tabs preview a switch until the next message is sent", async () => {
  const { app, key, paste, host, view } = await fixture();
  try {
    paste("/model");
    key("\r");
    await view(/← → 切换服务提供方/);
    key("\x1b[C");
    await view(/Sonnet/);
    key("\x1b[D");
    await view(/GPT-5.4/);
    key("\x1b[C");
    key("\r");
    await view(/下条消息切换到 claude \/ sonnet/);
    assert.equal(host.sent.length, 0);
    paste("hello");
    key("\r");
    await view(/claude \/ sonnet/);
    assert.equal(host.sent.length, 1);
    assert.equal(host.sent[0].text, "hello");
    assert.equal(host.sent[0].id, "1");
  } finally {
    await app.stop();
  }
});

test("/new opens a local draft and /model starts on All with provider tabs", async (t) => {
  const { app, key, paste, host, view } = await fixture();
  const create = t.mock.method(host, "create");
  try {
    paste("/new");
    key("\r");
    assert.match(await view(), /输入消息即可新建会话/);
    paste("/model");
    key("\r");
    const all = await view(/选择模型/);
    assert.match(all, /全部.*codex.*claude/);
    assert.match(all, /GPT-5.5/);
    assert.match(all, /Sonnet/);
    key("\x1b[C");
    assert.doesNotMatch(await view(), /Sonnet/);
    key("\x1b[D");
    assert.match(await view(), /Sonnet/);
    key("\x1b[D");
    assert.doesNotMatch(await view(), /GPT-5.5/);
    key("\r");
    assert.match(await view(), /claude \/ sonnet/);
    assert.equal(host.sent.length, 0);
    assert.equal(create.mock.callCount(), 0);
  } finally {
    await app.stop();
  }
});

test("a failed first creation retains the prompt, picture and title for retry", async (t) => {
  const { app, key, paste, host, view } = await fixture({
    cwd: "/project",
    model: "codex/gpt-5.5",
  });
  const create = t.mock.method(host, "create");
  create.mock.mockImplementationOnce(async () => {
    throw Error("offline");
  });
  try {
    paste("/title My project");
    key("\r");
    await view();
    key("\x16");
    await flush();
    paste("describe");
    key("\r");
    const failed = await view(/offline/);
    assert.match(failed, /describe/);
    assert.equal(host.sent.length, 0);
    key("\r");
    await view(/My project/);
    assert.equal(create.mock.callCount(), 2);
    assert.deepEqual(
      create.mock.calls[0].arguments,
      create.mock.calls[1].arguments,
    );
    assert.equal(host.sent.length, 1);
    assert.equal(host.sent[0].images.length, 1);
    assert.equal(host.sent[0].text, "describe");
  } finally {
    await app.stop();
  }
});

test("startup session picker and CLI model selection work in the terminal", async () => {
  const picker = await fixture({ cwd: "/unknown", session: "" });
  try {
    assert.doesNotMatch(await picker.view(), /离线草稿/);
    picker.key("\x01");
    assert.match(await picker.view(), /离线草稿/);
    picker.key("\x1b");
    assert.match(await picker.view(), /\/unknown/);
    picker.paste("/new codex/gpt-5.5");
    picker.key("\r");
    assert.match(await picker.view(), /新会话/);
  } finally {
    await picker.app.stop();
  }
  const fresh = await fixture({ cwd: "/project", model: "codex/gpt-5.5" });
  try {
    assert.match(await fresh.view(), /新会话/);
    fresh.paste("hello");
    fresh.key("\r");
    await fresh.view();
    assert.equal(fresh.host.sent[0]?.id, "4");
  } finally {
    await fresh.app.stop();
  }
});
test("interactive -c resumes the latest session in the directory", async () => {
  const { app, view, host, paste, key } = await fixture({
    cwd: "~/BetterPaseo/paseo-code",
    continue: true,
  });
  try {
    assert.match(await view(), /怎么在终端/);
    paste("continue");
    key("\r");
    await view();
    assert.equal(host.sent[0]?.id, "1");
  } finally {
    await app.stop();
  }
});
test("explicit session ID overrides the directory at startup", async () => {
  const { app, view } = await fixture({
    cwd: "~/BetterPaseo/paseo-code",
    session: "3",
  });
  try {
    assert.match(await view(), /离线草稿/);
  } finally {
    await app.stop();
  }
});

test("Ctrl+C clears only the current draft and its attachments", async () => {
  const { app, key, paste, view, host } = await fixture();
  try {
    key("\x1b[Z");
    paste("other session");
    key("\t");
    key("\x16");
    await view(/image #1.*1×1/);
    paste("draft to clear");
    key("\x03");
    assert.doesNotMatch(await view(/已清空输入/), /draft to clear/);
    paste("new draft");
    key("\r");
    await view();
    assert.equal(host.sent[0]?.text, "new draft");
    assert.deepEqual(host.sent[0]?.images, []);
    key("\x1b[Z");
    assert.match(await view(), /other session/);
  } finally {
    await app.stop();
  }
});

test("Ctrl+C copies a selection first, then interrupts without clearing the draft", async () => {
  let exits = 0;
  const { app, host, key, paste, view } = await fixture(undefined, () => exits++);
  try {
    await host.connect((agents) => {
      agents[0].status = "running";
    });
    paste("next turn");
    app.ui.hasActiveSelection = () => true;
    let copied = false;
    app.ui.copyActiveSelectionToClipboard = async () => {
      copied = true;
      return true;
    };
    key("\x03");
    assert.ok(copied);
    assert.match(await view(), /next turn/);
    app.ui.hasActiveSelection = () => false;
    key("\x03");
    assert.match(await view(/已请求停止/), /next turn/);
    assert.equal(exits, 0);
  } finally {
    await app.stop();
  }
});

test("Ctrl+C and Ctrl+D require two matching presses, Ctrl+Q exits directly", async () => {
  for (const shortcut of ["\x03", "\x04", "\x11"]) {
    let exits = 0;
    const { app, key, view } = await fixture(undefined, () => exits++);
    try {
      key(shortcut);
      if (shortcut !== "\x11") {
        await view(/再按一次 Ctrl\+[CD] 退出/);
        key(shortcut === "\x03" ? "\x04" : "\x03");
        key(shortcut);
        key("\x1b[99;5:2u");
        key("\x1b[99;5:3u");
        assert.equal(exits, 0);
        key(shortcut);
      }
      assert.equal(exits, 1);
    } finally {
      await app.stop();
    }
  }
});

test("the terminal tab follows the selected session and its title changes", async () => {
  const term = new VirtualTerminal(100, 32, { matchVisibleWidth: true });
  const titles: string[] = [];
  term.setTitle = (title) => titles.push(title);
  const host = new DemoHost();
  const connect = host.connect.bind(host);
  host.connect = (list) =>
    connect((agents) => {
      agents[0].title = null;
      list(agents);
    });
  const app = new App(term, host, () => {});
  try {
    await app.start();
    await frame(app.ui, term);
    term.sendInput("\x1b[200~/title Greeting\x1b[201~");
    term.sendInput("\r");
    await frame(app.ui, term, /Greeting/);
    term.sendInput("\t");
    await frame(app.ui, term, /允许一次/);
    term.sendInput("\x1b[Z");
    await frame(app.ui, term, /Greeting/);
    assert.deepEqual(titles, ["pcode", "Greeting", "工作区与会话切换", "Greeting"]);
  } finally {
    await app.stop();
  }
});

test("Ctrl+C suspends approval without submitting or exiting", async () => {
  let exits = 0;
  const { app, key, view } = await fixture(undefined, () => exits++);
  try {
    key("\x10");
    await view(/审批请求/);
    key("\x03");
    await view(/Ctrl\+G 审批/);
    key("\x07");
    await view(/审批请求/);
    assert.equal(exits, 0);
  } finally {
    await app.stop();
  }
});
