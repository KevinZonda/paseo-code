import { FileMentionProvider } from "#/tui/components/editor/file-mention-provider";
import type { Composer } from "./kimi.ts";
import type { PromptHandover } from "#/tui/components/editor/prompt-input";
const commands = [
  ["resume", "浏览 Paseo 会话"],
  ["settings", "界面设置"],
  ["theme", "选择主题"],
  ["sidebar", "切换会话栏"],
  ["help", "快捷键与命令"],
  ["find", "查找会话"],
  ["new", "新建会话"],
  ["steer", "追加消息"],
  ["image", "粘贴图片"],
  ["clear-images", "移除图片"],
  ["copy", "复制回复"],
  ["code", "复制代码"],
  ["refresh", "刷新时间线"],
  ["quit", "退出"],
].map(([name, description]) => ({ name, description }));

// A Paseo workspace may be remote. Never offer files from the local machine.
class Commands extends FileMentionProvider {
  override async getSuggestions(
    ...params: Parameters<FileMentionProvider["getSuggestions"]>
  ) {
    const [lines, line, col] = params;
    if (line !== 0 || !/^\/[a-z-]*$/i.test(lines[0].slice(0, col))) return null;
    return super.getSuggestions(...params);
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
export function configureEditor(editor: Composer) {
  editor.setAutocompleteProvider(new Commands(commands, "", null));
  editor.onInputModeChange = (mode) => {
    if (mode === "bash") {
      editor.setInputMode("prompt");
      editor.insertTextAtCursor("!");
    }
  };
}
