import {
  t as translate,
  type LocalizedText,
} from "../../vendor/kimi/apps/kimi-code/src/tui/i18n.ts";
export * from "../../vendor/kimi/apps/kimi-code/src/tui/i18n.ts";
export function t(text: LocalizedText) {
  if (text.en === "Never Ask")
    return translate({ en: "YOLO", zh: "YOLO" });
  if (text.en === "Tab toggle provider")
    return translate({ en: "← → switch provider", zh: "← → 切换服务提供方" });
  if (text.en === "Welcome to Kimi Code!")
    return translate({ en: "Welcome to Paseo!", zh: "欢迎使用 Paseo！" });
  // Kimi's local queue can be edited in-place. Paseo owns the remote queue.
  if (text.en.endsWith("↑ to edit · will send after current task"))
    return translate({ en: "Queued on Paseo", zh: "Paseo 消息队列" });
  if (text.en === "context: 0%")
    return translate({ en: "context: —", zh: "上下文：—" });
  return translate(text);
}
