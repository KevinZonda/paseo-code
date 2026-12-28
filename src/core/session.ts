import type { Agent, Behavior, Host, Photo, ProviderTarget } from "./model.ts";
import { tr } from "./locale.ts";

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
  private switches = new Map<string, { from: string; target: ProviderTarget }>();
  constructor(private host: Pick<Host, "state" | "send" | "switchProvider">) {}
  get pendingSwitch() {
    return this.switches.get(this.id)?.target;
  }
  setPendingSwitch(target?: ProviderTarget) {
    if (!target) {
      this.switches.delete(this.id);
      return;
    }
    if (!this.active || !this.host.switchProvider)
      throw Error(
        tr("当前主机不支持切换服务提供方", "This host cannot switch providers"),
      );
    this.switches.set(this.id, { from: this.active.provider, target });
  }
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
  // Creation already submitted the first prompt. Wait for the catalog before
  // allowing any follow-up to target the new ID.
  private sendingAgent(id: string) {
    const blocked = this.blockedReason;
    if (blocked) throw Error(blocked);
    if (!id || id !== this.id || this.kind !== "active" || !this.active)
      throw Error(
        tr("会话尚未就绪，请稍后重试", "Session is not ready. Try again."),
      );
    return this.active;
  }
  async sendCommand(id: string, text: string) {
    this.sendingAgent(id);
    await this.host.send(id, text, [], "queue");
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    const agent = this.sendingAgent(id);
    const pending = this.switches.get(id);
    if (!pending) return this.host.send(id, text, images, mode);
    if (agent.provider !== pending.from)
      throw Error(
        tr("服务提供方已变化，请用 /model 重新选择", "Provider changed. Select again with /model."),
      );
    if (mode === "steer")
      throw Error(
        tr("切换服务提供方时请直接发送消息", "Send a regular message to switch providers."),
      );
    await this.host.switchProvider!(
      id,
      pending.target,
      text,
      images,
      agent.status === "running",
    );
    if (this.switches.get(id) === pending) this.switches.delete(id);
  }
  close() {
    this.state = { kind: "closed" };
    this.catalog = [];
    this.switches.clear();
  }
}
