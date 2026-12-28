import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { posix, resolve, win32 } from "node:path";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import type { Agent, Host } from "./model.ts";
import { streamPrompt, type StreamEvent } from "./stream.ts";
import { createWorktree, validateWorktree } from "./worktree.ts";

export const help = `Usage: ptui [directory] [options]    (also: paseo-tui)

  [directory]          Open a path relative to the host's default directory

  -c, --continue       Resume the latest session in this directory
  -S, --session [id]   Pick a session or open an ID / unique prefix
  -r, --resume [id]    Alias for --session
  -m, --model <name>   Start a new session with provider/model
  -w, --worktree [name]  Create a Git worktree on the host
      --worktree-base <ref>  Use a starting ref with -w
      --cwd <path>     Working directory on the selected host
  -p, --prompt [text]  Run once and print the answer
      --stdin          Read the prompt from stdin with -p
      --file <path>    Read the prompt from a local UTF-8 file with -p
      --output-format <format>  Print text (default) or stream-json with -p
      --host <name>    Use a saved host (ptui host --help)
      --url <url>      Direct endpoint, Relay URI or pairing link
      --check          Check connectivity and count sessions
      --demo           Use an in-memory host
  -V, --version        Show version
  -h, --help           Show help

Without flags, open the latest session in this directory. F3 lists all sessions.
-p creates a session using -m, PASEO_MODEL, the saved model or the latest session's model.
Use -c or -S <id> to send to an existing session instead.
Set PASEO_URL and PASEO_PASSWORD to connect to a remote host.

  ptui host add lab 192.168.1.10:6767 --cwd /srv/project
  ptui --host lab . -c
  ptui . -c
  ptui ./project -m codex/gpt-5.5
  ptui -p "Review this project" --output-format stream-json
  ptui -c -p "Summarize our progress"
  git diff | ptui -p --stdin`;

export interface Launch {
  cwd: string;
  session?: string;
  continue?: boolean;
  model?: string;
  worktree?: string;
  worktreeBase?: string;
  hostName?: string;
}

function validModel(model: string) {
  if (!/^[^/\s]+\/[^/\s]\S*$/.test(model))
    throw Error("Expected provider/model, e.g. -m codex/gpt-5.5");
  return model;
}

export function parseCli(argv: string[]) {
  // Node's parseArgs requires a value for every string option.
  const end = argv.indexOf("--");
  const args = argv.map((arg, i) => {
    if (end !== -1 && i >= end) return arg;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("-")) return arg;
    if (["-S", "--session", "-r", "--resume"].includes(arg))
      return "--session=";
    if (arg === "-p" || arg === "--prompt") return "--prompt=";
    if (arg === "-w" || arg === "--worktree") return "--worktree=";
    return arg;
  });
  const {
    values: v,
    tokens,
    positionals,
  } = parseArgs({
    args,
    tokens: true,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      demo: { type: "boolean" },
      check: { type: "boolean" },
      host: { type: "string" },
      url: { type: "string" },
      cwd: { type: "string" },
      continue: { type: "boolean", short: "c" },
      session: { type: "string", short: "S" },
      resume: { type: "string", short: "r" },
      model: { type: "string", short: "m" },
      worktree: { type: "string", short: "w" },
      "worktree-base": { type: "string" },
      prompt: { type: "string", short: "p" },
      stdin: { type: "boolean" },
      file: { type: "string" },
      "output-format": { type: "string" },
    },
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const name = token.name === "resume" ? "session" : token.name;
    if (seen.has(name)) throw Error("Duplicate option --" + name);
    seen.add(name);
  }
  if (v.url !== undefined && !v.url.trim())
    throw Error("Expected a non-empty --url");
  if (v.host !== undefined && (!v.host.trim() || v.url !== undefined || v.demo))
    throw Error("Use --host <name> without --url or --demo");
  const session = v.session ?? v.resume;
  const modes = [
    session !== undefined,
    v.continue,
    v.model !== undefined,
  ].filter(Boolean);
  if (modes.length > 1) throw Error("Choose only one of -S/-r, -c or -m");
  if (
    v.check &&
    (modes.length || v.prompt !== undefined || v.worktree !== undefined)
  )
    throw Error("--check cannot start or resume a session or run a prompt");
  const worktreeBase = v["worktree-base"];
  if (v.worktree !== undefined) {
    if (session !== undefined || v.continue)
      throw Error("--worktree cannot be combined with -S/-r or -c");
    validateWorktree(v.worktree || undefined, worktreeBase);
  } else if (worktreeBase !== undefined) {
    throw Error("--worktree-base requires --worktree");
  }
  const outputFormat = v["output-format"] ?? "text";
  if (outputFormat !== "text" && outputFormat !== "stream-json")
    throw Error("Expected --output-format text or stream-json");
  if (v.model !== undefined) validModel(v.model);
  const [path] = positionals;
  if (positionals.length > 1) throw Error("Expected at most one directory");
  if (path !== undefined && v.cwd !== undefined)
    throw Error("Choose either a directory or --cwd, not both");
  if ((path ?? v.cwd)?.trim() === "")
    throw Error("Expected a non-empty directory");
  const cwd =
    path !== undefined
      ? resolve(path)
      : v.cwd === "." || v.cwd === ".."
        ? resolve(v.cwd)
        : v.cwd;
  if (v.prompt === undefined) {
    if (v["output-format"] !== undefined)
      throw Error("--output-format requires -p");
    if (v.stdin || v.file !== undefined)
      throw Error("--stdin and --file require -p");
  } else {
    if (session === "") throw Error("-p requires an ID when using -S/-r");
    if (
      [v.prompt !== "", v.stdin, v.file !== undefined].filter(Boolean)
        .length !== 1
    )
      throw Error(
        "Choose one prompt source: -p <text>, -p --stdin or -p --file <path>",
      );
  }
  return {
    ...v,
    session,
    pathArg: path ?? v.cwd,
    cwd,
    worktreeBase,
    outputFormat,
  } as const;
}

export async function readPrompt(options: ReturnType<typeof parseCli>) {
  if (options.prompt === undefined) return;
  if (options.stdin && process.stdin.isTTY)
    throw Error("Pipe input to -p --stdin");
  const prompt = options.stdin
    ? await text(process.stdin)
    : options.file !== undefined
      ? await readFile(options.file, "utf8")
      : options.prompt;
  if (!prompt.trim()) throw Error("Empty prompt");
  return prompt;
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

export async function runPrompt(
  host: Pick<Host, "create" | "run" | "sdk" | "daemon"> &
    Partial<Pick<Host, "state">>,
  agents: Agent[],
  launch: Launch,
  prompt: string,
  defaultModel?: string,
  emit?: (event: StreamEvent) => void,
) {
  const latest = findSession(agents, launch);
  let id: string;
  if (latest && (launch.continue || launch.session)) {
    if (latest.pendingPermissions.length || latest.status === "running")
      throw Error("Session is busy or needs approval: " + latest.id);
    id = latest.id;
  } else {
    const model =
      launch.model ??
      defaultModel ??
      (latest?.model ? latest.provider + "/" + latest.model : undefined);
    if (!model) throw Error("Specify -m provider/model or set PASEO_MODEL");
    validModel(model);
    const cwd =
      launch.worktree === undefined
        ? launch.cwd
        : await createWorktree(
            host,
            launch.cwd,
            launch.worktree || undefined,
            launch.worktreeBase,
          );
    id = await host.create(model, cwd);
  }
  const messageId = randomUUID();
  const run = () => host.run(id, prompt, messageId, launch.hostName);
  return emit
    ? streamPrompt(
        id,
        host.sdk?.agents.ref(id).timeline,
        run,
        emit,
        messageId,
        launch.hostName,
      )
    : run();
}
