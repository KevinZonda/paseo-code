import type { DisplayBlock } from "#/tui/reverse-rpc/types";
import type { PaseoAgentPermissionResponse } from "@getpaseo/client";
import { matchesKey, type Component } from "@moonshot-ai/pi-tui";
import { ApprovalPanelComponent } from "./kimi.ts";
import { tr } from "../core/locale.ts";
import { dismissQuestion, questionPanel } from "./questions.ts";
import type { Agent } from "../core/model.ts";
import { flat, safe } from "./view.ts";
type Request = Agent["pendingPermissions"][number];
type Submit = (response: PaseoAgentPermissionResponse) => void;

// Keep full input separately scrollable, even if the dock truncates a preview.
export function requestText(p: Request) {
  const question = p.kind === "question";
  return [
    (question
      ? tr("智能体提问", "Agent question")
      : tr("审批请求", "Approval request")) +
      " · " +
      flat(p.name),
    question &&
      tr(
        "Ctrl+D 拒绝或跳过可选问题 · Esc 保留待处理",
        "Ctrl+D dismiss or skip optional questions · Esc leave pending",
      ),
    p.title,
    p.description,
    JSON.stringify(p.input ?? p.detail, null, 2),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Esc is handled by App before forwarding keys to the focused Kimi panel.
// Never interpret free text or a bracketed paste as an approval shortcut.
export function approvalKey(p: Request, data: string, submit: Submit) {
  if (p.kind === "question") {
    if (!matchesKey(data, "ctrl+d")) return false;
    submit(dismissQuestion(p));
    return true;
  }
  if (!p.actions?.length && (data === "y" || data === "n")) {
    submit({ behavior: data === "y" ? "allow" : "deny" });
    return true;
  }
  return (
    !(["up", "down", "enter", "pageUp", "pageDown"] as const).some((key) =>
      matchesKey(data, key),
    ) && !/^[1-9]$/.test(data)
  );
}

export function approvalPanel(
  p: Request,
  rows: number,
  submit: Submit,
  cancel: () => void,
  notify: (message: string) => void,
  replace?: (panel: Component) => void,
): Component {
  const layout = { maxBodyRows: Math.max(2, rows - 14) };
  const question = p.kind === "question";
  if (question) {
    const form = questionPanel(p, layout, submit, cancel, notify, replace);
    if (form) return form;
    notify(
      tr(
        "无法识别此问题，可在 Paseo 中处理",
        "Unknown question format. Open in Paseo.",
      ),
    );
  }
  // A malformed question must never fall back to a generic allow button.
  const actions = question ? [] : (p.actions ?? []);
  const title =
    tr("审批请求 · ", "Approval request · ") + flat(p.title || p.name);
  return new ApprovalPanelComponent(
    {
      data: {
        id: p.id,
        tool_call_id: p.id,
        tool_name: flat(p.name),
        action: flat(p.name),
        description: title,
        display: [
          {
            type: "brief",
            text: tr(
              "Esc 收起并保留请求 · Ctrl+G 重新打开",
              "Esc leave pending · Ctrl+G reopen",
            ),
          },
          ...approvalDisplay(p),
        ],
        choices: actions.length
          ? actions.map((action) => ({
              label: flat(action.label || action.id),
              response: action.behavior === "allow" ? "approved" : "rejected",
              selected_label: action.id,
            }))
          : question
            ? [
                {
                  label: tr("拒绝", "Dismiss"),
                  response: "rejected",
                  selected_label: "dismiss",
                },
              ]
            : [
                {
                  label: tr("允许一次", "Allow once"),
                  response: "approved",
                  selected_label: "allow",
                },
                {
                  label: tr("拒绝", "Deny"),
                  response: "rejected",
                  selected_label: "deny",
                },
              ],
      },
    },
    ({ selected_label: id }) => {
      // Kimi also emits "rejected" on dialog cancellation, without a choice.
      if (id === undefined) return cancel();
      if (actions.length) {
        const selected = actions.find((action) => action.id === id);
        if (selected)
          submit({
            behavior: selected.behavior,
            selectedActionId: selected.id,
          });
      } else submit({ behavior: id === "allow" ? "allow" : "deny" });
    },
    undefined,
    undefined,
    { layout },
  );
}
export function approvalDisplay(p: Request): DisplayBlock[] {
  const d = p.detail;
  switch (d?.type) {
    case "shell":
      return [
        {
          type: "shell",
          language: "sh",
          command: safe(d.command),
          cwd: d.cwd ? flat(d.cwd) : undefined,
        },
      ];
    case "read":
    case "write":
    case "edit":
      return [{ type: "file_op", operation: d.type, path: flat(d.filePath) }];
    case "search":
      return [{ type: "search", query: flat(d.query) }];
    case "fetch":
      return [{ type: "url_fetch", url: flat(d.url) }];
    default:
      return [{ type: "brief", text: flat(p.title || p.name) }];
  }
}
