import {
  FileMentionProvider,
  extractAtPrefix,
  extractInlineSkillPrefix,
  type MentionFileCandidate,
  type MentionFileSuggest,
  type SlashAutocompleteCommand,
} from "#/tui/components/editor/file-mention-provider";
import type { Composer } from "./kimi.ts";
import type { PromptHandover } from "#/tui/components/editor/prompt-input";
import type { Agent, Host } from "./model.ts";
import { tr } from "./locale.ts";
import { flat } from "./view.ts";

import { localCommands } from "./core/commands.ts";

// Kimi serializes completion requests. Release that queue immediately when
// typing or switching sessions, even if an older Paseo RPC hasn't returned.
async function cancellable<T>(request: Promise<T>, signal: AbortSignal) {
  if (signal.aborted) return;
  const aborted = Promise.withResolvers<undefined>();
  const cancel = () => aborted.resolve(undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await Promise.race([request, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function fileSuggestions(host?: Host, agent?: Agent): MentionFileSuggest {
  return async function* (query, { signal }) {
    if (!agent?.cwd || !host || signal.aborted) return;
    let items: MentionFileCandidate[];
    if (host.daemon) {
      const response = await cancellable(
        host.daemon.getDirectorySuggestions({
          cwd: agent.cwd,
          query,
          includeFiles: true,
          includeDirectories: true,
          limit: 50,
        }),
        signal,
      );
      if (!response || response.error) return;
      items = response.entries.length
        ? response.entries
        : response.directories.map((path) => ({ path, kind: "directory" }));
    } else if (host.state() === "demo") {
      items = [
        { path: "README.md", kind: "file" as const },
        { path: "src", kind: "directory" as const },
        { path: "src/main.ts", kind: "file" as const },
      ].filter((item) => item.path.toLowerCase().includes(query.toLowerCase()));
    } else return;
    // A filename must be representable as one quoted Kimi mention.
    yield {
      phase: "final",
      items: items.filter(
        ({ path }) => path && !/["\x00-\x1f\x7f-\x9f]/.test(path),
      ),
    };
  };
}

async function providerCommands(
  host: Host,
  agent: Agent,
): Promise<SlashAutocompleteCommand[]> {
  if (!host.sdk)
    return host.state() === "demo"
      ? [
          {
            name: "summarize-demo",
            description: tr("演示命令", "Demo command"),
          },
          {
            name: "review-demo",
            description: tr("演示技能", "Demo skill"),
            isSkill: true,
          },
        ]
      : [];
  const { commands, error } = await host.sdk.agents.ref(agent.id).commands();
  if (error) throw Error(error);
  return commands.map((command) => ({
    name: command.name.replace(/^\//, ""),
    description: flat(command.description),
    argumentHint: flat(command.argumentHint),
    isSkill: command.kind === "skill",
  }));
}

export class SessionCompletions extends FileMentionProvider {
  // The Composer holds these per-session collections for highlights and hints.
  readonly skills = new Set<string>();
  readonly hints = new Map<string, string>();
  private pending?: Promise<FileMentionProvider | undefined>;
  private expires = 0;

  constructor(
    private host?: Host,
    private agent?: Agent,
    private local: SlashAutocompleteCommand[] = localCommands(),
  ) {
    super(
      local,
      "",
      null,
      [],
      undefined,
      undefined,
      fileSuggestions(host, agent),
    );
  }

  private async discover(host: Host, agent: Agent) {
    const extra = await providerCommands(host, agent);
    const names = new Set(
      this.local.flatMap((cmd) => [cmd.name, ...(cmd.aliases ?? [])]),
    );
    this.skills.clear();
    this.hints.clear();
    const all = [...this.local];
    for (const cmd of extra) {
      if (!/^[\p{L}\p{N}._:-]+$/u.test(cmd.name) || names.has(cmd.name))
        continue;
      names.add(cmd.name);
      if (cmd.isSkill) this.skills.add(cmd.name);
      if (cmd.argumentHint) this.hints.set(cmd.name, cmd.argumentHint);
      all.push(cmd);
    }
    this.expires = Date.now() + 60_000;
    return new FileMentionProvider(
      all,
      agent.cwd,
      null,
      [],
      undefined,
      this.skills,
    );
  }

  override async getSuggestions(
    ...params: Parameters<FileMentionProvider["getSuggestions"]>
  ) {
    const [lines, line, col, options] = params;
    if (options.signal.aborted || lines[0]?.startsWith("!")) return null;
    const prefix = (lines[line] ?? "").slice(0, col);
    // Only enter Kimi's hosted mention and slash paths. Its generic fallback
    // (including forced Tab) can scan the local filesystem.
    if (extractAtPrefix(prefix) !== null)
      return super.getSuggestions(...params);
    if (
      !(line === 0 && /^\/[\p{L}\p{N}._:-]*$/u.test(prefix)) &&
      extractInlineSkillPrefix(prefix, line) === null
    )
      return null;
    const opts = { ...options, force: false };
    const local = await super.getSuggestions(lines, line, col, opts);
    if (options.signal.aborted) return null;
    if (!this.host || !this.agent) return local;
    if (!this.pending || this.expires <= Date.now()) {
      this.expires = Infinity;
      this.pending = this.discover(this.host, this.agent).catch(() => {
        this.skills.clear();
        this.hints.clear();
        this.expires = Date.now() + 5_000;
        return undefined;
      });
    }
    if (local && this.expires === Infinity) options.onUpdate?.(local);
    const combined = await cancellable(this.pending, options.signal);
    if (options.signal.aborted) return null;
    return combined ? combined.getSuggestions(lines, line, col, opts) : local;
  }
}

// Kimi mounts its completion menu and image preview on one Composer. Transfer
// the full paste registry and caret, not just the visible paste labels.
export class Prompt {
  private saved?: PromptHandover;
  private active?: Composer;
  private history: string[] = [];
  attach(editor: Composer) {
    this.active = editor;
    editor.clearHistory();
    editor.setText("");
    if (this.saved) editor.takeOver(this.saved);
    this.saved = undefined;
    for (const entry of this.history) editor.addToHistory(entry);
  }
  detach(editor: Composer, history: readonly string[]) {
    this.saved = editor.handOver();
    this.history = [...history].reverse();
    this.active = undefined;
  }
  getText() {
    return this.active?.getText() ?? this.saved?.draft.text ?? "";
  }
  append(suffix: string) {
    if (!this.saved) return;
    const text = this.saved.draft.text + suffix;
    const lines = text.split("\n");
    this.saved = {
      ...this.saved,
      draft: {
        ...this.saved.draft,
        text,
        caret: { line: lines.length - 1, col: lines.at(-1)!.length },
      },
    };
  }
  setText(text: string) {
    if (this.active) this.active.setText(text);
    else if (this.saved) {
      const lines = text.split("\n");
      this.saved = {
        ...this.saved,
        draft: {
          text,
          caret: { line: lines.length - 1, col: lines.at(-1)!.length },
          pastes: new Map(),
        },
      };
    }
  }
}
export function configureEditor(editor: Composer, host?: Host, agent?: Agent) {
  const provider = new SessionCompletions(host, agent);
  editor.setAutocompleteProvider(provider);
  editor.setSkillCommandNames(provider.skills);
  editor.setArgumentHints(provider.hints);
  editor.onInputModeChange = (mode) => {
    if (mode === "bash") {
      editor.setInputMode("prompt");
      editor.insertTextAtCursor("!");
    }
  };
}
