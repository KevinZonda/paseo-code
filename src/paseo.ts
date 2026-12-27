import {
  createPaseoClient,
  type PaseoAgentListResult,
  type PaseoClient,
} from "@getpaseo/client";
import type { Agent, Behavior, Host, Line, Listener, Photo } from "./model.ts";

type Timeline = ReturnType<PaseoClient["agents"]["ref"]>["timeline"];
type Page = Awaited<ReturnType<Timeline["refetch"]>>;
export function project(page: Page): Line[] {
  const rows: Line[] = [];
  for (const { item, seqStart: seq, turnId } of page.entries) {
    switch (item.type) {
      case "assistant_message":
        rows.push({ seq, role: "assistant", text: item.text });
        break;
      case "user_message":
        rows.push({ seq, role: "user", text: item.text || "[附件]" });
        break;
      case "reasoning":
        rows.push({ seq, role: "thinking", text: item.text });
        break;
      case "tool_call":
        rows.push({
          seq,
          role: "tool",
          tool: item,
          turnId,
          text: item.name + "  ·  " + (item.status ?? "started"),
        });
        break;
      case "error":
        rows.push({ seq, role: "error", text: item.message });
        break;
      case "todo":
        rows.push({
          seq,
          role: "note",
          text:
            "任务  " +
            item.items.filter((t) => t.completed).length +
            " / " +
            item.items.length,
        });
        break;
    }
  }
  return rows;
}

// The server projects tool updates and text deltas. Coalesce notifications
// without reimplementing its merge rules or appending a delta twice.
export function watchTimeline(
  timeline: Timeline,
  receive: (rows: Line[]) => void,
  error: (e: unknown) => void,
) {
  let disposed = false,
    busy = false,
    dirty = false;
  let timer: NodeJS.Timeout | undefined;
  const refresh = async () => {
    if (disposed) return;
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    try {
      const page = await timeline.refetch({
        direction: "before",
        projection: "projected",
        limit: 60,
      });
      if (page.error) throw Error(String(page.error));
      if (!disposed) receive(project(page));
    } catch (e) {
      if (!disposed) error(e);
    } finally {
      busy = false;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
  };
  function schedule() {
    if (!timer && !disposed)
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 280);
  }
  const unsubscribe = timeline.subscribe(({ event }) => {
    if (disposed) return;
    if (event.type === "error") error(event.error);
    else schedule();
  });
  void unsubscribe.ready.then(refresh, (e) => {
    if (!disposed) error(e);
  });
  return () => {
    disposed = true;
    clearTimeout(timer);
    unsubscribe();
  };
}

export class PaseoHost implements Host {
  private client: PaseoClient;
  private stopped = false;
  private unsubscribe?: () => void;
  private subscription?: PaseoAgentListResult["subscription"];
  constructor(url: string, password?: string) {
    this.client = createPaseoClient({
      url,
      password,
      connectTimeoutMs: 7000,
      reconnect: { enabled: true },
    });
  }
  state() {
    return this.client.getConnectionState().status;
  }
  async connect(list: Listener, error: (e: unknown) => void) {
    let timer: NodeJS.Timeout | undefined;
    const initial = async () => {
      await this.client.connect();
      return this.client.agents.list({ subscribe: {}, page: { limit: 200 } });
    };
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Error("连接超时，请检查 Paseo daemon、主机地址和密码。")),
        9000,
      );
    });
    const first = await Promise.race([initial(), timeout]).finally(() =>
      clearTimeout(timer),
    );
    if (this.stopped) {
      await first.subscription.release();
      return;
    }
    this.subscription = first.subscription;
    const catalog = new Map<string, Agent>();
    const emit = () => {
      if (!this.stopped) list([...catalog.values()]);
    };
    let generation = 0;
    const snapshot = async (page: PaseoAgentListResult) => {
      const gen = ++generation;
      catalog.clear();
      const removed = new Set<string>();
      tombstones = removed;
      for (const { agent } of page.entries) catalog.set(agent.id, agent);
      while (page.pageInfo.hasMore && page.pageInfo.nextCursor) {
        page = await this.client.agents.list({
          page: { limit: 200, cursor: page.pageInfo.nextCursor },
        });
        if (gen !== generation || this.stopped) return;
        for (const { agent } of page.entries)
          if (!catalog.has(agent.id) && !removed.has(agent.id))
            catalog.set(agent.id, agent);
      }
      emit();
    };
    let tombstones = new Set<string>();
    let initialSnapshot: Promise<void> | undefined;
    // subscribe immediately delivers the initial snapshot and buffered updates.
    this.unsubscribe = first.subscription.subscribe({
      snapshot: (page) => {
        const loaded = snapshot(page);
        if (!initialSnapshot) initialSnapshot = loaded;
        else void loaded.catch(error);
      },
      update: (message) => {
        if (message.type !== "agent_update") return;
        const update = message.payload;
        if (update.kind === "upsert" && !update.agent.archivedAt)
          catalog.set(update.agent.id, update.agent);
        else {
          const id =
            update.kind === "remove" ? update.agentId : update.agent.id;
          catalog.delete(id);
          tombstones.add(id);
        }
        emit();
      },
      error,
    });
    // ID prefixes and the most recent directory match require all pages.
    await initialSnapshot;
  }
  watchQueue(
    id: string,
    receive: (items: string[]) => void,
    onError: (e: unknown) => void,
  ) {
    return this.client.agents
      .ref(id)
      .queue.subscribe(
        ({ items }) =>
          receive(
            items.map(
              (item) => (item.held ? "[暂停] " : "") + (item.text || "[附件]"),
            ),
          ),
        { onError },
      );
  }
  watch(
    id: string,
    receive: (rows: Line[]) => void,
    error: (e: unknown) => void,
  ) {
    return watchTimeline(this.client.agents.ref(id).timeline, receive, error);
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    await this.client.agents.ref(id).send(text, {
      activeTurnBehavior: mode,
      ...(images.length ? { images } : {}),
    });
  }
  async run(id: string, text: string) {
    const result = await this.client.agents
      .ref(id)
      .run(text, { activeTurnBehavior: "queue" });
    if (result.status === "permission")
      throw Error("Approval required. Open ptui -S " + id);
    if (result.status === "timeout")
      throw Error("Timed out. Check ptui -S " + id);
    if (result.status === "error")
      throw Error(result.error || "Agent failed: " + id);
    if (!result.lastMessage) throw Error("No reply from session " + id);
    return result.lastMessage;
  }
  async create(provider: string, cwd: string) {
    const agent = await this.client.agents.create({
      config: { provider },
      cwd,
    });
    return agent.id;
  }
  async answer(id: string, requestId: string, allow: boolean) {
    await this.client.agents.ref(id).respondToPermission({
      requestId,
      response: allow ? { behavior: "allow" } : { behavior: "deny" },
    });
  }
  async close() {
    this.stopped = true;
    this.unsubscribe?.();
    try {
      await this.subscription?.release();
    } finally {
      await this.client.close();
    }
  }
}
