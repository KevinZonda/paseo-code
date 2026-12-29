import { join, isAbsolute, win32, posix, resolve } from "node:path";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { parseHostTarget } from "@getpaseo/client/node";
import { z } from "zod";
import { getDataDir } from "../adapters/environment.ts";
import { load, save } from "../core/storage.ts";

const envKey = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/);
const alias = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/);
const config = z.object({
  active: alias.optional(),
  hosts: z.array(
    z.object({
      name: alias,
      connection: z.string().optional(),
      fromEnv: envKey.optional(),
      passwordEnv: envKey.optional(),
      cwd: z.string().optional(),
    }),
  ),
});
export interface HostRoute {
  connection: string;
  password?: string;
  cwd?: string;
  name?: string;
  serverId?: string;
  label?: string;
  explicitUrl?: boolean;
  originId?: string;
}
export const validServerId = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/;
const path = () => join(getDataDir(), "hosts.json");
const read = () => load(path(), config, { hosts: [] });
export const defaultURL = "ws://127.0.0.1:6767/ws";
export function local(connection: string) {
  const t = parseHostTarget(connection);
  return (
    t.kind === "socket" &&
    !t.offer &&
    (!!t.socketPath ||
      ["localhost", "127.0.0.1", "[::1]"].includes(new URL(t.url).hostname))
  );
}
function kind(connection: string) {
  const t = parseHostTarget(connection);
  return t.kind === "ssh" ? "SSH" : t.offer ? "Relay" : "direct";
}
const windowsPath = /^(?:[a-z]:[\\/]|\\\\)/i;
export function hostPath(base: string, path: string) {
  if (windowsPath.test(path)) return win32.normalize(path);
  if (path.startsWith("/") || /^~(?:\/|$)/.test(path))
    return posix.normalize(path);
  const dialect = windowsPath.test(base) ? win32 : posix;
  const result = dialect.join(base, path);
  if (base.startsWith("~") && !result.startsWith("~"))
    throw Error("Use an absolute host path outside ~");
  return result;
}
export function workingDirectory(route: HostRoute, path?: string) {
  if (route.cwd && !route.serverId) return hostPath(route.cwd, path ?? ".");
  if (route.serverId || !local(route.connection))
    return hostPath("~", path ?? ".");
  if (path && (windowsPath.test(path) || path.startsWith("~"))) return path;
  return resolve(path ?? ".");
}
function env(key: string) {
  if (!process.env[key]) throw Error("Missing environment variable " + key);
  return process.env[key]!;
}
export function target(name?: string, url?: string): HostRoute {
  if (name !== undefined && url !== undefined)
    throw Error("Choose --host or --url");
  if (url !== undefined && !url.trim())
    throw Error("Expected a non-empty --url");
  if (name !== undefined && !name.trim())
    throw Error("Expected a non-empty --host");
  const data = read();
  const selected = name ?? (url === undefined ? data.active : undefined);
  if (selected === undefined) {
    const connection = url ?? process.env.PASEO_URL ?? defaultURL;
    parseHostTarget(connection);
    return {
      connection,
      password: process.env.PASEO_PASSWORD,
      cwd: undefined,
      name: undefined,
      explicitUrl: url !== undefined,
    };
  }
  const saved = data.hosts.find((h) => h.name === selected);
  if (!saved) throw Error("Unknown host. See pcode host list");
  const connection = saved.fromEnv ? env(saved.fromEnv) : saved.connection;
  if (!connection) throw Error("Missing host connection");
  parseHostTarget(connection);
  return {
    connection,
    password: saved.passwordEnv ? env(saved.passwordEnv) : undefined,
    cwd: saved.cwd,
    name: saved.name,
  };
}
export function savedHosts() {
  return read().hosts.map((h) => ({
    name: h.name,
    kind: h.fromEnv ? "env" : kind(h.connection!),
    cwd: h.cwd,
  }));
}
export const hostHelp = `pcode host add <name> <url> [--cwd <host-path>] [--password-env <key>]
pcode host add <name> --stdin | --from-env <key>
pcode host list
pcode host use <name> | --default
pcode host remove <name>
pcode --host <name> [--check]

URLs can be direct Paseo endpoints, relay:// URIs or Paseo pairing links.
Use --from-env for links containing credentials. Names never store passwords.`;
export async function hostCommand(argv: string[]) {
  const {
    values: v,
    positionals: [cmd, name, link, ...extra],
  } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      cwd: { type: "string" },
      url: { type: "string" },
      stdin: { type: "boolean" },
      "password-env": { type: "string" },
      "from-env": { type: "string" },
      default: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (!cmd || v.help) return hostHelp;
  if (
    extra.length ||
    (cmd !== "add" &&
      (link !== undefined ||
        v.stdin ||
        v.cwd ||
        v.url ||
        v["password-env"] ||
        v["from-env"])) ||
    (v.default && cmd !== "use")
  )
    throw Error(hostHelp);
  const data = read();
  if (cmd === "list" && !name)
    return (
      data.hosts
        .map(
          (h) =>
            (h.name === data.active ? "* " : "  ") +
            h.name +
            "  " +
            (h.fromEnv ? "env" : kind(h.connection!)) +
            (h.cwd ? "  " + h.cwd : ""),
        )
        .join("\n") || "No saved hosts"
    );
  if (cmd === "use" && v.default && !name) {
    delete data.active;
    save(path(), data);
    return "Using default endpoint";
  }
  if (!name || !alias.safeParse(name).success || v.default)
    throw Error(hostHelp);
  const found = data.hosts.find((h) => h.name === name);
  if (cmd === "add") {
    if (found) throw Error("Host already exists");
    const fromEnv = v["from-env"],
      passwordEnv = v["password-env"];
    if ([link, v.url, v.stdin, fromEnv].filter(Boolean).length !== 1)
      throw Error(hostHelp);
    if (fromEnv && !envKey.safeParse(fromEnv).success)
      throw Error("Invalid environment key");
    if (passwordEnv && !envKey.safeParse(passwordEnv).success)
      throw Error("Invalid password environment key");
    const connection = fromEnv
      ? env(fromEnv)
      : v.stdin
        ? (await text(process.stdin)).trim()
        : link || v.url!;
    const parsed = parseHostTarget(connection);
    const relayUri = connection.includes("#connect=")
      ? decodeURIComponent(connection.split("#connect=")[1])
      : connection;
    const sensitiveQuery = relayUri.startsWith("relay://")
      ? [...new URL(relayUri).searchParams.keys()].some(
          (key) => !["route", "key", "security", "ssl"].includes(key),
        )
      : connection.includes("?");
    if (
      !fromEnv &&
      (parsed.password ||
        sensitiveQuery ||
        (connection.includes("#connect=") &&
          connection.split("#connect=")[0].includes("?")))
    )
      throw Error("Use --from-env or --password-env for credentials");
    if (
      v.cwd !== undefined &&
      (!v.cwd.trim() ||
        /[\x00-\x1f\x7f]/.test(v.cwd) ||
        !(isAbsolute(v.cwd) || win32.isAbsolute(v.cwd)))
    )
      throw Error("Provide an absolute host directory");
    data.hosts.push({
      name,
      connection: fromEnv ? undefined : connection,
      fromEnv,
      passwordEnv,
      cwd: v.cwd,
    });
  } else if (cmd === "use" || cmd === "remove") {
    if (!found) throw Error("Unknown host");
    if (cmd === "use") data.active = name;
    else {
      data.hosts = data.hosts.filter((h) => h !== found);
      if (data.active === name) delete data.active;
    }
  } else throw Error(hostHelp);
  save(path(), data);
  return "Host " + cmd + " · " + name;
}
