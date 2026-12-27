import { FileMentionProvider } from "#/tui/components/editor/file-mention-provider";
import { CustomEditor } from "./kimi.ts";
import type { TUI } from "@moonshot-ai/pi-tui";
const commands = [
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
export class Prompt extends CustomEditor {
  constructor(ui: TUI) {
    super(ui);
    this.setAutocompleteProvider(new Commands(commands, "", null));
  }
  override handleInput(data: string) {
    super.handleInput(data);
    // Preserve leading ! even in pasted prompts. There is no local shell mode.
    if (this.inputMode === "bash") {
      this.setInputMode("prompt");
      this.setText("!" + this.getExpandedText());
    }
  }
}
