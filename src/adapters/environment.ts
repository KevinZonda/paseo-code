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

export function effectiveModelAlias(
  model: import("@moonshot-ai/kimi-code-sdk").ModelAlias,
) {
  return model;
}
export function abbreviateHome(path: string) {
  const child = homeRelativePath(path, homedir());
  return child === undefined ? path : join("~", child);
}
export function formatSessionLabel({
  title,
}: {
  title: string;
  metadata?: unknown;
}) {
  return title;
}

export type {
  ModelAlias,
  ThinkingEffort,
  PermissionMode,
} from "@moonshot-ai/kimi-code-sdk";
export type SessionStatus = Pick<
  import("#/tui/types").AppState,
  | "model"
  | "thinkingEffort"
  | "contextUsage"
  | "contextTokens"
  | "maxContextTokens"
  | "planMode"
  | "towerMode"
> & { permission: string };
export const PRODUCT_NAME = "Paseo";
export const DEFAULT_OAUTH_PROVIDER_NAME = "paseo";
export const OAUTH_LOGIN_REQUIRED_CODE = "not-applicable";
export const getCacheDir = () => join(getDataDir(), "cache");
// The Kimi daemon upload path is never used. Paseo sends image bytes directly.
export function buildDaemonFileUrl(_id: string): string {
  throw Error("Kimi uploads unavailable");
}
export function buildMediaPathTag(_kind: string, _path: string): string {
  throw Error("Kimi uploads unavailable");
}
export const formatDuration = (seconds: number) => Math.round(seconds) + "s";
