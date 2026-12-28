// Single import surface for the Kimi application UI. No CLI bootstrap or runtime.
export { TranscriptContainer } from "#/tui/components/messages/transcript-container";
export { TranscriptView } from "#/tui/components/messages/transcript-view";
export { AssistantMessageComponent } from "#/tui/components/messages/assistant-message";
export { UserMessageComponent } from "#/tui/components/messages/user-message";
export { ToolCallComponent } from "#/tui/components/messages/tool-call";
export { ThinkingComponent } from "#/tui/components/messages/thinking";
export { CustomEditor } from "#/tui/components/editor/custom-editor";
export { MoonLoader } from "#/tui/components/chrome/moon-loader";
export { GutterContainer } from "#/tui/components/chrome/gutter-container";
export { ThemeSelectorComponent } from "#/tui/components/dialogs/theme-selector";
export { ApprovalPanelComponent } from "#/tui/components/dialogs/approval-panel";
export { ChoicePickerComponent } from "#/tui/components/dialogs/choice-picker";
export {
  ToolCallDensitySelectorComponent,
  ThinkingDisplaySelectorComponent,
  CopyOnSelectSelectorComponent,
  ScrollSpeedSelectorComponent,
} from "#/tui/components/dialogs/settings-selector";
export { setLocale } from "#/tui/i18n";
export {
  currentTheme,
  getBuiltInPalette,
  loadCustomThemeMerged,
} from "#/tui/theme";
export { listCustomThemesSync } from "#/tui/theme/custom-theme-loader";
export { installTerminalThemeTracking } from "#/tui/utils/terminal-theme";

export {
  createTUIState,
  mountFooter,
  setEditorSlot,
  type TUIState,
} from "#/tui/tui-state";
export { WelcomeComponent } from "#/tui/components/chrome/welcome";
export { Composer } from "#/tui/components/editor/composer";

export { SessionPickerComponent } from "#/tui/components/dialogs/session-picker";

export { ActivityPaneComponent } from "#/tui/components/panes/activity-pane";
