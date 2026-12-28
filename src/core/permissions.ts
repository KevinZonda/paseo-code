import type { PaseoProviderModesResult } from "@getpaseo/client";
import type { Agent, Host } from "./model.ts";
import { tr } from "./locale.ts";

export type PermissionMode =
  NonNullable<PaseoProviderModesResult["modes"]>[number];
type ModeHost = Partial<Pick<Host, "services" | "state">>;
type Target = Pick<Agent, "provider" | "cwd" | "availableModes">;

function demoUnattendedMode(provider: string): PermissionMode {
  const id = provider === "claude" ? "bypassPermissions" : "full-access";
  return { id, label: "YOLO", isUnattended: true };
}

export function activeUnattendedMode(
  host: ModeHost,
  agent: Agent | undefined,
  launchMode?: PermissionMode,
) {
  if (!agent) return;
  const id = agent.currentModeId ?? agent.runtimeInfo?.modeId;
  const current = agent.availableModes?.find((mode) => mode.id === id);
  if (current) return current.isUnattended ? current : undefined;
  if (launchMode?.isUnattended && (!id || launchMode.id === id))
    return launchMode;
  if (id && !agent.availableModes?.length && host.state?.() === "demo") {
    const mode = demoUnattendedMode(agent.provider);
    if (mode.id === id) return mode;
  }
}

export async function permissionModes(
  host: ModeHost,
  target: Target,
): Promise<PermissionMode[]> {
  if (target.availableModes?.length) return target.availableModes;
  if (host.services) return host.services.providers.modes(target);
  const modes: PermissionMode[] = [
    { id: "default", label: tr("默认", "Default") },
    { id: "read-only", label: tr("只读", "Read only") },
  ];
  if (host.state?.() === "demo") modes.push(demoUnattendedMode(target.provider));
  return modes;
}

// Match Paseo's unattended designation, never infer it from a label or color.
async function unattended(host: ModeHost, target: Target) {
  const modes = await permissionModes(host, target);
  const mode = modes.find((m) => m.isUnattended === true);
  if (!mode?.id)
    throw Error(
      tr(
        `服务 ${target.provider} 未提供 --yolo 无人值守模式`,
        `Provider ${target.provider} does not offer an unattended mode for --yolo`,
      ),
    );
  return mode;
}

export function yoloHint(mode?: PermissionMode) {
  const warning = tr("YOLO · 可能免审批", "YOLO · May skip approval");
  if (!mode)
    return (
      warning + tr(" · 新会话待选模型", " · New session pending model selection")
    );
  const label =
    mode.label && mode.label !== mode.id && mode.label !== "YOLO"
      ? `${mode.label} (${mode.id})`
      : mode.id;
  return [warning, label, mode.description].filter(Boolean).join(" · ");
}

export function yoloMode(host: ModeHost, model: string, cwd: string) {
  return unattended(host, { provider: model.split("/")[0], cwd });
}

export async function enableYolo(
  host: ModeHost,
  agent: Agent,
  current: () => Agent | undefined = () => agent,
) {
  const mode = await unattended(host, agent);
  const latest = current();
  if (!latest || latest.id !== agent.id || latest.provider !== agent.provider)
    throw Error("Session changed while resolving --yolo");
  if ((latest.currentModeId ?? latest.runtimeInfo?.modeId) === mode.id)
    return mode;
  if (latest.pendingPermissions.length || latest.status === "running")
    throw Error("Session is busy or needs approval: " + latest.id);
  if (host.services)
    await host.services.providers.change(latest, "permission", mode.id);
  else if (host.state?.() === "demo") latest.currentModeId = mode.id;
  else throw Error("This host cannot set --yolo");
  return mode;
}
