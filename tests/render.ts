import { setImmediate } from "node:timers/promises";
import type { TuiDomScreen } from "@moonshot-ai/pi-tui";
import type { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";

// Drain callbacks already queued for this turn, render explicitly and wait
// for xterm's write callback. Async completions may require another frame.
export async function frame(
  ui: TuiDomScreen,
  term: VirtualTerminal,
  expected?: RegExp | (() => boolean),
) {
  const end = Date.now() + 3000;
  let screen: string;
  do {
    await setImmediate();
    ui.renderNow();
    screen = (await term.flushAndGetViewport()).join("\n");
    if (
      !expected ||
      (typeof expected === "function" ? expected() : expected.test(screen))
    )
      return screen;
  } while (Date.now() < end);
  throw Error("Timed out waiting for " + expected + "\n" + screen);
}
