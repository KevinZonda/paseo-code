import {
  createHostChannelTransport,
  createHostClient,
} from "@getpaseo/client/node";
import { randomUUID } from "node:crypto";
import { debuglog } from "node:util";

// SDK diagnostics (including rejected subscription restores) must not write
// over the TUI or into JSON output. Enable with NODE_DEBUG=pcode.
const debug = debuglog("pcode");
const trace = (details: object, message?: string) =>
  debug("%s %o", message ?? "Paseo", details);

// Keep all lower-level client coupling at the transport boundary. The UI
// can depend only on operations checked against the installed SDK here.
export type Daemon = ReturnType<typeof createHostClient>;
export type HostOperations = Pick<
  Daemon,
  | "cancelAgent"
  | "fetchAgentTimeline"
  | "rewindAgent"
  | "getDirectorySuggestions"
  | "listCheckoutWorktrees"
  | "validateBranch"
  | "setAgentModel"
  | "setAgentThinkingOption"
  | "setAgentMode"
  | "setAgentOptions"
  | "createTerminal"
  | "captureTerminal"
  | "killTerminal"
  | "updateAgent"
  | "listUsageReports"
  | "getCheckoutStatus"
  | "getCheckoutDiff"
  | "listDirectory"
>;
export function openHost(
  connection: string,
  password?: string,
  transportFactory?: Parameters<typeof createHostClient>[1]["transportFactory"],
  clientId = "pcode-" + randomUUID(),
) {
  return createHostClient(connection, {
    clientId,
    clientType: "cli",
    logger: { debug: trace, info: trace, warn: trace, error: trace },
    capabilities: { workspace_archive_warnings: true },
    password,
    transportFactory,
    connectTimeoutMs: 10000,
    reconnect: { enabled: true },
  });
}

// Use the SDK's routed channel for both the public API and host-only operations.
// The origin owns the Relay connection and its credentials.
export function openRoutedHost(origin: Daemon, serverId: string) {
  const scopeId = randomUUID();
  const transport = createHostChannelTransport(origin, serverId, scopeId, null);
  return openHost("ws://routed-host/ws", undefined, transport, scopeId);
}

// The SDK publishes "connected" synchronously, before restoring subscriptions
// and replaying queued operations. Close the socket in that same callback.
export function pinServerIdentity(
  client: Daemon,
  onMismatch: () => void,
  expectedServerId?: string,
) {
  let pinned = expectedServerId;
  return client.subscribeConnectionStatus(({ status }) => {
    if (status !== "connected") return;
    const id = client.getLastServerInfoMessage()?.serverId;
    if (!id?.trim() || (pinned !== undefined && pinned !== id)) {
      client.setReconnectEnabled(false);
      void client.close().catch(trace);
      onMismatch();
      return;
    }
    pinned = id;
  });
}
