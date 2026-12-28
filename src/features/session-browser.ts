import type { Session } from "../core/session.ts";
import type { FeatureContext } from "./feature.ts";
import type { Agent, Host } from "../core/model.ts";
import { directory } from "../core/selection.ts";
import { tr } from "../core/locale.ts";
import { SessionPickerComponent } from "../ui/kimi.ts";
import { flat, name } from "../ui/view.ts";

export class SessionBrowser {
  private pinned = new Set<string>();
  private favorites = new Set<string>();
  constructor(
    private session: Session,
    private host: Host,
    private select: (id: string) => void,
    private notify: (text: string) => void,
    private hasDraft: () => boolean = () => false,
  ) {}
  load() {
    this.pinned = new Set(this.host.store?.ids("pinned"));
    this.favorites = new Set(this.host.store?.ids("favorites"));
  }
  pick(ctx: FeatureContext, onPick: (agent: Agent) => void | Promise<void>) {
    const open = (scope: "cwd" | "all", selectedId?: string) => {
      const cwd = directory(ctx.cwd);
      const list = this.session.agents.filter(
        (a) => scope === "all" || directory(a.cwd) === cwd,
      );
      this.showPicker(ctx, list, onPick, scope, selectedId, (id) =>
        open(scope === "cwd" ? "all" : "cwd", id),
      );
    };
    open("cwd");
  }

  show(ctx: FeatureContext, filter = "") {
    const cwd = directory(ctx.cwd);
    const list = this.session.agents.filter((a) =>
      filter === "." || filter === "project"
        ? directory(a.cwd) === cwd
        : filter === "favorites"
          ? this.favorites.has(a.id)
          : filter === "pinned"
            ? this.pinned.has(a.id)
            : !filter || a.cwd.toLowerCase().includes(filter.toLowerCase()),
    );
    if (filter && !list.length) {
      this.notify(tr("无匹配会话", "No matching sessions"));
      return;
    }
    this.showPicker(ctx, list, (agent) => this.select(agent.id));
  }

  private showPicker(
    ctx: FeatureContext,
    list: Agent[],
    onPick: (agent: Agent) => void | Promise<void>,
    scope: "cwd" | "all" = "all",
    initialSelectedSessionId?: string,
    onToggleScope?: (id: string) => void,
  ) {
    list.sort(
      (a, b) => Number(this.pinned.has(b.id)) - Number(this.pinned.has(a.id)),
    );
    ctx.show(
      new SessionPickerComponent({
        sessions: list.map((a) => ({
          id: a.id,
          title:
            (this.pinned.has(a.id) ? "↑ " : "") +
            (this.favorites.has(a.id) ? "★ " : "") +
            name(a),
          work_dir: flat(a.cwd),
          updated_at: a.updatedAt ? Date.parse(a.updatedAt) : 0,
        })),
        loading: false,
        currentSessionId: this.session.id,
        scope,
        initialSelectedSessionId,
        onToggleScope,
        showTabs: false,
        layout: { maxBodyRows: Math.max(3, ctx.terminal.rows - 11) },
        requestRender: () => ctx.ui.requestRender(),
        onSelect: ({ id }) => {
          if (!ctx.current()) return;
          ctx.show();
          const agent = this.session.agents.find((a) => a.id === id);
          if (agent) return onPick(agent);
          this.notify(tr("会话已关闭", "Session closed"));
        },
        onCancel: () => ctx.show(),
      }),
    );
  }

  cycle(direction: number, pending = false) {
    const list = pending
      ? this.session.agents.filter((a) => a.pendingPermissions.length)
      : this.session.agents;
    if (!list.length) {
      this.notify(
        pending
          ? tr("没有待审批请求", "No pending requests")
          : tr("暂无会话", "No sessions"),
      );
      return;
    }
    const ids = list.map((agent) => agent.id);
    if (!pending && this.hasDraft()) ids.push("");
    const pos = ids.indexOf(this.session.id);
    const start = pos < 0 && direction < 0 ? 0 : pos;
    this.select(ids[(start + direction + ids.length) % ids.length]);
  }

  toggle(group: "pinned" | "favorites") {
    if (!this.session.active)
      throw Error(tr("请先选择会话", "Select a session"));
    const set = this[group],
      add =
        this.host.store?.toggle(this.session.id, group) ??
        !set.has(this.session.id);
    if (add) set.add(this.session.id);
    else set.delete(this.session.id);
    this.notify(
      (group === "pinned" ? "/pin" : "/favorite") +
        " · " +
        (add ? "on" : "off"),
    );
  }

  find(arg: string) {
    const query = arg.toLowerCase();
    const target = this.session.agents.find((a) =>
      [a.id, a.cwd, name(a)].some((s) => s.toLowerCase().includes(query)),
    );
    if (!target || !query)
      throw Error(
        tr(
          "未找到会话，请输入标题、路径或 ID",
          "No matching session. Enter a title, path or ID.",
        ),
      );
    this.select(target.id);
  }
}
