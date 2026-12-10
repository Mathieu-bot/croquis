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
  const space = { id: await owner.create({ kind: "share", mode: "read", comments: "anyone" }), key: cipher.newKey() };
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
