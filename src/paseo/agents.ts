import type { PaseoApi } from "@getpaseo/client";
import type { HostOperations } from "./transport.ts";
import { readHistory } from "./timeline.ts";
import { tr } from "../core/locale.ts";

export function agentService(sdk: PaseoApi, daemon: HostOperations) {
  const ref = (id: string) => sdk.agents.ref(id);
  async function rewind(
    id: string,
    message: string,
    head: { epoch: string; seq: number } | undefined | null,
    current: () => boolean,
  ) {
    // Never rewind new messages which arrived while the dialog was open.
    const page = await daemon.fetchAgentTimeline(id, {
      direction: "before",
      projection: "projected",
      limit: 1,
    });
    if (!current()) return;
    if (page.error) throw Error(page.error);
    if (
      !head ||
      page.endCursor?.epoch !== head.epoch ||
      page.endCursor.seq !== head.seq ||
      page.agent?.status === "running" ||
      page.agent?.pendingPermissions.length
    )
      throw Error(
        tr(
          "会话已更改，请重新选择",
          "Session changed. Select the message again.",
        ),
      );
    await daemon.rewindAgent(id, message, "conversation");
  }
  async function commands(id: string) {
    const { commands, error } = await ref(id).commands();
    if (error) throw Error(error);
    return commands;
  }
  return {
    rewind,
    commands,
    cancel: (id: string) => daemon.cancelAgent(id),
    rename: (id: string, name: string) => daemon.updateAgent(id, { name }),
    usage: (agentId: string) => daemon.listUsageReports({ agentId }),
    queue: (id: string) => ref(id).queue,
    work: (id: string) => ref(id).backgroundWork,
    timeline: (id: string) => ref(id).timeline,
    history: (id: string, current: () => boolean) =>
      readHistory(ref(id).timeline, current),
  };
}
