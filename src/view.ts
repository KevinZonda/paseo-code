import { currentTheme } from "./kimi.ts";
import { tr } from "./locale.ts";
import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, type Component } from "@moonshot-ai/pi-tui";
import type { Agent, Line } from "./model.ts";
export const mint = (s: string) => currentTheme.fg("success", s),
  muted = (s: string) => currentTheme.fg("textDim", s),
  gold = (s: string) => currentTheme.fg("warning", s),
  ice = (s: string) => currentTheme.fg("primary", s),
  red = (s: string) => currentTheme.fg("error", s);
const selected = (s: string) => currentTheme.boldFg("roleUser", s);
export const safe = (s: string) =>
  stripVTControlCharacters(s)
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
export const flat = (s: string) => safe(s).replace(/\s+/g, " ");
export const clip = (s: string, w: number) =>
  truncateToWidth(s, Math.max(w, 0), "…");
export const row = (fn: (w: number) => string[]): Component => ({
  render: fn,
  invalidate() {},
});
export function name(a: Agent) {
  return flat(a.title || a.id.slice(0, 10));
}
export function folder(a: Agent) {
  return flat(a.cwd).split(/[\\/]/).filter(Boolean).at(-1) || "/";
}
export function dot(a: Agent) {
  if (a.pendingPermissions.length) return gold("◆");
  if (a.status === "running") return mint("●");
  if (a.status === "error") return red("×");
  return muted("○");
}
export function sidebar(agents: Agent[], id: string, w: number, h: number) {
  const lines: string[] = [];
  const targets: (string | undefined)[] = [];
  let current = 0,
    prev = "";
  for (const a of agents) {
    if (a.cwd !== prev) {
      lines.push(" " + ice(clip(folder(a), w - 3)));
      targets.push(undefined);
      prev = a.cwd;
    }
    targets.push(a.id);
    const active = a.id === id;
    if (active) current = lines.length;
    const title = truncateToWidth(name(a), w - 5, "…", true);
    lines.push(" " + dot(a) + " " + (active ? selected(title) : title));
  }
  const start = Math.max(
    0,
    Math.min(lines.length - h, current - Math.floor(h / 2)),
  );
  return {
    lines: Array.from(
      { length: h },
      (_, i) =>
        truncateToWidth(lines[i + start] ?? "", w - 1, "…", true) + muted("│"),
    ),
    targets: targets.slice(start, start + h),
  };
}
export const help: Line[] = [
  {
    role: "assistant",
    get text() {
      return tr(
        [
          "## Paseo TUI  ·  快捷键",
          "**F3** 浏览会话，**Tab / Shift+Tab** 切换会话，**Ctrl+B** 切换侧栏。**Ctrl+P** 跳到待审批会话，**Ctrl+N** 浏览通知，**Ctrl+G** 处理请求。",
          "**Enter** 发送（运行中排队），**Ctrl+S** 追加指令，**Esc** 中断生成。**Shift+Enter** 换行，**Ctrl+E** 在外部编辑器中编辑草稿，**Ctrl+V** 粘贴图片。",
          "**Ctrl+F** 搜索对话，**PgUp / PgDn** 滚动，**Ctrl+O** 切换工具详情。**Ctrl+C** 复制选区，**Alt+C** 复制最近一轮回复，**Alt+B** 复制最后一个代码块。",
          "**F2** 打开设置，**Ctrl+Q** 退出。按 **Esc** 返回对话。",
          "## 会话与工具",
          "- `/host` 切换已保存的主机，`/cd` 浏览主机目录。新目录中直接输入第一条消息即可。",
          "- `/pin` 置顶，`/favorite` 收藏，`/favorites` 查看收藏，`/resume .` 只看当前目录。",
          "- `/archive` 归档，`/restore` 恢复，`/fork` 派生会话，`/compact` 请求服务压缩上下文。",
          "- `/git` 查看文件，`/diff` 查看差异，`/review` 逐文件审阅，`/changes` 查看会话编辑记录。",
          "- `/new` 选择模型新建会话，或输入 `/new provider/model [目录]`。用 `/resume` 浏览会话，`/find 关键词` 按标题、路径或 ID 切换。",
          "- `/model` 切换模型，`/effort` 调整推理强度，`/permission` 选择权限，`/plan` 切换计划模式。可用选项取决于服务提供方。",
          "- `/queue` 管理队列，`/tasks` 查看后台任务，`/steer 内容` 追加指令，`/stop` 中断生成。",
          "- `/title` 查看或修改标题，`/search` 搜索对话，`/export` 导出对话，`/undo` 回退对话。",
          "- `/worktree` 管理工作树，`/status` 查看状态，`/usage` 查看用量。",
          "## 输入与设置",
          "- `@` 补全主机上的路径，`!命令` 确认后在主机运行。用 `!!` 或 `//` 向智能体发送以感叹号或斜杠开头的文本。",
          "- `/edit` 编辑草稿，`/image` 添加截图，`/clear-images` 移除全部附件。用 `/copy` 复制回复，`/code` 复制代码。",
          "- `/settings` 调整界面，`/theme` 更换主题，`/sidebar` 切换侧栏，`/language en` 切换到英文，`/notifications on|off` 开关桌面通知。",
          "- `/refresh` 重新读取时间线，`/quit` 退出。",
        ].join("\n\n"),
        [
          "## Paseo TUI  ·  Shortcuts",
          "**F3** lists sessions. **Tab / Shift+Tab** switches sessions and **Ctrl+B** toggles the sidebar. **Ctrl+P** jumps to a pending request. **Ctrl+N** browses updates and **Ctrl+G** handles a request.",
          "**Enter** sends or queues a message. **Ctrl+S** steers a running turn and **Esc** stops it. **Shift+Enter** inserts a line break. **Ctrl+E** opens your editor and **Ctrl+V** pastes an image.",
          "**Ctrl+F** searches the conversation. **PgUp / PgDn** scrolls. **Ctrl+O** toggles tool details. **Ctrl+C** copies a selection, **Alt+C** the last reply and **Alt+B** the last code block.",
          "**F2** opens settings. **Ctrl+Q** quits. Press **Esc** to return to the conversation.",
          "## Sessions and tools",
          "- `/host` switches hosts. `/cd` browses host directories. Type a first message in a new project to get started.",
          "- `/pin` pins a session. `/favorite` adds or removes a favorite. Use `/favorites` to browse or `/resume .` for this project.",
          "- `/archive` archives the session, `/restore` recovers one, `/fork` starts a new thread with context and `/compact` asks the provider to compact.",
          "- `/git` lists changes. `/diff` shows the patch, `/review` steps through files and `/changes` lists session edits.",
          "- `/new` opens a model picker. You can also use `/new provider/model [directory]`. Browse sessions with `/resume` or switch by title, path or ID with `/find keyword`.",
          "- `/model` switches models, `/effort` adjusts reasoning, `/permission` selects permissions and `/plan` toggles planning. Available options depend on the provider.",
          "- `/queue` manages queued messages. `/tasks` shows background work. `/steer text` adds instructions to the running turn and `/stop` interrupts it.",
          "- `/title` shows or changes the session title. Use `/search` to find messages, `/export` to save the conversation and `/undo` to rewind.",
          "- `/worktree` manages worktrees. `/status` shows session details and `/usage` shows usage.",
          "## Input and settings",
          "- `@` completes paths on the host. `!command` runs on the host after confirmation. Use `!!` or `//` to send a literal leading exclamation mark or slash.",
          "- `/edit` opens your draft. `/image` attaches a screenshot and `/clear-images` removes attachments. Use `/copy` to copy the reply and `/code` to copy the last code block.",
          "- `/settings` opens preferences. `/theme` selects a theme and `/sidebar` toggles the sidebar. `/language zh` switches to Chinese. `/notifications on|off` controls desktop alerts.",
          "- `/refresh` reloads the timeline. `/quit` exits.",
        ].join("\n\n"),
      );
    },
  },
];
