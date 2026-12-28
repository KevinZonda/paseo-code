import type { PaseoClient } from "@getpaseo/client";
import type { Line } from "../core/model.ts";
import { tr } from "../core/locale.ts";

type Timeline = ReturnType<PaseoClient["agents"]["ref"]>["timeline"];
type Page = Awaited<ReturnType<Timeline["refetch"]>>;
type Cursor = NonNullable<Page["startCursor"]>;
export function project(page: Page): Line[] {
  const rows: Line[] = [];
  for (const { item, seqStart: seq, turnId } of page.entries) {
    switch (item.type) {
      case "assistant_message":
        rows.push({ seq, turnId, role: "assistant", text: item.text });
        break;
      case "user_message":
        rows.push({
          seq,
          turnId,
          role: "user",
          text: item.text || tr("[附件]", "[attachment]"),
          messageId: item.messageId,
        });
        break;
      case "reasoning":
        rows.push({ seq, turnId, role: "thinking", text: item.text });
        break;
      case "tool_call":
        rows.push({
          seq,
          role: "tool",
          tool: item,
          turnId,
          text: item.name + "  ·  " + (item.status ?? "started"),
        });
        break;
      case "error":
        rows.push({ seq, turnId, role: "error", text: item.message });
        break;
      case "todo": {
        const current = item.items.find(
          (task) => task.status === "in_progress",
        );
        const step = current?.activeForm || current?.text;
        rows.push({
          seq,
          turnId,
          role: "note",
          text:
            tr("任务  ", "Tasks  ") +
            item.items.filter((t) => t.completed).length +
            " / " +
            item.items.length +
            (step ? " · " + step.replace(/\s+/g, " ") : ""),
        });
        break;
      }
    }
  }
  return rows;
}

async function fetchPage(timeline: Timeline, cursor?: Cursor, limit = 60) {
  const page = await timeline.refetch({
    direction: cursor ? "before" : "tail",
    projection: "projected",
    limit,
    cursor,
  });
  if (page.error) throw Error(String(page.error));
  if (
    cursor &&
    (page.staleCursor ||
      page.reset ||
      page.epoch !== cursor.epoch ||
      (page.startCursor && page.startCursor.seq >= cursor.seq))
  )
    throw Error(
      tr("历史已更改，请重新加载", "History changed. Refresh and retry."),
    );
  if (page.hasOlder && !page.startCursor)
    throw Error(tr("主机未返回历史游标", "Missing history cursor"));
  return page;
}

// Read projected pages without mounting every row in the interactive UI.
export async function readHistory(timeline: Timeline, current: () => boolean) {
  const tail = await fetchPage(timeline, undefined, 250);
  const pages = [project(tail)];
  let page = tail;
  while (page.hasOlder && page.startCursor && current()) {
    page = await fetchPage(timeline, page.startCursor, 250);
    pages.push(project(page));
  }
  return {
    rows: pages.reverse().flat(),
    segment: tail.activeSegmentStartSeq,
    head: tail.endCursor,
  };
}

// The server projects tool updates and text deltas. Coalesce notifications
// without reimplementing its merge rules or appending a delta twice.
export function watchTimeline(
  timeline: Timeline,
  receive: (rows: Line[]) => void,
  error: (e: unknown) => void,
) {
  let disposed = false,
    busy = false,
    dirty = false;
  let timer: NodeJS.Timeout | undefined;
  let rows: Line[] = [];
  let earlier: Cursor | null = null;
  let end: Cursor | null = null;
  let expanded = false;
  let pending: Promise<void> | undefined;
  const older = async (all = false) => {
    if (pending) {
      await pending;
      if (!all) return;
    }
    if (disposed || !earlier) return;
    expanded = true;
    const load = async () => {
      const pages: Line[][] = [];
      const anchor = earlier;
      let cursor = anchor;
      while (cursor && !disposed) {
        const page = await fetchPage(timeline, cursor, all ? 250 : 60);
        pages.push(project(page));
        cursor = page.hasOlder ? page.startCursor : null;
        if (!all) break;
      }
      if (disposed || earlier !== anchor) return;
      earlier = cursor;
      rows = pages.reverse().flat().concat(rows);
      receive(rows);
    };
    pending = load().finally(() => {
      pending = undefined;
    });
    await pending;
  };
  const refresh = async () => {
    if (disposed) return;
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    try {
      const page = await fetchPage(timeline);
      if (disposed) return;
      const start = page.startCursor;
      const keep =
        expanded &&
        page.hasOlder &&
        start &&
        end &&
        !page.reset &&
        start.epoch === end.epoch &&
        start.seq <= end.seq + 1 &&
        !page.retirements?.some((op) => op.seq > end!.seq);
      const prefix =
        keep && start
          ? rows.filter((row) => row.seq !== undefined && row.seq < start.seq)
          : [];
      if (!keep || !prefix.length) {
        if (!keep || earlier?.seq !== start?.seq)
          earlier = page.hasOlder ? start : null;
        if (!keep) expanded = false;
      }
      end = page.endCursor;
      rows = prefix.concat(project(page));
      receive(rows);
    } catch (e) {
      if (!disposed) error(e);
    } finally {
      busy = false;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
  };
  function schedule() {
    if (!timer && !disposed)
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 280);
  }
  const unsubscribe = timeline.subscribe(({ event }) => {
    if (disposed) return;
    if (event.type === "error") error(event.error);
    else schedule();
  });
  void unsubscribe.ready.then(refresh, (e) => {
    if (!disposed) error(e);
  });
  return Object.assign(
    () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
    },
    { older },
  );
}

export function ownReply(page: Pick<Page, "entries">, messageId: string) {
  const own = page.entries.find(
    (e) => e.item.type === "user_message" && e.item.messageId === messageId,
  );
  const answer =
    own?.turnId &&
    page.entries
      .filter((e) => e.turnId === own.turnId && e.seqStart > own.seqStart)
      .findLast((e) => e.item.type === "assistant_message")?.item;
  if (!answer || answer.type !== "assistant_message" || !answer.text)
    throw Error("No verified reply for this prompt. Check the session.");
  return answer.text;
}
