import type { Component, Terminal, TuiDomScreen } from "@moonshot-ai/pi-tui";
import type { Agent, Host, Line, ProviderTarget } from "../core/model.ts";
import type { SessionPreset } from "../core/drafts.ts";
import type { Composer } from "../ui/kimi.ts";

// Per-operation snapshot. Only apply async UI results while current() is true.
export interface FeatureContext {
  host: Host;
  send(id: string, text: string): Promise<void>;
  agent?: Agent;
  preset?: SessionPreset;
  pendingSwitch?: ProviderTarget;
  setPendingSwitch?(target?: ProviderTarget): void;
  cwd: string;
  rows: Line[];
  terminal: Terminal;
  ui: TuiDomScreen;
  editor: Composer;
  current(): boolean;
  stopped?(): boolean;
  show(panel?: Component): void;
  notify(text: string): void;
  error(e: unknown): void;
  refresh(): void;
  selectModel(providerModel: string | undefined, cwd: string): Promise<void>;
  remember?(model: string): void;
  selectAfter(action: () => Promise<string>): Promise<void>;
  openDirectory(cwd: string): void;
}
