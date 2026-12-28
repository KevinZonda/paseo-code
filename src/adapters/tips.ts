import type { ToolbarTip } from "../../vendor/kimi/apps/kimi-code/src/tui/constant/tips.ts";
export type { ToolbarTip };
export const TRANSCRIPT_GROUPING_TIP: ToolbarTip = {
  text: { en: "F3 to browse sessions", zh: "F3 浏览会话" },
};
export const ALL_TIPS: ToolbarTip[] = [
  TRANSCRIPT_GROUPING_TIP,
  { text: { en: "Tab to switch sessions", zh: "Tab 切换会话" } },
  { text: { en: "/plan toggles plan mode", zh: "/plan 切换计划模式" } },
  { text: { en: "Ctrl+E to edit a draft", zh: "Ctrl+E 外部编辑草稿" } },
  { text: { en: "F2 for settings", zh: "F2 界面设置" } },
  { text: { en: "Ctrl+B for sessions", zh: "Ctrl+B 会话侧栏" } },
];
export const WORKING_TIPS = ALL_TIPS;
