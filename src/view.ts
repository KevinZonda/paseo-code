import { currentTheme } from "./kimi.ts";
import { stripVTControlCharacters } from "node:util";
import {
  truncateToWidth,
  visibleWidth,
  type Component,
} from "@moonshot-ai/pi-tui";
import type { Agent, Line } from "./model.ts";
export const mint = (s: string) => currentTheme.fg("success", s),
  muted = (s: string) => currentTheme.fg("textDim", s),
  gold = (s: string) => currentTheme.fg("warning", s),
  ice = (s: string) => currentTheme.fg("primary", s),
  red = (s: string) => currentTheme.fg("error", s),
  bold = (s: string) => currentTheme.boldFg("textStrong", s);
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
export function bar(left: string, right: string, w: number) {
  const gap = w - visibleWidth(left) - visibleWidth(right);
  return gap > 0 ? left + " ".repeat(gap) + right : clip(left, w);
}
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
    text: [
      "## Paseo TUI  ·  快捷键",
      "**Tab / Shift+Tab** 切换会话，**Ctrl+P** 跳到待审批会话，**Ctrl+G** 处理当前请求。",
      "**Enter** 发送（运行中排队），**Shift+Enter** 换行，**Ctrl+V** 附加剪贴板图片。",
      "**PgUp / PgDn** 滚动，**Ctrl+C** 复制选区，**Ctrl+Q** 退出。",
      "**Alt+C** 复制最近一轮回复，**Alt+B** 复制最后一个代码块。两者均保留输入草稿。",
      "**Ctrl+O** 展开或收起工具输出，**Ctrl+B** 隐藏或显示会话栏，**F2** 打开界面设置。",
      "## 命令",
      "- `/settings` 调整工具、思考、复制和滚动，`/theme [auto|dark|light|主题名]` 切换主题",
      "- `/new provider/model [目录]` 新建会话，默认沿用当前工作目录",
      "- `/find 关键词` 按标题、路径或 ID 切换",
      "- `/steer 内容` 运行中追加，`/image` 添加截图，`/clear-images` 移除全部附件",
      "- `/copy` 复制最近一轮回复原文，`/code` 复制最后一个代码块",
      "- `/refresh` 重新读取时间线，`/quit` 退出，`//` 开头发送字面斜杠",
      "按 **Esc** 返回对话。",
    ].join("\n\n"),
  },
];
