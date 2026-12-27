import { createHostClient } from "@getpaseo/client/node";
import { randomUUID } from "node:crypto";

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
    clientId: "ptui-" + randomUUID(),
    clientType: "cli",
    capabilities: { workspace_archive_warnings: true },
    password,
    connectTimeoutMs: 10000,
    reconnect: { enabled: true },
  });
}
