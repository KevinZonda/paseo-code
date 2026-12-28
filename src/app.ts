import { Layout } from "./ui/layout.ts";
import { shortcut } from "./ui/keyboard.ts";
import { parseInput } from "./core/commands.ts";
import { bindCommands } from "./features/commands.ts";
import { Session } from "./core/session.ts";
import { Drafts, type FirstPrompt } from "./core/drafts.ts";
import { menu as showChoices } from "./menu.ts";
import { savedHosts, target, defaultURL, type HostRoute } from "./hosts.ts";
import {
  ProcessTerminal,
  type Component,
  TuiDomScreen,
  matchesKey,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import { directory, findSession, type Launch } from "./cli.ts";
import { clipboard } from "./clipboard.ts";
import {
  errorText,
  lastReply,
  lastCode,
  type Agent,
  type Host,
  type Line,
} from "./model.ts";
import { flat, help, name } from "./view.ts";

import { approvalPanel, approvalKey, requestText } from "./approval.ts";
import { type FeatureContext } from "./feature.ts";
import { tr } from "./locale.ts";
import { notifyChanges } from "./notifications.ts";
import { models } from "./models.ts";
import { editDraft, shell } from "./shell-actions.ts";
import { createWorktree } from "./worktree.ts";
import {
  setMarkdownAltScreenActive,
  setMarkdownRenderRequester,
} from "#/tui/utils/markdown-options";
import { Transcript } from "./transcript.ts";
import { createShell, syncSession } from "./shell.ts";
import { configureEditor } from "./editor.ts";
import {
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

const blank: Line[] = [];
const waiting = (text: string): Line[] => [{ role: "note", text }];

export class App {
  readonly ui: TuiDomScreen;
  private state: TUIState;
  private editor: Composer;
  private transcript: Transcript;
  private queueStop?: () => void;
  private layout: Layout;
  private queue: string[] = [];
  private panel?: Component;
  private settings: Preferences;
  private detected: "dark" | "light" = "dark";
  private stopTracking?: () => void;
  private saving = false;
  private answering = new Set<string>();
  private session: Session;
  private drafts: Drafts;
  private switchingHost = false;
  private pinned = new Set<string>();
  private favorites = new Set<string>();
  private lastModel?: string;
  private rows: Line[] = [];
  private notice = "";
  private approval?: Agent["pendingPermissions"][number];
  private operation = 0;
  private stopping = new Set<string>();
  private showingHelp = false;
  private unsubscribe?: () => void;
  private tick?: NodeJS.Timeout;
  private quitArmed = false;
  private lastState = "";
  private clearTimer?: NodeJS.Timeout;

  constructor(
    private terminal: Terminal,
    private host: Host,
    private exit: () => void,
    private clipIO = clipboard,
    private launch?: Launch,
    private switchHost?: (
      route: HostRoute,
      current: () => boolean,
    ) => Promise<void>,
  ) {
    this.session = new Session(host);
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
    );
    if (this.settings.sidebar) this.layout.setSidebar(true);
    this.ui.addInputListener((data) =>
      this.key(data) ? { consume: true } : undefined,
    );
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
    return this.switchingHost || this.session.kind === "creating";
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
  private refreshHint() {
    const a = this.active;
    const state = this.host.state();
    const status =
      state === "connected"
        ? tr("已连接", "Connected")
        : state === "demo"
          ? tr("离线演示", "Demo")
          : flat(state);
    const parts = [
      this.launch?.hostName ? status + " · " + this.launch.hostName : status,
      a ? name(a) : "Paseo",
    ];

    this.state.footer.setTransientHint(this.notice ? flat(this.notice) : null);
    this.state.footer.setWarningHint(
      this.showingHelp
        ? tr("Esc 返回对话", "Esc to return")
        : (this.session.blockedReason ?? parts.join(" · ")),
    );
  }
  private refreshDock() {
    this.layout.refreshDock(
      this.queue,
      !!this.approval,
      this.panel ?? this.editor,
    );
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
  private sessions(filter = "") {
    const cwd = directory(this.cwd);
    const list = this.agents.filter((a) =>
      filter === "." || filter === "project"
        ? directory(a.cwd) === cwd
        : filter === "favorites"
          ? this.favorites.has(a.id)
          : filter === "pinned"
            ? this.pinned.has(a.id)
            : !filter || a.cwd.toLowerCase().includes(filter.toLowerCase()),
    );
    list.sort(
      (a, b) => Number(this.pinned.has(b.id)) - Number(this.pinned.has(a.id)),
    );
    if (filter && !list.length) {
      this.notify(tr("无匹配会话", "No matching sessions"));
      return;
    }
    this.showPanel(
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
      if (changed) this.layout.setSidebar(this.settings.sidebar);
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
                "输入消息即可新建会话，或按 F3 选择会话。",
                "Type a message to start or press F3 to open a session.",
              ),
      );
    this.transcript.set(content, this.active?.cwd, !p && !this.showingHelp);
    this.refreshDock();
    this.ui.requestRender();
  }
  private select(id: string, force = false) {
    if (this.stopped || (!force && id === this.id)) return;
    this.unsubscribe?.();
    this.queueStop?.();
    this.queueStop = undefined;
    this.queue = [];
    this.transcript.clear();
    const cwd = id ? this.cwd : (this.launch?.cwd ?? process.cwd());
    this.session.select(id, cwd);
    this.drafts.select(id, cwd);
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
    if (!this.session.ready || this.opening) return true;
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
      case "notifications":
        this.ui.setFocus(this.state.notifyPanel);
        this.ui.requestRender();
        break;
      case "previous":
        this.cycle(-1);
        break;
      case "next":
        this.cycle(1);
        break;
      case "pending":
        this.cycle(1, true);
        break;
      case "closeHelp":
        this.showingHelp = false;
        this.display();
        this.ui.scrollToBottom();
        break;
      case "approve": {
        const p = this.active?.pendingPermissions[0];
        if (!p)
          this.notify(
            tr("当前会话没有待审批请求", "No pending request in this session"),
          );
        else if (!this.answering.has(this.id)) this.openApproval(p);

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
      send: (id, text) => this.session.send(id, text, [], "queue"),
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
      create: async (provider, cwd) => {
        const created = await this.openingSession(async () => {
          const id = await this.host.create(provider, cwd);
          this.remember(provider);
          if (first && current()) first.draft.editor.setText("");
          return id;
        }, current);
        if (!created || !first) return;
        const next = this.drafts.current;
        next.photos = first.draft.photos;
        first.draft.photos = [];
        next.busy = true;
        this.editor.addToHistory(first.input);
        try {
          await this.session.send(
            created,
            first.text,
            next.photos.map((p) => p.image),
            "queue",
            true,
          );
          this.drafts.clearImages(next);
        } catch (error) {
          next.editor.setText(first.input);
          this.error(error);
        } finally {
          next.busy = false;
          this.drafts.persist();
        }
      },
      openDirectory: (cwd) => {
        if (!current()) return;
        this.launch = { cwd, hostName: this.launch?.hostName };
        this.select(findSession(this.agents, this.launch)?.id ?? "", true);
      },
    };
  }
  private hosts(arg: string) {
    const switchTo = this.switchHost;
    if (!switchTo)
      throw Error(
        tr("演示模式无法切换主机", "Host switching unavailable in demo"),
      );
    const ctx = this.context();
    const choose = async (alias: string) => {
      if (this.drafts.unsaved())
        throw Error(
          tr(
            "请先处理未保存的草稿、附件和进行中的操作",
            "Resolve unsaved drafts, attachments and pending actions first",
          ),
        );
      const route =
        alias === "@default"
          ? target(undefined, process.env.PASEO_URL ?? defaultURL)
          : target(alias);
      this.switchingHost = true;
      try {
        this.notify(tr("正在连接 ", "Connecting to ") + alias);
        await switchTo(route, ctx.current);
      } finally {
        this.switchingHost = false;
      }
    };
    if (arg) return choose(arg);
    showChoices(
      ctx,
      tr("切换主机", "Switch host"),
      [
        ...savedHosts().map((h) => ({
          label: h.name,
          description: [h.kind, h.cwd].filter(Boolean).join(" · "),
          select: () => choose(h.name),
        })),
        {
          label: "@default",
          description: "PASEO_URL / localhost",
          select: () => choose("@default"),
        },
      ],
      tr("使用 ptui host add 添加主机", "Add hosts with ptui host add"),
      true,
    );
  }
  private quit() {
    if (this.drafts.unsaved() && !this.quitArmed) {
      this.quitArmed = true;
      this.notify(
        tr(
          "还有未完成的操作或附件，再按一次 Ctrl+Q 退出",
          "Unsaved changes or actions in progress. Press Ctrl+Q again to exit.",
        ),
      );
    } else this.exit();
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
      if (d === this.drafts.current)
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
  private toggleMark(group: "pinned" | "favorites") {
    if (!this.active) throw Error(tr("请先选择会话", "Select a session"));
    const set = this[group],
      add = this.host.store?.toggle(this.id, group) ?? !set.has(this.id);
    if (add) set.add(this.id);
    else set.delete(this.id);
    this.notify(
      (group === "pinned" ? "/pin" : "/favorite") +
        " · " +
        (add ? "on" : "off"),
    );
  }
  private readonly execute = bindCommands(
    {
      host: (arg) => this.hosts(arg),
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
      pin: () => this.toggleMark("pinned"),
      favorite: () => this.toggleMark("favorites"),
      favorites: () => this.sessions("favorites"),
      resume: (arg) => this.sessions(arg),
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
      find: (arg) => {
        const query = arg.toLowerCase();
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
      },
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
        const model = process.env.PASEO_MODEL || this.lastModel;
        if (model) await ctx.create(model, ctx.cwd);
        else await models(ctx, "/new", "");
        return;
      }
      this.ui.requestRender();
      await this.session.send(
        id,
        text,
        photos.map((p) => p.image),
        mode,
      );
      this.drafts.clearImages(d);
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
      if (this.session.ready) notifyChanges(this.state, this.agents, agents);
      const change = this.session.update(agents);
      if (!this.session.ready) return;
      if (change === "arrived") {
        configureEditor(this.editor, this.host, this.active);
      } else if (change === "removed") {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.queueStop?.();
        this.queueStop = undefined;
        this.queue = [];
        this.approval = undefined;
        this.showPanel();
        configureEditor(this.editor, this.host, undefined);
      } else if (change === "restored") {
        this.select(this.id, true);
        return;
      }
      this.display();
    }, this.error);
    if (this.stopped) return;
    if (this.host.store) {
      this.pinned = new Set(this.host.store.ids("pinned"));
      this.favorites = new Set(this.host.store.ids("favorites"));
      this.lastModel = this.host.store.model;
    }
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
    // The create response and the catalog update may arrive in either order.
    if (launch?.model) this.remember(launch.model);
    this.select(id ?? "", true);
    if (launch?.session === "") this.sessions();
    else if (launch?.worktree !== undefined && !id)
      await models(this.context(), "/new", "").catch(this.error);
  }
  async stop() {
    if (this.stopped) return;
    this.drafts.close();
    this.session.close();
    clearInterval(this.tick);
    clearTimeout(this.clearTimer);
    setMarkdownAltScreenActive(false);
    setMarkdownRenderRequester(() => {});
    this.stopTracking?.();
    const disposing = this.disposePanel();
    this.layout.dispose();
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
