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
          "**F3** 浏览会话，**Tab / Shift+Tab** 切换会话，**Ctrl+B** 切换侧栏。拖动侧栏右边的分隔线调整宽度。**Ctrl+P** 跳到待审批会话，**Ctrl+N** 浏览通知。",
          "审批面板中按 **Esc** 暂存请求，**Ctrl+G** 重新打开。输入 **/plan** 切换计划模式，**Ctrl+E** 或 **/edit** 在外部编辑器中编辑草稿。",
          "**Enter** 发送（运行中排队），**Ctrl+S** 追加指令，**/queue** 管理队列。**Shift+Enter** 换行，**Ctrl+V** 粘贴图片。",
          "**Ctrl+C** 优先复制选区。生成中按 **Ctrl+C** 或 **Esc** 中断。空闲时按 **Ctrl+C** 清空草稿，输入框为空时连按两次退出。",
          "空闲时连按两次 **Esc** 或输入 **/undo** 选择回退位置。按 **Enter** 立即回退对话并回填提示词，文件保持不变。按 **Esc** 取消。",
          "**Ctrl+F** 搜索对话，**PgUp / PgDn** 滚动，**Ctrl+O** 切换工具详情。**Alt+C** 复制最近一轮回复，**Alt+B** 复制最后一个代码块。",
          "**F2** 打开设置，**Ctrl+Q** 退出。按 **Esc** 返回对话。",
          "## 命令",
          "输入 @ 补全主机路径，!命令 确认后在主机运行。用 !! 或 // 发送以感叹号或斜杠开头的文本。",
          commandHelp(),
        ].join("\n\n"),
        [
          "## Paseo Code  ·  Shortcuts",
          "**F3** lists sessions. **Tab / Shift+Tab** switches sessions and **Ctrl+B** toggles the sidebar. Drag its right edge to resize it. **Ctrl+P** jumps to a pending request. **Ctrl+N** browses updates.",
          "Press **Esc** to leave a request pending and **Ctrl+G** to reopen it. Use **/plan** to toggle plan mode and **Ctrl+E** or **/edit** to edit a draft externally.",
          "**Enter** sends or queues a message. **Ctrl+S** steers a running turn and **/queue** manages queued messages. **Shift+Enter** inserts a line break. **Ctrl+V** pastes an image.",
          "**Ctrl+C** copies selected text. During generation, **Ctrl+C** or **Esc** stops the turn. When idle, **Ctrl+C** clears the draft. Press it twice with an empty input to quit.",
          "When idle, press **Esc** twice or type **/undo** to select a prompt. **Enter** immediately rewinds the conversation and restores the prompt for editing. Files stay unchanged. **Esc** cancels.",
          "**Ctrl+F** searches the conversation. **PgUp / PgDn** scrolls. **Ctrl+O** toggles tool details. **Alt+C** copies the last reply and **Alt+B** the last code block.",
          "**F2** opens settings. **Ctrl+Q** quits. Press **Esc** to return to the conversation.",
          "## Commands",
          "Type @ to complete host paths. !command runs on the host after confirmation. Use !! or // for a literal leading exclamation mark or slash.",
          commandHelp(),
        ].join("\n\n"),
      );
    },
  },
];
