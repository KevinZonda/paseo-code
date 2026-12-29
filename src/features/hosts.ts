import { menu } from "../ui/menu.ts";
import {
  savedHosts,
  target,
  defaultURL,
  validServerId,
  type HostRoute,
} from "../cli/hosts.ts";
import { tr } from "../core/locale.ts";
import type { FeatureContext } from "./feature.ts";
import type { Drafts } from "../core/drafts.ts";

export type SwitchHost = (
  route: HostRoute,
  current: () => boolean,
) => Promise<void>;
export class HostSwitcher {
  busy = false;
  constructor(
    private drafts: Drafts,
    private switchHost?: SwitchHost,
  ) {}
  async choose(ctx: FeatureContext, arg: string) {
    const switchTo = this.switchHost;
    if (!switchTo)
      throw Error(
        tr("演示模式无法切换主机", "Host switching unavailable in demo"),
      );

    const choose = async (route: HostRoute, label: string) => {
      if (!ctx.current()) return;
      if (this.drafts.unsaved())
        throw Error(
          tr(
            "请先处理未保存的草稿、附件和进行中的操作",
            "Resolve unsaved drafts, attachments and pending actions first",
          ),
        );
      this.busy = true;
      try {
        ctx.notify(tr("正在连接 ", "Connecting to ") + label);
        await switchTo(route, ctx.current);
      } finally {
        this.busy = false;
      }
    };
    const saved = (alias: string) =>
      choose(
        alias === "@default"
          ? target(undefined, process.env.PASEO_URL ?? defaultURL)
          : target(alias),
        alias,
      );
    if (arg && (!arg.startsWith("@") || arg === "@default")) return saved(arg);

    let notice = tr("使用 pcode host add 添加主机", "Add hosts with pcode host add");
    const directory = await ctx.host.connectedHosts?.().catch((error) => {
      if (arg) throw error;
      notice = tr("无法读取 daemon 主机列表", "Could not load daemon hosts");
      return undefined;
    });
    if (!ctx.current()) return;
    const registered =
      directory?.hosts.map((host) => {
        const id = host.serverId;
        const label = host.label || id || host.registrationId;
        const available =
          host.enabled && host.status === "online" && id && validServerId.test(id);
        return {
          id,
          label,
          description: [host.status, id && "@" + id, host.targetDescription]
            .filter(Boolean)
            .join(" · "),
          select: available
            ? () => choose({ ...directory.origin, serverId: id, label }, label)
            : undefined,
        };
      }) ?? [];
    if (directory?.routed) {
      const origin = {
        id: null,
        label: "@origin",
        description:
          directory.origin.name ?? directory.origin.originId ?? "Paseo daemon",
        select: () => choose(directory.origin, "@origin"),
      };
      if (arg === "@origin") return origin.select();
      registered.unshift(origin);
    }
    if (arg) {
      const item = registered.find((entry) => entry.id === arg.slice(1));
      if (!item?.select)
        throw Error(
          tr(
            "主机不可用，请用 /host 查看状态",
            "Host unavailable. Use /host to check its status.",
          ),
        );
      return item.select();
    }
    if (registered.length)
      notice = tr("选择在线主机，或输入 /host @服务器ID", "Select an online host or use /host @serverId");
    menu(
      ctx,
      tr("切换主机", "Switch host"),
      [
        ...registered,
        ...savedHosts().map((h) => ({
          label: h.name,
          description: [h.kind, h.cwd].filter(Boolean).join(" · "),
          select: () => saved(h.name),
        })),
        {
          label: "@default",
          description: "PASEO_URL / localhost",
          select: () => saved("@default"),
        },
      ],
      notice,
      true,
    );
  }
}
