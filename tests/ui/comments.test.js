// A guest joins, comments, replies and resolves: the real panel on the real server code, without a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { createSpaceServer } from "../app/space-server.js";
import { createComments } from "../../src/app/comments.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { askName, guestName } from "../../src/ui/guest.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createCommentsPanel } = await import("../../src/ui/comments.js"); // its imports read the page at once
initLanguage({ getItem: () => null }, ["fr"]);

async function until(condition) {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(condition(), String(condition));
}

test("a guest is offered a name, may change it, and keeps the offered one when closing without typing", async () => {
  const { $ } = installFakeDom();
  const asked = askName({ title: "plan", canEdit: true });
  assert.equal($("joinDialog").open, true);
  const offered = $("joinName").value;
  assert.match(offered, /^\S+ \S+$/);
  $("joinName").value = "   ";
  $("joinDialog").close();
  assert.equal(await asked, offered);
  assert.equal(guestName(), offered);
});

test("a guest pins a comment, replies without losing what is typed, then resolves it", async () => {
  const { $, document } = installFakeDom();
  let refresh;
  const { setInterval: every } = globalThis;
  globalThis.setInterval = (run) => ((refresh = run), 0);
  const server = createSpaceServer();
  const cipher = createCipher();
  const space = { id: await server.client("alice").create({ kind: "share", mode: "read", comments: "anyone" }), key: cipher.newKey(), comments: "anyone" };
  const comments = createComments({ spaces: server.client(), cipher });
  localStorage.setItem("skizz-comment-name", "Loutre Agile");
  const editor = { toScreen: (at) => at, toScene: (x, y) => ({ x, y }), focusOn: () => {}, watchView: () => {} };
  createCommentsPanel({ comments, editor, signedIn: () => false }).show([space]);
  globalThis.setInterval = every;
  const popover = $("commentPopover");
  const send = (text) => {
    popover.querySelector("textarea").value = text;
    popover.querySelector("textarea").fire("keydown", { key: "Enter" });
  };

  $("commentAdd").click();
  $("pinCatcher").fire("click", { clientX: 40, clientY: 50 });
  send("Dans quel sens ?");
  await until(() => $("pins").children.length === 1 && popover.hidden);
  assert.match($("commentList").textContent, /Loutre Agile.*Dans quel sens \?/);

  $("commentList").querySelector(".card").click();
  send("Vers le haut.");
  await until(() => popover.querySelector(".messages").children.length === 2);

  popover.querySelector("textarea").value = "à moitié écrit";
  const [thread] = await comments.list(space);
  await comments.add(space, { text: "Merci", name: "Renard Calme", parentId: thread.id });
  refresh();
  await until(() => popover.querySelector(".messages").children.length === 3);
  assert.equal(popover.querySelector("textarea").value, "à moitié écrit");

  popover.querySelector("header").querySelectorAll("button")[0].click(); // resolve
  await until(() => popover.hidden && $("pins").children.length === 0);
  $("commentsResolved").click();
  assert.match($("commentList").textContent, /Dans quel sens \?/);

  $("commentList").querySelector(".card").click();
  document.fire("keydown", { key: "Escape" });
  assert.equal(popover.hidden, true);
});
