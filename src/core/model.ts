import type { Services } from "../paseo/services.ts";
import type { SessionStore } from "./storage.ts";
import type { HostRoute } from "../cli/hosts.ts";
import type { Launch } from "./selection.ts";
import type {
  PaseoAgentPermissionResponse,
  PaseoClient,
  PaseoAgent,
  PaseoAgentSendOptions,
} from "@getpaseo/client";

export type Agent = Partial<PaseoAgent> &
  Pick<
    PaseoAgent,
    | "id"
    | "title"
    | "cwd"
    | "provider"
    | "model"
    | "status"
    | "updatedAt"
    | "lastUsage"
    | "pendingPermissions"
  >;
export type Photo = NonNullable<PaseoAgentSendOptions["images"]>[number];
export interface InitialMessage {
  prompt: string;
  images: Photo[];
  title?: string;
  thinkingOptionId?: string;
}
type Timeline = ReturnType<PaseoClient["agents"]["ref"]>["timeline"];
type Entry = Awaited<ReturnType<Timeline["refetch"]>>["entries"][number];
export type Tool = Extract<Entry["item"], { type: "tool_call" }>;
export type Line = {
  seq?: Entry["seqStart"];
  messageId?: string;
  turnId?: string;
  tool?: Tool;
  role: "user" | "assistant" | "tool" | "error" | "note" | "thinking";
  text: string;
};
export type Behavior = "queue" | "steer";
export interface ProviderTarget {
  provider: string;
  model: string;
}
export type Listener = (agents: Agent[]) => void;
export interface Host {
  connectedHosts?(): Promise<{
    origin: HostRoute;
    routed: boolean;
    hosts: Awaited<ReturnType<PaseoClient["hosts"]["list"]>>["hosts"];
  }>;
  readonly services?: Services;
  readonly store?: SessionStore;
  archive?(id: string): Promise<void>;
  archived?(): Promise<Agent[]>;
  restore?(id: string): Promise<void>;
  fork?(id: string, instruction: string): Promise<string>;
  older?(id: string, all?: boolean): Promise<void>;
  rewind?(id: string, messageId: string): Promise<void>;
  state(): string;
  onStatus?(listener: () => void): () => void;
  connect(list: Listener, error: (e: unknown) => void): Promise<void>;
  watchQueue?(
    id: string,
    receive: (items: string[]) => void,
    error: (e: unknown) => void,
  ): () => void;
  watch(
    id: string,
    receive: (rows: Line[]) => void,
    error: (e: unknown) => void,
  ): () => void;
  send(
    id: string,
    text: string,
    images: Photo[],
    mode: Behavior,
  ): Promise<void>;
  switchProvider?(
    id: string,
    target: ProviderTarget,
    text: string,
    images: Photo[],
    running: boolean,
  ): Promise<void>;
  run(
    id: string,
    text: string,
    messageId: string,
    launch?: Launch,
  ): Promise<string>;
  create(
    provider: string,
    cwd: string,
    modeId?: string,
    initial?: InitialMessage,
  ): Promise<string>;
  answer(
    id: string,
    requestId: string,
    response: PaseoAgentPermissionResponse,
  ): Promise<void>;
  close(): Promise<void>;
}

export function lastReply(lines: Line[]) {
  const result: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.role === "user" && result.length) break;
    if (line.role === "assistant") result.unshift(line.text);
  }
  return result.join("\n\n");
}
export function lastCode(text: string) {
  return (
    [...text.matchAll(/^\x60{3}[^\n]*\n([\s\S]*?)^\x60{3}\s*$/gm)]
      .at(-1)?.[1]
      ?.replace(/\n$/, "") ?? ""
  );
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
