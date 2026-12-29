import { tr } from "./locale.ts";

interface Spec {
  zh: string;
  en: string;
  alias?: string;
  usage?: string;
  exact?: boolean;
  recovery?: "host" | "session";
}
const definitions = {
  resume: {
    zh: "浏览 Paseo 会话",
    en: "Browse Paseo sessions",
    alias: "sessions",
    usage: "[. | pinned | path]",
    recovery: "session",
  },
  settings: { zh: "界面设置", en: "Interface settings" },
  theme: { zh: "选择主题", en: "Choose a theme", usage: "[theme]" },
  sidebar: { zh: "切换会话栏", en: "Toggle the sidebar" },
  help: {
    zh: "快捷键与命令",
    en: "Shortcuts and commands",
    exact: true,
    recovery: "host",
  },
  find: {
    zh: "查找会话",
    en: "Find a session",
    usage: "<query>",
    recovery: "session",
  },
  new: {
    zh: "打开新会话草稿",
    en: "Open a draft for a new session",
    usage: "[provider/model [path]]",
    recovery: "session",
  },
  steer: { zh: "追加消息", en: "Steer the active turn", usage: "<text>" },
  image: { zh: "粘贴图片", en: "Paste an image", exact: true },
  "clear-images": {
    zh: "移除图片",
    en: "Remove attached images",
    exact: true,
    recovery: "host",
  },
  copy: { zh: "复制回复", en: "Copy the latest reply", exact: true },
  code: { zh: "复制代码", en: "Copy the latest code block", exact: true },
  refresh: { zh: "刷新时间线", en: "Refresh the timeline", exact: true },
  quit: { zh: "退出", en: "Quit", exact: true, recovery: "host" },
  model: { zh: "选择模型", en: "Choose a model" },
  provider: {
    zh: "选择服务提供方和模型",
    en: "Choose a provider and model",
    usage: "[name]",
  },
  effort: { zh: "调整推理强度", en: "Adjust reasoning effort" },
  permission: { zh: "权限模式", en: "Choose a permission mode" },
  plan: { zh: "计划模式", en: "Plan mode" },
  search: { zh: "搜索对话内容", en: "Search the conversation" },
  undo: { zh: "撤销对话", en: "Rewind the conversation" },
  export: {
    zh: "导出对话",
    en: "Export the conversation",
    alias: "export-md",
    usage: "[file.md]",
  },
  title: {
    zh: "会话标题",
    en: "Session title",
    alias: "rename",
    usage: "[title]",
  },
  tasks: { zh: "后台任务", en: "Background tasks", alias: "task" },
  queue: { zh: "管理消息队列", en: "Manage queued messages" },
  usage: { zh: "查看用量", en: "Show usage" },
  status: { zh: "查看状态", en: "Show status" },
  worktree: { zh: "管理 Git 工作树", en: "Manage Git worktrees" },
  language: { zh: "切换语言", en: "Switch languages", usage: "[zh | en]" },
  notifications: {
    zh: "桌面通知",
    en: "Desktop notifications",
    usage: "[on | off]",
  },
  edit: { zh: "用外部编辑器编辑", en: "Open an external editor" },
  host: {
    zh: "切换主机",
    en: "Switch host",
    usage: "[name|@serverId]",
    recovery: "host",
  },
  archive: { zh: "归档会话", en: "Archive this session" },
  restore: {
    zh: "恢复归档会话",
    en: "Restore archived session",
    usage: "[id]",
    recovery: "session",
  },
  pin: { zh: "置顶或取消置顶", en: "Toggle pin" },
  favorite: { zh: "收藏或取消收藏", en: "Toggle favorite" },
  favorites: { zh: "浏览收藏", en: "Browse favorites", recovery: "session" },
  fork: { zh: "派生会话", en: "Fork with current context", usage: "[prompt]" },
  compact: { zh: "压缩上下文", en: "Compact context" },
  cd: {
    zh: "选择主机目录",
    en: "Choose host directory",
    usage: "[path]",
    recovery: "session",
  },
  git: { zh: "Git 状态", en: "Git status" },
  diff: { zh: "查看差异", en: "View diff", usage: "[file]" },
  review: { zh: "逐个审阅文件", en: "Review files" },
  changes: { zh: "会话修改的文件", en: "Files modified in this session" },
  stop: { zh: "中断当前任务", en: "Interrupt the active turn" },
} satisfies Record<string, Spec>;
export type CommandName = keyof typeof definitions;

const names = Object.keys(definitions) as CommandName[];
const lookup = new Map<string, CommandName>();
for (const name of names) {
  const spec: Spec = definitions[name];
  lookup.set("/" + name, name);
  if (spec.alias) lookup.set("/" + spec.alias, name);
}

export function localCommands() {
  return names.map((name) => {
    const spec: Spec = definitions[name];
    return {
      name,
      description: tr(spec.zh, spec.en),
      aliases: spec.alias ? [spec.alias] : undefined,
    };
  });
}
export function commandHelp() {
  return localCommands()
    .map(({ name, description, aliases }) => {
      const { usage }: Spec = definitions[name];
      const label = "/" + name + (usage ? " " + usage : "");
      const alias = aliases ? " (`/" + aliases[0] + "`)" : "";
      return "- `" + label + "`" + alias + " · " + description;
    })
    .join("\n");
}

export function parseInput(raw: string) {
  if (raw === "/") return { kind: "hint" } as const;
  if (raw.startsWith("//") || raw.startsWith("!!"))
    return { kind: "message", text: raw.slice(1), mode: "queue" } as const;
  if (raw.startsWith("!"))
    return { kind: "shell", text: raw.slice(1).trim() } as const;
  const word = raw.split(/\s+/, 1)[0];
  const name = lookup.get(word);
  if (name) {
    const spec: Spec = definitions[name];
    const arg = raw.slice(word.length).trim();
    if (name === "steer")
      return { kind: "message", text: arg, mode: "steer" } as const;
    if (!spec.exact || !arg)
      return { kind: "command", name, arg, recovery: spec.recovery } as const;
  }
  return { kind: "message", text: raw, mode: "queue" } as const;
}
