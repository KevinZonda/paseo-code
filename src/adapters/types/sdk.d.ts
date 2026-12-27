// Type-only contracts for Kimi features outside the Paseo frontend.
// Only the fields consumed by the imported UI modules are available.
declare module "@moonshot-ai/kimi-code-sdk" {
  export type GoalChange = unknown;
  export type GoalSnapshot = unknown;
  export type ModelAlias = unknown;
  export type PermissionMode = string;
  export type ProviderConfig = unknown;
  export type PromptPart = unknown;
  export type SessionEnvironmentStatus = string;
  export type SessionEnvironmentType = string;
  export type ThinkingEffort = string;
  export type WorkLocation = { worktree?: unknown };
  export type QuestionAnswerMethod = string;
  export interface TokenUsage {
    inputOther: number;
    inputCacheRead?: number;
    inputCacheCreation: number;
    output: number;
  }
  export interface ToolInputDisplay {
    kind: string;
    cwd?: string;
  }
  export interface SkillSummary {
    type?: string;
    name: string;
    path: string;
    description?: string;
    workspaceDir?: string;
    source: string;
    scopes?: string[];
    isSubSkill?: boolean;
  }
  export interface Session {
    listSkills(): Promise<SkillSummary[]>;
  }
  export interface ExperimentalFeatureState {
    id: string;
    enabled: boolean;
    active?: boolean;
  }
  export type ExperimentalFlagMap = Record<string, boolean>;
  export interface BackgroundTaskInfo {
    kind: string;
    status: string;
    detached: boolean;
    startedAt: number;
  }
}
declare module "@moonshot-ai/kimi-code-product/resource-configs/node" {
  export type ClientBanner = unknown;
}
declare module "@moonshot-ai/kimi-code-account" {
  export interface ManagedQuotaEntry {
    usedRatio: number;
    resetAt?: string;
  }
  export interface ManagedQuota {
    usages: Record<string, ManagedQuotaEntry | undefined>;
  }
}
