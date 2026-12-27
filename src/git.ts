import { matchesKey, wrapTextWithAnsi } from "@moonshot-ai/pi-tui";
import {
  FramedScrollViewer,
  fitViewerLine,
  scrollFooterItems,
} from "#/tui/components/dialogs/framed-scroll-viewer";
import { tr } from "./locale.ts";
import type { Host, Line } from "./model.ts";
import { menu } from "./menu.ts";
import { readHistory } from "./paseo.ts";
import type { FeatureContext } from "./feature.ts";
import { flat, safe, mint, ice, red, gold } from "./view.ts";

type FileDiff = Awaited<
  ReturnType<NonNullable<Host["daemon"]>["getCheckoutDiff"]>
>["files"][number];

export function changedPaths(rows: Line[]) {
  const paths = new Set<string>();
  for (const row of rows) {
    const d = row.tool?.detail;
    if (
      row.tool?.status === "completed" &&
      (d?.type === "write" || d?.type === "edit")
    )
      paths.add(d.filePath);
  }
  return [...paths];
}
const stats = (file: FileDiff) => "+" + file.additions + " −" + file.deletions;
export function diffLines(file: FileDiff) {
  const lines = [
    ice(flat((file.oldPath ? file.oldPath + " → " : "") + file.path)) +
      "   " +
      stats(file),
  ];
  if (file.status === "binary") lines.push(tr("二进制文件", "Binary file"));
  else if (file.status === "too_large")
    lines.push(tr("文件过大", "File too large"));
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      const text = safe(line.content).replaceAll("\t", "    ");
      lines.push(
        line.type === "add"
          ? mint("+" + text)
          : line.type === "remove"
            ? red("-" + text)
            : line.type === "header"
              ? gold(text)
              : " " + text,
      );
    }
  }
  return lines;
}

class Review extends FramedScrollViewer {
  private readonly lines: string[];
  constructor(
    private ctx: FeatureContext,
    private files: FileDiff[],
    private index: number,
    private back: () => void,
  ) {
    super({
      terminal: ctx.terminal,
      requestRender: () => ctx.ui.requestRender(),
    });
    this.lines = (index < 0 ? files : [files[index]]).flatMap(diffLines);
  }
  protected renderHeaderLine(width: number) {
    return fitViewerLine(
      this.index < 0
        ? " Git diff · " + this.files.length
        : " " +
            (this.index + 1) +
            "/" +
            this.files.length +
            " · " +
            flat(this.files[this.index].path),
      width,
    );
  }
  protected getBodyLines(width: number) {
    return this.lines.flatMap((line) =>
      wrapTextWithAnsi(line, Math.max(1, width)),
    );
  }
  private step(delta: number) {
    const index = this.index + delta;
    if (index >= 0 && index < this.files.length)
      this.ctx.show(new Review(this.ctx, this.files, index, this.back));
  }
  protected handleExtraKey(data: string) {
    if (
      this.index >= 0 &&
      (matchesKey(data, "left") || matchesKey(data, "right"))
    ) {
      this.step(matchesKey(data, "left") ? -1 : 1);
      return true;
    }
    if (data === "l") {
      this.back();
      return true;
    }
    return false;
  }
  protected getFooterItems() {
    return [
      ...(this.index >= 0
        ? [{ keys: "← →", label: tr("切换文件", "File") }]
        : []),
      { keys: "L", label: tr("列表", "List"), onClick: this.back },
      ...scrollFooterItems(),
    ];
  }
  protected onClose() {
    this.ctx.show();
  }
}
const demo: FileDiff = {
  path: "README.md",
  additions: 1,
  deletions: 1,
  isNew: false,
  isDeleted: false,
  hunks: [
    {
      oldStart: 1,
      oldCount: 1,
      newStart: 1,
      newCount: 1,
      lines: [
        { type: "header", content: "@@ -1 +1 @@" },
        { type: "remove", content: "npm start" },
        { type: "add", content: "ptui ." },
      ],
    },
  ],
};

export async function gitCommand(
  ctx: FeatureContext,
  cmd: string,
  arg: string,
) {
  const { daemon, sdk } = ctx.host;
  if (!daemon && ctx.host.state() !== "demo") throw Error("Git unavailable");
  if (cmd === "/changes") {
    if (!ctx.agent) throw Error(tr("请先选择会话", "Select a session"));
    const rows = sdk
      ? (await readHistory(sdk.agents.ref(ctx.agent.id).timeline, ctx.current))
          .rows
      : ctx.rows;
    const paths = changedPaths(rows);
    if (!paths.length)
      return ctx.notify(
        tr("没有已完成的编辑或写入记录", "No completed edit or write tools"),
      );
    return menu(
      ctx,
      tr("会话文件", "Session files"),
      paths.map((path) => ({ label: flat(path) })),
      tr(
        "仅列出已完成的编辑和写入工具，不含 Shell",
        "Completed edits and writes only, excludes shell commands",
      ),
      true,
    );
  }
  const status = daemon ? await daemon.getCheckoutStatus(ctx.cwd) : undefined;
  if (!ctx.current()) return;
  if (status && !status.isGit)
    throw Error(
      tr("主机目录不是 Git 仓库", "Not a Git repository on this host"),
    );
  const result = daemon
    ? await daemon.getCheckoutDiff(ctx.cwd, { mode: "uncommitted" })
    : undefined;
  if (result?.error)
    throw Error(
      typeof result.error === "string" ? result.error : result.error.message,
    );
  if (!ctx.current()) return;
  const files = result?.files ?? [demo];
  const header =
    flat(status?.currentBranch ?? (status ? "HEAD" : "demo")) +
    " · " +
    files.length +
    " " +
    tr("个文件", "files");
  const list = () =>
    menu(
      ctx,
      header,
      files.map((file, index) => ({
        label: flat(file.path),
        description:
          (file.isNew
            ? "A "
            : file.isDeleted
              ? "D "
              : file.oldPath
                ? "R "
                : "M ") + stats(file),
        select: () => open(index),
      })),
      flat(status?.repoRoot ?? ctx.cwd),
      true,
    );
  const open = (index: number) => ctx.show(new Review(ctx, files, index, list));
  if (!files.length)
    return ctx.notify(
      header + " · " + tr("无未提交变更", "No pending changes"),
    );
  if (arg) {
    const index = files.findIndex((f) => f.path === arg);
    if (index < 0)
      throw Error(tr("未找到变更文件", "No changed file at this path"));
    open(index);
  } else if (cmd === "/diff") open(-1);
  else if (cmd === "/review") open(0);
  else list();
}
