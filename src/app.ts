import { ApprovalController } from "./features/approval-controller.ts";
import { Layout } from "./ui/layout.ts";
import { shortcut } from "./ui/keyboard.ts";
import { DOUBLE_ESC_WINDOW_MS } from "#/tui/constant/kimi-tui";
import { parseInput } from "./core/commands.ts";
import { bindCommands } from "./features/commands.ts";
import { Session } from "./core/session.ts";
import { Drafts, type FirstPrompt, type SessionPreset } from "./core/drafts.ts";
import { HostSwitcher, type SwitchHost } from "./features/hosts.ts";
import { SessionBrowser } from "./features/session-browser.ts";
import { watchSession } from "./core/connection.ts";
import {
  ProcessTerminal,
  type Component,
  TuiDomScreen,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import {
  findSession,
  launchModel,
  resumeCommand,
  type Launch,
} from "./core/selection.ts";
import {
  activeUnattendedMode,
  enableYolo,
  yoloMode,
  type PermissionMode,
} from "./core/permissions.ts";
import { clipboard } from "./ui/clipboard.ts";
import {
  errorText,
  lastReply,
  lastCode,
  type Agent,
  type Host,
  type Line,
} from "./core/model.ts";
import { flat, help, name } from "./ui/view.ts";

import { requestText } from "./ui/approval.ts";
import { type FeatureContext } from "./features/feature.ts";
import { tr } from "./core/locale.ts";
import { notifyChanges } from "./ui/notifications.ts";
import { models } from "./features/models.ts";
import { editDraft, shell } from "./features/shell-actions.ts";
import { createWorktree } from "./features/worktree.ts";
import {
  setMarkdownAltScreenActive,
  setMarkdownRenderRequester,
} from "#/tui/utils/markdown-options";
import { Transcript } from "./ui/transcript.ts";
import { createShell, setSessionHint, syncSession } from "./ui/shell.ts";
import { configureEditor } from "./ui/editor.ts";
import {
  type Composer,
  type TUIState,
  currentTheme,
  installTerminalThemeTracking,
  getBuiltInPalette,
} from "./ui/kimi.ts";
import {
  readSettings,
  preferenceMenu,
  paletteFor,
  saveSettings,
  type Preferences,
} from "./ui/preferences.ts";

const blank: Line[] = [];
const farewells = [
  "Bye!",
  "See ya!",
  "Cheers!",
  "Catch you later!",
  "Until next time!",
];
const waiting = (text: string): Line[] => [{ role: "note", text }];

export class App {
  readonly ui: TuiDomScreen;
  private state: TUIState;
  private editor: Composer;
  private transcript: Transcript;
  private layout: Layout;
  private queue: string[] = [];
  private panel?: Component;
  private settings: Preferences;
  private detected: "dark" | "light" = "dark";
  private stopTracking?: () => void;
  private saving = false;
  private approvals: ApprovalController;
  private session: Session;
  private drafts: Drafts;
  private browser: SessionBrowser;
  private switcher: HostSwitcher;
  private lastModel?: string;
  private draftCwd?: string;
  private yoloSession?: { id: string; mode: PermissionMode };
  private rows: Line[] = [];
  private tabTitle?: string;
  private notice = "";
  private operation = 0;
  private stopping = new Set<string>();
  private showingHelp = false;
  private unsubscribe?: () => void;
  private stopStatus?: () => void;
  private quitArmed?: "Ctrl+C" | "Ctrl+D" | "Ctrl+Q";
  private undoEscUntil = 0;
  private clearTimer?: NodeJS.Timeout;

  constructor(
    private terminal: Terminal,
    private host: Host,
    private exit: () => void,
    private clipIO = clipboard,
    private launch?: Launch,
    switchHost?: SwitchHost,
  ) {
    this.session = new Session(host);
    this.approvals = new ApprovalController(this.session);
    let warning: unknown;
    this.settings = readSettings((e) => {
      warning = e;
    });
    const shell = createShell(terminal, this.settings);
    this.rows = waiting(tr("正在读取会话…", "Loading sessions…"));
    this.ui = shell.ui;
    this.state = shell.state;
    this.editor = shell.editor;
    this.drafts = new Drafts(this.editor, this.state, host, this.error);
    this.browser = new SessionBrowser(
      this.session,
      host,
      (id) => this.select(id),
      this.notify,
      () => !!this.draftCwd,
    );
    this.switcher = new HostSwitcher(this.drafts, switchHost);
    this.transcript = new Transcript(this.ui, this.state);
    this.transcript.onOlder = () => {
      if (
        this.id &&
        !this.stopped &&
        !this.approvals.request &&
        !this.showingHelp
      )
        void this.host.older?.(this.id).catch(this.error);
    };
    configureEditor(this.editor, this.host, this.active);
    this.state.notifyPanel.onReturnFocus = (key) => {
      this.ui.setFocus(this.editor);
      if (key && !this.key(key)) this.editor.typeKey(key);
      this.ui.requestRender();
    };
    this.editor.onCtrlC = () => {
      if (this.active?.status === "running") {
        void this.interrupt().catch(this.error);
        return;
      }
      const draft = this.drafts.current;
      if (this.editor.getText() || draft.photos.length) {
        this.drafts.clearImages(draft);
        this.editor.setText("");
        this.notify(tr("已清空输入", "Input cleared"));
        return;
      }
      this.quit("Ctrl+C");
    };
    this.editor.onCtrlD = () => this.quit("Ctrl+D");
    this.editor.onToggleToolExpand = () => {
      this.transcript.container.toggleToolOutputExpansion();
    };
    this.editor.onPasteImage = async () => {
      await this.photo();
      return true;
    };
    this.editor.onSubmit = (text) => {
      if (this.panel || this.drafts.current.busy) return;
      this.editor.addToHistory(text);
      void this.submit(text);
    };
    if (warning) this.error(warning);
    this.layout = new Layout(
      this.ui,
      this.state,
      this.transcript,
      this.session,
      terminal,
      (id) => {
        if (this.session.ready && !this.opening && !this.panel) this.select(id);
      },
      this.settings.sidebarWidth,
      (sidebarWidth) => {
        if (sidebarWidth !== this.settings.sidebarWidth)
          void this.updateSettings({ sidebarWidth }).catch(this.error);
      },
    );
    if (this.settings.sidebar) this.layout.setSidebar(true);
    this.ui.addInputListener((data) => {
      // Some terminals deliver both presses together. A focused popup or
      // search field should still receive a single Esc to dismiss it.
      const doubleEsc = data === "\x1b\x1b";
      if (this.key(doubleEsc ? "\x1b" : data, doubleEsc))
        return { consume: true };
      if (doubleEsc) return { data: "\x1b" };
    });
    this.showPanel();
    this.transcript.set(this.rows);
  }
  private get active() {
    return this.session.active;
  }
  private get id() {
    return this.session.id;
  }
  private get agents() {
    return this.session.agents;
  }
  private get stopped() {
    return this.session.kind === "closed";
  }
  private get opening() {
    return this.switcher.busy || this.session.kind === "creating";
  }
  private get cwd() {
    return this.session.cwd ?? this.launch?.cwd ?? process.cwd();
  }
  private remember(model: string) {
    this.lastModel = model;
    try {
      this.host.store?.remember(model);
    } catch (e) {
      this.error(e);
    }
  }
  private async openingSession(
    action: () => Promise<string>,
    current: () => boolean,
  ) {
    const id = await this.session.open(action, current);
    if (!id || !current()) return;
    this.select(id, true);
    return id;
  }
  private get preset() {
    return !this.id && this.session.ready
      ? this.drafts.current.preset
      : undefined;
  }
  private async startConversation(
    model: string,
    first: FirstPrompt,
    current: () => boolean,
  ) {
    const { draft, text, input } = first;
    const { mode, title, thinkingOptionId, yolo } = draft.preset ?? {};
    const cwd = this.cwd;
    const created = await this.openingSession(async () => {
      const permission = yolo ? await yoloMode(this.host, model, cwd) : mode;
      if (!current()) throw Error("Session creation cancelled");
      const id = await this.host.create(model, cwd, permission?.id, {
        prompt: text,
        images: draft.photos.map((p) => p.image),
        title,
        thinkingOptionId,
      });
      if (current()) {
        if (permission?.isUnattended)
          this.yoloSession = { id, mode: permission };
        this.remember(model);
        this.drafts.clearImages(draft);
        draft.editor.setText("");
        draft.preset = undefined;
        this.draftCwd = undefined;
      }
      return id;
    }, current);
    if (created) {
      this.editor.addToHistory(input);
      this.drafts.persist();
    }
  }
  private get unattendedMode() {
    if (this.preset)
      return this.preset.mode?.isUnattended ? this.preset.mode : undefined;
    return activeUnattendedMode(
      this.host,
      this.active,
      this.yoloSession?.id === this.id ? this.yoloSession.mode : undefined,
    );
  }
  private refreshHint() {
    const a = this.active;
    const state = this.host.state();
    const status =
      state === "connected"
        ? ""
        : state === "demo"
          ? tr("离线演示", "Demo")
          : flat(state);
    const details = [
      status,
      this.launch?.hostLabel || this.launch?.serverId || this.launch?.hostName,
      a ? name(a) : this.preset?.title || tr("新会话", "New session"),
    ].filter(Boolean).join(" · ");
    const permission = this.preset?.yolo && !this.unattendedMode
      ? tr("YOLO · 新会话待选模型", "YOLO · Select a model")
      : "";

    const backgroundApprovals = this.agents.filter(
      (agent) => agent.id !== this.id && agent.pendingPermissions.length,
    ).length;
    const pending = backgroundApprovals
      ? tr(
          `Ctrl+P ${backgroundApprovals} 待审批`,
          `Ctrl+P ${backgroundApprovals} pending`,
        )
      : "";

    const { footer } = this.state;
    const target = this.session.pendingSwitch;
    const switchHint = target
      ? tr("下条消息切换到 ", "Next message switches to ") +
        target.provider + " / " + target.model
      : "";
    footer.setTransientHint(flat(this.notice || switchHint) || null);
    const override = this.showingHelp
      ? tr("Esc 返回对话", "Esc to return")
      : this.session.blockedReason;
    if (override) return footer.setWarningHint(override);
    setSessionHint(
      footer,
      details,
      permission,
      pending,
      state === "connected" || state === "demo",
    );
  }
  private refreshDock() {
    this.layout.refreshDock(
      this.queue,
      !!this.approvals.request,
      this.panel ?? this.editor,
      this.rows,
    );
    this.refreshHint();
  }
  private notify = (msg: string) => {
    if (this.stopped) return;
    clearTimeout(this.clearTimer);
    this.quitArmed = undefined;
    this.notice = msg;
    this.refreshHint();
    this.ui.requestRender();
    this.clearTimer = setTimeout(() => {
      this.notice = "";
      this.quitArmed = undefined;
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
    this.undoEscUntil = 0;
    this.operation++;
    this.cancelQuit();
    if (this.panel !== panel) void this.disposePanel().catch(this.error);
    this.panel = panel;
    this.layout.setEditor(panel ?? this.editor);
    this.ui.requestRender();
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
      const sidebarOnly =
        (patch?.sidebar !== undefined || patch?.sidebarWidth !== undefined) &&
        Object.keys(patch).length === 1;
      const palette = sidebarOnly
        ? null
        : await paletteFor(next.theme, this.detected);
      if (this.stopped) return;
      if (patch) saveSettings(next);
      const sidebarChanged = this.settings.sidebar !== next.sidebar;
      const relocalize = next.language !== this.settings.language;
      this.settings = next;
      if (sidebarChanged) this.layout.setSidebar(next.sidebar);
      // The layout already requested a frame. Keep the previous frame for diffing.
      if (palette === null) return;
      syncSession(
        this.state,
        this.active,
        next,
        !!this.unattendedMode,
        this.preset,
      );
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
        configureEditor(this.editor, this.host, this.active, this.preset?.cwd);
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
  private display() {
    const title =
      flat(this.active?.title ?? this.preset?.title ?? "").trim() || "pcode";
    if (title !== this.tabTitle) {
      if (this.tabTitle === undefined) this.terminal.write("\x1b[22;0t");
      this.terminal.setTitle(title);
      this.tabTitle = title;
    }
    syncSession(
      this.state,
      this.active,
      this.settings,
      !!this.unattendedMode,
      this.preset,
    );
    const p = this.active?.pendingPermissions.find(
      (p) => p.id === this.approvals.request?.id,
    );
    if (this.approvals.request && !p) {
      this.approvals.reset();
      this.showPanel();
      this.ui.scrollToBottom();
    }
    // Never redirect a draft or a modal's keystrokes to an approval choice.
    if (
      !this.panel &&
      !this.showingHelp &&
      !this.opening &&
      !this.session.blockedReason &&
      !this.drafts.current.busy &&
      this.ui.getFocusedComponent() === this.editor &&
      !this.editor.getText() &&
      !this.editor.isShowingAutocomplete()
    ) {
      const next = this.approvals.next();
      if (next) return this.approvals.open(this.context(), next);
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
          : flat(this.cwd) +
              " · " +
              tr(
                "输入消息即可新建会话，或按 F3 选择会话。",
                "Type a message to start or press F3 to open a session.",
              ),
      );
    this.transcript.set(content, this.active?.cwd, !p && !this.showingHelp);
    this.refreshDock();
    this.ui.requestRender();
  }
  private async enableLaunchYolo(agent: Agent) {
    const mode = await enableYolo(this.host, agent, () =>
      this.stopped ? undefined : this.agents.find((a) => a.id === agent.id),
    );
    this.yoloSession = { id: agent.id, mode };
  }

  private select(id: string, force = false, draft?: SessionPreset) {
    if (this.stopped || (!force && id === this.id)) return;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.queue = [];
    this.transcript.clear();
    const cwd = id ? this.cwd : (draft?.cwd ?? this.draftCwd ?? this.cwd);
    // A launch flag must never grant permissions to a different session.
    if (this.preset?.yolo && (id || cwd !== this.cwd)) {
      this.preset.yolo = false;
      this.preset.mode = undefined;
    }
    this.session.select(id, cwd);
    this.drafts.select(id, cwd);
    if (!id) {
      this.draftCwd = cwd;
      const preset = (this.drafts.current.preset ??= { cwd });
      const model = draft?.model;
      if (model && model !== preset.model) {
        if (model.split("/")[0] !== preset.model?.split("/")[0])
          preset.mode = undefined;
        preset.thinkingOptionId = undefined;
        preset.model = model;
      }
      if (draft?.yolo) {
        preset.yolo = true;
        preset.mode = draft.mode;
      }
      preset.model ??= launchModel(
        { cwd },
        process.env.PASEO_MODEL || this.lastModel,
        findSession(this.agents, { cwd }),
      );
    }
    configureEditor(this.editor, this.host, this.active, this.preset?.cwd);
    this.state.notifyPanel.clearUpdates();

    this.showingHelp = false;
    this.approvals.reset();
    this.notice = "";
    this.rows = id
      ? waiting(tr("正在载入时间线…", "Loading conversation…"))
      : blank;
    this.showPanel();
    this.display();
    if (!this.approvals.request) this.ui.scrollToBottom();
    if (id)
      this.unsubscribe = watchSession(this.host, id, {
        queue: (items) => {
          this.queue = items;
          this.refreshDock();
          this.ui.requestRender();
        },
        rows: (rows) => {
          this.rows = rows;
          this.display();
        },
        error: this.error,
        timelineError: (e) => {
          this.rows = [
            {
              role: "error",
              text:
                errorText(e) + tr(" · /refresh 重试", " · /refresh to retry"),
            },
          ];
          this.display();
        },
      });
  }
  private key(data: string, doubleEsc = false): boolean {
    const escape = matchesKey(data, "escape");
    if (escape && (isKeyRelease(data) || isKeyRepeat(data))) return true;
    const undoEscUntil = this.undoEscUntil;
    this.undoEscUntil = 0;
    const quitKey = matchesKey(data, "ctrl+c")
      ? "Ctrl+C"
      : matchesKey(data, "ctrl+q")
        ? "Ctrl+Q"
        : matchesKey(data, "ctrl+d")
          ? "Ctrl+D"
          : undefined;
    // Input listeners see Kitty release and repeat events before the editor.
    if (quitKey && (isKeyRelease(data) || isKeyRepeat(data))) return true;
    const copySelection = quitKey === "Ctrl+C" && this.ui.hasActiveSelection();
    if (this.quitArmed !== quitKey || copySelection) this.cancelQuit();
    if (copySelection) {
      void this.ui.copyActiveSelectionToClipboard();
      return true;
    }
    if (quitKey === "Ctrl+Q") {
      this.quit();
      return true;
    }
    if (!this.session.ready || this.opening) return true;
    if (this.panel) {
      if (quitKey === "Ctrl+C" || escape) {
        if (this.approvals.request) this.approvals.close();
        else this.showPanel();
        return true;
      }
      const request = this.approvals.request;
      if (request && matchesKey(data, "ctrl+p")) {
        this.browser.cycle(1, true);
        return true;
      }
      if (request && request.kind !== "question") {
        if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
          this.browser.cycle(matchesKey(data, "tab") ? 1 : -1);
          return true;
        }
      }
      return this.approvals.key(data);
    }
    const action = shortcut(
      data,
      this.ui,
      this.editor,
      this.state.notifyPanel,
      this.showingHelp,
      this.active?.status === "running",
      this.drafts.current.busy,
    );
    switch (action) {
      case undefined:
        return false;
      case "consume":
        return true;
      case "undoEsc": {
        const now = performance.now();
        if (!doubleEsc && now >= undoEscUntil) {
          this.undoEscUntil = now + DOUBLE_ESC_WINDOW_MS;
          return true;
        }
        void this.openUndo().catch(this.error);
        break;
      }
      case "notifications":
        this.ui.setFocus(this.state.notifyPanel);
        this.ui.requestRender();
        break;
      case "previous":
        this.browser.cycle(-1);
        break;
      case "next":
        this.browser.cycle(1);
        break;
      case "pending":
        this.browser.cycle(1, true);
        break;
      case "closeHelp":
        this.showingHelp = false;
        this.display();
        if (!this.approvals.request) this.ui.scrollToBottom();
        break;
      case "approve": {
        const p = this.active?.pendingPermissions[0];
        if (!p)
          this.notify(
            tr("当前会话没有待审批请求", "No pending request in this session"),
          );
        else {
          this.showingHelp = false;
          this.approvals.open(this.context(), p);
        }

        break;
      }
      case "steer": {
        if (this.session.blockedReason) {
          this.notify(this.session.blockedReason);
          return true;
        }
        const draft = this.editor.getExpandedText().trim();
        if (draft) {
          this.editor.setText("");
          this.editor.addToHistory(draft);
          void this.submit("/steer " + draft);
        }
        return true;
      }
      default:
        void Promise.resolve(this.execute(action, "")).catch(this.error);
    }
    return true;
  }
  private async openUndo() {
    const blocked = this.session.blockedReason;
    if (blocked) return this.notify(blocked);
    // Feature commands mark the draft busy. The shortcut bypasses submit()
    // so it can open the selector without consuming text or attachments.
    const draft = this.drafts.current;
    try {
      await this.execute("undo", "");
    } finally {
      draft.busy = false;
    }
  }
  private async interrupt() {
    const agent = this.active;
    if (!agent || agent.status !== "running")
      throw Error(tr("当前没有运行中的任务", "No active turn"));
    if (this.stopping.has(agent.id)) return;
    this.stopping.add(agent.id);
    try {
      if (this.host.services) await this.host.services.agents.cancel(agent.id);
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
  private context(first?: FirstPrompt): FeatureContext {
    let token = ++this.operation;
    const current = () => !this.stopped && token === this.operation;
    return {
      host: this.host,
      agent: this.active,
      preset: this.preset,
      pendingSwitch: this.session.pendingSwitch,
      setPendingSwitch: (target) => {
        if (!current()) return;
        this.session.setPendingSwitch(target);
        this.notice = "";
        this.refreshHint();
        this.ui.requestRender();
      },
      send: (id, text) => this.session.sendCommand(id, text),
      cwd: this.cwd,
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
      selectAfter: async (action) => {
        await this.openingSession(action, current);
      },
      remember: (model) => this.remember(model),
      selectModel: async (model, cwd) => {
        if (!current()) return;
        if (first && model)
          return this.startConversation(model, first, current);
        const yolo = this.preset?.yolo && cwd === this.cwd;
        const mode =
          yolo && model
            ? await yoloMode(this.host, model, cwd)
            : this.preset?.mode;
        if (!current()) return;
        if (model) this.remember(model);
        this.select("", true, { cwd, model, yolo, mode });
      },
      openDirectory: (cwd) => {
        if (!current()) return;
        const { hostName, serverId, hostLabel, explicitUrl } = this.launch ?? {};
        this.launch = { cwd, hostName, serverId, hostLabel, explicitUrl };
        this.select(findSession(this.agents, this.launch)?.id ?? "", true, {
          cwd,
        });
      },
    };
  }
  private cancelQuit() {
    if (!this.quitArmed) return;
    this.quitArmed = undefined;
    this.notice = "";
    this.refreshHint();
    this.ui.requestRender();
  }
  private quit(key: "Ctrl+C" | "Ctrl+D" | "Ctrl+Q" = "Ctrl+Q") {
    const unsaved = this.drafts.unsaved();
    if (this.quitArmed === key || (key === "Ctrl+Q" && !unsaved)) {
      this.exit();
      return;
    }
    const hint = tr(`再按一次 ${key} 退出`, `Press ${key} again to exit.`);
    this.notify(
      unsaved
        ? tr(
            "还有未完成的操作或附件，",
            "Unsaved changes or actions in progress. ",
          ) + hint
        : hint,
    );
    this.quitArmed = key;
  }
  private async photo() {
    const d = this.drafts.current;
    if (d.busy || this.session.kind === "waiting") {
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
      this.drafts.attach(d, image);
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
  private readonly execute = bindCommands(
    {
      host: (arg) => this.switcher.choose(this.context(), arg),
      stop: () => this.interrupt(),
      language: (arg) => {
        if (!arg) return this.menu("language");
        if (arg !== "zh" && arg !== "en") throw Error("/language zh|en");
        return this.updateSettings({ language: arg });
      },
      notifications: (arg) => {
        if (!arg) return this.menu("notifications");
        if (arg !== "on" && arg !== "off") throw Error("/notifications on|off");
        return this.updateSettings({ notifications: arg === "on" });
      },
      edit: () => editDraft(this.context()),
      pin: () => this.browser.toggle("pinned"),
      favorite: () => this.browser.toggle("favorites"),
      favorites: () => this.browser.show(this.context(), "favorites"),
      resume: (arg) => this.browser.show(this.context(), arg),
      settings: () => this.menu(),
      theme: (arg) =>
        arg ? this.updateSettings({ theme: arg }) : this.menu("theme"),
      sidebar: () => this.updateSettings({ sidebar: !this.settings.sidebar }),
      quit: () => this.quit(),
      help: () => {
        this.showingHelp = true;
        this.display();
        this.ui.scrollToTop();
      },
      refresh: () => this.select(this.id, true),
      image: () => this.photo(),
      "clear-images": () => {
        this.drafts.clearImages(this.drafts.current);
        this.notify(tr("图片已移除", "Images cleared"));
      },
      copy: () => this.copy(false),
      code: () => this.copy(true),
      find: (arg) => this.browser.find(arg),
    },
    () => {
      this.drafts.current.busy = true;
      return this.context();
    },
  );
  private async submit(input: string) {
    const d = this.drafts.current,
      id = this.id;
    const { photos, raw } = this.drafts.prepare(input);
    if (!raw && !photos.length) {
      this.drafts.clearImages(d);
      return;
    }
    this.notice = "";
    const intent = parseInput(raw);
    try {
      const blocked = this.session.blockedReason;
      if (
        blocked &&
        !(
          intent.kind === "command" &&
          (intent.recovery === "host" ||
            (intent.recovery === "session" &&
              this.host.state() !== "identity-changed"))
        )
      ) {
        d.editor.setText(input);
        this.notify(blocked);
        return;
      }
      if (intent.kind === "hint")
        return this.notify(
          tr("使用 /help 查看本地命令", "Type /help for commands"),
        );
      if (intent.kind === "shell") {
        if (photos.length)
          throw Error(
            tr("Shell 不支持附件", "Shell commands cannot include attachments"),
          );
        return await shell(this.context(), intent.text);
      }
      if (intent.kind === "command")
        return await this.execute(intent.name, intent.arg);
      const { text, mode } = intent;
      if (!this.active && (this.id || mode === "steer"))
        throw Error(
          tr("会话尚未就绪，请稍后重试", "Session is not ready. Try again."),
        );
      if (mode === "steer" && !text)
        throw Error(tr("用法 /steer 追加内容", "Usage: /steer <message>"));
      d.busy = true;
      if (!this.active) {
        d.editor.setText(input);
        const ctx = this.context({ text, input, draft: d });
        const model = d.preset?.model;
        if (model) await ctx.selectModel(model, ctx.cwd);
        else await models(ctx, "/new", "");
        return;
      }
      this.ui.requestRender();
      const target = this.session.pendingSwitch;
      await this.session.send(
        id,
        text,
        photos.map((p) => p.image),
        mode,
      );
      this.drafts.clearImages(d);
      if (target) this.remember(target.provider + "/" + target.model);
      if (id === this.id) this.ui.scrollToBottom();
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
    this.stopStatus = this.host.onStatus?.(() => {
      if (this.stopped) return;
      this.refreshHint();
      this.ui.requestRender();
    });
    await this.host.connect((agents) => {
      if (this.stopped) return;
      if (this.session.ready) notifyChanges(this.state, this.agents, agents);
      const provider = this.active?.provider;
      const change = this.session.update(agents);
      this.approvals.reconcile(agents);
      if (!this.session.ready) return;
      const switched = provider && this.active && this.active.provider !== provider;
      if (change === "arrived" || switched) {
        if (switched && this.yoloSession?.id === this.id) this.yoloSession = undefined;
        configureEditor(this.editor, this.host, this.active);
      } else if (change === "removed") {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.queue = [];
        this.approvals.reset();
        this.showPanel();
        configureEditor(this.editor, this.host, undefined);
      } else if (change === "restored") {
        this.select(this.id, true);
        return;
      }
      this.display();
    }, this.error);
    if (this.stopped) return;
    this.browser.load();
    this.lastModel = this.host.store?.model;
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
    const pickSession = launch?.session === "";
    const latest =
      launch && !pickSession && !launch.model
        ? findSession(this.agents, launch)
        : undefined;
    const existing = !launch
      ? this.agents[0]
      : launch.continue || launch.session
        ? latest
        : undefined;
    const model =
      launch && !pickSession && !existing
        ? launchModel(launch, process.env.PASEO_MODEL || this.lastModel, latest)
        : undefined;
    const yolo = !!launch?.yolo && !existing && !pickSession;
    if (launch?.yolo && existing) await this.enableLaunchYolo(existing);
    const cwd = launch?.cwd ?? process.cwd();
    const mode =
      yolo && model ? await yoloMode(this.host, model, cwd) : undefined;
    if (this.stopped) return;
    if (launch?.model) this.remember(launch.model);
    this.select(existing?.id ?? "", true, { cwd, model, yolo, mode });
    if (pickSession) {
      const ctx = this.context();
      this.browser.pick(ctx, (agent) => {
        if (!launch.yolo) return this.select(agent.id);
        return ctx
          .selectAfter(async () => {
            await this.enableLaunchYolo(agent);
            return agent.id;
          })
          .catch(ctx.error);
      });
    }
  }
  private farewell(explicitUrl: boolean) {
    const goodbye = farewells[Math.floor(Math.random() * farewells.length)];
    const id = this.id;
    const hostName = this.launch?.hostName;
    // Only offer commands that are safe to paste and point to a persistent session.
    if (
      this.host.state() === "demo" ||
      this.session.blockedReason ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(id) ||
      (hostName && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(hostName))
    )
      return goodbye;
    const command = resumeCommand(id, {
      cwd: this.cwd,
      hostName,
      serverId: this.launch?.serverId,
      explicitUrl: explicitUrl || this.launch?.explicitUrl,
    });
    return (
      goodbye +
      "\r\n" +
      tr("恢复此会话：", "To resume this session: ") +
      command
    );
  }
  async stop({ farewell = false, explicitUrl = false } = {}) {
    if (this.stopped) return;
    const message = farewell ? this.farewell(explicitUrl) : undefined;
    this.drafts.close();
    this.session.close();
    this.stopStatus?.();
    clearTimeout(this.clearTimer);
    setMarkdownAltScreenActive(false);
    setMarkdownRenderRequester(() => {});
    this.stopTracking?.();
    const disposing = this.disposePanel();
    this.layout.dispose();
    this.transcript.clear();
    this.ui.stop({ preserveScreen: true });
    if (this.tabTitle !== undefined) this.terminal.write("\x1b[23;0t");
    if (message) this.terminal.write(message + "\r\n");
    this.unsubscribe?.();
    try {
      await disposing;
    } finally {
      await this.host.close();
    }
  }
}
