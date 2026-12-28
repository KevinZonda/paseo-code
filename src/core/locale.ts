import { t } from "#/tui/i18n";

// Share Kimi's locale with the Paseo-specific controls.
export function tr(zh: string, en: string): string {
  return t({ zh, en });
}
