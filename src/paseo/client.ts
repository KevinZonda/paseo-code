import {
  createPaseoApi,
  type PaseoApi,
  type PaseoAgentPermissionResponse,
  type PaseoAgentListResult,
} from "@getpaseo/client";
import {
  openHost,
  openRoutedHost,
  pinServerIdentity,
  type Daemon,
} from "./transport.ts";
import type { HostRoute } from "../cli/hosts.ts";
import { resumeCommand, type Launch } from "../core/selection.ts";
import { SessionStore } from "../core/storage.ts";
import { randomUUID } from "node:crypto";
import type {
  Agent,
  Behavior,
  Host,
  InitialMessage,
  Line,
  Listener,
  Photo,
  ProviderTarget,
} from "../core/model.ts";
import { tr } from "../core/locale.ts";

import { watchTimeline, ownReply } from "./timeline.ts";
import { createServices, type Services } from "./services.ts";
export class PaseoHost implements Host {
  readonly daemon: Daemon;
  private readonly origin: Daemon;
  private readonly route: HostRoute;
  store?: SessionStore;
  readonly sdk: PaseoApi;
  readonly services: Services;
  private stopped = false;
  private identityChanged = false;
  private readonly unpin: (() => void)[] = [];
  private unsubscribe?: () => void;
  private subscription?: PaseoAgentListResult["subscription"];
  constructor(url: string | HostRoute, password?: string) {
    this.route = typeof url === "string" ? { connection: url, password } : url;
    const { connection, serverId } = this.route;
    this.origin = openHost(connection, this.route.password);
    this.daemon = serverId ? openRoutedHost(this.origin, serverId) : this.origin;
    const mismatch = () => {
      this.identityChanged = true;
    };
    this.unpin.push(
      pinServerIdentity(this.origin, mismatch, this.route.originId),
    );
    if (serverId)
      this.unpin.push(pinServerIdentity(this.daemon, mismatch, serverId));
    this.sdk = createPaseoApi(this.daemon);
    this.services = createServices(this.sdk, this.daemon);
  }
  onStatus(listener: () => void) {
    // Coalesce nested notifications when the identity guard closes a connection.
    let pending = false,
      active = true;
    const release = this.daemon.subscribeConnectionStatus(() => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        if (active) listener();
      });
    });
    return () => {
      active = false;
      release();
    };
  }
  state() {
    if (this.identityChanged) return "identity-changed";
    return this.daemon.getConnectionState().status;
  }
  private async bounded<T>(operation: Promise<T>) {
    let timer: NodeJS.Timeout | undefined;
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
    return Promise.race([operation, timeout]).finally(() =>
      clearTimeout(timer),
    );
  }
  async prepare() {
    if (this.origin !== this.daemon) {
      await this.bounded(this.origin.connect());
      if (this.identityChanged) throw Error("Paseo daemon identity changed");
    }
    await this.bounded(this.daemon.connect());
    if (this.identityChanged) throw Error("Paseo server identity changed");
    const server = this.daemon.getLastServerInfoMessage()?.serverId;
    if (server) this.store = new SessionStore(server);
  }
  async connectedHosts() {
    const { connection, password, name, cwd, explicitUrl } = this.route;
    const info = this.origin.getLastServerInfoMessage();
    const origin = {
      connection,
      password,
      name,
      cwd,
      explicitUrl,
      originId: info?.serverId,
    };
    const routed = this.origin !== this.daemon;
    if (!info?.features?.connectedHosts)
      return { origin, routed, hosts: [] };
    const { hosts } = await this.bounded(this.origin.listHosts());
    return { origin, routed, hosts };
  }
  async connect(list: Listener, error: (e: unknown) => void) {
    await this.prepare();
    const first = await this.bounded(
      this.sdk.agents.list({ subscribe: {}, page: { limit: 200 } }),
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
  async switchProvider(
    id: string,
    target: ProviderTarget,
    text: string,
    images: Photo[],
    running: boolean,
  ) {
    await this.daemon.switchAgentProvider(id, {
      ...target,
      text,
      ...(images.length ? { images } : {}),
      ...(running ? { activeTurnBehavior: "queue" } : {}),
    });
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    await this.sdk.agents.ref(id).send(text, {
      activeTurnBehavior: mode,
      ...(images.length ? { images } : {}),
    });
  }
  async run(
    id: string,
    text: string,
    messageId: string = randomUUID(),
    launch?: Launch,
  ) {
    const resume = resumeCommand(id, launch);
    const result = await this.sdk.agents
      .ref(id)
      .run(text, { activeTurnBehavior: "queue", messageId });
    if (result.status === "permission")
      throw Error("Approval required. Open " + resume);
    if (result.status === "timeout") throw Error("Timed out. Check " + resume);
    if (result.status === "error")
      throw Error(result.error || "Agent failed: " + id);
    // waitForFinish is session-wide. Never return another window's answer.
    const page = await this.sdk.agents.ref(id).timeline.refetch({
      direction: "tail",
      limit: 60,
      wholeTurns: true,
      projection: "projected",
    });
    if (page.error) throw Error(String(page.error));
    return ownReply(page, messageId);
  }
  async create(
    provider: string,
    cwd: string,
    modeId?: string,
    initial?: InitialMessage,
  ) {
    const agent = await this.sdk.agents.create({
      config: { provider, modeId, thinkingOptionId: initial?.thinkingOptionId },
      cwd,
      title: initial?.title,
      prompt: initial?.prompt,
      images: initial?.images.length ? initial.images : undefined,
    });
    return agent.id;
  }
  async archive(id: string) {
    await this.sdk.agents.ref(id).archive();
  }
  async archived() {
    const agents: Agent[] = [];
    let cursor: string | undefined;
    do {
      const result = await this.sdk.agents.list({
        filter: { includeArchived: true, archivedOnly: true },
        page: { limit: 200, cursor },
      });
      for (const { agent } of result.entries)
        if (agent.archivedAt) agents.push(agent);
      cursor = result.pageInfo.hasMore
        ? (result.pageInfo.nextCursor ?? undefined)
        : undefined;
    } while (cursor);
    return agents;
  }
  async restore(id: string) {
    await this.daemon.unarchiveAgent(id);
  }
  async fork(id: string, instruction: string) {
    const source = (await this.sdk.agents.ref(id).refresh())?.agent;
    if (!source?.model) throw Error("Source model unavailable");
    const result = await this.daemon.buildAgentForkContext(id);
    if (result.error || !result.attachment)
      throw Error(result.error || "No fork context available");
    const child = await this.sdk.agents.create({
      cwd: source.cwd,
      config: {
        provider:
          source.provider + "/" + (source.runtimeInfo?.model ?? source.model),
      },
      title: "Fork · " + (source.title || source.id.slice(0, 8)),
      attachments: [result.attachment],
      prompt: instruction,
    });
    return child.id;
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
        try {
          await this.daemon.close();
        } finally {
          for (const release of this.unpin) release();
          if (this.origin !== this.daemon) await this.origin.close();
        }
      }
    }
  }
}
