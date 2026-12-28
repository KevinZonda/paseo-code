import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  UndoSelectorComponent,
  type UndoChoice,
} from "#/tui/components/dialogs/undo-selector";
import { ChoicePickerComponent } from "../ui/kimi.ts";
import type { FeatureContext } from "./feature.ts";
import type { Agent, Line } from "../core/model.ts";
import { parseInput } from "../core/commands.ts";

import { flat, safe } from "../ui/view.ts";
import { tr } from "../core/locale.ts";

export function markdown(agent: Agent, rows: Line[]) {
  const lines = [
    "# " + flat(agent.title || agent.id),
    flat(agent.cwd) +
      " · " +
      flat([agent.provider, agent.model].filter(Boolean).join("/")),
  ];
  for (const row of rows) {
    const label = row.role[0].toUpperCase() + row.role.slice(1);
    // Tool statuses belong in the conversation; raw tool payloads may contain
    // entire files or credentials. Don't serialize the SDK objects here.
    lines.push("## " + label, safe(row.text));
  }
  return lines.join("\n\n") + "\n";
}

export function undoChoices(rows: Line[], segment = 0): UndoChoice[] {
  const prompts = rows.filter(
    (row) => row.role === "user" && (!segment || (row.seq ?? 0) > segment),
  );
  return prompts.flatMap((row, i) =>
    row.messageId
      ? [
          {
            id: row.messageId,
            input: row.text,
            count: prompts.length - i,
            label: flat(row.text).slice(0, 240),
          },
        ]
      : [],
  );
}

// Resubmitting a literal prompt such as "/new" or "!ls" must still send text.
function editablePrompt(input: string) {
  const text = safe(input);
  const raw = text.trim();
  if (!raw.startsWith("/") && !raw.startsWith("!")) return text;
  const intent = parseInput(raw);
  return intent.kind === "message" &&
    intent.mode === "queue" &&
    intent.text === raw
    ? text
    : raw[0] + raw;
}

async function rewind(
  ctx: FeatureContext,
  agent: Agent,
  choice: UndoChoice,
  head?: { epoch: string; seq: number } | null,
) {
  const { host } = ctx;
  if (!ctx.current()) return;
  if (host.services) {
    await host.services.agents.rewind(agent.id, choice.id, head, ctx.current);
  } else if (host.rewind) await host.rewind(agent.id, choice.id);
  else
    throw Error(
      tr("此主机不支持撤销", "This host cannot rewind a conversation."),
    );
  if (ctx.current()) {
    ctx.refresh();
    ctx.notify(
      tr("对话已撤销，文件未改动", "Conversation rewound. Files unchanged."),
    );
  }
}

function confirmUndo(ctx: FeatureContext, choice: UndoChoice, run: () => void) {
  ctx.show(
    new ChoicePickerComponent({
      title: tr("撤销对话？", "Rewind conversation?"),
      notice:
        tr(
          "将移除从以下消息开始的 " + choice.count + " 轮对话，文件保持不变。",
          "Remove " +
            choice.count +
            " prompt(s) and all following messages. Files stay unchanged.",
        ) +
        "\n" +
        choice.label,
      noticeTone: "warning",
      initialValue: "cancel",
      searchable: false,
      options: [
        { value: "cancel", label: tr("取消", "Cancel") },
        {
          value: "rewind",
          label: tr("确认撤销对话", "Rewind conversation"),
          tone: "danger",
        },
      ],
      onCancel: () => ctx.show(),
      onSelect(value) {
        ctx.show();
        if (value === "rewind") run();
      },
    }),
  );
}

export async function history(ctx: FeatureContext, cmd: string, arg: string) {
  const { agent, host } = ctx;
  if (!agent) throw Error(tr("请先选择会话", "Select a session first."));
  if (cmd === "/search") {
    await host.older?.(agent.id, true);
    if (ctx.current()) ctx.ui.openSearch(arg || undefined);
    return;
  }
  if (cmd === "/undo") {
    if (arg && !/^[1-9]\d*$/.test(arg)) throw Error("/undo [count]");
    if (agent.status === "running" || agent.pendingPermissions.length)
      throw Error(
        tr(
          "请先结束当前任务或处理审批",
          "Finish the active turn or pending approvals first.",
        ),
      );
    if (agent.capabilities?.supportsRewindConversation === false)
      throw Error(
        tr(
          "此模型不支持撤销对话",
          "This provider cannot rewind the conversation.",
        ),
      );
  }

  const snapshot = host.services
    ? await host.services.agents.history(agent.id, ctx.current)
    : { rows: ctx.rows, segment: undefined, head: undefined };
  if (!ctx.current()) return;
  if (cmd === "/undo") {
    const choices = undoChoices(snapshot.rows, snapshot.segment);
    if (!choices.length)
      throw Error(tr("没有可撤销的消息", "No messages available to rewind."));
    const run = (choice: UndoChoice) =>
      rewind(ctx, agent, choice, snapshot.head);
    if (arg) {
      const choice = choices.find((c) => c.count === Number(arg));
      if (!choice)
        throw Error(tr("没有对应的消息", "No rewind point at that position."));
      confirmUndo(ctx, choice, () => void run(choice).catch(ctx.error));
    } else {
      ctx.show(
        new UndoSelectorComponent({
          choices,
          onSelect(choice) {
            // Keep the selector mounted while awaiting the host so a late
            // response cannot overwrite text typed after returning to the editor.
            void run(choice)
              .then(() => {
                if (!ctx.current()) return;
                const draft = ctx.editor.getExpandedText();
                if (draft) ctx.editor.addToHistory(draft);
                ctx.editor.setText(editablePrompt(choice.input));
              })
              .catch(ctx.error)
              .finally(() => ctx.show());
          },
          onCancel: () => ctx.show(),
          layout: { maxBodyRows: Math.max(2, ctx.terminal.rows - 12) },
        }),
      );
    }
    return;
  }

  const path = resolve(
    arg || "paseo-" + new Date().toISOString().replaceAll(":", "-") + ".md",
  );
  await writeFile(path, markdown(agent, snapshot.rows), {
    flag: "wx",
    mode: 0o600,
  });
  if (ctx.current()) ctx.notify(tr("已导出到 ", "Exported to ") + path);
}
