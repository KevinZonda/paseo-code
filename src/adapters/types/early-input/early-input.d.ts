export interface EarlyInput {
  terminal: import("@moonshot-ai/pi-tui").ProcessTerminal;
  isShown: boolean;
  background: Promise<"dark" | "light" | null>;
  backgroundAskedAt: number;
}
