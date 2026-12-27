import type { Agent, Host, Line, Listener, Photo, Behavior } from "./model.ts";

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
      pendingPermissions: [],
    });
    this.history.set(id, []);
    return id;
  }
  constructor() {
    const first = this.add(
      "终端输入与剪贴板",
      "~/BetterPaseo/PaseoTUI",
      "codex",
      "gpt-5.5",
    );
    this.add("工作区与会话切换", "~/BetterPaseo/PaseoTUI", "claude", "sonnet");
    this.add("离线草稿", "~/BetterPaseo/Native", "codex", "gpt-5.5");
    this.agents[1].pendingPermissions = [
      {
        id: "demo",
        provider: "claude",
        kind: "tool",
        name: "Read",
        description: "读取 README.md（仅演示）",
      },
    ];
    this.history.set(first, [
      { role: "user", text: "怎么在终端中切换会话并保留草稿？" },
      { role: "tool", text: "Read  ·  README.md  ·  completed" },
      {
        role: "assistant",
        text: "输入一段文字，按 **Tab** 切换会话，再按 **Shift+Tab** 返回。每个会话都有自己的编辑器和图片列表。\n\n```sh\nnpm start -- --demo\n```\n\n这是离线演示。可以试试发送消息、复制代码或处理第二个会话的审批。",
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
    receive([...this.history.get(id)!]);
    return () => {
      this.watchers.delete(id);
    };
  }
  async send(id: string, text: string, images: Photo[], mode: Behavior) {
    const rows = this.history.get(id)!;
    rows.push(
      {
        role: "user",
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
  async create(provider: string, cwd: string) {
    const id = this.add("新会话", cwd, provider, "demo");
    this.list([...this.agents]);
    return id;
  }
  async answer(id: string, requestId: string, allow: boolean) {
    const agent = this.agents.find((a) => a.id === id)!;
    agent.pendingPermissions = agent.pendingPermissions.filter(
      (p) => p.id !== requestId,
    );
    this.history
      .get(id)!
      .push({ role: "note", text: allow ? "已允许" : "已拒绝" });
    this.list([...this.agents]);
    this.watchers.get(id)?.([...this.history.get(id)!]);
  }
  async close() {
    this.watchers.clear();
  }
}
