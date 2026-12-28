import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostClient, type DaemonTransport } from "@getpaseo/client/node";
import { pinServerIdentity } from "../src/paseo/transport.ts";

// Exercise the real SDK's ordering between the handshake and queued requests.
test("reconnect accepts the same daemon but never replays a queued request to another daemon", async () => {
  const frames: string[] = [];
  let opened = () => {};
  let disconnected = () => {};
  let hello!: (serverId: string) => void;
  let rejected = false;
  const client = createHostClient("localhost:6767", {
    clientId: "test-pcode",
    reconnect: { enabled: false },
    transportFactory: (): DaemonTransport => ({
      send(data) {
        frames.push(JSON.parse(String(data)).type);
      },
      close() {},
      onOpen(handler) {
        opened = handler;
        return () => {};
      },
      onClose(handler) {
        disconnected = handler;
        return () => {};
      },
      onError() {
        return () => {};
      },
      onMessage(handler) {
        hello = (serverId) =>
          void handler(
            JSON.stringify({
              type: "session",
              message: {
                type: "status",
                payload: {
                  status: "server_info",
                  serverId,
                  hostname: null,
                  version: null,
                  features: {},
                },
              },
            }),
            false,
          );
        return () => {};
      },
    }),
  });
  const unpin = pinServerIdentity(client, () => {
    rejected = true;
  });
  try {
    for (let i = 0; i < 2; i++) {
      const ready = client.connect();
      opened();
      hello("a");
      await ready;
      assert.equal(client.isConnected, true);
      assert.equal(rejected, false);
      disconnected();
    }
    frames.length = 0;
    const connection = assert.rejects(client.connect());
    opened();
    const pending = assert.rejects(
      client.getDirectorySuggestions({ query: "project-a" }),
    );
    hello("b");
    await Promise.all([connection, pending]);
    assert.equal(rejected, true);
    assert.equal(client.getConnectionState().status, "disposed");
    assert.deepEqual(frames, ["hello"]);
  } finally {
    unpin();
    await client.close();
  }
});
