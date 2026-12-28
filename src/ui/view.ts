import { commandHelp } from "../core/commands.ts";
import { currentTheme } from "./kimi.ts";
import { tr } from "../core/locale.ts";
import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, type Component } from "@moonshot-ai/pi-tui";
import type { Agent, Line } from "../core/model.ts";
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
          "## Paseo Code  ·  快捷键",
          "**F3** 浏览会话，**Tab / Shift+Tab** 切换会话，**Ctrl+B** 切换侧栏。**Ctrl+P** 跳到待审批会话，**Ctrl+N** 浏览通知，**Ctrl+G** 处理请求。",
          "**Enter** 发送（运行中排队），**Ctrl+S** 追加指令，**Esc** 中断生成。**Shift+Enter** 换行，**Ctrl+E** 在外部编辑器中编辑草稿，**Ctrl+V** 粘贴图片。",
          "**Ctrl+F** 搜索对话，**PgUp / PgDn** 滚动，**Ctrl+O** 切换工具详情。**Ctrl+C** 复制选区，**Alt+C** 复制最近一轮回复，**Alt+B** 复制最后一个代码块。",
          "**F2** 打开设置，**Ctrl+Q** 退出。按 **Esc** 返回对话。",
          "## 命令",
          "输入 @ 补全主机路径，!命令 确认后在主机运行。用 !! 或 // 发送以感叹号或斜杠开头的文本。",
          commandHelp(),
        ].join("\n\n"),
        [
          "## Paseo Code  ·  Shortcuts",
          "**F3** lists sessions. **Tab / Shift+Tab** switches sessions and **Ctrl+B** toggles the sidebar. **Ctrl+P** jumps to a pending request. **Ctrl+N** browses updates and **Ctrl+G** handles a request.",
          "**Enter** sends or queues a message. **Ctrl+S** steers a running turn and **Esc** stops it. **Shift+Enter** inserts a line break. **Ctrl+E** opens your editor and **Ctrl+V** pastes an image.",
          "**Ctrl+F** searches the conversation. **PgUp / PgDn** scrolls. **Ctrl+O** toggles tool details. **Ctrl+C** copies a selection, **Alt+C** the last reply and **Alt+B** the last code block.",
          "**F2** opens settings. **Ctrl+Q** quits. Press **Esc** to return to the conversation.",
          "## Commands",
          "Type @ to complete host paths. !command runs on the host after confirmation. Use !! or // for a literal leading exclamation mark or slash.",
          commandHelp(),
        ].join("\n\n"),
      );
    },
  },
];
