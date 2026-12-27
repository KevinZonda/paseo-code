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
