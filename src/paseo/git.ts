import type { PaseoApi } from "@getpaseo/client";
import type { HostOperations } from "./transport.ts";
import { tr } from "../core/locale.ts";

export function gitService(sdk: PaseoApi, daemon: HostOperations) {
  const worktrees = (cwd: string) => daemon.listCheckoutWorktrees(cwd);
  async function create(cwd: string, base: string, name?: string) {
    const exists = (branchName: string) =>
      Error(
        tr(
          "分支已存在，请换个名称",
          "Branch already exists, choose another name",
        ) +
          ": " +
          branchName,
      );

    // Paseo rejects symbolic HEAD and otherwise defaults to the repository's
    // upstream branch. Pin the tip of the user's actual checkout on the host.
    const refName =
      base === "HEAD"
        ? (await worktrees(cwd)).find((row) => row.containsCwd)?.head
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
      const branch = await daemon.validateBranch({ cwd, branchName: name });
      if (branch.error) throw Error(branch.error);
      if (branch.exists && !branch.isRemote) throw exists(name);
    }
    const workspace = await sdk.workspaces.create({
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

  return {
    worktrees,
    create,
    status: (cwd: string) => daemon.getCheckoutStatus(cwd),
    diff: (cwd: string) => daemon.getCheckoutDiff(cwd, { mode: "uncommitted" }),
  };
}
