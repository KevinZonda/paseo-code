import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate, setTimeout } from "node:timers/promises";
import { wrapTextWithAnsi } from "@moonshot-ai/pi-tui";
import {
  fitViewerLine,
  FramedScrollViewer,
  scrollFooterItems,
} from "#/tui/components/dialogs/framed-scroll-viewer";
import type { FeatureContext } from "./feature.ts";
import { tr } from "./locale.ts";
import { errorText } from "./model.ts";
import { flat, gold, ice, mint, red, safe } from "./view.ts";

let editing = false;
export function isEditingDraft() {
  return editing;
}

// VISUAL / EDITOR may contain arguments (e.g. code --wait). No shell expansion.
export function editorArgs(command: string) {
  const args: string[] = [];
  let token = "",
    quote = "";
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (char === quote) quote = "";
    else if (!quote && (char === '"' || char === "'")) quote = char;
    else if (!quote && /\s/.test(char)) {
      if (token) args.push(token);
      token = "";
    } else if (
      char === "\\" &&
      quote !== "'" &&
      (command[i + 1] === '"' || (!quote && command[i + 1] === " "))
    ) {
      token += command[++i];
    } else token += char;
  }
  if (token) args.push(token);
  if (!args.length || quote)
    throw Error(
      tr(
        "请设置有效的 VISUAL 或 EDITOR 命令",
        "Set VISUAL or EDITOR to a valid editor command",
      ),
    );
  return args;
}

function launchEditor(args: string[], file: string): Promise<void> {
  const argv = [...args, file];
  // Windows editors such as 'code' commonly provide a .cmd launcher.
  const batch = process.platform === "win32" && !/\.exe$/i.test(args[0]);
  if (batch && argv.some((a) => /["%!\r\n]/.test(a)))
    throw Error(tr("请使用编辑器 .exe 路径", "Use the editor's .exe path"));
  return new Promise((resolve, reject) => {
    const child = batch
      ? spawn(
          process.env.ComSpec || "cmd.exe",
          [
            "/d",
            "/s",
            "/c",
            '"' + argv.map((a) => '"' + a + '"').join(" ") + '"',
          ],
          { windowsVerbatimArguments: true, stdio: "inherit" },
        )
      : spawn(argv[0], argv.slice(1), { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else
        reject(
          Error(
            tr("编辑器退出，草稿未更改", "Editor exited, draft unchanged") +
              " (" +
              (signal ?? code) +
              ")",
          ),
        );
    });
  });
}

export async function editDraft(ctx: FeatureContext) {
  if (editing || !ctx.current()) return;
  const args = editorArgs(
    process.env.VISUAL?.trim() || process.env.EDITOR?.trim() || "",
  );
  const seed = ctx.editor.getExpandedText();
  editing = true;
  try {
    ctx.ui.stop({ preserveScreen: true });
    await setImmediate();
    const dir = await mkdtemp(join(tmpdir(), "ptui-edit-"));
    try {
      const path = join(dir, "prompt.md");
      await writeFile(path, seed, { mode: 0o600 });
      await launchEditor(args, path);
      const text = (await readFile(path, "utf8"))
        .replace(/\r\n/g, "\n")
        .replace(/\n$/, "");
      if (ctx.current() && seed !== text) ctx.editor.setText(text);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } finally {
    editing = false;
    if (!ctx.stopped?.()) {
      ctx.ui.start();
      ctx.ui.setFocus(ctx.editor);
      ctx.ui.requestRender(true);
    }
  }
}

// The daemon removes a terminal on exit. Leave a short capture window for the
// last screen, even for commands that complete before createTerminal resolves.
function launchSpec(windows: boolean, command: string, marker: string) {
  if (windows) {
    const script = [
      "$code = 0",
      "try {",
      "& ([scriptblock]::Create('" + command.replaceAll("'", "''") + "'))",
      "if (-not $?) { $code = if ($LASTEXITCODE) { $LASTEXITCODE } else { 1 } }",
      "} catch { Write-Host $_; $code = 1 }",
      "Write-Host",
      "Write-Host ('" + marker + "' + $code)",
      "Start-Sleep -Seconds 10",
    ].join("\n");
    return {
      command: "powershell.exe",
      args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    };
  }
  return {
    command: "/bin/sh",
    args: [
      "-c",
      '/bin/sh -c "$1"; printf "\\n' + marker + '%d\\n" "$?"; sleep 10',
      "ptui",
      command,
    ],
  };
}

class ShellPanel extends FramedScrollViewer {
  private state: "confirm" | "running" | "done" | "failed" = "confirm";
  private result = "";
  private output = "";
  private readonly controller = new AbortController();
  private running?: Promise<void>;
  private disposal?: Promise<void>;
  private terminalId?: string;
  private readonly windows: boolean;

  constructor(
    private ctx: FeatureContext,
    private command: string,
  ) {
    super({
      terminal: ctx.terminal,
      follow: "end",
      requestRender: () => ctx.ui.requestRender(),
    });
    this.windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(ctx.cwd);
  }

  protected renderHeaderLine(width: number) {
    const label =
      this.state === "confirm"
        ? gold(tr("在 Paseo 主机上执行？", "Run on the Paseo host?"))
        : this.state === "running"
          ? ice(tr("正在执行", "Running"))
          : (this.state === "done" ? mint : red)(this.result);
    return fitViewerLine(
      " " + label + " · " + (this.windows ? "PowerShell" : "sh"),
      width,
    );
  }
  protected getBodyLines(width: number) {
    const lines = [flat(this.ctx.cwd), "$ " + this.command];
    if (this.state === "confirm") {
      lines.push(
        tr(
          "命令直接在主机执行，不经过智能体审批。",
          "Runs directly on the host without agent approval.",
        ),
      );
      lines.push(
        tr(
          "仅支持非交互命令，最长运行 5 分钟。",
          "Non-interactive commands only. Timeout 5 minutes.",
        ),
      );
    } else if (this.output) lines.push("", this.output);
    else if (this.state === "done") lines.push(tr("无输出", "No output"));
    return lines.flatMap((line) => wrapTextWithAnsi(line, width));
  }
  protected getFooterItems() {
    const close = {
      keys: "Esc",
      label:
        this.state === "running"
          ? tr("停止并关闭", "Stop and close")
          : tr("关闭", "Close"),
      onClick: () => this.onClose(),
    };
    return this.state === "confirm"
      ? [{ keys: "Y", label: tr("执行", "Run") }, close]
      : [close, ...scrollFooterItems()];
  }
  protected handleExtraKey(data: string) {
    if (this.state !== "confirm") return false;
    if (data === "n" || data === "N") this.onClose();
    else if (
      (data === "y" || data === "Y") &&
      this.ctx.current() &&
      !this.controller.signal.aborted
    ) {
      this.state = "running";
      this.ctx.ui.requestRender();
      this.running = this.execute();
    } else return false;
    return true;
  }
  protected onClose() {
    void this.dispose();
    this.ctx.show();
  }
  dispose() {
    this.controller.abort();
    // The create request can complete after Esc. Wait for its finally block
    // before the host is closed, even if the PTY didn't exist at disposal.
    return (this.disposal ??= Promise.all([this.cleanup(), this.running]).then(
      () => {},
    ));
  }
  private async cleanup() {
    const id = this.terminalId;
    if (!id) return;
    this.terminalId = undefined;
    try {
      const result = await this.ctx.host.daemon!.killTerminal(id);
      if (!result.success)
        throw Error(
          tr(
            "请在 Paseo 检查终端是否已关闭",
            "Check in Paseo whether the terminal closed",
          ),
        );
    } catch (error) {
      if (this.ctx.current()) this.ctx.error(error);
    }
  }
  private async execute() {
    const { host, cwd, agent, ui } = this.ctx;
    const { signal } = this.controller;
    try {
      const daemon = host.daemon;
      if (!daemon) {
        if (host.state() !== "demo")
          throw Error(
            tr("主机不支持终端", "This host does not support terminals"),
          );
        this.output = tr(
          "离线演示不会执行任何命令。",
          "Offline demo. No command was executed.",
        );
        this.result = tr("离线演示", "Offline demo");
        this.state = "done";
        return;
      }
      const marker = "ptui-" + randomUUID() + "-";
      const { terminal, error } = await daemon.createTerminal(
        cwd,
        "ptui",
        undefined,
        {
          workspaceId: agent?.workspaceId,
          ...launchSpec(this.windows, this.command, marker),
          size: { rows: 30, cols: 120 },
        },
      );
      if (!terminal)
        throw Error(error || tr("创建终端失败", "Could not create terminal"));
      this.terminalId = terminal.id;
      const until = Date.now() + 300000;
      while (!signal.aborted && this.ctx.current()) {
        const page = await daemon.captureTerminal(terminal.id, {
          start: -500,
          stripAnsi: true,
        });
        if (signal.aborted || !this.ctx.current()) return;
        if (!page.totalLines)
          throw Error(
            tr(
              "终端已退出，未收到退出码",
              "Terminal closed without an exit code",
            ),
          );
        const content = safe(page.lines.join("\n")).trimEnd();
        const exit = content.match(
          new RegExp("(?:^|\\n)" + marker + "(-?\\d+)$"),
        );
        const output = content.slice(0, exit?.index).trimEnd();
        const changed = this.output !== output;
        this.output = output;
        if (exit) {
          this.state = exit[1] === "0" ? "done" : "failed";
          this.result = tr("退出码 ", "Exit ") + exit[1];
          return;
        }
        if (Date.now() >= until)
          throw Error(tr("命令执行超时", "Command timed out"));
        if (changed) {
          this.invalidate();
          ui.requestRender();
        }
        await setTimeout(400, undefined, { signal });
      }
    } catch (e) {
      this.state = "failed";
      this.result = flat(errorText(e));
    } finally {
      if (!signal.aborted && this.ctx.current()) {
        this.invalidate();
        ui.requestRender();
      }
      await this.cleanup();
    }
  }
}

export async function shell(ctx: FeatureContext, command: string) {
  if (!command.trim()) throw Error(tr("用法 !命令", "Usage: !command"));
  if (
    command.length > 4096 ||
    /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(command)
  ) {
    throw Error(
      tr(
        "请输入不含控制字符的单行命令，最多 4096 字符",
        "Use one line of up to 4096 characters without control characters",
      ),
    );
  }
  if (ctx.current()) ctx.show(new ShellPanel(ctx, command));
}
