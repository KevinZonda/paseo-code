import type { PaseoApi } from "@getpaseo/client";
import type { HostOperations } from "./transport.ts";
import { providerService } from "./providers.ts";
import { agentService } from "./agents.ts";
import { gitService } from "./git.ts";

export type Services = ReturnType<typeof createServices>;
export function createServices(sdk: PaseoApi, daemon: HostOperations) {
  return {
    agents: agentService(sdk, daemon),
    providers: providerService(sdk.providers, daemon),
    git: gitService(sdk, daemon),
    files: {
      suggest: (cwd: string, query: string) =>
        daemon.getDirectorySuggestions({
          cwd,
          query,
          includeFiles: true,
          includeDirectories: true,
          limit: 50,
        }),
      async directories(cwd: string) {
        return (await daemon.listDirectory(cwd, ".")).entries
          .filter((e) => e.kind === "directory")
          .map((e) => e.name);
      },
    },
    terminals: {
      start: (
        cwd: string,
        options: Parameters<HostOperations["createTerminal"]>[3],
      ) => daemon.createTerminal(cwd, "pcode", undefined, options),
      capture: (id: string) =>
        daemon.captureTerminal(id, { start: -500, stripAnsi: true }),
      kill: (id: string) => daemon.killTerminal(id),
    },
  };
}
