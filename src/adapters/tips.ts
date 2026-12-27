import type { ToolbarTip } from "../../vendor/kimi/apps/kimi-code/src/tui/constant/tips.ts";
export type { ToolbarTip };
export const TRANSCRIPT_GROUPING_TIP: ToolbarTip = {
  text: { en: "F3 to browse sessions", zh: "F3 浏览会话" },
};
export const ALL_TIPS: ToolbarTip[] = [
  TRANSCRIPT_GROUPING_TIP,
  { text: { en: "Tab to switch sessions", zh: "Tab 切换会话" } },
  { text: { en: "F2 for settings", zh: "F2 界面设置" } },
  { text: { en: "Ctrl+B for sessions", zh: "Ctrl+B 会话侧栏" } },
];
export const WORKING_TIPS = ALL_TIPS;
