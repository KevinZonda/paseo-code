import {
  ProcessTerminal,
  type Component,
  HStack,
  TuiAltScreen,
  VStack,
  matchesKey,
  type Terminal,
} from "@moonshot-ai/pi-tui";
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
import {
  bar,
  bold,
  clip,
  dot,
  flat,
  gold,
  help,
  ice,
  mint,
  muted,
  name,
  red,
  row,
  sidebar,
} from "./view.ts";

import { approvalDisplay, requestText } from "./approval.ts";
import {
  setMarkdownAltScreenActive,
  setMarkdownRenderRequester,
} from "#/tui/utils/markdown-options";
import { Transcript } from "./transcript.ts";
import { Prompt } from "./editor.ts";
import {
  MoonLoader,
  ApprovalPanelComponent,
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
  photos: Photo[];
  busy: boolean;
}

const fill = { basis: 0, grow: 1, minSize: 1 };
const fixed = { shrink: 0 };
const blank: Line[] = [{ role: "note", text: "尚无消息，输入内容开始对话。" }];
const waiting = (text: string): Line[] => [{ role: "note", text }];

export class App {
  readonly ui: TuiAltScreen;
  private transcript: Transcript;
  private get scroll() {
    return this.transcript.scroll;
  }
  private input = new VStack();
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
  ) {
    setLocale("zh");
    this.ui = new TuiAltScreen(terminal, true, undefined, {
      copyOnSelect: false,
      copySelection: async (text) => {
        try {
          await this.clipIO.copy(text);
          return true;
        } catch (e) {
          return errorText(e);
        }
      },
    });
    this.transcript = new Transcript(this.ui);
    this.settings = readSettings(this.error);
    const content = new VStack([
      { component: row((w) => [clip(this.heading(), w)]), ...fixed },
      { component: this.transcript.view, ...fill },
      { component: row((w) => [clip("  " + this.status(), w)]), ...fixed },
      { component: this.input, ...fixed },
    ]);
    let targets: (string | undefined)[] = [];
    const side = row((w) => {
      const pane = sidebar(
        this.agents,
        this.id,
        w,
        Math.max(1, terminal.rows - 2),
      );
      targets = pane.targets;
      return pane.lines;
    });
    side.handleMouse = (event) => {
      if (
        !this.panel &&
        event.type === "click" &&
        event.button === "left" &&
        targets[event.y]
      ) {
        this.select(targets[event.y]!);
        return { handled: true };
      }
    };
    this.ui.setLayoutRoot(
      new VStack([
        { component: row((w) => [this.header(w)]), ...fixed },
        {
          component: new HStack([
            {
              component: side,
              basis: 29,
              shrink: 0,
              visible: (v) => this.settings.sidebar && v.width >= 88,
            },
            { component: content, ...fill },
          ]),
          ...fill,
        },
        { component: row((w) => [clip(this.footer(), w)]), ...fixed },
      ]),
    );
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
      const editor = new Prompt(this.ui);
      editor.onCtrlD = () => this.quit();
      editor.onToggleToolExpand = () => {
        this.transcript.container.toggleToolOutputExpansion();
      };
      editor.onPasteImage = async () => {
        await this.photo();
        return true;
      };
      draft = { editor, photos: [], busy: false };
      const id = this.id;
      editor.onSubmit = (text) => {
        if (id === this.id && !this.panel && !draft?.busy) {
          editor.addToHistory(text);
          void this.submit(text);
        }
      };
      this.drafts.set(id, draft);
    }
    return draft;
  }
  private header(w: number) {
    const state = this.host.state();
    const pending = this.agents.filter(
      (a) => a.pendingPermissions.length,
    ).length;
    const status =
      state === "connected"
        ? mint("● 已连接")
        : state === "demo"
          ? gold("◈ 离线演示")
          : gold("○ " + state);
    const running = this.agents.filter((a) => a.status === "running").length;
    return bar(
      " " + currentTheme.boldFg("primary", "PASEO") + muted("  /  ") + status,
      muted(this.agents.length + " 个会话   ") +
        mint(running + " 运行中   ") +
        gold(pending + " 待审批  "),
      w,
    );
  }
  private heading() {
    const a = this.active;
    return a
      ? "  " +
          dot(a) +
          " " +
          bold(name(a)) +
          "   " +
          muted(
            flat(a.provider + " / " + (a.model ?? "默认")) +
              "  ·  " +
              flat(a.cwd),
          )
      : "  " + bold("工作区");
  }
  private footer() {
    if (this.approval)
      return gold(
        "  Y 允许一次    N 拒绝    Esc 返回    PgUp/PgDn 查看完整请求",
      );
    if (this.panel) return muted("  Paseo  /  界面设置     保存到本机");
    if (this.terminal.columns < 78)
      return muted(" Tab 切换  F1 帮助  Ctrl+Q 退出  Ctrl+G 审批");
    return muted(
      "  Tab 切换   Ctrl+P 待审批   Ctrl+G 审批   Ctrl+V 图片   Ctrl+O 折叠   F2 设置   F1 帮助   Ctrl+Q 退出",
    );
  }
  private status() {
    const d = this.draft(),
      a = this.active;
    const photos = d.photos.length
      ? ice("图片 × " + d.photos.length + "   ")
      : "";
    if (this.panel) return this.quitArmed ? gold(this.notice) : "";
    if (this.notice) return photos + gold(flat(this.notice));
    if (d.busy) return photos + muted("处理中…");
    if (this.showingHelp) return muted("Esc 返回对话");
    if (a?.pendingPermissions.length)
      return photos + gold("◆ 有待处理请求 · Ctrl+G 查看");
    return (
      photos +
      muted(
        a?.status === "running"
          ? (this.loader?.renderInline() ?? "运行中") +
              "   Enter 排队   /steer 追加"
          : "Enter 发送   Shift+Enter 换行   /help 命令",
      )
    );
  }
  private notify = (msg: string) => {
    if (this.stopped) return;
    clearTimeout(this.clearTimer);
    this.notice = msg;
    this.ui.requestRender();
    this.clearTimer = setTimeout(() => {
      this.notice = "";
      this.quitArmed = false;
      this.ui.requestRender();
    }, 4500);
  };
  private error = (e: unknown) => this.notify(errorText(e));
  private showPanel(panel?: Component) {
    this.panel = panel;
    this.input.clear();
    const view = panel ?? this.draft().editor;
    this.input.addChild(view);
    this.ui.setFocus(view);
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
      const palette = await paletteFor(next.theme, this.detected);
      if (this.stopped) return;
      if (patch) saveSettings(next);
      this.settings = next;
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
    for (const d of this.drafts.values()) d.editor.invalidate();
    this.panel?.invalidate();
    this.ui.requestRender(true);
  }
  private closeApproval() {
    this.approval = undefined;
    this.showPanel();
    this.display();
    this.scroll.scrollToEnd();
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
    this.showPanel(
      new ApprovalPanelComponent(
        {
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
        },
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
    this.scroll.scrollTo(0, { disableFollow: true });
  }
  private display() {
    if (this.active?.status === "running")
      this.loader ??= new MoonLoader(this.ui, "moon", mint, "运行中");
    else {
      this.loader?.dispose();
      this.loader = undefined;
    }
    const p = this.active?.pendingPermissions.find(
      (p) => p.id === this.approval,
    );
    if (this.approval && !p) {
      this.approval = undefined;
      this.showPanel();
      this.scroll.scrollToEnd();
    }
    this.transcript.set(
      p ? waiting(requestText(p)) : this.showingHelp ? help : this.rows,
      this.active?.cwd,
    );
    this.ui.requestRender();
  }
  private select(id: string, force = false) {
    if (this.stopped || (!force && id === this.id)) return;
    this.preferred = undefined;
    this.unsubscribe?.();
    this.transcript.clear();
    this.id = id;
    this.showingHelp = false;
    this.approval = undefined;
    this.notice = "";
    this.rows = waiting(
      id
        ? "正在载入时间线…"
        : "没有可用的会话。输入 /new provider/model 目录 新建。",
    );
    this.showPanel();
    this.display();
    this.scroll.scrollToEnd();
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
    if (
      this.draft().editor.isShowingAutocomplete() &&
      (matchesKey(data, "escape") ||
        matchesKey(data, "tab") ||
        matchesKey(data, "shift+tab"))
    )
      return false;
    if (matchesKey(data, "escape") || matchesKey(data, "f1")) {
      this.showingHelp = !this.showingHelp && matchesKey(data, "f1");
      this.display();
      if (this.showingHelp) this.scroll.scrollTo(0, { disableFollow: true });
      else this.scroll.scrollToEnd();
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
    if (matchesKey(data, "ctrl+v")) {
      void this.photo();
      return true;
    }
    if (this.draft().busy) return true;
    return false;
  }
  private quit() {
    const unsaved = [...this.drafts.values()].some(
      (d) => d.busy || d.photos.length || d.editor.getText(),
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
      d.photos.push(await this.clipIO.image());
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
  private async submit(raw: string) {
    const d = this.draft(),
      id = this.id;
    if (!raw && !d.photos.length) return;
    this.notice = "";
    const [cmd, ...args] = raw.trimEnd().split(/\s+/);
    try {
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
        this.scroll.scrollTo(0, { disableFollow: true });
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
        d.photos = [];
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
        const cwd = path.join(" ") || this.active?.cwd;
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
        d.photos,
        cmd === "/steer" ? "steer" : "queue",
      );
      d.photos = [];
      if (id === this.id) {
        this.scroll.scrollToEnd();
        this.notify("已提交");
      }
    } catch (e) {
      if (!["/copy", "/code"].includes(raw)) d.editor.setText(raw);
      this.error(e);
    } finally {
      d.busy = false;
      if (!this.stopped) this.ui.requestRender();
    }
  }
  async start() {
    setMarkdownAltScreenActive(true);
    setMarkdownRenderRequester(() => this.ui.requestRender());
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
      if (this.preferred && this.agents.some((a) => a.id === this.preferred)) {
        this.select(this.preferred);
        this.preferred = undefined;
      } else if (!this.ready || !this.active)
        this.select(this.agents[0]?.id ?? "", !this.ready);
      this.ready = true;
      this.display();
    }, this.error);
  }
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.tick);
    clearTimeout(this.clearTimer);
    setMarkdownAltScreenActive(false);
    setMarkdownRenderRequester(() => {});
    this.stopTracking?.();
    this.loader?.dispose();
    this.transcript.clear();
    this.ui.stop({ preserveScreen: true });
    this.unsubscribe?.();
    await this.host.close();
  }
}
