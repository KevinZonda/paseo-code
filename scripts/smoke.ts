// No prompts, writes, clipboard reads, or approvals. Only print counts.
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import { App } from "../src/app.ts";
import { PaseoHost } from "../src/paseo/client.ts";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const host = new PaseoHost(
  process.env.PASEO_URL || "ws://127.0.0.1:6767/ws",
  process.env.PASEO_PASSWORD,
);
const terminal = new VirtualTerminal(112, 32, { matchVisibleWidth: true });
let deliveries = 0;
let count = 0;
let failure: unknown;
const watch = host.watch.bind(host);
host.watch = (id, receive, error) =>
  watch(
    id,
    (lines) => {
      deliveries++;
      count = lines.length;
      receive(lines);
    },
    (e) => {
      failure = e;
      error(e);
    },
  );
const app = new App(terminal, host, () => {});
try {
  await app.start();
  const end = Date.now() + 12000;
  while (!deliveries && !failure && Date.now() < end) await wait(100);
  if (failure) throw failure;
  assert.ok(deliveries, "No live session returned a timeline");
  await wait(70);
  const screen = (await terminal.flushAndGetViewport()).join("\n");
  assert.ok(screen.includes("已连接"));
  console.log("Connected. Rendered " + count + " visible timeline items.");
} finally {
  await app.stop();
}
