import type { Agent, Behavior, Host, Photo } from "../model.ts";
import { tr } from "../locale.ts";

type Selection =
  | { kind: "loading" }
  | { kind: "empty"; cwd: string }
  | { kind: "waiting"; id: string; cwd: string }
  | { kind: "active"; agent: Agent }
  | { kind: "unavailable"; id: string; cwd: string }
  | { kind: "closed" };

export type SessionState =
  Selection | { kind: "creating"; previous: Selection };

// A catalog is a snapshot, never an instruction to switch sessions. While a
// create request is outstanding, the previous editor remains mounted.
export class Session {
  private state: SessionState = { kind: "loading" };
  private catalog: Agent[] = [];
  constructor(private host: Pick<Host, "state" | "send">) {}
  get kind() {
    return this.state.kind;
  }
  get agents() {
    return this.catalog;
  }
  get ready() {
    return this.kind !== "loading" && this.kind !== "closed";
  }
  private get selected() {
    return this.state.kind === "creating" ? this.state.previous : this.state;
  }
  get active() {
    const s = this.selected;
    return s.kind === "active" ? s.agent : undefined;
  }
  get id() {
    const s = this.selected;
    return s.kind === "active" ? s.agent.id : "id" in s ? s.id : "";
  }
  get cwd() {
    const s = this.selected;
    return s.kind === "active" ? s.agent.cwd : "cwd" in s ? s.cwd : undefined;
  }
  get blockedReason() {
    if (this.host.state() === "identity-changed")
      return tr(
        "主机身份已变化，已断开。用 /host 重新选择主机",
        "Host identity changed. Disconnected. Select a host with /host.",
      );
    if (this.selected.kind === "unavailable")
      return tr(
        "会话已不可用，已暂停发送。按 F3 选择会话或用 /restore 恢复",
        "Session unavailable. Sending paused. Use F3 or /restore.",
      );
  }
  select(id: string, cwd: string) {
    if (this.kind === "closed") return;
    const agent = this.catalog.find((a) => a.id === id);
    this.state = agent
      ? { kind: "active", agent }
      : id
        ? { kind: "waiting", id, cwd }
        : { kind: "empty", cwd };
  }
  update(agents: Agent[]): "arrived" | "removed" | "restored" | undefined {
    if (this.kind === "closed") return;
    const groups = new Map<string, Agent[]>();
    for (const a of agents) {
      if (!groups.has(a.cwd)) groups.set(a.cwd, []);
      groups.get(a.cwd)!.push(a);
    }
    this.catalog = [...groups.values()].flat();
    const before = this.selected;
    if (
      before.kind !== "active" &&
      before.kind !== "waiting" &&
      before.kind !== "unavailable"
    )
      return;
    const agent = this.catalog.find((a) => a.id === this.id);
    let next: Selection;
    if (agent) next = { kind: "active", agent };
    else if (before.kind === "active")
      next = {
        kind: "unavailable",
        id: before.agent.id,
        cwd: before.agent.cwd,
      };
    else return;
    if (this.state.kind === "creating") this.state.previous = next;
    else this.state = next;
    if (!agent) return "removed";
    if (before.kind === "waiting") return "arrived";
    if (before.kind === "unavailable") return "restored";
  }
  async open(action: () => Promise<string>, current: () => boolean) {
    if (!this.ready || this.state.kind === "creating" || !current()) return;
    const pending = { kind: "creating" as const, previous: this.state };
    this.state = pending;
    try {
      const id = await action();
      if (this.state === pending && current()) return id;
    } finally {
      if (this.state === pending) this.state = pending.previous;
    }
  }
  // Only the initial prompt can use a newly returned ID before its catalog
  // entry arrives. Later sends, including /compact, require an active session.
  async send(
    id: string,
    text: string,
    images: Photo[],
    mode: Behavior,
    first = false,
  ) {
    const blocked = this.blockedReason;
    if (blocked) throw Error(blocked);
    if (
      !id ||
      id !== this.id ||
      !(this.kind === "active" || (first && this.kind === "waiting"))
    )
      throw Error(
        tr("会话尚未就绪，请稍后重试", "Session is not ready. Try again."),
      );
    await this.host.send(id, text, images, mode);
  }
  close() {
    this.state = { kind: "closed" };
    this.catalog = [];
  }
}
