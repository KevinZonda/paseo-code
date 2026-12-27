import type {
  PaseoProviderModelsResult,
  PaseoProviderModesResult,
} from "@getpaseo/client";
import { ModelSelectorComponent } from "#/tui/components/dialogs/model-selector";
import type { FeatureContext } from "./feature.ts";
import { ChoicePickerComponent } from "./kimi.ts";
import { tr } from "./locale.ts";
import type { Agent } from "./model.ts";
import { flat } from "./view.ts";

type Model = NonNullable<PaseoProviderModelsResult["models"]>[number];
type Mode = NonNullable<PaseoProviderModesResult["modes"]>[number];
type Choice = Pick<Mode, "id" | "label" | "description" | "isUnattended">;

function demoModels(): Model[] {
  const thinkingOptions = ["low", "medium", "high"].map((id) => ({
    id,
    label: id,
  }));
  return [
    { provider: "codex", id: "gpt-5.5", label: "GPT-5.5", thinkingOptions },
    { provider: "codex", id: "gpt-5.4", label: "GPT-5.4", thinkingOptions },
    { provider: "claude", id: "sonnet", label: "Sonnet", thinkingOptions },
    { provider: "claude", id: "opus", label: "Opus", thinkingOptions },
  ];
}

async function catalog(ctx: FeatureContext, provider?: string) {
  const providers = ctx.host.sdk?.providers;
  if (!providers)
    return demoModels().filter((m) => !provider || m.provider === provider);
  if (provider) {
    const result = await providers.listModels(provider, { cwd: ctx.cwd });
    if (result.error) throw Error(result.error);
    return result.models ?? [];
  }
  // A slow provider must not hide other providers whose catalogs are ready.
  const { entries } = await providers
    .waitForReady({ cwd: ctx.cwd, timeoutMs: 4000 })
    .catch(async (error) => {
      if (!ctx.current()) throw error;
      const snapshot = await providers.snapshot({ cwd: ctx.cwd });
      if (!snapshot.entries.some((entry) => entry.status === "ready"))
        throw error;
      return snapshot;
    });
  return entries
    .filter((entry) => entry.enabled !== false && entry.status === "ready")
    .flatMap((entry) => entry.models ?? []);
}

async function permissionModes(
  ctx: FeatureContext,
  agent: Agent,
): Promise<Mode[]> {
  if (agent.availableModes?.length) return agent.availableModes;
  if (!ctx.host.sdk)
    return [
      { id: "default", label: tr("默认", "Default") },
      { id: "read-only", label: tr("只读", "Read only") },
    ];
  const result = await ctx.host.sdk.providers.listModes(agent.provider, {
    cwd: agent.cwd,
  });
  if (result.error) throw Error(result.error);
  return result.modes ?? [];
}

// Provider changes must target the same session and provider that supplied the choices.
async function change(
  ctx: FeatureContext,
  agent: Agent,
  key: "model" | "effort" | "permission" | "plan",
  value: string,
) {
  if (!ctx.current()) return;
  const { daemon, sdk } = ctx.host;
  const guard = { expectedProvider: agent.provider };
  let notice;
  if (daemon) {
    switch (key) {
      case "model":
        await daemon.setAgentModel(agent.id, value, guard);
        break;
      case "effort":
        notice = await daemon.setAgentThinkingOption(agent.id, value, guard);
        break;
      case "permission":
        notice = await daemon.setAgentMode(agent.id, value, guard);
        break;
      case "plan":
        notice = await daemon.setAgentOptions(
          agent.id,
          { plan_mode: value === "on" },
          guard,
        );
        break;
    }
    if (notice?.type === "error") throw Error(notice.message);
  } else if (!sdk) {
    if (key === "model") agent.model = value;
    if (key === "effort") agent.thinkingOptionId = value;
    if (key === "permission") agent.currentModeId = value;
    if (key === "plan")
      agent.options = { ...agent.options, plan_mode: value === "on" };
  } else
    throw Error(
      tr("主机不支持切换设置", "Host does not support changing settings"),
    );
  if (ctx.current()) {
    if (key === "model") ctx.remember?.(agent.provider + "/" + value);
    ctx.refresh();
    const label = {
      model: tr("模型", "Model"),
      effort: tr("思考强度", "Thinking effort"),
      permission: tr("权限模式", "Permission mode"),
      plan: tr("计划模式", "Plan mode"),
    }[key];
    ctx.notify(flat(notice?.message || label + " · " + value));
  }
}

function selected(
  ctx: FeatureContext,
  apply: (value: string) => Promise<void>,
) {
  return (value: string) => {
    if (!ctx.current()) return;
    ctx.show();
    void apply(value).catch((error) => {
      if (ctx.current()) ctx.error(error);
    });
  };
}

async function choose(
  ctx: FeatureContext,
  agent: Agent,
  key: "effort" | "permission",
  title: string,
  choices: Choice[],
  current: string | undefined | null,
  arg: string,
) {
  if (!ctx.current()) return;
  if (!choices.length)
    throw Error(
      tr(
        "当前模型或服务不支持此设置",
        "This model or provider does not offer this setting",
      ),
    );
  const apply = (id: string) => change(ctx, agent, key, id);
  if (arg) {
    if (!choices.some((choice) => choice.id === arg))
      throw Error(
        tr("可用选项 ", "Available options ") +
          choices.map((c) => flat(c.id)).join(", "),
      );
    return apply(arg);
  }
  ctx.show(
    new ChoicePickerComponent({
      title,
      spaceSelect: key !== "permission",
      pageSize: Math.max(
        2,
        Math.min(8, Math.floor((ctx.terminal.rows - 10) / 2)),
      ),
      currentValue: current ?? undefined,
      options: choices.map((choice) => ({
        value: choice.id,
        label: flat(choice.label || choice.id),
        description:
          flat(
            choice.description || (choice.label === choice.id ? "" : choice.id),
          ) || undefined,
        tone: choice.isUnattended ? "danger" : undefined,
      })),
      onSelect: selected(ctx, apply),
      onCancel: () => ctx.show(),
    }),
  );
}

function planning(mode: Mode) {
  return (
    mode.colorTier === "planning" ||
    mode.id === "plan" ||
    mode.id.endsWith("#plan")
  );
}

async function plan(ctx: FeatureContext, agent: Agent, arg: string) {
  if (arg && arg !== "on" && arg !== "off") throw Error("/plan [on|off]");
  // Codex exposes an independent toggle. Other providers use an exclusive mode.
  const control = agent.controls?.find(
    (c) => c.key === "plan_mode" && c.type === "toggle",
  );
  const feature = agent.features?.find(
    (f) => f.id === "plan_mode" && f.type === "toggle",
  );
  if (
    control ||
    feature ||
    typeof agent.options?.plan_mode === "boolean" ||
    !ctx.host.sdk
  ) {
    const active =
      agent.options?.plan_mode ?? feature?.value ?? control?.defaultValue;
    return change(ctx, agent, "plan", arg || (active ? "off" : "on"));
  }
  const modes = await permissionModes(ctx, agent);
  const target = modes.find(planning);
  if (!target)
    throw Error(
      tr("当前服务不支持计划模式", "Provider does not support plan mode"),
    );
  const current = agent.currentModeId ?? agent.runtimeInfo?.modeId;
  const active = modes.some((mode) => mode.id === current && planning(mode));
  if (!ctx.current()) return;
  if (arg === (active ? "on" : "off")) {
    ctx.notify("/plan " + arg);
    return;
  }
  if (!active) return change(ctx, agent, "permission", target.id);
  // Leaving plan mode may grant more access. Let the user choose the next mode.
  return choose(
    ctx,
    agent,
    "permission",
    tr("退出计划模式 · 选择权限", "Exit plan mode · Choose permissions"),
    modes.filter((mode) => !planning(mode)),
    null,
    "",
  );
}

function modelId(agent?: Agent) {
  return agent?.runtimeInfo?.model ?? agent?.model;
}

export async function models(ctx: FeatureContext, cmd: string, arg: string) {
  const agent = ctx.agent;
  if (cmd !== "/new" && !agent)
    throw Error(
      tr("请先选择会话或输入 /new", "Choose a session first or use /new"),
    );
  if (agent && cmd === "/plan") return plan(ctx, agent, arg);
  if (agent && cmd === "/permission")
    return choose(
      ctx,
      agent,
      "permission",
      tr("权限模式", "Permission mode"),
      await permissionModes(ctx, agent),
      agent.currentModeId ?? agent.runtimeInfo?.modeId,
      arg,
    );

  const creating = cmd === "/new";
  const all = await catalog(ctx, creating ? undefined : agent?.provider);
  if (!ctx.current()) return;
  const id = modelId(agent);
  const current = all.find(
    (m) =>
      m.provider === agent?.provider &&
      (m.id === id || (id && m.aliases?.includes(id))),
  );
  if (agent && cmd === "/effort") {
    const model = current ?? (!id ? all.find((m) => m.isDefault) : undefined);
    return choose(
      ctx,
      agent,
      "effort",
      tr("思考强度", "Thinking effort"),
      model?.thinkingOptions ?? [],
      agent.effectiveThinkingOptionId ??
        agent.thinkingOptionId ??
        agent.runtimeInfo?.thinkingOptionId ??
        model?.defaultThinkingOptionId,
      arg,
    );
  }

  const options = all.filter(
    (m) =>
      m.isSelectable !== false &&
      !!m.id &&
      (creating || m.provider === agent?.provider),
  );
  if (!options.length)
    throw Error(
      tr(
        "没有可用模型，请检查主机配置",
        "No available models. Check the host configuration.",
      ),
    );
  const alias = (m: Model) => m.provider + "/" + m.id;
  const apply = async (value: string) => {
    const model = options.find((m) => alias(m) === value);
    if (!model || !ctx.current()) return;
    if (creating) return ctx.create(value, ctx.cwd);
    if (agent) await change(ctx, agent, "model", model.id);
  };
  if (arg) {
    const match = options.find((m) => m.id === arg || alias(m) === arg);
    if (!match)
      throw Error(
        tr(
          "找不到该模型，输入 /model 查看可用模型",
          "Unknown model. See /model for available models.",
        ),
      );
    return apply(alias(match));
  }
  const select = selected(ctx, apply);
  ctx.show(
    new ModelSelectorComponent({
      title: creating
        ? tr("新建会话 · 选择模型", "New session · Choose model")
        : tr("切换模型", "Switch model"),
      models: Object.fromEntries(
        options.map((m) => [
          alias(m),
          {
            model: flat(m.id),
            displayName: flat(m.label || m.id),
            provider: flat(m.provider),
          },
        ]),
      ),
      currentValue: current ? alias(current) : "",
      currentThinkingEffort: "off",
      thinkingControl: false,
      searchable: true,
      layout: { maxBodyRows: Math.max(2, ctx.terminal.rows - 12) },
      onSelect: ({ alias }) => select(alias),
      onCancel: () => ctx.show(),
    }),
  );
}
