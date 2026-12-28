import { menu } from "../ui/menu.ts";
import { savedHosts, target, defaultURL, type HostRoute } from "../cli/hosts.ts";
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
  choose(ctx: FeatureContext, arg: string) {
    const switchTo = this.switchHost;
    if (!switchTo)
      throw Error(
        tr("演示模式无法切换主机", "Host switching unavailable in demo"),
      );

    const choose = async (alias: string) => {
      if (this.drafts.unsaved())
        throw Error(
          tr(
            "请先处理未保存的草稿、附件和进行中的操作",
            "Resolve unsaved drafts, attachments and pending actions first",
          ),
        );
      const route =
        alias === "@default"
          ? target(undefined, process.env.PASEO_URL ?? defaultURL)
          : target(alias);
      this.busy = true;
      try {
        ctx.notify(tr("正在连接 ", "Connecting to ") + alias);
        await switchTo(route, ctx.current);
      } finally {
        this.busy = false;
      }
    };
    if (arg) return choose(arg);
    menu(
      ctx,
      tr("切换主机", "Switch host"),
      [
        ...savedHosts().map((h) => ({
          label: h.name,
          description: [h.kind, h.cwd].filter(Boolean).join(" · "),
          select: () => choose(h.name),
        })),
        {
          label: "@default",
          description: "PASEO_URL / localhost",
          select: () => choose("@default"),
        },
      ],
      tr("使用 pcode host add 添加主机", "Add hosts with pcode host add"),
      true,
    );
  }
}
