import type { PaseoProviderModelsResult } from "@getpaseo/client";
import { Key, matchesKey } from "@moonshot-ai/pi-tui";
import { TabbedModelSelectorComponent } from "#/tui/components/dialogs/tabbed-model-selector";
import type { FeatureContext } from "./feature.ts";
import { ChoicePickerComponent } from "../ui/kimi.ts";
import { tr } from "../core/locale.ts";
import type { Agent } from "../core/model.ts";
import { permissionModes, type PermissionMode } from "../core/permissions.ts";
import { flat } from "../ui/view.ts";

type Model = NonNullable<PaseoProviderModelsResult["models"]>[number];

class ModelPicker extends TabbedModelSelectorComponent {
  override handleInput(data: string) {
    if (matchesKey(data, Key.left)) return super.handleInput("\x1b[Z");
    if (matchesKey(data, Key.right)) return super.handleInput("\t");
    super.handleInput(data);
  }
}

type Choice = Pick<
  PermissionMode,
  "id" | "label" | "description" | "isUnattended"
>;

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
  return ctx.host.services
    ? ctx.host.services.providers.catalog(ctx.cwd, ctx.current, provider)
    : demoModels().filter((m) => !provider || m.provider === provider);
}

// Provider changes must target the same session and provider that supplied the choices.
async function change(
  ctx: FeatureContext,
  agent: Agent,
  key: "model" | "effort" | "permission" | "plan",
  value: string,
) {
  if (!ctx.current()) return;
  let message;
  if (ctx.host.services)
    message = await ctx.host.services.providers.change(agent, key, value);
  else {
    if (key === "model") agent.model = value;
    if (key === "effort") agent.thinkingOptionId = value;
    if (key === "permission") agent.currentModeId = value;
    if (key === "plan")
      agent.options = { ...agent.options, plan_mode: value === "on" };
  }
  if (ctx.current()) {
    if (key === "model") ctx.remember?.(agent.provider + "/" + value);
    ctx.refresh();
    const label = {
      model: tr("模型", "Model"),
      effort: tr("思考强度", "Thinking effort"),
      permission: tr("权限模式", "Permission mode"),
      plan: tr("计划模式", "Plan mode"),
    }[key];
    ctx.notify(flat(message || label + " · " + value));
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
  agent: Agent | undefined,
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
  const apply = async (id: string) => {
    if (agent) return change(ctx, agent, key, id);
    if (!ctx.preset || !ctx.current()) return;
    if (key === "effort") ctx.preset.thinkingOptionId = id;
    else {
      ctx.preset.yolo = false;
      ctx.preset.mode = choices.find((choice) => choice.id === id);
    }
    ctx.refresh();
    ctx.notify(title + " · " + flat(id));
  };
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

function planning(mode: PermissionMode) {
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
    !ctx.host.services
  ) {
    const active =
      agent.options?.plan_mode ?? feature?.value ?? control?.defaultValue;
    return change(ctx, agent, "plan", arg || (active ? "off" : "on"));
  }
  const modes = await permissionModes(ctx.host, agent);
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
  const preset = ctx.preset;
  const draftModel = preset?.model;
  const provider = agent?.provider ?? draftModel?.split("/")[0];
  if (cmd === "/plan") {
    if (!agent) throw Error(tr("请先开始会话", "Start a session first"));
    return plan(ctx, agent, arg);
  }
  const creating =
    cmd === "/new" || (!!preset && (cmd === "/model" || cmd === "/provider"));
  if (!creating && !provider)
    throw Error(
      tr("请先用 /model 选择模型", "Select a model with /model first"),
    );
  if (cmd === "/permission" && provider)
    return choose(
      ctx,
      agent,
      "permission",
      tr("权限模式", "Permission mode"),
      await permissionModes(ctx.host, agent ?? { provider, cwd: ctx.cwd }),
      agent?.currentModeId ?? agent?.runtimeInfo?.modeId ?? preset?.mode?.id,
      arg,
    );

  const localLookup =
    cmd === "/effort" ||
    (cmd === "/model" && !!arg &&
      (!arg.includes("/") || arg.startsWith(provider + "/")));
  const all = await catalog(ctx, localLookup ? provider : undefined);
  if (!ctx.current()) return;
  const id = modelId(agent) ?? draftModel?.slice(draftModel.indexOf("/") + 1);
  const current = all.find(
    (m) =>
      m.provider === provider &&
      (m.id === id || (id && m.aliases?.includes(id))),
  );
  if (cmd === "/effort") {
    const model = current ?? (!id ? all.find((m) => m.isDefault) : undefined);
    return choose(
      ctx,
      agent,
      "effort",
      tr("思考强度", "Thinking effort"),
      model?.thinkingOptions ?? [],
      agent?.effectiveThinkingOptionId ??
        agent?.thinkingOptionId ??
        agent?.runtimeInfo?.thinkingOptionId ??
        preset?.thinkingOptionId ??
        model?.defaultThinkingOptionId,
      arg,
    );
  }

  const options = all.filter((m) => m.isSelectable !== false && !!m.id);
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
    if (creating) return ctx.selectModel(value, ctx.cwd);
    if (!agent) return;
    if (model.provider !== agent.provider) {
      if (!ctx.setPendingSwitch)
        throw Error(tr("无法切换服务提供方", "Cannot switch providers"));
      return ctx.setPendingSwitch({ provider: model.provider, model: model.id });
    }
    if (!ctx.pendingSwitch || model !== current)
      await change(ctx, agent, "model", model.id);
    if (ctx.current()) ctx.setPendingSwitch?.();
  };
  if (arg && cmd === "/model") {
    const match =
      options.find((m) => alias(m) === arg) ?? options.find((m) => m.id === arg);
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
  const pending = ctx.pendingSwitch;
  const initialProvider = pending?.provider ?? provider;
  const providers = [...new Set(options.map((m) => m.provider))];
  const showModels = (tab?: string) => {
    if (tab && !providers.includes(tab))
      throw Error(tr("找不到服务提供方 ", "Unknown provider ") + flat(tab));
    ctx.show(
      new ModelPicker({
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
        initialTabId: tab ? flat(tab) : undefined,
        currentValue: current ? alias(current) : "",
        selectedValue: pending ? pending.provider + "/" + pending.model : undefined,
        currentThinkingEffort: "off",
        thinkingControl: false,
        layout: { maxBodyRows: Math.max(2, ctx.terminal.rows - 14) },
        onSelect: ({ alias }) => select(alias),
        onCancel: () => ctx.show(),
      }),
    );
  };
  if (cmd !== "/provider") {
    const tab =
      !creating && initialProvider && providers.includes(initialProvider)
        ? initialProvider
        : undefined;
    return showModels(tab);
  }
  if (arg) return showModels(arg);
  ctx.show(
    new ChoicePickerComponent({
      title: tr("选择服务提供方", "Choose a provider"),
      currentValue: initialProvider,
      options: providers.map((value) => ({ value, label: flat(value) })),
      pageSize: Math.max(2, Math.min(8, Math.floor((ctx.terminal.rows - 10) / 2))),
      onSelect: (value) => {
        if (ctx.current()) showModels(value);
      },
      onCancel: () => ctx.show(),
    }),
  );
}
