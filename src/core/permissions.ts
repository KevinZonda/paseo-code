import type { PaseoProviderModesResult } from "@getpaseo/client";
import type { Agent, Host } from "./model.ts";
import { tr } from "./locale.ts";

type Mode = NonNullable<PaseoProviderModesResult["modes"]>[number];
type ModeHost = Partial<Pick<Host, "services" | "state">>;
type Target = Pick<Agent, "provider" | "cwd" | "availableModes">;

export async function permissionModes(
  host: ModeHost,
  target: Target,
): Promise<Mode[]> {
  if (target.availableModes?.length) return target.availableModes;
  if (host.services) return host.services.providers.modes(target);
  const modes: Mode[] = [
    { id: "default", label: tr("默认", "Default") },
    { id: "read-only", label: tr("只读", "Read only") },
  ];
  if (host.state?.() === "demo") {
    const id =
      target.provider === "claude" ? "bypassPermissions" : "full-access";
    modes.push({ id, label: "YOLO", isUnattended: true });
  }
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
  return mode.id;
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
  if ((latest.currentModeId ?? latest.runtimeInfo?.modeId) === mode)
    return mode;
  if (latest.pendingPermissions.length || latest.status === "running")
    throw Error("Session is busy or needs approval: " + latest.id);
  if (host.services)
    await host.services.providers.change(latest, "permission", mode);
  else if (host.state?.() === "demo") latest.currentModeId = mode;
  else throw Error("This host cannot set --yolo");
  return mode;
}
