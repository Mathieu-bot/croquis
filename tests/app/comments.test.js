// Comments: pinned, replied to, resolved, and unreadable to the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createComments } from "../../src/app/comments.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createSpaceServer } from "./space-server.js";

const cipher = createCipher();

test("a pinned comment, its reply and its resolution are read back with their authors; garbage is not shown", async () => {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const space = { id: (await owner.create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey() };
  const guest = createComments({ spaces: server.client(), cipher });
  const mine = createComments({ spaces: owner, cipher });

  await guest.add(space, { text: "move this arrow", name: "Sam", at: { x: 10, y: -4 } });
  let [thread] = await mine.list(space);
  await mine.add(space, { text: "done", parentId: thread.id });
  await mine.resolve(space, thread.id, true);
  await server.client().addComment(space.id, "junk", Uint8Array.of(1, 2, 3));

  const threads = await guest.list(space);
  assert.equal(threads.length, 1);
  [thread] = threads;
  assert.deepEqual([thread.author, thread.verified, thread.at, thread.resolved], ["Sam", false, { x: 10, y: -4 }, true]);
  assert.deepEqual(thread.replies.map((r) => [r.author, r.verified, r.text]), [["alice", true, "done"]]);
  assert.ok(!server.sent.some((body) => Buffer.from(body).toString("latin1").includes("arrow")));
});

test("the owner deletes a reply, then a thread with its replies; a guest cannot", async () => {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const space = { id: (await owner.create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey() };
  const guest = createComments({ spaces: server.client("bob", 2), cipher });
  const mine = createComments({ spaces: owner, cipher });
  await guest.add(space, { text: "buy now" });
  await guest.add(space, { text: "keep me" });
  const spam = (await mine.list(space)).find((th) => th.text === "buy now");
  await guest.add(space, { text: "cheap", parentId: spam.id });
  await guest.add(space, { text: "very cheap", parentId: spam.id });

  await assert.rejects(guest.remove(space, spam.id), { key: "error.shareRefused" });
  const [reply] = (await mine.list(space)).find((th) => th.id === spam.id).replies;
  await mine.remove(space, reply.id);
  assert.equal((await mine.list(space)).find((th) => th.id === spam.id).replies.length, 1);
  await mine.remove(space, spam.id);
  assert.deepEqual((await guest.list(space)).map((th) => th.text), ["keep me"]);
  await assert.rejects(guest.add(space, { text: "late", parentId: spam.id }), { key: "error.threadGone" });
});

test("open threads are counted across a drawing's links, without a request for a link closed to comments", async () => {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const mine = createComments({ spaces: owner, cipher });
  const link = async (comments) => ({ id: (await owner.create({ kind: "share", mode: "read", comments })).id, key: cipher.newKey(), comments });
  const [open, signed, closed] = [await link("anyone"), await link("signed-in"), await link("off")];
  await mine.add(open, { text: "a" });
  await mine.add(open, { text: "b" });
  await mine.add(signed, { text: "c" });
  const a = (await mine.list(open)).find((th) => th.text === "a");
  await mine.add(open, { text: "reply", parentId: a.id });
  await mine.resolve(open, a.id, true);

  const before = server.requests();
  assert.equal(await mine.openThreads([open, signed, closed]), 2);
  assert.equal(server.requests() - before, 2);
  assert.equal(await mine.openThreads([closed]), 0);
  assert.equal(server.requests() - before, 2);
});

test("reactions are replies the thread folds in: counted once per author, taken back, and never shown as replies", async () => {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const space = { id: (await owner.create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey() };
  const guest = createComments({ spaces: server.client(), cipher });
  const mine = createComments({ spaces: owner, cipher });

  await guest.add(space, { text: "idea", name: "Sam" });
  const [thread] = await mine.list(space);
  await mine.add(space, { text: "yes", parentId: thread.id });
  const [{ replies: [reply] }] = await mine.list(space);

  await mine.react(space, thread.id, thread.id, "👍", true);
  await guest.react(space, thread.id, thread.id, "👍", true, "Sam");
  await guest.react(space, thread.id, thread.id, "👍", true, "Sam"); // twice by the same author is one
  await mine.react(space, thread.id, reply.id, "🎉", true);
  await mine.react(space, thread.id, thread.id, "👀", true);
  await mine.react(space, thread.id, thread.id, "👀", false); // taken back
  await mine.react(space, thread.id, thread.id, "not an emoji from the set", true);

  const [after] = await guest.list(space);
  assert.equal(after.replies.length, 1); // only the written reply
  assert.deepEqual(after.reactions.map((r) => [r.emoji, r.authors.sort()]), [["👍", ["Sam", "alice"]]]);
  assert.deepEqual(after.replies[0].reactions.map((r) => [r.emoji, r.authors]), [["🎉", ["alice"]]]);
});

test("a reaction on something that is not there is dropped", async () => {
  const server = createSpaceServer();
  const owner = server.client("alice");
  const space = { id: (await owner.create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey() };
  const mine = createComments({ spaces: owner, cipher });
  await mine.add(space, { text: "idea" });
  const [thread] = await mine.list(space);
  await mine.react(space, thread.id, "no-such-comment", "👍", true);
  const [after] = await mine.list(space);
  assert.deepEqual(after.reactions, []);
});
