import type { FeatureContext } from "./feature.ts";
import type { CommandName } from "../core/commands.ts";
import { models } from "./models.ts";
import { history } from "./history.ts";
import { tasks } from "./tasks.ts";
import { worktree } from "./worktree.ts";
import { gitCommand } from "./git.ts";
import { sessionsCommand, pickDirectory } from "./sessions.ts";
import { tr } from "../core/locale.ts";

type Feature = (ctx: FeatureContext, cmd: string, arg: string) => Promise<void>;
const features = {
  model: models,
  provider: models,
  effort: models,
  permission: models,
  plan: models,
  new: async (ctx, _, arg) => {
    if (!arg) return ctx.selectModel(undefined, ctx.cwd);
    const [provider] = arg.split(/\s+/, 1);
    if (!/^[^/]+\/.+$/.test(provider))
      throw Error(
        tr(
          "用法 /new provider/model [目录]",
          "Usage: /new provider/model [directory]",
        ),
      );
    return ctx.selectModel(
      provider,
      arg.slice(provider.length).trim() || ctx.cwd,
    );
  },
  search: history,
  undo: history,
  export: history,
  tasks,
  queue: tasks,
  title: tasks,
  usage: tasks,
  status: tasks,
  worktree: (ctx, _, arg) => worktree(ctx, arg),
  git: gitCommand,
  diff: gitCommand,
  review: gitCommand,
  changes: gitCommand,
  archive: sessionsCommand,
  restore: sessionsCommand,
  fork: sessionsCommand,
  compact: sessionsCommand,
  cd: (ctx, _, arg) => pickDirectory(ctx, arg),
} satisfies Partial<Record<CommandName, Feature>>;

type Local = Exclude<CommandName, keyof typeof features | "steer">;
type Action = (arg: string) => void | Promise<void>;

// Adding a command requires either a feature handler or an application action.
export function bindCommands(
  actions: Record<Local, Action>,
  context: () => FeatureContext,
) {
  return (name: Exclude<CommandName, "steer">, arg: string) => {
    if (isFeature(name)) return features[name](context(), "/" + name, arg);
    return actions[name](arg);
  };
}
function isFeature(name: CommandName): name is keyof typeof features {
  return Object.hasOwn(features, name);
}
