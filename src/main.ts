import type { Launch } from "./core/selection.ts";
import {
  hostCommand,
  target,
  workingDirectory,
  type HostRoute,
} from "./cli/hosts.ts";
import pkg from "../package.json" with { type: "json" };
import { help, parseCli, readPrompt, runPrompt } from "./cli/args.ts";
import { ProcessTerminal } from "@moonshot-ai/pi-tui";
import { isEditingDraft } from "./features/shell-actions.ts";
import { App } from "./app.ts";
import { DemoHost, demoCwd } from "./paseo/demo.ts";
import { PaseoHost } from "./paseo/client.ts";
import { errorText, type Agent } from "./core/model.ts";
import { flat, safe } from "./ui/view.ts";

async function main() {
  if (process.argv[2] === "host")
    return console.log(await hostCommand(process.argv.slice(3)));
  const values = parseCli(process.argv.slice(2));
  if (values.help) return console.log(help);
  if (values.version) return console.log(pkg.version);
  const route = values.demo
    ? undefined
    : { ...target(values.host, values.url), serverId: values.server };
  const launch = {
    hostName: route?.name,
    serverId: route?.serverId,
    explicitUrl: route?.explicitUrl,
    cwd: route
      ? workingDirectory(route, values.pathArg)
      : (values.cwd ?? demoCwd),
    model: values.model,
    session: values.session,
    continue: values.continue,
    yolo: values.yolo,
    worktree: values.worktree,
    worktreeBase: values.worktreeBase,
  };
  const prompt = await readPrompt(values);
  const host = route
    ? new PaseoHost(route)
    : new DemoHost(launch.cwd);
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
          process.env.PASEO_MODEL ??
            ("store" in host ? host.store?.model : undefined),
          values.outputFormat === "stream-json"
            ? (event) => console.log(JSON.stringify(event))
            : undefined,
        );
        if (values.outputFormat === "text") console.log(safe(answer));
        if (launch.model && "store" in host) {
          try {
            host.store?.remember(launch.model);
          } catch (e) {
            console.error(flat(errorText(e)));
          }
        }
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
      await app.stop({ farewell: e === undefined });
    } catch (err) {
      process.exitCode = 1;
      console.error(flat(errorText(err)));
    }
    if (e) console.error(flat(errorText(e)));
  };
  const open = (backend: PaseoHost | DemoHost, options: Launch): App =>
    new App(
      new ProcessTerminal(),
      backend,
      () => void finish(),
      undefined,
      options,
      backend instanceof PaseoHost ? switchHost : undefined,
    );
  // Bare --demo opens the example conversation shown in the quick start.
  const preview =
    values.demo &&
    !values.pathArg &&
    !values.model &&
    !values.yolo &&
    values.session === undefined &&
    values.worktree === undefined;
  let app = open(host, preview ? { ...launch, continue: true } : launch);
  // Authenticate before tearing down the current UI. Build a fresh terminal
  // and subscription set so late notifications cannot cross host boundaries.
  async function switchHost(dest: HostRoute, current: () => boolean) {
    const options = {
      hostName: dest.name,
      serverId: dest.serverId,
      hostLabel: dest.label,
      explicitUrl: dest.explicitUrl,
      cwd: workingDirectory(dest),
    };
    const next = new PaseoHost(dest);
    let attached = false;
    try {
      await next.prepare();
      if (closing || !current()) return;
      await app.stop();
      if (closing) return;
      app = open(next, options);
      attached = true;
      await app.start().catch(finish);
    } finally {
      if (!attached) await next.close();
    }
  }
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
