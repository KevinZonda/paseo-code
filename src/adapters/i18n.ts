export type LocalizedText = { en: string; zh: string };
export function t(text: LocalizedText) {
  return process.env.PASEO_TUI_LANG === "en" ? text.en : text.zh;
}
