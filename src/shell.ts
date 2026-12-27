import pkg from "../package.json" with { type: "json" };
import {
  ProcessTerminal,
  TuiDomScreen,
  type Terminal,
} from "@moonshot-ai/pi-tui";
import { getEarlyInput, setEarlyInput } from "#/early-input/slot";
import {
  createTUIState,
  mountFooter,
  Composer,
  type TUIState,
} from "./kimi.ts";
import type { AppState } from "#/tui/types";
import type { Agent } from "./model.ts";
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
    language: "zh",
    tuiMode: "fullscreen",
    version: pkg.version,
    editorCommand: null,
    copyOnSelect: p.copyOnSelect,
    wheelScrollLines: p.wheelScrollLines,
    notifications: { enabled: false, condition: "unfocused" },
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

export function syncSession(
  state: TUIState,
  a: Agent | undefined,
  p: Preferences,
) {
  const usage = a?.lastUsage;
  const used = usage?.contextWindowUsedTokens;
  const max = usage?.contextWindowMaxTokens;
  const running = a?.status === "running";
  const previous = state.appState;
  state.appState = {
    ...previous,
    sessionId: a ? flat(a.id) : "—",
    sessionTitle: a ? name(a) : null,
    workDir: a ? flat(a.cwd) : "",
    model: a
      ? flat([a.provider, a.model].filter(Boolean).join(" / "))
      : "Paseo",
    streamingPhase: running ? "waiting" : "idle",
    streamingStartTime: running ? previous.streamingStartTime || Date.now() : 0,
    contextTokens: used ?? 0,
    maxContextTokens: used === undefined ? 0 : (max ?? 0),
    contextUsage: used !== undefined && max ? used / max : 0,
    transcript: { toolCallDensity: p.toolCallDensity, thinking: p.thinking },
    theme: p.theme,
    copyOnSelect: p.copyOnSelect,
    wheelScrollLines: p.wheelScrollLines,
  };
  state.footer.setState(state.appState);
}
