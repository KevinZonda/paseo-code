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

import { approvalDisplay, requestText } from "./approval.ts";
import {
  setMarkdownAltScreenActive,
  setMarkdownRenderRequester,
} from "#/tui/utils/markdown-options";
import { Transcript } from "./transcript.ts";
import { createShell, syncSession } from "./shell.ts";
import { Prompt, configureEditor } from "./editor.ts";
import {
  MoonLoader,
  ActivityPaneComponent,
  type Composer,
  type TUIState,
  setEditorSlot,
  ApprovalPanelComponent,
  SessionPickerComponent,
  setLocale,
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

interface Draft {
  editor: Prompt;
  photos: { placeholder: string; id: number; image: Photo }[];
  busy: boolean;
}

const blank: Line[] = [{ role: "note", text: "尚无消息，输入内容开始对话。" }];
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
  private rows: Line[] = waiting("正在读取会话…");
  private notice = "";
  private approval?: string;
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
    setLocale("zh");
    let warning: unknown;
    this.settings = readSettings((e) => {
      warning = e;
    });
    const shell = createShell(terminal, this.settings);
    this.ui = shell.ui;
    this.state = shell.state;
    this.editor = shell.editor;
    this.transcript = new Transcript(this.ui, this.state);
    configureEditor(this.editor);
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
        ? "已连接"
        : state === "demo"
          ? "离线演示"
          : flat(state);
    const parts = [status, a ? name(a) : "Paseo"];

    this.state.footer.setTransientHint(this.notice ? flat(this.notice) : null);
    this.state.footer.setWarningHint(
      this.showingHelp ? "Esc 返回对话" : parts.join(" · "),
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
      this.loader = new MoonLoader(this.ui, "moon", mint, "运行中");
      this.state.activitySpinner = { instance: this.loader, style: "moon" };
      activityContainer.addChild(
        new ActivityPaneComponent({
          mode: "waiting",
          spinner: this.loader,
          tip: "/steer 追加消息",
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
        text: "Ctrl+G 审批 · " + flat(pending.title || pending.name),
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
  private showPanel(panel?: Component) {
    if (this.panel instanceof SessionPickerComponent) this.panel.dispose();
    if (!(panel instanceof ApprovalPanelComponent))
      this.state.livePane.pendingApproval = null;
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
          else this.notify("会话已关闭");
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
  private answer(id: string, requestId: string, allow: boolean) {
    const p = this.active?.pendingPermissions.find((p) => p.id === requestId);
    if (
      !p ||
      this.id !== id ||
      this.approval !== requestId ||
      p.kind === "question" ||
      p.actions?.length ||
      this.answering.has(id)
    )
      return;
    this.answering.add(id);
    this.closeApproval();
    void this.host
      .answer(id, requestId, allow)
      .then(() => {
        if (this.id === id) this.notify("已提交审批结果");
      }, this.error)
      .finally(() => this.answering.delete(id));
  }
  private openApproval(p: Agent["pendingPermissions"][number]) {
    const id = this.id;
    this.approval = p.id;
    this.showingHelp = false;
    const request: NonNullable<TUIState["livePane"]["pendingApproval"]> = {
      data: {
        id: p.id,
        tool_call_id: p.id,
        tool_name: flat(p.name),
        action: flat(p.name),
        description: "审批请求 · " + flat(p.title || p.name),
        display: approvalDisplay(p),
        choices: [
          { label: "允许一次", response: "approved" },
          { label: "拒绝", response: "rejected" },
        ],
      },
    };
    this.state.livePane.pendingApproval = request;
    this.showPanel(
      new ApprovalPanelComponent(
        request,
        ({ response }) => {
          if (response === "approved" || response === "rejected")
            this.answer(id, p.id, response === "approved");
          else this.closeApproval();
        },
        undefined,
        undefined,
        { layout: { maxBodyRows: Math.max(2, this.terminal.rows - 14) } },
      ),
    );
    this.display();
    this.ui.scrollToTop();
  }
  private display() {
    syncSession(this.state, this.active, this.settings);
    const p = this.active?.pendingPermissions.find(
      (p) => p.id === this.approval,
    );
    if (this.approval && !p) {
      this.approval = undefined;
      this.showPanel();
      this.ui.scrollToBottom();
    }
    this.transcript.set(
      p ? waiting(requestText(p)) : this.showingHelp ? help : this.rows,
      this.active?.cwd,
      !p && !this.showingHelp,
    );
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
    this.state.notifyPanel.clearUpdates();

    this.showingHelp = false;
    this.approval = undefined;
    this.notice = "";
    this.rows = waiting(
      id
        ? "正在载入时间线…"
        : this.launch
          ? "工作目录 " +
            flat(this.launch.cwd) +
            " · 输入 /new provider/model 新建会话，或按 F3 选择会话。"
          : "没有可用的会话。输入 /new provider/model 目录 新建。",
    );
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
            { role: "error", text: errorText(e) + " · /refresh 重试" },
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
      this.notify(pending ? "没有待审批请求" : "暂无会话");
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
      if (this.approval) {
        if (data === "y" || data === "n") {
          this.answer(this.id, this.approval, data === "y");
          return true;
        }
        // Do not let pasted text or unrelated shortcuts authorize a request.
        return (
          !(["up", "down", "enter", "pageUp", "pageDown"] as const).some(
            (key) => matchesKey(data, key),
          ) && !/^[12]$/.test(data)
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
      if (!p) this.notify("当前会话没有待审批请求");
      else if (p.kind === "question" || p.actions?.length)
        this.notify("此请求需要选择具体选项，请在 Paseo 或 Native 中处理");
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
    return false;
  }
  private quit() {
    const unsaved = [...this.drafts.values()].some(
      (d) => d.busy || d.editor.getText(),
    );
    if (unsaved && !this.quitArmed) {
      this.quitArmed = true;
      this.notify("还有草稿或操作未完成，再按一次 Ctrl+Q 退出并放弃草稿");
    } else this.exit();
  }
  private async photo() {
    const d = this.draft();
    if (d.busy || !this.active) {
      this.notify("请先选择空闲的输入框");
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
      if (d === this.draft()) this.notify("已附加图片 · /clear-images 移除");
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
    if (!content) throw Error("没有可复制的内容");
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
    const [cmd, ...args] = raw.trimEnd().split(/\s+/);
    try {
      if (cmd === "/sessions" || cmd === "/resume") {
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
        this.notify("使用 /help 查看本地命令");
        return;
      }
      if (raw === "/image") {
        await this.photo();
        return;
      }
      if (raw === "/clear-images") {
        this.clearImages(d);
        this.notify("图片已移除");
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
        if (!target || !query) throw Error("未找到会话，请输入标题、路径或 ID");
        this.select(target.id);
        return;
      }
      if (cmd === "/new") {
        const [provider, ...path] = args;
        const cwd = path.join(" ") || this.active?.cwd || this.launch?.cwd;
        if (!cwd || !provider?.match(/^[^/]+\/.+$/))
          throw Error("用法 /new provider/model 主机上的工作目录");
        d.busy = true;
        const created = await this.host.create(provider, cwd);
        if (this.id === id) {
          if (this.agents.some((a) => a.id === created)) this.select(created);
          else this.preferred = created;
        }
        return;
      }
      if (!this.active) throw Error("请先选择或新建会话");
      if (cmd === "/steer" && !args.length) throw Error("用法 /steer 追加内容");
      const text =
        cmd === "/steer"
          ? raw.slice(6).trimStart()
          : raw.startsWith("//")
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
        this.notify("已提交");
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
    const id = launch?.model
      ? await this.host.create(launch.model, launch.cwd)
      : (launch ? findSession(this.agents, launch) : this.agents[0])?.id;
    if (this.stopped) return;
    this.ready = true;
    // The create response and the catalog update may arrive in either order.
    if (id && !this.agents.some((a) => a.id === id)) this.preferred = id;
    else this.select(id ?? "", true);
    if (launch?.session === "") this.sessions();
  }
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.tick);
    clearTimeout(this.clearTimer);
    setMarkdownAltScreenActive(false);
    setMarkdownRenderRequester(() => {});
    this.stopTracking?.();
    if (this.panel instanceof SessionPickerComponent) this.panel.dispose();
    this.state.imageStore.clear();
    this.loader?.dispose();
    this.state.footer.dispose();
    this.queueStop?.();
    this.transcript.clear();
    this.ui.stop({ preserveScreen: true });
    this.unsubscribe?.();
    await this.host.close();
  }
}
