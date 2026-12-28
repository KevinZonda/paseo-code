import { approvalKey, approvalPanel } from "../ui/approval.ts";
import type { Agent, Host } from "../core/model.ts";
import type { FeatureContext } from "./feature.ts";
import type { Session } from "../core/session.ts";
import { tr } from "../core/locale.ts";

type Request = Agent["pendingPermissions"][number];

export class ApprovalController {
  private answering = new Set<string>();
  private pending?: { ctx: FeatureContext; request: Request; id: string };
  constructor(private session: Session) {}
  get request() {
    return this.pending?.request;
  }
  reset() {
    this.pending = undefined;
  }
  close() {
    const live = this.pending;
    this.reset();
    if (!live?.ctx.current()) return;
    live.ctx.show();
    live.ctx.refresh();
    live.ctx.ui.scrollToBottom();
  }
  open(ctx: FeatureContext, request: Request) {
    const id = this.session.id;
    if (this.answering.has(id)) return;
    const live = { ctx, request, id };
    this.pending = live;
    ctx.show(
      approvalPanel(
        request,
        ctx.terminal.rows,
        (response) => this.answer(live, response),
        () => {
          if (this.pending === live) this.close();
        },
        ctx.notify,
        (panel) => {
          if (this.pending === live) ctx.show(panel);
        },
      ),
    );
    ctx.refresh();
    ctx.ui.scrollToTop();
  }
  key(data: string) {
    const live = this.pending;
    return live
      ? approvalKey(live.request, data, (response) =>
          this.answer(live, response),
        )
      : false;
  }
  private answer(
    live: NonNullable<ApprovalController["pending"]>,
    response: Parameters<Host["answer"]>[2],
  ) {
    const { ctx, id, request } = live;
    if (
      !ctx.current() ||
      this.pending !== live ||
      this.session.id !== id ||
      this.answering.has(id)
    )
      return;
    const latest = this.session.active?.pendingPermissions.find(
      (p) => p.id === request.id,
    );
    if (!latest || JSON.stringify(latest) !== JSON.stringify(request)) {
      this.close();
      ctx.notify(
        tr(
          "请求已变更，请重新查看",
          "Request changed. Please review it again.",
        ),
      );
      return;
    }
    this.answering.add(id);
    this.close();
    void ctx.host
      .answer(id, request.id, response)
      .then(() => ctx.notify(tr("已提交审批结果", "Response sent")), ctx.error)
      .finally(() => this.answering.delete(id));
  }
}
