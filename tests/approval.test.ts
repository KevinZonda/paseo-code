import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { VirtualTerminal } from "@moonshot-ai/pi-tui/testing";
import type { PaseoAgentPermissionResponse } from "@getpaseo/client";
import { App } from "../src/app.ts";
import { DemoHost } from "../src/demo.ts";
import { approvalKey, approvalPanel } from "../src/approval.ts";
import type { Agent } from "../src/model.ts";

type Request = Agent["pendingPermissions"][number];
const request: Request = {
  id: "request",
  provider: "codex",
  name: "request_user_input",
  kind: "question",
};
function fixture(p: Request) {
  const replies: PaseoAgentPermissionResponse[] = [];
  const notices: string[] = [];
  const submit = (response: PaseoAgentPermissionResponse) => {
    replies.push(response);
  };
  let cancelled = false;
  let panel = approvalPanel(
    p,
    25,
    submit,
    () => {
      cancelled = true;
    },
    (msg) => notices.push(msg),
    (next) => {
      panel = next;
    },
  );
  return {
    replies,
    notices,
    cancelled: () => cancelled,
    screen: () => panel.render(80).join("\n"),
    key: (...keys: string[]) => {
      for (const key of keys)
        if (!approvalKey(p, key, submit)) panel.handleInput?.(key);
    },
  };
}

test("question review sends multi-select and free text under both Paseo keys", () => {
  const input = {
    extra: "provider metadata",
    questions: [
      {
        header: "First",
        question: "Pick one",
        options: [{ label: "A" }, { label: "B" }],
      },
      {
        header: "Shared",
        question: "Pick many",
        multiSelect: true,
        options: [{ label: "A" }, { label: "B" }, { label: "C" }],
      },
      { header: "Shared", question: "Type text", options: [] },
    ],
  };
  const ui = fixture({ ...request, input });
  ui.key("2", "1", "3", "\t", "\r", "你好", "\r");
  assert.equal(ui.replies.length, 0);
  assert.match(ui.screen(), /A, C/);
  ui.key("\r");
  assert.deepEqual(ui.replies, [
    {
      behavior: "allow",
      updatedInput: {
        ...input,
        answers: {
          First: "B",
          "Pick one": "B",
          "Pick many": "A, C",
          Shared: "你好",
          "Type text": "你好",
        },
      },
    },
  ]);
});

test("reject incomplete answers and enforce restricted choices", () => {
  const ui = fixture({
    ...request,
    input: {
      questions: [
        { question: "Pick one", options: [{ label: "A" }] },
        { question: "Choose a second", options: [{ label: "B" }] },
      ],
    },
  });
  ui.key("2", "other", "\r", "1", "\r");
  assert.equal(ui.replies.length, 0);
  assert.match(ui.notices[0], /Pick one/);
  const skipped = fixture({
    ...request,
    input: {
      questions: [
        { question: "First" },
        { question: "Second", options: [{ label: "A" }] },
      ],
    },
  });
  skipped.key("\t", "1", "\r");
  assert.equal(skipped.replies.length, 0);
  assert.match(skipped.notices[0], /First/);
});

test("optional fields support explicit dismissal, Esc never submits", () => {
  const input = {
    questions: [
      { header: "Name", question: "Your name?", options: [], allowEmpty: true },
    ],
  };
  const optional = fixture({ ...request, input });
  optional.key("\x04");
  assert.deepEqual(optional.replies, [
    {
      behavior: "allow",
      updatedInput: { ...input, answers: { Name: "", "Your name?": "" } },
    },
  ]);
  const dismissed = fixture({
    ...request,
    input: { questions: [{ question: "Required?" }] },
  });
  dismissed.key("\x04");
  assert.equal(dismissed.replies[0].behavior, "deny");
  const cancelled = fixture({ ...request, input });
  cancelled.key("\x1b");
  assert.ok(cancelled.cancelled());
  assert.equal(cancelled.replies.length, 0);
});

test("typed alternatives survive review and secrets never render in clear text", () => {
  const input = {
    questions: [
      { question: "Location", options: [{ label: "Here" }], isOther: true },
      { question: "PIN", options: [], isSecret: true },
    ],
  };
  const ui = fixture({ ...request, input });
  ui.key("2", "Elsewhere", "\r", "\r", "967432");
  assert.match(ui.screen(), /PIN/);
  assert.doesNotMatch(ui.screen(), /967432/);
  ui.key("\r");
  assert.deepEqual(ui.replies, [
    {
      behavior: "allow",
      updatedInput: {
        ...input,
        answers: { Location: "Elsewhere", PIN: "967432" },
      },
    },
  ]);
});

test("custom action IDs survive repeated labels and ignore pasted shortcuts", () => {
  const action: Request = {
    ...request,
    kind: "plan",
    name: "Plan",
    actions: [
      { id: "accept", label: "Implement", behavior: "allow" },
      { id: "resume", label: "Implement", behavior: "allow" },
      { id: "dismiss", label: "Reject", behavior: "deny" },
    ],
  };
  const ui = fixture(action);
  ui.key("y", "n", "\x1b[200~1\r\x1b[201~");
  assert.equal(ui.replies.length, 0);
  ui.key("2");
  assert.deepEqual(ui.replies, [
    { behavior: "allow", selectedActionId: "resume" },
  ]);
  const denied = fixture(action);
  denied.key("3");
  assert.deepEqual(denied.replies, [
    { behavior: "deny", selectedActionId: "dismiss" },
  ]);
  const malformed = fixture(request);
  malformed.key("y", "1");
  assert.deepEqual(malformed.replies, [{ behavior: "deny" }]);
});

test("simple approval still accepts y/n or an explicit choice", () => {
  for (const key of ["y", "1", "n", "2"]) {
    const ui = fixture({ ...request, kind: "tool", name: "Read" });
    ui.key("\x1b[200~y\x1b[201~", key);
    assert.deepEqual(ui.replies, [
      { behavior: key === "1" || key === "y" ? "allow" : "deny" },
    ]);
  }
});

test("Ctrl+G opens a live question and ignores a stale answer", async () => {
  const replies: PaseoAgentPermissionResponse[] = [];
  let changeQuestion: () => void = () => {};
  class Questions extends DemoHost {
    override async connect(list: Parameters<DemoHost["connect"]>[0]) {
      await super.connect((agents) => {
        function publish(question: string) {
          list(
            agents.map((a) =>
              a.id === "1"
                ? {
                    ...a,
                    pendingPermissions: [
                      {
                        ...request,
                        input: {
                          questions: [
                            {
                              question,
                              header: "Language",
                              options: [
                                { label: "TypeScript" },
                                { label: "Go" },
                              ],
                            },
                          ],
                        },
                      },
                    ],
                  }
                : a,
            ),
          );
        }
        changeQuestion = () => publish("Changed question");
        publish("Select language");
      });
    }
    override async answer(
      _id: string,
      _requestId: string,
      reply: PaseoAgentPermissionResponse,
    ) {
      replies.push(reply);
    }
  }
  const term = new VirtualTerminal(102, 34, { matchVisibleWidth: true });
  const app = new App(term, new Questions(), () => {});
  const key = (input: string) => term.sendInput(input);
  const view = async () => {
    await wait(60);
    return (await term.flushAndGetViewport()).join("\n");
  };
  try {
    await app.start();
    key("\x07");
    assert.match(await view(), /Select language/);
    key("\x1b[200~2\r\x1b[201~");
    key("\x1b");
    await view();
    assert.equal(replies.length, 0);
    key("\x07");
    await view();
    key("2");
    changeQuestion();
    key("\r");
    await view();
    assert.equal(replies.length, 0);
    key("\x07");
    assert.match(await view(), /Changed question/);
    key("2");
    key("\r");
    await view();
    assert.equal(replies.length, 1);
    const reply = replies[0];
    assert.ok(reply.behavior === "allow");
    assert.deepEqual(reply.updatedInput?.answers, {
      Language: "Go",
      "Changed question": "Go",
    });
  } finally {
    await app.stop();
  }
});
