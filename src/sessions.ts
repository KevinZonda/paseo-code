import { hostPath } from "./hosts.ts";
import { posix, win32 } from "node:path";
import type { FeatureContext } from "./feature.ts";
import { menu } from "./menu.ts";
import { tr } from "./locale.ts";
import { name, flat } from "./view.ts";

export async function sessionsCommand(
  ctx: FeatureContext,
  cmd: string,
  arg: string,
) {
  const { agent, host } = ctx;
  if (cmd === "/restore") {
    if (!host.archived || !host.restore) throw Error("Restore unavailable");
    const rows = await host.archived();
    if (!ctx.current()) return;
    if (!rows.length)
      return ctx.notify(tr("没有归档会话", "No archived sessions"));
    const restore = (id: string) =>
      ctx.selectAfter(async () => {
        await host.restore!(id);
        return id;
      });
    if (arg) {
      const match = rows.filter((a) => a.id.startsWith(arg));
      if (match.length !== 1)
        throw Error(tr("请提供唯一的会话 ID", "Provide a unique session ID"));
      return restore(match[0].id);
    }
    return menu(
      ctx,
      tr("恢复归档会话", "Restore archived session"),
      rows.map((a) => ({
        label: name(a),
        description: flat(a.cwd) + " · " + a.id.slice(0, 10),
        select: () => restore(a.id),
      })),
      undefined,
      true,
    );
  }
  if (!agent) throw Error(tr("请先选择会话", "Select a session"));
  if (agent.status === "running" || agent.pendingPermissions.length)
    throw Error(
      tr(
        "请先结束运行或处理审批",
        "Finish the turn or pending approvals first",
      ),
    );
  const cancel = { label: tr("取消", "Cancel") };
  if (cmd === "/archive") {
    if (arg) throw Error("/archive");
    if (!host.archive) throw Error("Archive unavailable");
    return menu(
      ctx,
      tr("归档当前会话？", "Archive current session?"),
      [
        cancel,
        {
          label: tr("归档", "Archive"),
          danger: true,
          select: async () => {
            await host.archive!(agent.id);
          },
        },
      ],
      name(agent),
    );
  }
  if (cmd === "/fork") {
    if (!host.fork) throw Error("Fork unavailable");
    const prompt =
      arg ||
      tr(
        "阅读附带的会话上下文，简述进度并等待我的下一条指令，不要修改文件。",
        "Read the attached conversation, summarize progress and wait for my next instruction without editing files.",
      );
    return menu(
      ctx,
      tr("派生会话并发送上下文？", "Fork and send context?"),
      [
        cancel,
        {
          label: tr("新建会话并发送", "Create session and send"),
          select: () => ctx.selectAfter(() => host.fork!(agent.id, prompt)),
        },
      ],
      flat(agent.provider + "/" + agent.model + " · " + prompt),
    );
  }
  if (cmd === "/compact") {
    if (host.sdk) {
      const result = await host.sdk.agents.ref(agent.id).commands();
      if (result.error) throw Error(result.error);
      if (
        !result.commands.some(
          (c) => c.kind !== "skill" && c.name.replace(/^\//, "") === "compact",
        )
      )
        throw Error(
          tr("当前服务未提供压缩命令", "Provider does not advertise /compact"),
        );
    }
    if (ctx.current())
      await host.send(
        agent.id,
        "/compact" + (arg ? " " + arg : ""),
        [],
        "queue",
      );
  }
}

export async function pickDirectory(ctx: FeatureContext, arg: string) {
  const cwd = arg ? hostPath(ctx.cwd, arg) : ctx.cwd;
  const dialect = /^(?:[a-z]:[\\/]|\\\\)/i.test(cwd) ? win32 : posix;
  const children = ctx.host.daemon
    ? (await ctx.host.daemon.listDirectory(cwd, ".")).entries
        .filter((e) => e.kind === "directory")
        .map((e) => e.name)
    : ["src", "docs"];
  if (!ctx.current()) return;
  if (arg) return ctx.openDirectory(cwd);
  function browse(path: string): Promise<void> {
    return pickDirectory({ ...ctx, cwd: path }, "");
  }
  return menu(
    ctx,
    tr("选择主机目录", "Host directory"),
    [
      {
        label: tr("使用此目录", "Use this directory"),
        description: flat(cwd),
        select: () => ctx.openDirectory(cwd),
      },
      ...(cwd === "~"
        ? []
        : [{ label: "..", select: () => browse(dialect.dirname(cwd)) }]),
      ...children.map((child) => ({
        label: flat(child) + "/",
        select: () => browse(dialect.join(cwd, child)),
      })),
    ],
    undefined,
    true,
  );
}
