import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { DemoHost } from "../src/demo.ts";
import {
  lastCode,
  lastReply,
  type Photo,
  type Behavior,
} from "../src/model.ts";
import { safe } from "../src/view.ts";

import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach } from "node:test";
import { readSettings } from "../src/preferences.ts";
import { currentTheme, getBuiltInPalette } from "../src/kimi.ts";
import { toolCard } from "../src/transcript.ts";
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
async function fixture() {
  const term = new VirtualTerminal(106, 26, { matchVisibleWidth: true }),
    host = new Fake();
  const copied: string[] = [];
  const app = new App(term, host, () => {}, {
    copy: async (text) => {
      copied.push(text);
      return "已复制";
    },
    image: async () => ({ data: "AQ==", mimeType: "image/png" }),
  });
  await app.start();
  const key = (k: string) => term.sendInput(k);
  const paste = (s: string) => key("\x1b[200~" + s + "\x1b[201~");
  const view = async () => {
    await wait(55);
    return (await term.flushAndGetViewport()).join("\n");
  };
  return { app, term, host, copied, key, paste, view };
}
test("responsive layout, help and terminal restoration", async () => {
  const { app, term, key, view } = await fixture();
  try {
    const screen = await view();
    if (process.env.PREVIEW) console.log(screen);
    assert.match(screen, /终端输入与剪贴板/);
    assert.match(screen, /离线草稿/);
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
test("large CJK paste stays in its own draft, expands once and sends to the right agent", async () => {
  const { app, key, paste, host } = await fixture();
  try {
    const data = "示例😃\n".repeat(25000) + "结束";
    paste(data);
    key("\t");
    paste("另一个会话");
    key("\r");
    await wait(10);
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
    await wait(5);
    paste("/steer 请补充测试");
    host.fail = true;
    key("\r");
    const screen = await view();
    assert.match(screen, /断开连接/);
    assert.match(screen, /请补充测试/);
    host.fail = false;
    key("\r");
    await wait(5);
    assert.deepEqual(host.sent, [
      {
        id: "1",
        text: "请补充测试",
        mode: "steer",
        images: [{ data: "AQ==", mimeType: "image/png" }],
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
    await wait(5);
    assert.equal(copied[0], "npm start -- --demo");
    key("\x10");
    key("\x07");
    assert.match(await view(), /审批请求/);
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
    assert.doesNotMatch(await view(), /离线草稿/);
    assert.equal(host.sent.length, 0);
  } finally {
    await app.stop();
  }
  const again = await fixture();
  try {
    assert.doesNotMatch(await again.view(), /离线草稿/);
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
  const { app, paste, key, view, host } = await fixture();
  try {
    paste("/theme lake");
    key("\r");
    await view();
    assert.equal(currentTheme.palette.primary.toLowerCase(), "#12abcd");
    paste("/theme ../missing");
    key("\r");
    assert.match(await view(), /无法加载主题/);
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
    paste("草稿");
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
test("slash suggestions are local and ! prompts reach Paseo verbatim", async () => {
  const { app, key, paste, host, view } = await fixture();
  try {
    key("/");
    await wait(170);
    assert.match(await view(), /settings/);
    key("\x1b");
    key("\x7f");
    paste("!echo 保留原文");
    key("\r");
    await wait(10);
    assert.equal(host.sent[0]?.text, "!echo 保留原文");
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
