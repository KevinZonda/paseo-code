import pkg from "../package.json" with { type: "json" };
import { help, parseCli, readPrompt, runPrompt } from "./cli.ts";
import { ProcessTerminal } from "@moonshot-ai/pi-tui";
import { isEditingDraft } from "./shell-actions.ts";
import { App } from "./app.ts";
import { DemoHost, demoCwd } from "./demo.ts";
import { PaseoHost } from "./paseo.ts";
import { errorText, type Agent } from "./model.ts";
import { flat, safe } from "./view.ts";

async function main() {
  const values = parseCli(process.argv.slice(2));
  if (values.help) return console.log(help);
  if (values.version) return console.log(pkg.version);
  const launch = {
    cwd: values.cwd ?? (values.demo ? demoCwd : process.cwd()),
    model: values.model,
    session: values.session,
    continue: values.continue,
    worktree: values.worktree,
    worktreeBase: values.worktreeBase,
  };
  const prompt = await readPrompt(values);
  const url = values.url || process.env.PASEO_URL || "ws://127.0.0.1:6767/ws";
  if (!values.demo && !/^wss?:$/.test(new URL(url).protocol))
    throw Error("请提供 ws:// 或 wss:// 地址");
  const host = values.demo
    ? new DemoHost(launch.cwd)
    : new PaseoHost(url, process.env.PASEO_PASSWORD);
  if (values.check || prompt !== undefined) {
    try {
      let catalog: Agent[] = [];
      await host.connect(
        (agents) => {
          catalog = agents;
        },
        (e) => console.error(flat(errorText(e))),
      );
      if (prompt === undefined) {
        console.log(
          "Paseo · " + host.state() + " · " + catalog.length + " 个会话",
        );
      } else {
        const answer = await runPrompt(
          host,
          catalog,
          launch,
          prompt,
          process.env.PASEO_MODEL,
          values.outputFormat === "stream-json"
            ? (event) => console.log(JSON.stringify(event))
            : undefined,
        );
        if (values.outputFormat === "text") console.log(safe(answer));
      }
    } finally {
      await host.close();
    }
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("需要交互终端，可用 -p 发送消息或 --check 检测连接");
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
  const app = new App(
    new ProcessTerminal(),
    host,
    () => void finish(),
    undefined,
    launch,
  );
  process.on("SIGINT", () => {
    if (!isEditingDraft()) void finish();
  });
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
