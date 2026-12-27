import { isDeepStrictEqual } from "node:util";
import {
  ScrollView,
  Text,
  type Component,
  type TuiAltScreen,
} from "@moonshot-ai/pi-tui";
import {
  AssistantMessageComponent,
  UserMessageComponent,
  ThinkingComponent,
  ToolCallComponent,
  TranscriptContainer,
  TranscriptView,
} from "./kimi.ts";
import type { Line, Tool } from "./model.ts";
import { red, gold, safe } from "./view.ts";

function stringify(value: unknown) {
  return safe(
    typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? ""),
  );
}

// Translate display data only. Kimi never receives a tool executor.
export function toolCard(tool: Tool, turnId?: string) {
  const d = tool.detail;
  const id = tool.callId;
  let name = safe(tool.name),
    args: Record<string, unknown> = {},
    output = "";
  switch (d.type) {
    case "shell":
      name = "Bash";
      args = { command: safe(d.command), cwd: safe(d.cwd ?? "") };
      output = d.output ?? "";
      if (d.exitCode != null && d.exitCode !== 0)
        output += "\nexit " + d.exitCode;
      break;
    case "read":
      name = "Read";
      args = { file_path: safe(d.filePath), offset: d.offset, limit: d.limit };
      output = d.content ?? "";
      break;
    case "write":
      name = "Write";
      args = { file_path: safe(d.filePath), content: safe(d.content ?? "") };
      break;
    case "edit":
      name = "Edit";
      args = {
        file_path: safe(d.filePath),
        old_string: safe(d.oldString ?? ""),
        new_string: safe(d.newString ?? ""),
      };
      output = d.unifiedDiff ?? "";
      break;
    case "search":
      name =
        d.toolName === "web_search"
          ? "WebSearch"
          : d.toolName === "glob"
            ? "Glob"
            : "Grep";
      args = { pattern: safe(d.query), query: safe(d.query) };
      output = d.content ?? d.filePaths?.join("\n") ?? stringify(d.webResults);
      break;
    case "fetch":
      name = "WebFetch";
      args = { url: safe(d.url) };
      output = d.result ?? "";
      break;
    case "sub_agent":
      name = "Agent";
      args = { description: safe(d.description ?? "") };
      output = d.log ?? "";
      break;
    case "worktree_setup":
      args = { path: safe(d.worktreePath) };
      output = d.log;
      break;
    case "plain_text":
    case "plan":
      output = d.text ?? "";
      break;
    case "unknown":
      args = { input: stringify(d.input) };
      output = stringify(d.output);
      break;
  }
  if (tool.status === "failed")
    output += "\n" + (stringify(tool.error) || "执行失败");
  if (tool.status === "canceled") output += "\n已取消";
  const result =
    tool.status === "running"
      ? undefined
      : {
          tool_call_id: id,
          output: safe(output),
          is_error: tool.status !== "completed",
        };
  return { id, name, args, result, turnId };
}

type Cached = { component: Component; line: Line };
export class Transcript {
  readonly container: TranscriptContainer;
  readonly view: TranscriptView;
  readonly scroll: ScrollView;
  private cache = new Map<string, Cached>();
  private source?: Line[];
  constructor(private ui: TuiAltScreen) {
    const container = (this.container = new TranscriptContainer(1, 1, ui));
    const view = (this.view = new TranscriptView(container));
    const scroll = view.children.find((child) => child instanceof ScrollView);
    if (!scroll) throw Error("Kimi transcript scroll view missing");
    this.scroll = scroll;
    container.setHost({
      withScrollAnchor: (toggle) => view.withAnchoredScroll(toggle),
      withBottomAnchor: (toggle, removed) =>
        view.withBottomAnchor(toggle, removed),
      viewportRows: () => view.viewportRows,
      track: () => {},
      foldingChanged: () => ui.requestRender(),
    });
    ui.addLayoutEffect(() => {
      if (view.updateStickyMessage()) ui.requestRender();
    });
  }
  private make(line: Line, cwd?: string): Component {
    const text = safe(line.text);
    if (line.role === "assistant") {
      const message = new AssistantMessageComponent();
      message.updateContent(text);
      return message;
    }
    if (line.role === "user") return new UserMessageComponent(text);
    if (line.role === "thinking") return new ThinkingComponent(text);
    if (line.tool) {
      const call = toolCard(line.tool, line.turnId);
      return new ToolCallComponent(call, call.result, this.ui, cwd);
    }
    return new Text((line.role === "error" ? red : gold)(text), 1, 0);
  }
  set(rows: Line[], cwd?: string) {
    if (this.source === rows) return;
    this.source = rows;
    const next = new Map<string, Cached>();
    for (const [i, line] of rows.entries()) {
      const key = line.role + ":" + (line.seq ?? i);
      const old = this.cache.get(key);

      const item =
        old && isDeepStrictEqual(old.line, line)
          ? old
          : { component: this.make(line, cwd), line };
      next.set(key, item);
    }
    for (const [key, item] of this.cache)
      if (next.get(key) !== item && item.component instanceof ToolCallComponent)
        item.component.dispose();
    this.cache = next;
    this.container.replaceChildren(
      Array.from(next.values(), (v) => v.component),
    );
  }
  clear() {
    this.set([]);
    this.container.clear();
  }
}
