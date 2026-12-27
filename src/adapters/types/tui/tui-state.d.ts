import type { TUI, Terminal } from "@moonshot-ai/pi-tui";
import type { TerminalState } from "#/tui/utils/terminal-state";
export interface TUIState {
  appState: { notifications: { enabled: boolean; condition: string } };
  ui: TUI;
  terminal: Terminal;
  terminalState: TerminalState;
  editor: { terminalFocused: boolean };
}
