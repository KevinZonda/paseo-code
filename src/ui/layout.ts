import {
  type Component,
  HStack,
  VStack,
  type TuiDomScreen,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import {
  MoonLoader,
  ActivityPaneComponent,
  type TUIState,
  type Composer,
} from "./kimi.ts";
import type { Session } from "../core/session.ts";
import type { Line } from "../core/model.ts";
import type { Transcript } from "./transcript.ts";
import { row, sidebar, mint, flat, clip } from "./view.ts";
import { tr } from "../core/locale.ts";

export class Layout {
  private side: Component;
  private loader?: MoonLoader;
  constructor(
    private ui: TuiDomScreen,
    private state: TUIState,
    private transcript: Transcript,
    private session: Session,
    terminal: Terminal,
    select: (id: string) => void,
  ) {
    let targets: (string | undefined)[] = [];
    const side = row((w) => {
      const pane = sidebar(
        session.agents,
        session.id,
        w,
        Math.max(1, this.transcript.view.viewportRows || terminal.rows - 6),
      );
      targets = pane.targets;
      return pane.lines;
    });
    side.handleMouse = (event) => {
      if (
        event.type === "click" &&
        event.button === "left" &&
        targets[event.y]
      ) {
        select(targets[event.y]!);
        return { handled: true };
      }
    };
    this.side = side;
  }
  setSidebar(enabled: boolean) {
    const root = this.ui.getLayoutRoot();
    const dock = this.state.dockContainer;
    if (!(root instanceof VStack) || !dock) return;
    const transcript = this.transcript.view;
    // Keep Kimi's root identity, layout effects, scroll tracking and dock.
    root.clear();
    root.addChild(
      enabled
        ? new HStack([
            {
              component: this.side,
              basis: 29,
              shrink: 0,
              visible: (v) => v.width >= 88,
            },
            { component: transcript, basis: 0, grow: 1, minSize: 1 },
          ])
        : transcript,
      { basis: 0, grow: 1, shrink: 1, minSize: 1 },
    );
    root.addChild(dock, { basis: "auto", grow: 0, shrink: 1, minSize: 1 });
    this.ui.requestRender();
  }

  refreshDock(
    queue: string[],
    approval: boolean,
    focus: Component | Composer,
    rows: Line[],
  ) {
    const {
      activityContainer,
      queueContainer,
      queuePane,
      notifyPanelContainer,
      notifyPanel,
    } = this.state;
    const running = this.session.active?.status === "running";
    if (running && !this.loader) {
      this.loader = new MoonLoader(this.ui, "moon", mint);
      this.state.activitySpinner = { instance: this.loader, style: "moon" };
      activityContainer.addChild(
        new ActivityPaneComponent({
          mode: "waiting",
          spinner: this.loader,
          tip: tr(
            "Ctrl+S 追加指令 · Ctrl+C 中断",
            "Ctrl+S to steer · Ctrl+C to stop",
          ),
        }),
      );
    } else if (!running && this.loader) {
      activityContainer.clear();
      this.loader.dispose();
      this.loader = undefined;
      this.state.activitySpinner = null;
    }
    if (this.loader) {
      const turnId = this.session.active?.activeTurn?.turnId;
      const current = turnId
        ? rows.findLast((line) => line.turnId === turnId)
        : undefined;
      const tool = current?.tool;
      const label =
        tool?.status === "running"
          ? tr("正在执行 ", "Running ") + clip(flat(tool.name), 40)
          : tr("运行中", "Running");
      if (label !== this.loader.currentLabel) this.loader.setLabel(label);
    }
    this.state.queuedMessages = queue.map((text) => ({
      text: flat(text),
    }));
    queuePane.setOptions({
      messages: this.state.queuedMessages,
      isCompacting: false,
      isStreaming: running,
      canSteerImmediately: false,
    });
    if (queue.length && !queueContainer.children.length)
      queueContainer.addChild(queuePane);
    if (!queue.length) queueContainer.clear();
    const pending = this.session.active?.pendingPermissions[0];
    if (pending && !approval) {
      notifyPanel.upsert({
        id: "permission",
        agentId: this.session.id,
        agentName: "Paseo",
        time: Date.now(),
        text:
          tr("Ctrl+G 审批 · ", "Ctrl+G Review · ") +
          flat(pending.title || pending.name),
      });
      if (!notifyPanelContainer.children.length)
        notifyPanelContainer.addChild(notifyPanel);
    } else {
      if (notifyPanel.focused) this.ui.setFocus(focus);
      notifyPanel.remove("permission");
      notifyPanelContainer.clear();
    }
  }

  dispose() {
    this.loader?.dispose();
    this.state.footer.dispose();
  }
}
