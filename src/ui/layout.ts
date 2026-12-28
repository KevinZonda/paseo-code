import {
  type Component,
  HStack,
  VStack,
  type TuiDomScreen,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import {
  GutterContainer,
  MoonLoader,
  ActivityPaneComponent,
  setEditorSlot,
  type TUIState,
  type Composer,
} from "./kimi.ts";
import type { Session } from "../core/session.ts";
import type { Line } from "../core/model.ts";
import type { Transcript } from "./transcript.ts";
import { row, sidebar, mint, flat, clip } from "./view.ts";
import { tr } from "../core/locale.ts";
import { minSidebarWidth } from "./preferences.ts";

const minTranscriptWidth = 58;

export class Layout {
  private side: Component;
  private columns = new HStack();
  private dragging = false;
  private loader?: MoonLoader;
  constructor(
    private ui: TuiDomScreen,
    private state: TUIState,
    private transcript: Transcript,
    private session: Session,
    terminal: Terminal,
    select: (id: string) => void,
    private sidebarWidth: number,
    saveWidth: (width: number) => void,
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
      const divider = event.x === event.width - 1;
      if (event.type === "press") {
        this.dragging = divider && event.button === "left";
        if (this.dragging) return { capture: true, render: false };
      }
      if (this.dragging && event.type === "drag") {
        const width = Math.max(
          minSidebarWidth,
          Math.min(event.screenX + 1, terminal.columns - minTranscriptWidth),
        );
        if (width === this.sidebarWidth) return { handled: true, render: false };
        this.resizeSidebar(width);
        return { handled: true };
      }
      if (this.dragging && event.type === "release") {
        this.dragging = false;
        saveWidth(this.sidebarWidth);
        return { handled: true };
      }
      if (
        event.type === "click" &&
        event.button === "left" &&
        !divider &&
        targets[event.y]
      ) {
        select(targets[event.y]!);
        return { handled: true };
      }
    };
    this.side = side;
    this.resizeSidebar(this.sidebarWidth);
  }
  private resizeSidebar(width: number) {
    this.sidebarWidth = width;
    this.columns.clear();
    this.columns.addChild(this.side, {
      basis: width,
      minSize: minSidebarWidth,
      visible: (v) => v.width >= 88,
    });
    // Let the sidebar shrink first, retaining the preferred width for wider terminals.
    this.columns.addChild(this.transcript.view, {
      basis: minTranscriptWidth,
      grow: 1,
      shrink: 0,
    });
  }
  setSidebar(enabled: boolean) {
    const root = this.ui.getLayoutRoot();
    const dock = this.state.dockContainer;
    if (!(root instanceof VStack) || !dock) return;
    const transcript = this.transcript.view;
    this.dragging = false;
    // Keep Kimi's root identity, layout effects, scroll tracking and dock.
    root.clear();
    root.addChild(
      enabled ? this.columns : transcript,
      { basis: 0, grow: 1, shrink: 1, minSize: 1 },
    );
    root.addChild(dock, { basis: "auto", grow: 0, shrink: 1, minSize: 1 });
    this.ui.requestRender();
  }

  setEditor(view: Component | Composer) {
    setEditorSlot(this.state, view);
    // Keep the gap outside the scrollable transcript and the composer's overlays.
    const { editorContainer, editor } = this.state;
    if (editorContainer instanceof GutterContainer)
      editorContainer.element().style.paddingTop = view === editor ? 1 : 0;
    this.ui.setFocus(view);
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
