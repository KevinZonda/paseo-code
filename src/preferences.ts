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
import { getDataDir } from "./adapters/environment.ts";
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

const schema = TranscriptConfigSchema.extend({
  theme: z.string().min(1),
  copyOnSelect: z.boolean(),
  wheelScrollLines: WheelScrollLinesSchema,
  sidebar: z.boolean(),
});
export type Preferences = z.infer<typeof schema>;
const defaults: Preferences = {
  ...DEFAULT_TRANSCRIPT_CONFIG,
  theme: "auto",
  copyOnSelect: false,
  wheelScrollLines: "auto",
  sidebar: false,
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
  throw Error("无法加载主题 " + name);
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
  switch (section) {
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
          ["auto", "跟随终端"],
          ["light", "浅色"],
          ["dark", "深色"],
        ]).get(current.theme) ?? current.theme;
      const density = {
        compact: "紧凑",
        balanced: "均衡",
        detailed: "详细",
        ungrouped: "逐条显示",
      }[current.toolCallDensity];
      return new ChoicePickerComponent({
        title: "界面设置",
        pageSize: Math.max(2, Math.min(6, Math.floor((rows - 10) / 2))),
        options: [
          { value: "theme", label: "主题", description: themeName },
          {
            value: "tools",
            label: "工具调用",
            description: density,
          },
          {
            value: "thinking",
            label: "思考过程",
            description: current.thinking === "grouped" ? "分组" : "逐条显示",
          },
          {
            value: "copy",
            label: "选中即复制",
            description: current.copyOnSelect ? "开" : "关",
          },
          {
            value: "speed",
            label: "滚轮速度",
            description:
              current.wheelScrollLines === "auto"
                ? "自动"
                : current.wheelScrollLines + " 行",
          },
          {
            value: "sidebar",
            label: "会话侧栏",
            description: current.sidebar ? "自适应" : "隐藏",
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
