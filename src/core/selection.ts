import { posix, win32 } from "node:path";
import type { Agent } from "./model.ts";

export interface Launch {
  cwd: string;
  session?: string;
  continue?: boolean;
  yolo?: boolean;
  model?: string;
  worktree?: string;
  worktreeBase?: string;
  hostName?: string;
  serverId?: string;
  hostLabel?: string;
  explicitUrl?: boolean;
}

export function resumeCommand(id: string, launch?: Launch) {
  // Pairing links can contain credentials. Never echo the original endpoint.
  const host = launch?.hostName
    ? `--host ${launch.hostName} `
    : launch?.explicitUrl
      ? '--url "<URL>" '
      : "";
  const server = launch?.serverId ? `--server ${launch.serverId} ` : "";
  return `pcode ${host}${server}-r ${id}`;
}

// Compare paths in the host's dialect, even from a different operating system.
export function directory(path: string) {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
  const dialect = windows ? win32 : posix;
  let key = dialect.normalize(path);
  if (key !== dialect.parse(key).root && key.endsWith(dialect.sep))
    key = key.slice(0, -1);
  return windows ? key.toLowerCase() : key;
}

export function findSession(agents: Agent[], launch: Launch) {
  if (launch.session) {
    const id = launch.session;
    const exact = agents.find((a) => a.id === id);
    if (exact) return exact;
    const matches = agents.filter((a) => a.id.startsWith(id));
    if (!matches.length) throw Error("Session not found: " + id);
    if (matches.length > 1) throw Error("Ambiguous session ID: " + id);
    return matches[0];
  }
  const cwd = directory(launch.cwd);
  const time = (a: Agent) => Date.parse(a.updatedAt ?? "") || 0;
  let latest: Agent | undefined;
  for (const a of agents) {
    if (directory(a.cwd) === cwd && (!latest || time(a) > time(latest)))
      latest = a;
  }
  if (!latest && launch.continue) throw Error("No session in " + launch.cwd);
  return latest;
}

export function launchModel(
  launch: Launch,
  preferred: string | undefined,
  latest: Agent | undefined,
) {
  return (
    launch.model ??
    preferred ??
    (latest?.model ? latest.provider + "/" + latest.model : undefined)
  );
}
