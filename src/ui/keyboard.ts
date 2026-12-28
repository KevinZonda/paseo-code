import {
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type TuiDomScreen,
} from "@moonshot-ai/pi-tui";
import type { Composer, TUIState } from "./kimi.ts";

// Modal input, completion and search retain their own key bindings.
export function shortcut(
  data: string,
  ui: TuiDomScreen,
  editor: Composer,
  panel: TUIState["notifyPanel"],
  help: boolean,
  running: boolean,
  busy: boolean,
) {
  if (panel.focused && !matchesKey(data, "ctrl+g")) return;
  if (matchesKey(data, "ctrl+n") && panel.canFocus()) return "notifications";
  if (
    editor.isShowingAutocomplete() &&
    (matchesKey(data, "escape") ||
      matchesKey(data, "tab") ||
      matchesKey(data, "shift+tab"))
  )
    return;
  if (ui.getFocusedComponent() !== editor && !panel.focused) return;
  if (matchesKey(data, "escape")) {
    if (help) return "closeHelp";
    if (running) return "stop";
    return busy ? "consume" : "undoEsc";
  }
  if (matchesKey(data, "f1")) return help ? "closeHelp" : "help";
  if (matchesKey(data, "f3")) return "resume";
  if (matchesKey(data, "f2")) return "settings";
  // Input listeners run before pi-tui filters Kitty key releases.
  if (matchesKey(data, "ctrl+b"))
    return isKeyRelease(data) || isKeyRepeat(data) ? "consume" : "sidebar";
  if (matchesKey(data, "tab")) return "next";
  if (matchesKey(data, "shift+tab")) return "previous";
  if (matchesKey(data, "ctrl+p")) return "pending";
  if (matchesKey(data, "ctrl+g")) return "approve";
  if (help) return "consume";
  if (matchesKey(data, "alt+c")) return "copy";
  if (matchesKey(data, "alt+b")) return "code";
  if (process.platform === "win32" && matchesKey(data, "ctrl+v"))
    return "image";
  if (busy) return "consume";
  if (matchesKey(data, "ctrl+e")) return "edit";
  if (matchesKey(data, "ctrl+s")) return "steer";
}
