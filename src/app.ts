import {
  ProcessTerminal,
  getImageDimensions,
  type Component,
  HStack,
  TuiDomScreen,
  VStack,
  matchesKey,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import { findSession, type Launch } from "./cli.ts";
import { clipboard } from "./clipboard.ts";
import {
  errorText,
  lastReply,
  lastCode,
  type Agent,
  type Host,
  type Line,
  type Photo,
} from "./model.ts";
import { flat, help, mint, name, row, sidebar } from "./view.ts";

import { approvalPanel, approvalKey, requestText } from "./approval.ts";
import { type FeatureContext } from "./feature.ts";
import { tr } from "./locale.ts";
import { notifyChanges } from "./notifications.ts";
import { models } from "./models.ts";
import { history } from "./history.ts";
import { tasks } from "./tasks.ts";
import { editDraft, shell } from "./shell-actions.ts";
import { worktree, createWorktree } from "./worktree.ts";
import {
  setMarkdownAltScreenActive,
  setMarkdownRenderRequester,
} from "#/tui/utils/markdown-options";
import { Transcript } from "./transcript.ts";
import { createShell, syncSession } from "./shell.ts";
import { Prompt, commandName, configureEditor } from "./editor.ts";
import {
  MoonLoader,
  ActivityPaneComponent,
  type Composer,
  type TUIState,
  setEditorSlot,
  SessionPickerComponent,
  currentTheme,
  installTerminalThemeTracking,
  getBuiltInPalette,
} from "./kimi.ts";
import {
  readSettings,
  preferenceMenu,
  paletteFor,
  saveSettings,
  type Preferences,
} from "./preferences.ts";

type Command = (ctx: FeatureContext, cmd: string, arg: string) => Promise<void>;
const commands = new Map<string, Command>();
for (const cmd of ["/model", "/effort", "/permission", "/plan", "/new"])
  commands.set(cmd, models);
for (const cmd of ["/search", "/undo", "/export"]) commands.set(cmd, history);
for (const cmd of ["/tasks", "/queue", "/title", "/usage", "/status"])
  commands.set(cmd, tasks);
commands.set("/worktree", (ctx, _, arg) => worktree(ctx, arg));

interface Draft {
  editor: Prompt;
  photos: { placeholder: string; id: number; image: Photo }[];
  busy: boolean;
}

const blank: Line[] = [];
const waiting = (text: string): Line[] => [{ role: "note", text }];

export class App {
  readonly ui: TuiDomScreen;
  private state: TUIState;
  private editor: Composer;
  private transcript: Transcript;
  private queueStop?: () => void;
  private side?: Component;
  private queue: string[] = [];
  private panel?: Component;
  private settings: Preferences;
  private detected: "dark" | "light" = "dark";
  private stopTracking?: () => void;
  private loader?: MoonLoader;
  private saving = false;
  private answering = new Set<string>();
  private agents: Agent[] = [];
  private drafts = new Map<string, Draft>();
  private id = "";
  private preferred?: string;
  private rows: Line[] = [];
  private notice = "";
  private approval?: Agent["pendingPermissions"][number];
  private operation = 0;
  private stopping = new Set<string>();
  private showingHelp = false;
  private unsubscribe?: () => void;
  private stopped = false;
  private tick?: NodeJS.Timeout;
  private ready = false;
  private quitArmed = false;
  private lastState = "";
  private clearTimer?: NodeJS.Timeout;

  constructor(
    private terminal: Terminal,
    private host: Host,
    private exit: () => void,
    private clipIO = clipboard,
    private launch?: Launch,
  ) {
    let warning: unknown;
    this.settings = readSettings((e) => {
      warning = e;
    });
    const shell = createShell(terminal, this.settings);
    this.rows = waiting(tr("正在读取会话…", "Loading sessions…"));
    this.ui = shell.ui;
    this.state = shell.state;
    this.editor = shell.editor;
    this.transcript = new Transcript(this.ui, this.state);
    this.transcript.onOlder = () => {
      if (this.id && !this.stopped && !this.approval && !this.showingHelp)
        void this.host.older?.(this.id).catch(this.error);
    };
    configureEditor(this.editor, this.host, this.active);
    this.state.notifyPanel.onReturnFocus = (key) => {
      this.ui.setFocus(this.editor);
      if (key && !this.key(key)) this.editor.typeKey(key);
      this.ui.requestRender();
    };
    this.editor.onCtrlD = () => this.quit();
    this.editor.onToggleToolExpand = () => {
      this.transcript.container.toggleToolOutputExpansion();
    };
    this.editor.onPasteImage = async () => {
      await this.photo();
      return true;
    };
    this.editor.onSubmit = (text) => {
      if (this.panel || this.draft().busy) return;
      this.editor.addToHistory(text);
      void this.submit(text);
    };
    this.draft().editor.attach(this.editor);
    if (warning) this.error(warning);
    let targets: (string | undefined)[] = [];
    const side = row((w) => {
      const pane = sidebar(
        this.agents,
        this.id,
        w,
        Math.max(1, this.transcript.view.viewportRows || terminal.rows - 6),
      );
      targets = pane.targets;
      return pane.lines;
    });
    side.handleMouse = (event) => {
      if (
        this.ready &&
        !this.panel &&
        event.type === "click" &&
        event.button === "left" &&
        targets[event.y]
      ) {
        this.select(targets[event.y]!);
        return { handled: true };
      }
    };
    this.side = side;
    if (this.settings.sidebar) this.layoutSidebar();
    this.ui.addInputListener((data) =>
      this.key(data) ? { consume: true } : undefined,
    );
    this.showPanel();
    this.transcript.set(this.rows);
  }
  private get active() {
    return this.agents.find((a) => a.id === this.id);
  }
  private draft() {
    let draft = this.drafts.get(this.id);
    if (!draft) {
      const id = this.id;
      draft = { editor: new Prompt(), photos: [], busy: false };
      this.drafts.set(id, draft);
    }
    return draft;
  }
  private layoutSidebar() {
    const root = this.ui.getLayoutRoot();
    const dock = this.state.dockContainer;
    if (!(root instanceof VStack) || !dock || !this.side) return;
    const transcript = this.transcript.view;
    // Keep Kimi's root identity, layout effects, scroll tracking and dock.
    root.clear();
    root.addChild(
      this.settings.sidebar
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
    this.ui.requestRender(true);
  }
  private refreshHint() {
    const a = this.active;
    const state = this.host.state();
    const status =
      state === "connected"
        ? tr("已连接", "Connected")
        : state === "demo"
          ? tr("离线演示", "Demo")
          : flat(state);
    const parts = [status, a ? name(a) : "Paseo"];

    this.state.footer.setTransientHint(this.notice ? flat(this.notice) : null);
    this.state.footer.setWarningHint(
      this.showingHelp
        ? tr("Esc 返回对话", "Esc to return")
        : parts.join(" · "),
    );
  }
  private refreshDock() {
    const {
      activityContainer,
      queueContainer,
      queuePane,
      notifyPanelContainer,
      notifyPanel,
    } = this.state;
    const running = this.active?.status === "running";
    if (running && !this.loader) {
      this.loader = new MoonLoader(
        this.ui,
        "moon",
        mint,
        tr("运行中", "Running"),
      );
      this.state.activitySpinner = { instance: this.loader, style: "moon" };
      activityContainer.addChild(
        new ActivityPaneComponent({
          mode: "waiting",
          spinner: this.loader,
          tip: tr("/steer 追加消息", "/steer to follow up"),
        }),
      );
    } else if (!running && this.loader) {
      activityContainer.clear();
      this.loader.dispose();
      this.loader = undefined;
      this.state.activitySpinner = null;
    }
    this.state.queuedMessages = this.queue.map((text) => ({
      text: flat(text),
    }));
    queuePane.setOptions({
      messages: this.state.queuedMessages,
      isCompacting: false,
      isStreaming: running,
      canSteerImmediately: false,
    });
    if (this.queue.length && !queueContainer.children.length)
      queueContainer.addChild(queuePane);
    if (!this.queue.length) queueContainer.clear();
    const pending = this.active?.pendingPermissions[0];
    if (pending && !this.approval) {
      notifyPanel.upsert({
        id: "permission",
        agentId: this.id,
        agentName: "Paseo",
        time: Date.now(),
        text:
          tr("Ctrl+G 审批 · ", "Ctrl+G Review · ") +
          flat(pending.title || pending.name),
      });
      if (!notifyPanelContainer.children.length)
        notifyPanelContainer.addChild(notifyPanel);
    } else {
      if (notifyPanel.focused) this.ui.setFocus(this.panel ?? this.editor);
      notifyPanel.remove("permission");
      notifyPanelContainer.clear();
    }
    this.refreshHint();
  }
  private notify = (msg: string) => {
    if (this.stopped) return;
    clearTimeout(this.clearTimer);
    this.notice = msg;
    this.refreshHint();
    this.ui.requestRender();
    this.clearTimer = setTimeout(() => {
      this.notice = "";
      this.quitArmed = false;
      this.refreshHint();
      this.ui.requestRender();
    }, 4500);
  };
  private error = (e: unknown) => this.notify(errorText(e));
  private async disposePanel() {
    if (
      this.panel &&
      "dispose" in this.panel &&
      typeof this.panel.dispose === "function"
    )
      return this.panel.dispose();
  }
  private showPanel(panel?: Component) {
    this.operation++;
    if (this.panel !== panel) void this.disposePanel().catch(this.error);
    this.panel = panel;
    const view = panel ?? this.editor;
    setEditorSlot(this.state, view);
    this.ui.setFocus(view);
    this.ui.requestRender();
  }
  private sessions() {
    this.showPanel(
      new SessionPickerComponent({
        sessions: this.agents.map((a) => ({
          id: a.id,
          title: name(a),
          work_dir: flat(a.cwd),
          updated_at: a.updatedAt ? Date.parse(a.updatedAt) : 0,
        })),
        loading: false,
        currentSessionId: this.id,
        scope: "all",
        showTabs: false,
        layout: { maxBodyRows: Math.max(3, this.terminal.rows - 11) },
        requestRender: () => this.ui.requestRender(),
        onSelect: ({ id }) => {
          this.showPanel();
          if (this.agents.some((a) => a.id === id)) this.select(id);
          else this.notify(tr("会话已关闭", "Session closed"));
        },
        onCancel: () => this.showPanel(),
      }),
    );
  }
  private menu(section = "") {
    this.showPanel(
      preferenceMenu(
        this.settings,
        section,
        this.terminal.rows,
        () => this.showPanel(),
        (patch) => {
          this.showPanel();
          void this.updateSettings(patch).catch(this.error);
        },
        (key) => this.menu(key),
      ),
    );
  }
  private async updateSettings(patch?: Partial<Preferences>) {
    if (this.saving) return;
    this.saving = true;
    try {
      const next = { ...this.settings, ...patch };
      const palette = await paletteFor(next.theme, this.detected);
      if (this.stopped) return;
      if (patch) saveSettings(next);
      const changed = this.settings.sidebar !== next.sidebar;
      const relocalize = next.language !== this.settings.language;
      this.settings = next;
      if (changed) this.layoutSidebar();
      syncSession(this.state, this.active, next);
      currentTheme.setPalette(
        next.theme === "auto" ? getBuiltInPalette(this.detected) : palette,
      );
      this.ui.setCopyOnSelect(next.copyOnSelect);
      this.ui.setWheelScrollLines(next.wheelScrollLines);
      this.transcript.container.setPresentationOptions({
        ...next,
        fullscreen: true,
      });
      if (relocalize) {
        configureEditor(this.editor, this.host, this.active);
        this.display();
      }
      this.redraw();
    } finally {
      this.saving = false;
    }
  }
  private redraw() {
    this.transcript.container.invalidate();
    this.editor.invalidate();
    this.state.footer.invalidate();
    this.panel?.invalidate();
    this.ui.requestRender(true);
  }
  private closeApproval() {
    this.approval = undefined;
    this.showPanel();
    this.display();
    this.ui.scrollToBottom();
  }
  private answer(
    id: string,
    request: NonNullable<App["approval"]>,
    response: Parameters<Host["answer"]>[2],
  ) {
    if (
      this.stopped ||
      this.id !== id ||
      this.approval !== request ||
      this.answering.has(id)
    )
      return;
    const latest = this.active?.pendingPermissions.find(
      (p) => p.id === request.id,
    );
    if (!latest || JSON.stringify(latest) !== JSON.stringify(request)) {
      this.closeApproval();
      this.notify(
        tr(
          "请求已变更，请重新查看",
          "Request changed. Please review it again.",
        ),
      );
      return;
    }
    this.answering.add(id);
    this.closeApproval();
    void this.host
      .answer(id, request.id, response)
      .then(() => {
        if (this.id === id && !this.stopped)
          this.notify(tr("已提交审批结果", "Response sent"));
      }, this.error)
      .finally(() => this.answering.delete(id));
  }
  private openApproval(p: NonNullable<App["approval"]>) {
    const id = this.id;
    this.approval = p;
    this.showingHelp = false;
    this.showPanel(
      approvalPanel(
        p,
        this.terminal.rows,
        (response) => this.answer(id, p, response),
        () => this.closeApproval(),
        this.notify,
        (panel) => {
          if (this.approval === p) this.showPanel(panel);
        },
      ),
    );
    this.display();
    this.ui.scrollToTop();
  }
  private display() {
    syncSession(this.state, this.active, this.settings);
    const p = this.active?.pendingPermissions.find(
      (p) => p.id === this.approval?.id,
    );
    if (this.approval && !p) {
      this.approval = undefined;
      this.showPanel();
      this.ui.scrollToBottom();
    }
    let content = this.rows;
    if (p) content = waiting(requestText(p));
    else if (this.showingHelp) content = help;
    else if (!this.rows.length)
      content = waiting(
        this.id
          ? tr(
              "尚无消息，输入内容开始对话。",
              "No messages yet. Type to start a conversation.",
            )
          : (this.launch ? flat(this.launch.cwd) + " · " : "") +
              tr(
                "输入 /new 选择模型新建会话，或按 F3 选择会话。",
                "Type /new to choose a model or press F3 to open a session.",
              ),
      );
    this.transcript.set(content, this.active?.cwd, !p && !this.showingHelp);
    this.refreshDock();
    this.ui.requestRender();
  }
  private select(id: string, force = false) {
    if (this.stopped || (!force && id === this.id)) return;
    this.preferred = undefined;
    this.unsubscribe?.();
    this.queueStop?.();
    this.queueStop = undefined;
    this.queue = [];
    this.transcript.clear();
    this.draft().editor.detach(this.editor, this.state.promptHistory.entries);
    this.id = id;
    this.draft().editor.attach(this.editor);
    configureEditor(this.editor, this.host, this.active);
    this.state.notifyPanel.clearUpdates();

    this.showingHelp = false;
    this.approval = undefined;
    this.notice = "";
    this.rows = id
      ? waiting(tr("正在载入时间线…", "Loading conversation…"))
      : blank;
    this.showPanel();
    this.display();
    this.ui.scrollToBottom();
    if (id)
      this.queueStop = this.host.watchQueue?.(
        id,
        (items) => {
          if (this.stopped || id !== this.id) return;
          this.queue = items;
          this.refreshDock();
          this.ui.requestRender();
        },
        (e) => {
          if (!this.stopped && this.id === id) this.error(e);
        },
      );
    if (id)
      this.unsubscribe = this.host.watch(
        id,
        (rows) => {
          if (this.stopped || this.id !== id) return;
          this.rows = rows.length ? rows : blank;
          this.display();
        },
        (e) => {
          if (this.stopped || this.id !== id) return;
          this.rows = [
            {
              role: "error",
              text:
                errorText(e) + tr(" · /refresh 重试", " · /refresh to retry"),
            },
          ];
          this.display();
        },
      );
  }
  private cycle(direction: number, pending = false) {
    const list = pending
      ? this.agents.filter((a) => a.pendingPermissions.length)
      : this.agents;
    if (!list.length) {
      this.notify(
        pending
          ? tr("没有待审批请求", "No pending requests")
          : tr("暂无会话", "No sessions"),
      );
      return;
    }
    const pos = list.findIndex((a) => a.id === this.id);
    this.select(list[(pos + direction + list.length) % list.length].id);
  }
  private key(data: string): boolean {
    if (matchesKey(data, "ctrl+c") && this.ui.hasActiveSelection()) {
      void this.ui.copyActiveSelectionToClipboard();
      return true;
    }
    if (matchesKey(data, "ctrl+q") || matchesKey(data, "ctrl+c")) {
      this.quit();
      return true;
    }
    if (!this.ready) return true;
    this.quitArmed = false;
    if (this.panel) {
      if (matchesKey(data, "escape")) {
        if (this.approval) this.closeApproval();
        else this.showPanel();
        return true;
      }
      const request = this.approval;
      if (request) {
        const id = this.id;
        return approvalKey(request, data, (response) =>
          this.answer(id, request, response),
        );
      }
      return false;
    }
    if (this.state.notifyPanel.focused && !matchesKey(data, "ctrl+g"))
      return false;
    if (matchesKey(data, "ctrl+n") && this.state.notifyPanel.canFocus()) {
      this.ui.setFocus(this.state.notifyPanel);
      this.ui.requestRender();
      return true;
    }
    if (
      this.editor.isShowingAutocomplete() &&
      (matchesKey(data, "escape") ||
        matchesKey(data, "tab") ||
        matchesKey(data, "shift+tab"))
    )
      return false;
    // Search overlays handle Esc themselves. Only interrupt from the composer.
    if (
      this.ui.getFocusedComponent() !== this.editor &&
      !this.state.notifyPanel.focused
    )
      return false;
    if (
      matchesKey(data, "escape") &&
      !this.showingHelp &&
      this.active?.status === "running"
    ) {
      void this.interrupt().catch(this.error);
      return true;
    }
    if (matchesKey(data, "escape") || matchesKey(data, "f1")) {
      this.showingHelp = !this.showingHelp && matchesKey(data, "f1");
      this.display();
      if (this.showingHelp) this.ui.scrollToTop();
      else this.ui.scrollToBottom();
      return true;
    }
    if (matchesKey(data, "f3")) {
      this.sessions();
      return true;
    }
    if (matchesKey(data, "f2")) {
      this.menu();
      return true;
    }
    if (matchesKey(data, "ctrl+b")) {
      void this.updateSettings({ sidebar: !this.settings.sidebar }).catch(
        this.error,
      );
      return true;
    }
    if (matchesKey(data, "tab")) {
      this.cycle(1);
      return true;
    }
    if (matchesKey(data, "shift+tab")) {
      this.cycle(-1);
      return true;
    }
    if (matchesKey(data, "ctrl+p")) {
      this.cycle(1, true);
      return true;
    }
    if (matchesKey(data, "ctrl+g")) {
      const p = this.active?.pendingPermissions[0];
      if (!p)
        this.notify(
          tr("当前会话没有待审批请求", "No pending request in this session"),
        );
      else if (!this.answering.has(this.id)) this.openApproval(p);
      return true;
    }
    if (this.showingHelp) return true;
    if (matchesKey(data, "alt+c") || matchesKey(data, "alt+b")) {
      void this.copy(matchesKey(data, "alt+b")).catch(this.error);
      return true;
    }
    if (process.platform === "win32" && matchesKey(data, "ctrl+v")) {
      void this.photo();
      return true;
    }
    if (this.draft().busy) return true;
    if (matchesKey(data, "ctrl+e")) {
      void editDraft(this.context()).catch(this.error);
      return true;
    }
    if (matchesKey(data, "ctrl+s")) {
      const draft = this.editor.getExpandedText().trim();
      if (draft) {
        this.editor.setText("");
        this.editor.addToHistory(draft);
        void this.submit("/steer " + draft);
      }
      return true;
    }
    return false;
  }
  private async interrupt() {
    const agent = this.active;
    if (!agent || agent.status !== "running")
      throw Error(tr("当前没有运行中的任务", "No active turn"));
    if (this.stopping.has(agent.id)) return;
    this.stopping.add(agent.id);
    try {
      if (this.host.daemon) await this.host.daemon.cancelAgent(agent.id);
      else if (this.host.state() === "demo") {
        agent.status = "idle";
        this.display();
      } else
        throw Error(
          tr("此主机不支持中断", "Interrupt unavailable on this host"),
        );
      if (!this.stopped && agent.id === this.id)
        this.notify(tr("已请求停止", "Stop requested"));
    } finally {
      this.stopping.delete(agent.id);
    }
  }
  // A slow picker or command must never act on a different session. A feature
  // can replace its own panel, but user navigation revokes its callbacks.
  private context(): FeatureContext {
    let token = ++this.operation;
    const current = () => !this.stopped && token === this.operation;
    return {
      host: this.host,
      agent: this.active,
      cwd: this.active?.cwd ?? this.launch?.cwd ?? process.cwd(),
      rows: this.rows,
      ui: this.ui,
      editor: this.editor,
      terminal: this.terminal,
      current,
      stopped: () => this.stopped,
      show: (panel) => {
        if (current()) {
          this.showPanel(panel);
          token = this.operation;
        }
      },
      notify: (text) => {
        if (current()) this.notify(text);
      },
      error: (e) => {
        if (current()) this.error(e);
      },
      refresh: () => {
        if (current()) this.display();
      },
      create: async (provider, cwd) => {
        if (!current()) return;
        const created = await this.host.create(provider, cwd);
        if (!current()) return;
        if (this.agents.some((a) => a.id === created)) this.select(created);
        else this.preferred = created;
      },
      openDirectory: (cwd) => {
        if (!current()) return;
        this.launch = { cwd };
        this.select(findSession(this.agents, this.launch)?.id ?? "", true);
      },
    };
  }
  private quit() {
    const unsaved = [...this.drafts.values()].some(
      (d) => d.busy || d.editor.getText(),
    );
    if (unsaved && !this.quitArmed) {
      this.quitArmed = true;
      this.notify(
        tr(
          "还有草稿或操作未完成，再按一次 Ctrl+Q 退出并放弃草稿",
          "Unsaved drafts or actions in progress. Press Ctrl+Q again to discard and exit.",
        ),
      );
    } else this.exit();
  }
  private async photo() {
    const d = this.draft();
    if (d.busy || !this.active) {
      this.notify(
        tr(
          "请先选择空闲的输入框",
          "Select a session with an available composer",
        ),
      );
      return;
    }
    d.busy = true;
    try {
      const image = await this.clipIO.image();
      if (this.stopped) return;
      const size = getImageDimensions(image.data, image.mimeType);
      const media = this.state.imageStore.addImage(
        Buffer.from(image.data, "base64"),
        image.mimeType,
        size?.widthPx ?? 0,
        size?.heightPx ?? 0,
      );
      d.photos.push({ id: media.id, placeholder: media.placeholder, image });
      if (d === this.draft())
        this.editor.insertTextAtCursor(media.placeholder + " ");
      else d.editor.append(media.placeholder + " ");
      if (d === this.draft())
        this.notify(
          tr(
            "已附加图片 · /clear-images 移除",
            "Image attached · /clear-images to remove",
          ),
        );
    } catch (e) {
      this.error(e);
    } finally {
      d.busy = false;
      this.ui.requestRender();
    }
  }
  private async copy(code: boolean) {
    const text = lastReply(this.rows);
    const content = code ? lastCode(text) : text;
    if (!content) throw Error(tr("没有可复制的内容", "Nothing to copy"));
    this.notify(await this.clipIO.copy(content));
  }
  private clearImages(d: Draft) {
    this.state.imageStore.removeMany(d.photos.map((p) => p.id));
    d.photos = [];
  }
  private async submit(input: string) {
    const d = this.draft(),
      id = this.id;
    const photos = d.photos.filter((p) => input.includes(p.placeholder));
    for (const p of d.photos)
      if (!photos.includes(p)) this.state.imageStore.remove(p.id);
    d.photos = photos;
    const raw = photos
      .reduce((text, p) => text.replaceAll(p.placeholder, ""), input)
      .trim();
    if (!raw && !photos.length) {
      this.clearImages(d);
      return;
    }
    this.notice = "";
    const [word, ...args] = raw.split(/\s+/);
    const cmd = commandName(word);
    const arg = raw.slice(word.length).trim();
    try {
      if (cmd === "/stop") return await this.interrupt();
      if (cmd === "/language" || cmd === "/notifications") {
        const key = cmd.slice(1);
        if (!arg) this.menu(key);
        else if (cmd === "/language" && (arg === "zh" || arg === "en"))
          await this.updateSettings({ language: arg });
        else if (cmd === "/notifications" && (arg === "on" || arg === "off"))
          await this.updateSettings({ notifications: arg === "on" });
        else
          throw Error(
            cmd === "/language" ? "/language zh|en" : "/notifications on|off",
          );
        return;
      }
      if (cmd === "/edit") return await editDraft(this.context());
      if (raw.startsWith("!") && !raw.startsWith("!!")) {
        if (photos.length)
          throw Error(
            tr("Shell 不支持附件", "Shell commands cannot include attachments"),
          );
        return await shell(this.context(), raw.slice(1).trim());
      }
      if (cmd === "/new" && arg) {
        const [provider] = args;
        if (!provider?.match(/^[^/]+\/.+$/))
          throw Error(
            tr(
              "用法 /new provider/model [目录]",
              "Usage: /new provider/model [directory]",
            ),
          );
        d.busy = true;
        const ctx = this.context();
        return await ctx.create(
          provider,
          arg.slice(provider.length).trim() || ctx.cwd,
        );
      }
      const feature = commands.get(cmd);
      if (feature) {
        d.busy = true;
        return await feature(this.context(), cmd, arg);
      }
      if (cmd === "/resume") {
        this.sessions();
        return;
      }
      if (cmd === "/settings") {
        this.menu();
        return;
      }
      if (cmd === "/theme") {
        if (args.length) await this.updateSettings({ theme: args.join(" ") });
        else this.menu("theme");
        return;
      }
      if (cmd === "/sidebar") {
        await this.updateSettings({ sidebar: !this.settings.sidebar });
        return;
      }
      if (raw === "/quit") {
        this.quit();
        return;
      }
      if (raw === "/help") {
        this.showingHelp = true;
        this.display();
        this.ui.scrollToTop();
        return;
      }
      if (raw === "/refresh") {
        this.select(id, true);
        return;
      }
      if (raw === "/") {
        this.notify(tr("使用 /help 查看本地命令", "Type /help for commands"));
        return;
      }
      if (raw === "/image") {
        await this.photo();
        return;
      }
      if (raw === "/clear-images") {
        this.clearImages(d);
        this.notify(tr("图片已移除", "Images cleared"));
        return;
      }
      if (raw === "/copy" || raw === "/code") {
        await this.copy(raw === "/code");
        return;
      }
      if (cmd === "/find") {
        const query = args.join(" ").toLowerCase();
        const target = this.agents.find((a) =>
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
        return;
      }
      if (!this.active)
        throw Error(tr("请先选择或新建会话", "Choose a session or use /new"));
      if (cmd === "/steer" && !args.length)
        throw Error(tr("用法 /steer 追加内容", "Usage: /steer <message>"));
      const text =
        cmd === "/steer"
          ? raw.slice(6).trimStart()
          : raw.startsWith("//") || raw.startsWith("!!")
            ? raw.slice(1)
            : raw;
      d.busy = true;
      this.ui.requestRender();
      await this.host.send(
        id,
        text,
        photos.map((p) => p.image),
        cmd === "/steer" ? "steer" : "queue",
      );
      this.clearImages(d);
      if (id === this.id) {
        this.ui.scrollToBottom();
        this.notify(tr("已提交", "Sent"));
      }
    } catch (e) {
      if (!["/copy", "/code"].includes(raw)) d.editor.setText(input);
      this.error(e);
    } finally {
      // A local command may have consumed an otherwise unsent attachment.
      if (photos.length && !d.editor.getText() && d.photos === photos)
        d.editor.setText(photos.map((p) => p.placeholder).join(" ") + " ");
      d.busy = false;
      if (!this.stopped) {
        this.refreshHint();
        this.ui.requestRender();
      }
    }
  }
  async start() {
    this.ui.start();
    try {
      await this.updateSettings();
    } catch (e) {
      this.settings.theme = "auto";
      await this.updateSettings();
      this.error(e);
    }
    if (this.terminal instanceof ProcessTerminal)
      this.stopTracking = installTerminalThemeTracking(
        this.ui,
        (mode) => {
          this.detected = mode;
          if (this.settings.theme === "auto")
            currentTheme.setPalette(getBuiltInPalette(mode));
          this.redraw();
        },
        (bg) => currentTheme.setTerminalBackground(bg),
      );
    this.tick = setInterval(() => {
      const state = this.host.state();
      if (state !== this.lastState) {
        this.lastState = state;
        this.refreshHint();
        this.ui.requestRender();
      }
    }, 750);
    await this.host.connect((agents) => {
      if (this.stopped) return;
      if (this.ready) notifyChanges(this.state, this.agents, agents);
      const groups = new Map<string, Agent[]>();
      for (const a of agents) {
        if (!groups.has(a.cwd)) groups.set(a.cwd, []);
        groups.get(a.cwd)!.push(a);
      }
      this.agents = [...groups.values()].flat();
      if (!this.ready) return;
      if (this.preferred && this.agents.some((a) => a.id === this.preferred)) {
        this.select(this.preferred);
      } else if (this.id && !this.active) this.select("");
      this.display();
    }, this.error);
    if (this.stopped) return;
    const launch = this.launch;
    if (launch?.worktree !== undefined) {
      launch.cwd = await createWorktree(
        this.host,
        launch.cwd,
        launch.worktree,
        launch.worktreeBase,
      );
      if (this.stopped) return;
    }
    const id = launch?.model
      ? await this.host.create(launch.model, launch.cwd)
      : (launch ? findSession(this.agents, launch) : this.agents[0])?.id;
    if (this.stopped) return;
    this.ready = true;
    // The create response and the catalog update may arrive in either order.
    if (id && !this.agents.some((a) => a.id === id)) this.preferred = id;
    else this.select(id ?? "", true);
    if (launch?.session === "") this.sessions();
    else if (launch?.worktree !== undefined && !id)
      await models(this.context(), "/new", "").catch(this.error);
  }
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.tick);
    clearTimeout(this.clearTimer);
    setMarkdownAltScreenActive(false);
    setMarkdownRenderRequester(() => {});
    this.stopTracking?.();
    const disposing = this.disposePanel();
    this.state.imageStore.clear();
    this.loader?.dispose();
    this.state.footer.dispose();
    this.queueStop?.();
    this.transcript.clear();
    this.ui.stop({ preserveScreen: true });
    this.unsubscribe?.();
    try {
      await disposing;
    } finally {
      await this.host.close();
    }
  }
}
