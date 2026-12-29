import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostClient, type DaemonTransport } from "@getpaseo/client/node";
import { openRoutedHost, pinServerIdentity } from "../src/paseo/transport.ts";

test("a routed client sends host operations through the selected daemon channel", async () => {
  const requests: string[] = [];
  let receive!: (data: string, binary: boolean) => unknown;
  const reply = (type: string, payload: object) =>
    queueMicrotask(() =>
      receive(JSON.stringify({ type: "session", message: { type, payload } }), false),
    );
  let destination = "srv_remote";
  const info = (serverId: string) => ({
    status: "server_info",
    serverId,
    hostname: null,
    version: null,
    features: { connectedHosts: true, ownedSubscriptions: true },
  });
  const origin = createHostClient("localhost:6767", {
    clientId: "test-origin",
    transportFactory: (): DaemonTransport => ({
      send(data) {
        const frame = JSON.parse(String(data));
        if (frame.type === "hello") return reply("status", info("origin"));
        const message = frame.message;
        requests.push(message.type);
        if (message.type === "hosts.route.open.request") {
          assert.equal(message.serverId, "srv_remote");
          reply("hosts.route.open.response", { requestId: message.requestId, routeId: "channel" });
        }
        if (message.type === "hosts.route.frame.request") {
          assert.equal(message.routeId, "channel");
          const inner = JSON.parse(message.data);
          const response = inner.type === "hello"
            ? { type: "status", payload: info(destination) }
            : {
                type: "directory_suggestions_response",
                payload: {
                  requestId: inner.message.requestId,
                  directories: ["/remote/project"],
                  entries: [],
                  error: null,
                },
              };
          reply("hosts.route.frame", {
            subscriptionId: "channel",
            binary: false,
            data: JSON.stringify({ type: "session", message: response }),
          });
        }
      },
      close() {},
      onOpen(handler) {
        queueMicrotask(handler);
        return () => {};
      },
      onMessage(handler) {
        receive = handler;
        return () => {};
      },
      onClose: () => () => {},
      onError: () => () => {},
    }),
  });
  const remote = openRoutedHost(origin, "srv_remote");
  const unpin = pinServerIdentity(remote, () => assert.fail("wrong server"), "srv_remote");
  try {
    await origin.connect();
    await remote.connect();
    const result = await remote.getDirectorySuggestions({ query: "project" });
    assert.deepEqual(result.directories, ["/remote/project"]);
    await remote.close();
    assert.deepEqual(requests, [
      "hosts.route.open.request",
      "hosts.route.frame.request",
      "hosts.route.frame.request",
      "hosts.route.close.request",
    ]);

    destination = "srv_wrong";
    const wrong = openRoutedHost(origin, "srv_remote");
    let rejected = false;
    const release = pinServerIdentity(wrong, () => { rejected = true; }, "srv_remote");
    try {
      await assert.rejects(wrong.connect());
      assert.equal(rejected, true);
      assert.equal(wrong.getConnectionState().status, "disposed");
    } finally {
      release();
      await wrong.close();
    }
  } finally {
    unpin();
    await remote.close();
    await origin.close();
  }
});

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
