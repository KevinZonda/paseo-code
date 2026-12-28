import { tr } from "../core/locale.ts";
import { isDeepStrictEqual } from "node:util";
import { Text, type Component, type TuiDomScreen } from "@moonshot-ai/pi-tui";
import {
  DOM_ELEMENT,
  ResizeObserver,
  ScrollView,
} from "@moonshot-ai/pi-tui/dom";
import {
  AssistantMessageComponent,
  UserMessageComponent,
  ThinkingComponent,
  ToolCallComponent,
  TranscriptContainer,
  TranscriptView,
  WelcomeComponent,
  type TUIState,
} from "./kimi.ts";
import type { Line, Tool } from "../core/model.ts";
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
    output += "\n" + (stringify(tool.error) || tr("执行失败", "Failed"));
  if (tool.status === "canceled") output += tr("\n已取消", "\nCanceled");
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
  onOlder?: () => void;
  readonly container: TranscriptContainer;
  readonly view: TranscriptView;
  private welcome?: WelcomeComponent;
  private welcomeKey = "";
  private cache = new Map<string, Cached>();
  private source?: Line[];
  constructor(
    private ui: TuiDomScreen,
    private state: TUIState,
  ) {
    const container = (this.container = state.transcriptContainer);
    const view = (this.view = state.transcriptView!);
    // Kimi mounts the transcript gutter inside the primary scroll view's
    // padded content box. Ignore scroll events from the editor and dialogs.
    ui.document.root.addEventListener(
      "scroll",
      (event) => {
        const scroller = event.target;
        if (
          scroller instanceof ScrollView &&
          scroller.scrollTop <= 2 &&
          scroller.scrollHeight > scroller.clientHeight + 2 &&
          scroller === container[DOM_ELEMENT]().parent?.parent
        ) {
          // Scroll events fire during layout. A synchronous cache hit must not
          // prepend rows until the current frame has been committed.
          const source = this.source;
          queueMicrotask(() => {
            if (this.source === source && scroller.scrollTop <= 2)
              this.onOlder?.();
          });
        }
      },
      { capture: true },
    );
    container.setHost({
      withScrollAnchor: (toggle) => view.withAnchoredScroll(toggle),
      withBottomAnchor: (toggle, removed) =>
        view.withBottomAnchor(toggle, removed),
      viewportRows: () => view.viewportRows,
      track: () => {},
      foldingChanged: () => ui.requestRender(),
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
  set(rows: Line[], cwd?: string, showWelcome = false) {
    const app = this.state.appState;
    const key = showWelcome
      ? JSON.stringify([app.sessionId, app.model, app.workDir])
      : "";
    if (this.source === rows && key === this.welcomeKey) return;
    if (key !== this.welcomeKey) {
      this.welcome = key ? new WelcomeComponent(app) : undefined;
      this.welcomeKey = key;
    }
    // Keep the same message under the cursor when an older page is prepended.
    const first = this.source?.[0]?.seq;
    if (
      first !== undefined &&
      rows[0]?.seq !== undefined &&
      rows[0].seq < first &&
      rows.some((row) => row.seq === first)
    ) {
      const content = this.container[DOM_ELEMENT]().parent;
      const scroller = content?.parent;
      if (content && scroller instanceof ScrollView) {
        const before = scroller.scrollHeight;
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          if (this.source === rows && scroller.scrollHeight > before)
            scroller.scrollTop += scroller.scrollHeight - before;
        });
        observer.observe(content);
      }
    }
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
    this.container.replaceChildren([
      ...(this.welcome ? [this.welcome] : []),
      ...Array.from(next.values(), (v) => v.component),
    ]);
  }
  clear() {
    this.set([]);
    this.container.clear();
  }
}
