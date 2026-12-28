import { remote } from "./remote.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import type { Component } from "@moonshot-ai/pi-tui";
import { WorktreeFormComponent } from "#/tui/components/dialogs/worktree-form";
import { ChoicePickerComponent } from "../src/kimi.ts";
import type { FeatureContext } from "../src/feature.ts";
import type { Host } from "../src/model.ts";
import { createWorktree, validateWorktree, worktree } from "../src/worktree.ts";

test("worktree refs support named branches, tags, hashes and generated names", () => {
  validateWorktree("feature/tui", "refs/tags/v0.4.1");
  validateWorktree("", "dd98871");
  validateWorktree("中文", "origin/main");
  assert.throws(() => validateWorktree("HEAD"));
  for (const invalid of [
    "--detach",
    "../escape",
    "x..y",
    ".",
    "a//b",
    "a.lock",
    "ref\n",
    "HEAD~1",
    "root\\file",
  ]) {
    assert.throws(() => validateWorktree(invalid));
    assert.throws(() => validateWorktree(undefined, invalid));
  }
});

function fakeHost() {
  const calls: unknown[] = [];
  const host = remote({
    daemon: {
      async listCheckoutWorktrees(cwd: string) {
        calls.push(cwd);
        return [
          {
            path: "/host/main",
            head: "abcd1234",
            branchName: "main",
            containsCwd: false,
          },
          {
            path: "/host/feature",
            head: "bcde1234",
            branchName: "other",
            containsCwd: true,
          },
        ];
      },
      async validateBranch({ branchName }: { branchName: string }) {
        return { exists: branchName === "main", isRemote: false, error: null };
      },
    },
    sdk: {
      workspaces: {
        async create(options: unknown) {
          calls.push(options);
          return { directory: "/host/worktrees/next" };
        },
      },
    },
  });
  return { calls, host };
}

test("worktree uses the current checkout's host HEAD, explicit base takes precedence", async () => {
  const { host, calls } = fakeHost();
  const cwd = "/host/feature/src";
  assert.equal(
    await createWorktree(host, cwd, "review/one"),
    "/host/worktrees/next",
  );
  assert.deepEqual(calls, [
    cwd,
    {
      source: {
        kind: "worktree",
        action: "branch-off",
        cwd,
        branchName: "review/one",
        worktreeSlug: "review/one",
        refName: "bcde1234",
      },
    },
  ]);
  calls.length = 0;
  await createWorktree(host, cwd, "next", "refs/heads/main");
  assert.deepEqual(calls, [
    {
      source: {
        kind: "worktree",
        action: "branch-off",
        cwd,
        branchName: "next",
        worktreeSlug: "next",
        refName: "refs/heads/main",
      },
    },
  ]);
  calls.length = 0;
  await assert.rejects(createWorktree(host, cwd, "main", "origin/main"));
  await assert.rejects(createWorktree({}, cwd, "review"));
  assert.deepEqual(calls, []);
  await createWorktree(host, cwd, "", "v1.2.3");
  assert.deepEqual(calls, [
    {
      source: {
        kind: "worktree",
        cwd,
        action: "branch-off",
        refName: "v1.2.3",
      },
    },
  ]);
});

test("Kimi worktree picker, create form and open all use one in-memory demo catalog", async () => {
  const opened: string[] = [];
  const panels: (Component | undefined)[] = [];
  const host = { state: () => "demo" };
  const ctx = {
    host,
    cwd: "/repo name",
    terminal: { rows: 28 },
    current: () => true,
    show: (panel?: Component) => panels.push(panel),
    openDirectory: (path: string) => opened.push(path),
    notify: () => {},
    error: assert.fail,
  } as unknown as FeatureContext;
  await worktree(ctx, "list");
  const picker = panels.at(-1);
  assert.ok(picker instanceof ChoicePickerComponent);
  picker.handleInput("\x1b[B");
  picker.handleInput("\r");
  const form = panels.at(-1);
  assert.ok(form instanceof WorktreeFormComponent);
  for (const c of "review") form.handleInput(c);
  form.handleInput("\t");
  for (const c of "main") form.handleInput(c);
  form.handleInput("\r");
  form.handleInput("\r");
  await setImmediate();
  assert.deepEqual(opened, ["/repo name-review"]);
  await worktree(ctx, "open review");
  await worktree(ctx, "open /repo name");
  assert.deepEqual(opened, [
    "/repo name-review",
    "/repo name-review",
    "/repo name",
  ]);
  await assert.rejects(worktree(ctx, "open /not-in-list"));
  await assert.rejects(worktree(ctx, "new review"));
  await assert.rejects(worktree(ctx, "delete review"));
  await worktree(ctx, "new more main");
  assert.equal(opened.at(-1), "/repo name-more");
  assert.match(
    await createWorktree(host, ctx.cwd),
    /^\/repo name-ptui-[a-f0-9]{8}$/,
  );
});
