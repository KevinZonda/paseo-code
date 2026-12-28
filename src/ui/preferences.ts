import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  TranscriptConfigSchema,
  DEFAULT_TRANSCRIPT_CONFIG,
  WheelScrollLinesSchema,
} from "#/tui/config";
import { getDataDir } from "../adapters/environment.ts";
import { LanguageSelectorComponent } from "#/tui/components/dialogs/language-selector";
import { tr } from "../core/locale.ts";
import {
  ChoicePickerComponent,
  ThemeSelectorComponent,
  CopyOnSelectSelectorComponent,
  ToolCallDensitySelectorComponent,
  ThinkingDisplaySelectorComponent,
  ScrollSpeedSelectorComponent,
  listCustomThemesSync,
  loadCustomThemeMerged,
  getBuiltInPalette,
} from "./kimi.ts";

export const minSidebarWidth = 16;

const schema = TranscriptConfigSchema.extend({
  language: z.enum(["en", "zh"]),
  notifications: z.boolean(),
  theme: z.string().min(1),
  copyOnSelect: z.boolean(),
  wheelScrollLines: WheelScrollLinesSchema,
  sidebar: z.boolean(),
  sidebarWidth: z.int().min(minSidebarWidth),
});
export type Preferences = z.infer<typeof schema>;
const defaults: Preferences = {
  ...DEFAULT_TRANSCRIPT_CONFIG,
  language: "zh",
  notifications: false,
  theme: "auto",
  copyOnSelect: false,
  wheelScrollLines: "auto",
  sidebar: false,
  sidebarWidth: 29,
};
const file = () => join(getDataDir(), "settings.json");
export function readSettings(onError?: (error: unknown) => void): Preferences {
  try {
    if (!existsSync(file())) return { ...defaults };
    return schema.parse({
      ...defaults,
      ...JSON.parse(readFileSync(file(), "utf8")),
    });
  } catch (error) {
    onError?.(error);
    return { ...defaults };
  }
}
export function saveSettings(settings: Preferences) {
  mkdirSync(getDataDir(), { recursive: true });
  const path = file(),
    temp = path + "." + process.pid + ".tmp";
  writeFileSync(temp, JSON.stringify(schema.parse(settings), null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(temp, path);
}
export async function paletteFor(name: string, detected: "dark" | "light") {
  if (name === "auto") return getBuiltInPalette(detected);
  if (name === "dark" || name === "light") return getBuiltInPalette(name);
  if (listCustomThemesSync().includes(name)) {
    const palette = await loadCustomThemeMerged(name);
    if (palette) return palette;
  }
  throw Error(tr("无法加载主题 ", "Cannot load theme ") + name);
}
export function preferenceMenu(
  current: Preferences,
  section: string,
  rows: number,
  onCancel: () => void,
  change: (patch: Partial<Preferences>) => void,
  open: (section: string) => void,
) {
  const layout = { maxBodyRows: Math.max(2, rows - 13) };
  const on = tr("开", "On");
  const off = tr("关", "Off");
  switch (section) {
    case "language":
      return new LanguageSelectorComponent({
        currentValue: current.language,
        onCancel,
        onSelect: (language) => change({ language }),
      });
    case "notifications":
      return new ChoicePickerComponent({
        title: tr("桌面通知", "Desktop notifications"),
        currentValue: current.notifications ? "on" : "off",
        options: [
          { value: "off", label: off },
          {
            value: "on",
            label: on,
            description: tr(
              "会话完成、出错或等待处理时提醒。通知中会显示会话标题。",
              "Show session titles when a turn finishes, fails or needs input.",
            ),
          },
        ],
        onCancel,
        onSelect: (value) => change({ notifications: value === "on" }),
      });
    case "theme":
      return new ThemeSelectorComponent({
        currentValue: current.theme,
        onCancel,
        onSelect: (theme) => change({ theme }),
      });
    case "tools":
      return new ToolCallDensitySelectorComponent({
        current,
        layout,
        onCancel,
        onSelect: (toolCallDensity) => change({ toolCallDensity }),
      });
    case "thinking":
      return new ThinkingDisplaySelectorComponent({
        current,
        layout,
        onCancel,
        onSelect: (thinking) => change({ thinking }),
      });
    case "copy":
      return new CopyOnSelectSelectorComponent({
        currentValue: current.copyOnSelect,
        onCancel,
        onSelect: (copyOnSelect) => change({ copyOnSelect }),
      });
    case "speed":
      return new ScrollSpeedSelectorComponent({
        currentValue: current.wheelScrollLines,
        onCancel,
        onSelect: (wheelScrollLines) => change({ wheelScrollLines }),
      });
    default:
      const themeName =
        new Map([
          ["auto", tr("跟随终端", "Match terminal")],
          ["light", tr("浅色", "Light")],
          ["dark", tr("深色", "Dark")],
        ]).get(current.theme) ?? current.theme;
      const density = {
        compact: tr("紧凑", "Compact"),
        balanced: tr("均衡", "Balanced"),
        detailed: tr("详细", "Detailed"),
        ungrouped: tr("逐条显示", "Ungrouped"),
      }[current.toolCallDensity];
      return new ChoicePickerComponent({
        title: tr("界面设置", "Settings"),
        pageSize: Math.max(2, Math.min(8, Math.floor((rows - 10) / 2))),
        options: [
          {
            value: "theme",
            label: tr("主题", "Theme"),
            description: themeName,
          },
          {
            value: "tools",
            label: tr("工具调用", "Tool calls"),
            description: density,
          },
          {
            value: "thinking",
            label: tr("思考过程", "Thinking"),
            description:
              current.thinking === "grouped"
                ? tr("分组", "Grouped")
                : tr("逐条显示", "Ungrouped"),
          },
          {
            value: "copy",
            label: tr("选中即复制", "Copy on select"),
            description: current.copyOnSelect ? on : off,
          },
          {
            value: "speed",
            label: tr("滚轮速度", "Scroll speed"),
            description:
              current.wheelScrollLines === "auto"
                ? tr("自动", "Automatic")
                : current.wheelScrollLines +
                  tr(
                    " 行",
                    current.wheelScrollLines === 1 ? " line" : " lines",
                  ),
          },
          {
            value: "sidebar",
            label: tr("会话侧栏", "Session sidebar"),
            description: current.sidebar
              ? tr("自适应", "Responsive")
              : tr("隐藏", "Hidden"),
          },
          {
            value: "language",
            label: tr("语言 / Language", "Language / 语言"),
            description: current.language === "en" ? "English" : "简体中文",
          },
          {
            value: "notifications",
            label: tr("桌面通知", "Desktop notifications"),
            description: current.notifications ? on : off,
          },
        ],
        onCancel,
        onSelect: (value) =>
          value === "sidebar"
            ? change({ sidebar: !current.sidebar })
            : open(value),
      });
  }
}
