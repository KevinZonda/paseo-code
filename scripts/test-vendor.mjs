import { spawnSync } from "node:child_process";
function run(args) {
  const { status } = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (status !== 0) process.exitCode = 1;
}
run([
  "--test",
  "--test-reporter=dot",
  ...[
    "editor",
    "editor-history-keybindings",
    "stdin-buffer",
    "stdin-report-fragment",
    "markdown",
    "regression-overlay-cjk-boundary",
  ].map((x) => "vendor/kimi/packages/pi-tui/test/" + x + ".test.ts"),
]);
process.env.PASEO_TUI_LANG = "en";
run(["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs"]);
