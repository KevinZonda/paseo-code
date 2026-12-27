import { parseArgs } from "node:util";
import { ProcessTerminal } from "@moonshot-ai/pi-tui";
import { App } from "./app.ts";
import { DemoHost } from "./demo.ts";
import { PaseoHost } from "./paseo.ts";
import { errorText } from "./model.ts";
import { flat } from "./view.ts";

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      demo: { type: "boolean" },
      check: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "paseo-tui [--url ws://127.0.0.1:6767/ws] [--check] [--demo]\nPASEO_URL 设置主机，PASEO_PASSWORD 提供密码。F1 查看快捷键。",
    );
    return;
  }
  const url = values.url || process.env.PASEO_URL || "ws://127.0.0.1:6767/ws";
  if (!values.demo && !/^wss?:$/.test(new URL(url).protocol))
    throw Error("请提供 ws:// 或 wss:// 地址");
  const host = values.demo
    ? new DemoHost()
    : new PaseoHost(url, process.env.PASEO_PASSWORD);
  if (values.check) {
    try {
      let count = 0;
      await host.connect(
        (agents) => {
          count = agents.length;
        },
        (e) => console.error(flat(errorText(e))),
      );
      console.log(
        "Paseo · " + host.state() + " · " + count + " 个会话（首屏）",
      );
    } finally {
      await host.close();
    }
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("需要交互终端，可用 --check 检测连接");
  let closing = false;
  const finish = async (e?: unknown) => {
    if (closing) return;
    closing = true;
    if (e) process.exitCode = 1;
    const deadline = setTimeout(
      () => process.exit(process.exitCode ? 1 : 0),
      2500,
    );
    deadline.unref();
    try {
      await app.stop();
    } catch (err) {
      process.exitCode = 1;
      console.error(flat(errorText(err)));
    }
    if (e) console.error(flat(errorText(e)));
  };
  const app = new App(new ProcessTerminal(), host, () => void finish());
  process.once("SIGINT", () => void finish());
  process.once("SIGTERM", () => void finish());
  process.once("uncaughtException", (e) => void finish(e));
  process.once("unhandledRejection", (e) => void finish(e));
  try {
    await app.start();
  } catch (e) {
    await finish(e);
  }
}
main().catch((e) => {
  console.error(flat(errorText(e)));
  process.exitCode = 1;
});
