import assert from "node:assert/strict";
import { test } from "node:test";
import { Session } from "../src/core/session.ts";
import type { Agent } from "../src/core/model.ts";

function agent(id: string): Agent {
  return {
    id,
    title: id,
    cwd: "/" + id,
    provider: "codex",
    model: "test",
    status: "idle",
    updatedAt: new Date().toISOString(),
    pendingPermissions: [],
  };
}
function fixture() {
  const sent: string[] = [];
  let connection = "connected";
  const session = new Session({
    state: () => connection,
    send: async (id) => {
      sent.push(id);
    },
  });
  const send = (id: string, first = false) =>
    session.send(id, "prompt", [], "queue", first);
  return {
    session,
    sent,
    send,
    changeHost: () => {
      connection = "identity-changed";
    },
  };
}
test("catalog refresh cannot move the selected draft or resurrect a closed session", async () => {
  const { session, sent, send } = fixture();
  session.update([agent("a"), agent("b")]);
  assert.equal(session.kind, "loading");
  session.select("a", "/other");
  assert.equal(session.update([agent("b")]), "removed");
  assert.equal(session.cwd, "/a");
  assert.equal(session.id, "a");
  await assert.rejects(send("a"));
  await assert.rejects(send("b"));
  assert.equal(session.update([agent("a")]), "restored");
  await send("a");
  session.close();
  session.update([agent("b")]);
  session.select("b", "/b");
  await assert.rejects(send("b"));
  assert.equal(session.kind, "closed");
  assert.deepEqual(sent, ["a"]);
});
test("only an initial prompt can target a newly created ID before discovery", async () => {
  const { session, sent, send, changeHost } = fixture();
  session.select("", "/project");
  session.select("new", "/project");
  await assert.rejects(send("old", true));
  await assert.rejects(send("new"));
  await send("new", true);
  assert.equal(session.update([agent("new")]), "arrived");
  changeHost();
  await assert.rejects(send("new"));
  assert.deepEqual(sent, ["new"]);
});
test("late creates cannot overwrite navigation and a creation failure releases the previous session", async () => {
  const { session, send } = fixture();
  session.update([agent("a"), agent("b")]);
  session.select("a", "/a");
  const pending = Promise.withResolvers<string>();
  const opened = session.open(
    () => pending.promise,
    () => true,
  );
  await assert.rejects(send("a"));
  assert.equal(
    await session.open(
      async () => "duplicate",
      () => true,
    ),
    undefined,
  );
  session.select("b", "/b");
  pending.resolve("late");
  assert.equal(await opened, undefined);
  assert.equal(session.id, "b");
  await assert.rejects(
    session.open(
      async () => {
        throw Error("offline");
      },
      () => true,
    ),
  );
  await send("b");
});
