import type { Host, Line } from "../model.ts";

// Scope timeline and queue callbacks to a single selection, even if the same
// session is reopened before an old subscription finishes shutting down.
export function watchSession(
  host: Pick<Host, "watch" | "watchQueue">,
  id: string,
  events: {
    rows: (rows: Line[]) => void;
    queue: (items: string[]) => void;
    error: (e: unknown) => void;
    timelineError: (e: unknown) => void;
  },
) {
  let live = true;
  function guard<T>(receive: (value: T) => void) {
    return (value: T) => {
      if (live) receive(value);
    };
  }
  const stopQueue = host.watchQueue?.(
    id,
    guard(events.queue),
    guard(events.error),
  );
  let stopTimeline: (() => void) | undefined;
  function close() {
    if (!live) return;
    live = false;
    try {
      stopQueue?.();
    } finally {
      stopTimeline?.();
    }
  }
  try {
    stopTimeline = host.watch(
      id,
      guard(events.rows),
      guard(events.timelineError),
    );
    return close;
  } catch (e) {
    close();
    throw e;
  }
}
