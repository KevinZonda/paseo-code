import type { PaseoAgentPermissionResponse } from "@getpaseo/client";
import type { Component } from "@moonshot-ai/pi-tui";
import { z } from "zod";
import { QuestionDialogComponent } from "#/tui/components/dialogs/question-dialog";
import { ApiKeyInputDialogComponent } from "#/tui/components/dialogs/api-key-input-dialog";
import type { QuestionPanelItem } from "#/tui/reverse-rpc/types";
import type { Agent } from "../core/model.ts";
import { tr } from "../core/locale.ts";
import { flat, safe } from "./view.ts";

type Request = Agent["pendingPermissions"][number];
const schema = z
  .array(
    z.object({
      question: z.string().min(1),
      header: z.string().optional(),
      multiSelect: z.boolean().optional(),
      allowEmpty: z.boolean().optional(),
      allowOther: z.boolean().optional(),
      isOther: z.boolean().optional(),
      isSecret: z.boolean().optional(),
      placeholder: z.string().optional(),
      options: z
        .array(
          z.object({
            label: z.string().min(1),
            description: z.string().optional(),
            preview: z.string().optional(),
          }),
        )
        .default([]),
    }),
  )
  .min(1);
type Question = z.infer<typeof schema>[number];

function acceptsText(q: Question) {
  return !q.options.length || q.allowOther || q.isOther;
}

function panelItem(q: Question): QuestionPanelItem {
  return {
    header: q.header && flat(q.header),
    question: safe(q.question),
    multi_select: q.multiSelect === true,
    options: q.options.map((option) => ({
      label: flat(option.label),
      description:
        [option.description, option.preview]
          .filter(Boolean)
          .map((value) => safe(value!))
          .join("\n") || undefined,
    })),
    // Kimi always offers a text input. Restrict it to known labels on closed forms.
    other_label: !acceptsText(q)
      ? tr("输入已有选项", "Type a listed choice")
      : !q.options.length
        ? tr("输入回答", "Type an answer")
        : undefined,
    other_description: q.placeholder && flat(q.placeholder),
  };
}

// Kimi joins checked choices in display order, followed by any typed answer.
// Match complete labels, including labels that contain commas.
function originalAnswer(q: Question, answer: string): string | undefined {
  if (!answer.trim()) return q.allowEmpty ? "" : undefined;
  const labels: string[] = [];
  let rest = answer;
  for (const { label } of q.options) {
    const shown = flat(label);
    if (rest === shown) return [...labels, label].join(", ");
    if (q.multiSelect && rest.startsWith(shown + ", ")) {
      labels.push(label);
      rest = rest.slice(shown.length + 2);
    }
  }
  return acceptsText(q) ? [...labels, rest].join(", ") : undefined;
}

function response(
  p: Request,
  questions: Question[],
  values: string[],
): PaseoAgentPermissionResponse {
  // Providers look up answers by header or question. Keep both, even when
  // multiple questions share a header, and retain the provider's original input.
  const answers = Object.fromEntries(
    questions.flatMap((q, i) => [
      [q.header || q.question, values[i]],
      [q.question, values[i]],
    ]),
  );
  return { behavior: "allow", updatedInput: { ...p.input, answers } };
}

export function dismissQuestion(p: Request): PaseoAgentPermissionResponse {
  const questions = schema.safeParse(p.input?.questions).data;
  if (questions?.every((q) => q.allowEmpty && !q.options.length))
    return response(
      p,
      questions,
      questions.map(() => ""),
    );
  return { behavior: "deny", message: "Dismissed by user" };
}

export function questionPanel(
  p: Request,
  layout: { maxBodyRows: number },
  submit: (response: PaseoAgentPermissionResponse) => void,
  cancel: () => void,
  notify: (message: string) => void,
  replace?: (panel: Component) => void,
): Component | undefined {
  const questions = schema.safeParse(p.input?.questions).data;
  if (!questions) return;
  const visible = questions.filter((q) => !q.isSecret);
  const masked = questions.filter((q) => q.isSecret);
  if (!replace && masked.length && questions.length > 1) return;
  const values = new Map<Question, string>();
  const finish = () =>
    submit(
      response(
        p,
        questions,
        questions.map((q) => values.get(q)!),
      ),
    );
  // Secret answers must not be echoed in the review pane.
  const secret = (index: number): Component => {
    const field = masked[index];
    return new ApiKeyInputDialogComponent(
      "",
      [
        tr(
          "输入只在本地遮罩，提交后将发给智能体。",
          "Masked locally. Your answer will be sent to the agent.",
        ),
      ],
      (result) => {
        if (result.kind === "cancel") return cancel();
        values.set(field, result.value);
        if (index + 1 < masked.length) replace?.(secret(index + 1));
        else finish();
      },
      {
        mask: true,
        title: flat(field.question),
        trimValue: false,
        emptyHint: tr("请输入回答", "An answer is required"),
      },
    );
  };
  if (!visible.length) return secret(0);
  return new QuestionDialogComponent(
    {
      data: { id: p.id, tool_call_id: p.id, questions: visible.map(panelItem) },
    },
    ({ answers }) => {
      if (!answers.length) return cancel();
      for (const [i, q] of visible.entries()) {
        const answer = originalAnswer(q, answers[i] ?? "");
        if (answer === undefined) {
          notify(
            tr(
              "请检查回答，按 ← 返回修改",
              "Check your answer. Press ← to edit.",
            ) +
              " · " +
              flat(q.header || q.question),
          );
          return;
        }
        values.set(q, answer);
      }
      if (masked.length) replace?.(secret(0));
      else finish();
    },
    6,
    undefined,
    { layout },
  );
}
