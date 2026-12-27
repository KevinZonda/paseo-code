export interface SlashCommandHost {
  showStatus(parts: (string | { command: string })[]): void;
}
