import { homedir } from "node:os";
import { join, relative, isAbsolute } from "node:path";

// Kimi looks here for UI preferences and custom themes only. Never touch
// the user's Kimi installation or use local shell permissions for Paseo.
export const getDataDir = () =>
  process.env.PASEO_TUI_HOME || join(homedir(), ".paseo-tui");
export function withoutByteOrderMark(input: string) {
  return input.replace(/^\uFEFF/, "");
}
export function homeRelativePath(path: string, home: string) {
  const child = relative(home, path);
  return isAbsolute(child) || child.startsWith("..") ? undefined : child;
}
// We do not register Kimi skills. Preserve the caller's ordering.
export function sortSkillsForMenu<T>(
  items: T[],
  _project: (item: T) => unknown,
  _cwd: string,
) {
  return items;
}
// Never classify an unknown remote command as a read-only operation.
export function isReadonlyBash(_command: string) {
  return false;
}
export function isKimiError(_error: unknown): _error is {
  code: string;
  message: string;
  details?: Record<string, unknown>;
} {
  return false;
}
