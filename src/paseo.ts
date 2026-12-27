import {
  createPaseoApi,
  type PaseoApi,
  type PaseoAgentPermissionResponse,
  type PaseoAgentListResult,
  type PaseoClient,
} from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { randomUUID } from "node:crypto";
import type { Agent, Behavior, Host, Line, Listener, Photo } from "./model.ts";
import { tr } from "./locale.ts";

type Timeline = ReturnType<PaseoClient["agents"]["ref"]>["timeline"];
type Page = Awaited<ReturnType<Timeline["refetch"]>>;
type Cursor = NonNullable<Page["startCursor"]>;
export function project(page: Page): Line[] {
  const rows: Line[] = [];
  for (const { item, seqStart: seq, turnId } of page.entries) {
    switch (item.type) {
      case "assistant_message":
        rows.push({ seq, role: "assistant", text: item.text });
        break;
      case "user_message":
        rows.push({
          seq,
          role: "user",
          text: item.text || tr("[附件]", "[attachment]"),
          messageId: item.messageId,
        });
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
            tr("任务  ", "Tasks  ") +
            item.items.filter((t) => t.completed).length +
            " / " +
            item.items.length,
        });
        break;
    }
  }
  return rows;
}

async function fetchPage(timeline: Timeline, cursor?: Cursor, limit = 60) {
  const page = await timeline.refetch({
    direction: "before",
    projection: "projected",
    limit,
    cursor,
  });
  if (page.error) throw Error(String(page.error));
  if (
    cursor &&
    (page.staleCursor ||
      page.reset ||
      page.epoch !== cursor.epoch ||
      (page.startCursor && page.startCursor.seq >= cursor.seq))
  )
    throw Error(
      tr("历史已更改，请重新加载", "History changed. Refresh and retry."),
    );
  if (page.hasOlder && !page.startCursor)
    throw Error(tr("主机未返回历史游标", "Missing history cursor"));
  return page;
}

// Read projected pages without mounting every row in the interactive UI.
export async function readHistory(timeline: Timeline, current: () => boolean) {
  const tail = await fetchPage(timeline, undefined, 250);
  const pages = [project(tail)];
  let page = tail;
  while (page.hasOlder && page.startCursor && current()) {
    page = await fetchPage(timeline, page.startCursor, 250);
    pages.push(project(page));
  }
  return {
    rows: pages.reverse().flat(),
    segment: tail.activeSegmentStartSeq,
    head: tail.endCursor,
  };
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
  let rows: Line[] = [];
  let earlier: Cursor | null = null;
  let end: Cursor | null = null;
  let expanded = false;
  let pending: Promise<void> | undefined;
  const older = async (all = false) => {
    if (pending) {
      await pending;
      if (!all) return;
    }
    if (disposed || !earlier) return;
    expanded = true;
    const load = async () => {
      const pages: Line[][] = [];
      const anchor = earlier;
      let cursor = anchor;
      while (cursor && !disposed) {
        const page = await fetchPage(timeline, cursor, all ? 250 : 60);
        pages.push(project(page));
        cursor = page.hasOlder ? page.startCursor : null;
        if (!all) break;
      }
      if (disposed || earlier !== anchor) return;
      earlier = cursor;
      rows = pages.reverse().flat().concat(rows);
      receive(rows);
    };
    pending = load().finally(() => {
      pending = undefined;
    });
    await pending;
  };
  const refresh = async () => {
    if (disposed) return;
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    try {
      const page = await fetchPage(timeline);
      if (disposed) return;
      const start = page.startCursor;
      const keep =
        expanded &&
        page.hasOlder &&
        start &&
        end &&
        !page.reset &&
        start.epoch === end.epoch &&
        start.seq <= end.seq + 1 &&
        !page.retirements?.some((op) => op.seq > end!.seq);
      const prefix =
        keep && start
          ? rows.filter((row) => row.seq !== undefined && row.seq < start.seq)
          : [];
      if (!keep || !prefix.length) {
        if (!keep || earlier?.seq !== start?.seq)
          earlier = page.hasOlder ? start : null;
        if (!keep) expanded = false;
      }
      end = page.endCursor;
      rows = prefix.concat(project(page));
      receive(rows);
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
  return Object.assign(
    () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
    },
    { older },
  );
}

export class PaseoHost implements Host {
  readonly daemon: DaemonClient;
  readonly sdk: PaseoApi;
  private stopped = false;
  private unsubscribe?: () => void;
  private subscription?: PaseoAgentListResult["subscription"];
  constructor(url: string, password?: string) {
    // Share one socket between the SDK and the host-only operations.
    this.daemon = new DaemonClient({
      clientId: "ptui-" + randomUUID(),
      clientType: "cli",
      capabilities: { workspace_archive_warnings: true },
      url,
      password,
      connectTimeoutMs: 7000,
      reconnect: { enabled: true },
    });
    this.sdk = createPaseoApi(this.daemon);
  }
  state() {
    return this.daemon.getConnectionState().status;
  }
  async connect(list: Listener, error: (e: unknown) => void) {
    let timer: NodeJS.Timeout | undefined;
    const initial = async () => {
      await this.daemon.connect();
      return this.sdk.agents.list({ subscribe: {}, page: { limit: 200 } });
    };
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Error(
              tr(
                "连接超时，请检查 Paseo daemon、主机地址和密码。",
                "Connection timed out. Check the Paseo daemon, URL and password.",
              ),
            ),
          ),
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
        page = await this.sdk.agents.list({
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
    return this.sdk.agents
      .ref(id)
      .queue.subscribe(
        ({ items }) =>
          receive(
            items.map(
              (item) =>
                (item.held ? tr("[暂停] ", "[Held] ") : "") +
                (item.text || tr("[附件]", "[Attachment]")),
            ),
          ),
        { onError },
      );
  }
  private readonly readers = new Map<
    string,
    ReturnType<typeof watchTimeline>
  >();
  async older(id: string, all = false) {
    await this.readers.get(id)?.older(all);
  }
  watch(
    id: string,
    receive: (rows: Line[]) => void,
    error: (e: unknown) => void,
  ) {
    const reader = watchTimeline(
      this.sdk.agents.ref(id).timeline,
      receive,
      error,
    );
    this.readers.set(id, reader);
    return () => {
      reader();
      if (this.readers.get(id) === reader) this.readers.delete(id);
    };
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    await this.sdk.agents.ref(id).send(text, {
      activeTurnBehavior: mode,
      ...(images.length ? { images } : {}),
    });
  }
  async run(id: string, text: string) {
    const result = await this.sdk.agents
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
    const agent = await this.sdk.agents.create({
      config: { provider },
      cwd,
    });
    return agent.id;
  }
  async answer(
    id: string,
    requestId: string,
    response: PaseoAgentPermissionResponse,
  ) {
    await this.daemon.respondToPermissionAndWait(id, requestId, response);
  }
  async close() {
    this.stopped = true;
    this.unsubscribe?.();
    try {
      await this.subscription?.release();
    } finally {
      try {
        await this.sdk.dispose();
      } finally {
        await this.daemon.close();
      }
    }
  }
}
