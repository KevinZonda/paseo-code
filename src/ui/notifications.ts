import { spawn } from "node:child_process";
import { join } from "node:path";
import { ProcessTerminal } from "@moonshot-ai/pi-tui";
import {
  emitTerminalNotification,
  formatNotification,
} from "#/tui/utils/terminal-notification";
import type { TUIState } from "./kimi.ts";
import { tr } from "../core/locale.ts";
import type { Agent } from "../core/model.ts";
import { name } from "./view.ts";

// No prompt, tool arguments, or response text goes to the notification center.
function change(before: Agent, after: Agent) {
  if (after.pendingPermissions.length) {
    if (
      after.pendingPermissions.some(
        (p) => !before.pendingPermissions.some((q) => p.id === q.id),
      )
    )
      return tr("等待处理", "Needs input");
    return;
  }
  if (before.status !== "running") return;
  if (after.status === "error") return tr("运行失败", "Turn failed");
  if (after.status === "idle") return tr("运行完成", "Turn finished");
}

// Use native desktop notifications only on local terminals without OSC 9.
// The PowerShell and AppleScript programs never interpolate session titles.
const windowsNotification = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = New-Object System.Windows.Forms.NotifyIcon
try {
  $icon.Icon = [System.Drawing.SystemIcons]::Information
  $icon.Visible = $true
  $icon.ShowBalloonTip(3500, 'Paseo Code', $env:PASEO_ALERT, [System.Windows.Forms.ToolTipIcon]::Info)
  Start-Sleep -Seconds 4
} finally { $icon.Dispose() }
`;

function desktop(message: string, fallback: () => void) {
  const env = process.env;
  if (
    env.SSH_CONNECTION ||
    env.SSH_TTY ||
    env.SSH_CLIENT ||
    env.MOSH_CONNECTION
  )
    return fallback();
  const options = {
    stdio: "ignore" as const,
    windowsHide: true,
    timeout: 10000,
    env: { ...env, PASEO_ALERT: message },
  };
  // Untrusted text is never interpreted as shell code or markup.
  const run = (file: string, args: string[]) => {
    try {
      const child = spawn(file, args, options);
      child.once("error", fallback);
      child.once("exit", (code) => {
        if (code !== 0) fallback();
      });
      child.unref();
    } catch {
      fallback();
    }
  };
  if (process.platform === "win32" && env.SystemRoot) {
    const shell = join(
      env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    return run(shell, [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      windowsNotification,
    ]);
  }
  if (process.platform === "darwin")
    return run("/usr/bin/osascript", [
      "-e",
      'display notification (system attribute "PASEO_ALERT") with title "Paseo Code"',
    ]);
  if (env.DISPLAY || env.WAYLAND_DISPLAY)
    return run("notify-send", [
      "--",
      "Paseo Code",
      message
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;"),
    ]);
  fallback();
}

export function notifyChanges(
  state: TUIState,
  previous: readonly Agent[],
  current: readonly Agent[],
) {
  if (!state.appState.notifications.enabled || !previous.length) return;
  const prior = new Map(previous.map((a) => [a.id, a]));
  const alerts: string[] = [];
  for (const agent of current) {
    const old = prior.get(agent.id);
    if (!old) continue;
    const reason = change(old, agent);
    if (reason) alerts.push(reason + " · " + name(agent));
  }
  if (!alerts.length) return;
  const body =
    alerts.length === 1
      ? alerts[0]
      : tr(`${alerts.length} 个会话有更新`, `${alerts.length} session updates`);
  const notification = { title: "Paseo Code", body };
  const emit = () =>
    emitTerminalNotification(state.terminal, notification, state.terminalState);
  if (
    state.terminalState.supportsOsc9 ||
    state.terminalState.insideTmux ||
    !(state.terminal instanceof ProcessTerminal)
  ) {
    emit();
    return;
  }
  desktop(formatNotification({ title: body }), emit);
}
