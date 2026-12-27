import type { DisplayBlock } from "#/tui/reverse-rpc/types";
import type { Agent } from "./model.ts";
import { flat, safe } from "./view.ts";
type Request = Agent["pendingPermissions"][number];

// Keep full input separately scrollable, even if the dock truncates a preview.
export function requestText(p: Request) {
  return [
    "审批请求 · " + p.name,
    p.title,
    p.description,
    JSON.stringify(p.input ?? p.detail, null, 2),
  ]
    .filter(Boolean)
    .join("\n\n");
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
