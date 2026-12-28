import pkg from "../../package.json" with { type: "json" };
import {
  DOM_ELEMENT,
  Span,
  TextBlock,
  themeColor,
} from "@moonshot-ai/pi-tui/dom";
import {
  ProcessTerminal,
  TuiDomScreen,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import { getEarlyInput, setEarlyInput } from "#/early-input/slot";
import {
  createTUIState,
  mountFooter,
  setLocale,
  Composer,
  type TUIState,
} from "./kimi.ts";
import type { AppState } from "#/tui/types";
import type { Agent } from "../core/model.ts";
import type { SessionPreset } from "../core/drafts.ts";
import { flat, name } from "./view.ts";
import type { Preferences } from "./preferences.ts";

function initialState(p: Preferences): AppState {
  return {
    model: "Paseo",
    workDir: "",
    additionalDirs: [],
    sessionId: "",
    permissionMode: "default",
    planMode: false,
    inputMode: "prompt",
    swarmMode: false,
    towerMode: false,
    thinkingEffort: "off",
    contextUsage: 0,
    contextTokens: 0,
    maxContextTokens: 0,
    isCompacting: false,
    isReplaying: false,
    streamingPhase: "idle",
    streamingStartTime: 0,
    stepRetry: null,
    theme: p.theme,
    language: p.language,
    tuiMode: "fullscreen",
    version: pkg.version,
    editorCommand: null,
    copyOnSelect: p.copyOnSelect,
    wheelScrollLines: p.wheelScrollLines,
    notifications: { enabled: p.notifications, condition: "always" },
    upgrade: { autoInstall: false },
    transcript: { toolCallDensity: p.toolCallDensity, thinking: p.thinking },
    availableModels: Object.create(null),
    availableProviders: {},
    sessionTitle: null,
    mcpServersSummary: null,
  };
}

// Borrow the upstream terminal handoff only during construction. The same
// factory and DOM renderer run against both real and virtual terminals.
export function createShell(terminal: Terminal, preferences: Preferences) {
  setLocale(preferences.language);
  const previous = getEarlyInput();
  setEarlyInput({
    terminal: terminal as ProcessTerminal,
    isShown: true,
    background: Promise.resolve(null),
    backgroundAskedAt: performance.now(),
  });
  try {
    const state = createTUIState({
      initialAppState: initialState(preferences),
      startup: { continueLast: false, yolo: false, auto: false, plan: false },
      tuiDom: true,
    });
    const { ui, editor } = state;
    if (
      !(ui instanceof TuiDomScreen) ||
      !(editor instanceof Composer) ||
      !state.transcriptView
    )
      throw Error("Kimi fullscreen Composer is unavailable");
    state.startupState = "ready";
    mountFooter(state);
    state.footer.setExpandHintProvider(() =>
      state.transcriptContainer.toolOutputExpandHint(),
    );
    return { state, ui, editor };
  } finally {
    setEarlyInput(previous);
  }
}

// Kimi styles the entire hint as a warning. Keep its sizing and ellipsis,
// but let the routine session details opt out of the warning style.
export function setSessionHint(
  footer: TUIState["footer"],
  status: string,
  prefix: string,
  suffix: string,
  connected: boolean,
) {
  const before = prefix ? prefix + " · " : "";
  const after = suffix ? " · " + suffix : "";
  const text = before + status + after;
  footer.setWarningHint(text);
  if (!connected || footer.getTransientHint()) return;
  const hint = footer[DOM_ELEMENT]().children[1]?.children[0];
  if (!(hint instanceof TextBlock)) return;
  if (hint.children[0]?.textContent === status && hint.textContent === text)
    return;
  const details = new Span(status);
  details.style.color = themeColor("textDim");
  details.style.bold = false;
  hint.replaceChildren(before, details, after);
}

export function syncSession(
  state: TUIState,
  a: Agent | undefined,
  p: Preferences,
  unattended = false,
  preset?: SessionPreset,
) {
  setLocale(p.language);
  const usage = a?.lastUsage;
  const used = usage?.contextWindowUsedTokens;
  const max = usage?.contextWindowMaxTokens;
  const running = a?.status === "running";
  const model = a
    ? flat(
        [a.provider, a.runtimeInfo?.model ?? a.model]
          .filter(Boolean)
          .join(" / "),
      )
    : flat(preset?.model?.replace("/", " / ") ?? "Paseo");
  const thinkingEffort = flat(
    a?.effectiveThinkingOptionId ??
      a?.thinkingOptionId ??
      a?.runtimeInfo?.thinkingOptionId ??
      preset?.thinkingOptionId ??
      "off",
  );
  const permissionMode = flat(
    a?.currentModeId ?? a?.runtimeInfo?.modeId ?? preset?.mode?.id ?? "default",
  );
  const planToggle =
    a?.options?.plan_mode ??
    a?.features?.find((f) => f.id === "plan_mode" && f.type === "toggle")
      ?.value ??
    a?.controls?.find((c) => c.key === "plan_mode" && c.type === "toggle")
      ?.defaultValue;
  const previous = state.appState;
  state.appState = {
    ...previous,
    sessionId: a ? flat(a.id) : "—",
    sessionTitle: a ? name(a) : (preset?.title ?? null),
    workDir: flat(a?.cwd ?? preset?.cwd ?? ""),
    model,
    // Kimi only labels the effort level if it sees a model with effort options.
    availableModels:
      a || preset?.model
        ? {
            [model]: {
              provider: a?.provider ?? preset?.model?.split("/")[0] ?? "",
              model,
              supportEfforts: [thinkingEffort],
            },
          }
        : Object.create(null),
    thinkingEffort,
    permissionMode,
    planMode:
      planToggle === true ||
      permissionMode === "plan" ||
      permissionMode.endsWith("#plan") ||
      !!a?.availableModes?.some(
        (m) => m.id === permissionMode && m.colorTier === "planning",
      ),
    streamingPhase: running ? "waiting" : "idle",
    streamingStartTime: running ? previous.streamingStartTime || Date.now() : 0,
    contextTokens: used ?? 0,
    maxContextTokens: used === undefined ? 0 : (max ?? 0),
    contextUsage: used !== undefined && max ? used / max : 0,
    transcript: { toolCallDensity: p.toolCallDensity, thinking: p.thinking },
    theme: p.theme,
    language: p.language,
    notifications: { enabled: p.notifications, condition: "always" },
    copyOnSelect: p.copyOnSelect,
    wheelScrollLines: p.wheelScrollLines,
  };
  // Kimi uses "auto" for its Never Ask badge. Provider IDs have their own semantics.
  state.footer.setState({
    ...state.appState,
    permissionMode: unattended ? "auto" : "manual",
  });
}
