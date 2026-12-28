import { createHostClient } from "@getpaseo/client/node";
import { randomUUID } from "node:crypto";
import { debuglog } from "node:util";

// SDK diagnostics (including rejected subscription restores) must not write
// over the TUI or into JSON output. Enable with NODE_DEBUG=pcode.
const debug = debuglog("pcode");
const trace = (details: object, message?: string) =>
  debug("%s %o", message ?? "Paseo", details);

// Keep all lower-level client coupling at the transport boundary. The UI
// can depend only on operations checked against the installed SDK here.
export type HostOperations = Pick<
  ReturnType<typeof createHostClient>,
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
export function openHost(connection: string, password?: string) {
  return createHostClient(connection, {
    clientId: "pcode-" + randomUUID(),
    clientType: "cli",
    logger: { debug: trace, info: trace, warn: trace, error: trace },
    capabilities: { workspace_archive_warnings: true },
    password,
    connectTimeoutMs: 10000,
    reconnect: { enabled: true },
  });
}

// The SDK publishes "connected" synchronously, before restoring subscriptions
// and replaying queued operations. Close the socket in that same callback.
export function pinServerIdentity(
  client: ReturnType<typeof openHost>,
  onMismatch: () => void,
) {
  let pinned: string | undefined;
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
