import type { PaseoApi } from "@getpaseo/client";
import type { Agent } from "../core/model.ts";
import type { HostOperations } from "./transport.ts";
export function providerService(
  providers: PaseoApi["providers"],
  daemon: HostOperations,
) {
  async function catalog(
    cwd: string,
    current: () => boolean,
    provider?: string,
  ) {
    if (provider) {
      const result = await providers.listModels(provider, { cwd });
      if (result.error) throw Error(result.error);
      return result.models ?? [];
    }
    // A slow provider must not hide other providers whose catalogs are ready.
    const { entries } = await providers
      .waitForReady({ cwd, timeoutMs: 4000 })
      .catch(async (error) => {
        if (!current()) throw error;
        const snapshot = await providers.snapshot({ cwd });
        if (!snapshot.entries.some((entry) => entry.status === "ready"))
          throw error;
        return snapshot;
      });
    return entries
      .filter((entry) => entry.enabled !== false && entry.status === "ready")
      .flatMap((entry) => entry.models ?? []);
  }

  async function modes(agent: Pick<Agent, "provider" | "cwd">) {
    const result = await providers.listModes(agent.provider, {
      cwd: agent.cwd,
    });
    if (result.error) throw Error(result.error);
    return result.modes ?? [];
  }

  async function change(
    agent: Agent,
    key: "model" | "effort" | "permission" | "plan",
    value: string,
  ) {
    const guard = { expectedProvider: agent.provider };
    let notice;

    switch (key) {
      case "model":
        await daemon.setAgentModel(agent.id, value, guard);
        break;
      case "effort":
        notice = await daemon.setAgentThinkingOption(agent.id, value, guard);
        break;
      case "permission":
        notice = await daemon.setAgentMode(agent.id, value, guard);
        break;
      case "plan":
        notice = await daemon.setAgentOptions(
          agent.id,
          { plan_mode: value === "on" },
          guard,
        );
        break;
    }
    if (notice?.type === "error") throw Error(notice.message);
    return notice?.message;
  }
  return { catalog, modes, change };
}
