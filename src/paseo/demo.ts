import type {
  Agent,
  Host,
  InitialMessage,
  Line,
  Listener,
  Photo,
  Behavior,
  ProviderTarget,
} from "../core/model.ts";

export const demoCwd = "~/BetterPaseo/paseo-code";

export class DemoHost implements Host {
  private list: Listener = () => {};
  private watchers = new Map<string, (rows: Line[]) => void>();
  private agents: Agent[] = [];
  private history = new Map<string, Line[]>();
  private add(title: string, cwd: string, provider: string, model: string) {
    const id = String(this.agents.length + 1);
    this.agents.push({
      id,
      title,
      cwd,
      provider,
      model,
      status: "idle",
      updatedAt: new Date().toISOString(),
      pendingPermissions: [],
    });
    this.history.set(id, []);
    return id;
  }
  constructor(cwd = demoCwd) {
    const first = this.add("终端输入与剪贴板", cwd, "codex", "gpt-5.5");
    this.add("工作区与会话切换", cwd, "claude", "sonnet");
    this.add("离线草稿", "~/BetterPaseo/Native", "codex", "gpt-5.5");
    this.agents[0].updatedAt = new Date().toISOString();
    this.agents[1].pendingPermissions = [
      {
        id: "demo",
        provider: "claude",
        kind: "tool",
        name: "Read",
        description: "查看项目的运行说明和快捷键（仅演示）",
        detail: { type: "read", filePath: "README.md" },
      },
    ];
    this.history.set(first, [
      { role: "user", text: "怎么在终端中切换会话并保留草稿？" },
      { role: "thinking", text: "检查会话切换和草稿保存逻辑。" },
      {
        role: "tool",
        text: "Read",
        tool: {
          type: "tool_call",
          callId: "demo-read",
          name: "Read",
          status: "completed",
          error: null,
          detail: {
            type: "read",
            filePath: "README.md",
            content:
              "Tab 切换到下一个会话。\nShift+Tab 切换到上一个会话。\n每个会话保留自己的草稿和图片。",
          },
        },
      },
      {
        role: "assistant",
        text: "输入一段文字，按 **Tab** 切换会话，再按 **Shift+Tab** 返回。每个会话都保留独立的草稿和图片。\n\n```sh\nnpm start -- --demo\n```\n\n这是离线演示。可以试试发送消息、复制代码或处理第二个会话的审批。",
      },
    ]);
  }
  state() {
    return "demo";
  }
  async connect(list: Listener) {
    this.list = list;
    list([...this.agents]);
  }
  watch(id: string, receive: (rows: Line[]) => void) {
    this.watchers.set(id, receive);
    for (const row of this.history.get(id)!)
      if (row.role === "user") row.messageId ??= crypto.randomUUID();
    receive([...this.history.get(id)!]);
    return () => {
      this.watchers.delete(id);
    };
  }
  async switchProvider(
    id: string,
    target: ProviderTarget,
    text: string,
    images: Photo[],
  ) {
    await this.send(id, text, images, "queue");
    const index = this.agents.findIndex((a) => a.id === id);
    const agent = this.agents[index];
    this.agents[index] = {
      ...agent,
      ...target,
      runtimeInfo: undefined,
      thinkingOptionId: undefined,
      effectiveThinkingOptionId: undefined,
      currentModeId: undefined,
      options: undefined,
    };
    this.list([...this.agents]);
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    const rows = this.history.get(id)!;
    rows.push(
      {
        role: "user",
        messageId: crypto.randomUUID(),
        text: text + (images.length ? "  [" + images.length + " 张图片]" : ""),
      },
      {
        role: "assistant",
        text:
          "演示已收到 " +
          text.length +
          " 个字符 · " +
          mode +
          "。内容仅保留在本次进程中。",
      },
    );
    this.watchers.get(id)?.([...rows]);
  }
  async run(id: string, text: string) {
    await this.send(id, text, [], "queue");
    return this.history.get(id)!.at(-1)!.text;
  }
  async rewind(id: string, messageId: string) {
    const rows = this.history.get(id)!;
    const index = rows.findIndex(
      (row) => row.role === "user" && row.messageId === messageId,
    );
    if (index < 0) throw Error("Unknown message");
    rows.splice(index);
    this.watchers.get(id)?.([...rows]);
  }
  async create(
    provider: string,
    cwd: string,
    modeId?: string,
    initial?: InitialMessage,
  ) {
    const [name, ...model] = provider.split("/");
    const id = this.add(initial?.title || "新会话", cwd, name, model.join("/"));
    const agent = this.agents.at(-1)!;
    agent.currentModeId = modeId;
    agent.thinkingOptionId = initial?.thinkingOptionId;
    if (initial) await this.send(id, initial.prompt, initial.images, "queue");
    this.list(this.agents.filter((a) => !a.archivedAt));
    return id;
  }
  async archive(id: string) {
    this.agents.find((a) => a.id === id)!.archivedAt = new Date().toISOString();
    this.list(this.agents.filter((a) => !a.archivedAt));
  }
  async archived() {
    return this.agents.filter((a) => a.archivedAt);
  }
  async restore(id: string) {
    this.agents.find((a) => a.id === id)!.archivedAt = null;
    this.list(this.agents.filter((a) => !a.archivedAt));
  }
  async fork(id: string, instruction: string) {
    const src = this.agents.find((a) => a.id === id)!;
    const created = this.add(
      "Fork · " + src.title,
      src.cwd,
      src.provider,
      src.model!,
    );
    this.history.set(created, [...this.history.get(id)!]);
    await this.send(created, instruction, [], "queue");
    this.list(this.agents.filter((a) => !a.archivedAt));
    return created;
  }
  async answer(
    id: string,
    requestId: string,
    response: Parameters<Host["answer"]>[2],
  ) {
    const allow = response.behavior === "allow";
    const agent = this.agents.find((a) => a.id === id)!;
    agent.pendingPermissions = agent.pendingPermissions.filter(
      (p) => p.id !== requestId,
    );
    this.history
      .get(id)!
      .push({ role: "note", text: allow ? "已允许" : "已拒绝" });
    this.list(this.agents.filter((a) => !a.archivedAt));
    this.watchers.get(id)?.([...this.history.get(id)!]);
  }
  async close() {
    this.watchers.clear();
  }
}
