import { randomUUID } from "node:crypto";
import { WorktreeFormComponent } from "#/tui/components/dialogs/worktree-form";
import type { FeatureContext } from "./feature.ts";
import { ChoicePickerComponent } from "./kimi.ts";
import { tr } from "./locale.ts";
import { errorText, type Host } from "./model.ts";
import { flat } from "./view.ts";

type WorktreeHost = Partial<Pick<Host, "sdk" | "daemon" | "state">>;
type Checkout = Pick<
  Awaited<
    ReturnType<NonNullable<Host["daemon"]>["listCheckoutWorktrees"]>
  >[number],
  "path" | "branchName" | "head" | "containsCwd"
>;

const demos = new WeakMap<WorktreeHost, Checkout[]>();

async function checkouts(host: WorktreeHost, cwd: string): Promise<Checkout[]> {
  if (host.daemon) return host.daemon.listCheckoutWorktrees(cwd);
  if (host.state?.() !== "demo")
    throw Error(tr("主机不支持列出工作树", "Worktree listing unavailable"));
  let rows = demos.get(host);
  if (!rows) {
    rows = [{ path: cwd, branchName: "main", head: null, containsCwd: true }];
    demos.set(host, rows);
  }
  return rows.map((row) => ({ ...row, containsCwd: row.path === cwd }));
}

// Check ref syntax here. Only the host knows which refs exist.
export function validateWorktree(name?: string, base?: string) {
  for (const ref of [name || undefined, base]) {
    if (ref === undefined) continue;
    if (
      !ref ||
      ref.startsWith("-") ||
      ref === "@" ||
      ref.endsWith(".") ||
      ref.includes("..") ||
      ref.includes("@{") ||
      /[\s\x00-\x1f\x7f~^:?*\[\\]/.test(ref) ||
      ref
        .split("/")
        .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
    )
      throw Error(tr("无效的 Git 引用", "Invalid Git ref") + ": " + flat(ref));
  }
  if (name === "HEAD")
    throw Error(tr("工作树分支不能命名为 HEAD", "HEAD is not a branch name"));
}

export async function createWorktree(
  host: WorktreeHost,
  cwd: string,
  name?: string,
  base = "HEAD",
): Promise<string> {
  validateWorktree(name, base);
  const exists = (branchName: string) =>
    Error(
      tr(
        "分支已存在，请换个名称",
        "Branch already exists, choose another name",
      ) +
        ": " +
        branchName,
    );
  if (!host.sdk && host.state?.() === "demo") {
    const branchName = name || "ptui-" + randomUUID().slice(0, 8);
    const entries = await checkouts(host, cwd);
    if (entries.some((row) => row.branchName === branchName))
      throw exists(branchName);
    const path = entries[0].path + "-" + branchName.replaceAll("/", "-");
    if (entries.some((row) => row.path === path)) throw exists(branchName);
    demos.get(host)!.push({ path, branchName, head: null, containsCwd: false });
    return path;
  }
  if (!host.sdk || !host.daemon)
    throw Error(tr("主机不支持新建工作树", "Worktree creation unavailable"));

  // Paseo rejects symbolic HEAD and otherwise defaults to the repository's
  // upstream branch. Pin the tip of the user's actual checkout on the host.
  const refName =
    base === "HEAD"
      ? (await checkouts(host, cwd)).find((row) => row.containsCwd)?.head
      : base;
  if (!refName)
    throw Error(
      tr(
        "无法确定当前提交，请指定基准",
        "Cannot resolve HEAD. Specify a base ref",
      ),
    );
  // Paseo may branch off an existing local branch instead of the requested base.
  if (name) {
    const branch = await host.daemon.validateBranch({ cwd, branchName: name });
    if (branch.error) throw Error(branch.error);
    if (branch.exists && !branch.isRemote) throw exists(name);
  }
  const workspace = await host.sdk.workspaces.create({
    source: {
      kind: "worktree",
      cwd,
      action: "branch-off",
      refName,
      ...(name && { branchName: name }),
      ...(name && /[a-z0-9]/i.test(name) && { worktreeSlug: name }),
    },
  });
  if (!workspace.directory)
    throw Error(
      tr("主机未返回工作树目录", "Host returned no worktree directory"),
    );
  return workspace.directory;
}

async function createAndOpen(
  ctx: FeatureContext,
  name?: string,
  base?: string,
) {
  ctx.notify(tr("正在创建工作树…", "Creating worktree…"));
  const path = await createWorktree(ctx.host, ctx.cwd, name, base);
  if (ctx.current()) ctx.openDirectory(path);
}

function showForm(ctx: FeatureContext) {
  let submitting = false;
  const form = new WorktreeFormComponent({
    onCancel: () => ctx.show(),
    onSubmit: ({ name, base }) => {
      if (submitting || !ctx.current()) return;
      submitting = true;
      void createAndOpen(ctx, name, base).catch((error: unknown) => {
        submitting = false;
        if (!ctx.current()) return;
        form.showError(flat(errorText(error)));
        ctx.error(error);
        ctx.ui.requestRender();
      });
    },
  });
  ctx.show(form);
}

export async function worktree(ctx: FeatureContext, arg: string) {
  const [action, ...args] = arg.trim().split(/\s+/);
  if (action === "new" && !args.length) return showForm(ctx);
  if (action === "new" && args.length <= 2)
    return createAndOpen(ctx, args[0], args[1]);
  const target = action === "open" ? arg.trim().slice(4).trim() : undefined;
  if (action && !(action === "list" && !args.length) && !target)
    throw Error("/worktree [list | open <branch/path> | new [name] [base]]");
  const entries = await checkouts(ctx.host, ctx.cwd);
  if (!ctx.current()) return;
  if (target) {
    const row = entries.find(
      (row) => row.path === target || row.branchName === target,
    );
    if (!row)
      throw Error(tr("未找到工作树", "Worktree not found") + ": " + target);
    ctx.openDirectory(row.path);
    return;
  }
  // Kimi's generic picker supports filtering without offering a destructive
  // delete operation intended for its own local worktrees.
  ctx.show(
    new ChoicePickerComponent({
      title: tr("Git 工作树", "Git worktrees"),
      searchable: true,
      pageSize: Math.max(
        2,
        Math.min(7, Math.floor((ctx.terminal.rows - 10) / 2)),
      ),
      currentValue: entries.find((row) => row.containsCwd)?.path,
      options: [
        ...entries.map((row) => ({
          value: row.path,
          label: flat(
            row.branchName || "HEAD · " + (row.head?.slice(0, 8) ?? "—"),
          ),
          description: flat(row.path),
        })),
        {
          value: "",
          label: tr("＋ 新建工作树", "＋ New worktree"),
          description: flat(ctx.cwd),
        },
      ],
      onCancel: () => ctx.show(),
      onSelect: (path) => {
        if (!ctx.current()) return;
        if (!path) return showForm(ctx);
        ctx.show();
        ctx.openDirectory(path);
      },
    }),
  );
}
