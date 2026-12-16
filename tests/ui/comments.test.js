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

const EDITOR = { openSidebar() {}, closeSidebar() {}, sidebarTab: () => null, redraw() {}, toScreen: (at) => at, toScene: (x, y) => ({ x, y }), focusOn() {}, watchView() {} };

// A panel over a drawing shared with comments, with one thread from a guest, open in its popover.
async function sharedDrawing(options) {
  const { $, document } = installFakeDom();
  let refresh;
  const { setInterval: every } = globalThis;
  globalThis.setInterval = (run) => ((refresh = run), 0);
  const server = createSpaceServer();
  const cipher = createCipher();
  const owner = server.client("alice");
  const space = { id: (await owner.create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey(), comments: "anyone" };
  const guest = createComments({ spaces: server.client(), cipher });
  const mine = createComments({ spaces: owner, cipher });
  try {
    await guest.add(space, { text: "Achetez", name: "Spam", at: { x: 1, y: 2 } });
    createCommentsPanel({ comments: mine, editor: EDITOR, ...options }).show([space]);
  } finally {
    globalThis.setInterval = every;
  }
  await until(() => $("commentList").querySelector(".card"));
  $("commentList").querySelector(".card").click();
  return { $, document, space, guest, mine, refresh };
}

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
  const space = { id: (await server.client("alice").create({ kind: "share", mode: "read", comments: "anyone" })).id, key: cipher.newKey(), comments: "anyone" };
  const comments = createComments({ spaces: server.client(), cipher });
  localStorage.setItem("skizz-comment-name", "Loutre Agile");
  const editor = EDITOR;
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

test("the owner deletes a reply, then the whole thread, each after a second click", async () => {
  const { $, space, guest, mine, refresh } = await sharedDrawing({ signedIn: () => true, owns: true });
  const popover = $("commentPopover");
  const messages = () => popover.querySelector(".messages").children.length;
  const [thread] = await mine.list(space);
  await guest.add(space, { text: "Encore", name: "Spam", parentId: thread.id });
  refresh();
  await until(() => messages() === 2);

  const [root, reply] = popover.querySelectorAll(".delete");
  root.click();
  assert.equal(root.textContent, "Supprimer avec sa réponse ?");
  assert.equal((await mine.list(space))[0].replies.length, 1); // one click deletes nothing
  reply.click();
  reply.click();
  await until(() => messages() === 1);
  popover.querySelector(".delete").click();
  popover.querySelector(".delete").click();
  await until(() => popover.hidden && $("pins").children.length === 0);
  assert.deepEqual(await mine.list(space), []);
  assert.match($("commentList").textContent, /Aucun commentaire/);
});

test("a visitor, even signed in, or the owner signed out, sees no way to delete", async () => {
  for (const options of [{ signedIn: () => true }, { signedIn: () => false, owns: true }]) {
    const { $ } = await sharedDrawing(options);
    assert.equal($("commentPopover").hidden, false);
    assert.equal($("commentPopover").querySelectorAll(".delete").length, 0);
  }
});

test("a thread deleted elsewhere says so in its open popover", async () => {
  const { $, document, space, mine, refresh } = await sharedDrawing({ signedIn: () => false });
  const popover = $("commentPopover");
  popover.querySelector("textarea").value = "à moitié écrit";
  await mine.remove(space, (await mine.list(space))[0].id);
  refresh();
  await until(() => /Cette discussion a été supprimée/.test(popover.textContent));
  assert.equal(popover.hidden, false);
  assert.equal(popover.querySelector("textarea"), null);
  document.fire("keydown", { key: "Escape" });
  assert.equal(popover.hidden, true);
});

test("an owner with no link comments in private notes, opened on the first comment only", async () => {
  const { $ } = installFakeDom();
  const server = createSpaceServer();
  const cipher = createCipher();
  const owner = server.client("alice");
  const comments = createComments({ spaces: owner, cipher });
  let opened = 0;
  let notes = null;
  const startNotes = async () => {
    opened++;
    return (notes ??= { id: (await owner.create({ kind: "notes", mode: "read", comments: "signed-in" })).id, key: cipher.newKey(), comments: "signed-in", kind: "notes" });
  };
  const panel = createCommentsPanel({ comments, editor: EDITOR, signedIn: () => true, owns: true });
  panel.show([], { startNotes });
  assert.equal(panel.available(), true);
  assert.equal(opened, 0); // looking costs nothing

  const popover = $("commentPopover");
  const send = (text) => {
    popover.querySelector("textarea").value = text;
    popover.querySelector("textarea").fire("keydown", { key: "Enter" });
  };
  $("commentAdd").click();
  $("pinCatcher").fire("click", { clientX: 5, clientY: 6 });
  assert.equal(popover.querySelector("select"), null); // only one place to write: no question asked
  send("à faire");
  await until(() => $("pins").children.length === 1);
  assert.equal(opened, 1);
  assert.equal((await comments.list(notes)).length, 1);
  assert.equal((await createComments({ spaces: server.client("bob", 2), cipher }).list(notes).catch(() => "refused")), "refused");

  panel.hide();
  assert.equal(panel.available(), false);
});

test("typing @ offers the names on the drawing, a pick writes it, and a mention of the reader is flagged", async () => {
  const { $ } = await sharedDrawing({ signedIn: () => true, me: () => "alice" });
  const popover = $("commentPopover");
  const field = popover.querySelector("textarea");
  field.value = "salut @sp";
  field.fire("input");
  const list = popover.querySelector(".mention-list");
  assert.equal(list.hidden, false);
  assert.equal(list.children[0].textContent, "Spam"); // the guest who wrote on the thread
  field.fire("keydown", { key: "Enter" }); // picks, does not send
  assert.equal(field.value, "salut @Spam ");
  assert.equal(list.hidden, true);
  assert.equal(popover.querySelectorAll(".mention").length, 0); // nothing sent: only the field changed

  field.value = "merci @spam et @ann";
  field.fire("input");
  assert.equal(list.hidden, true); // no one called ann here
});

test("a card shows that someone wrote to the reader", async () => {
  const { $, mine, space, refresh } = await sharedDrawing({ signedIn: () => true, me: () => "Renard Calme" });
  await mine.add(space, { text: "Qu'en dis-tu @renard_calme ?", at: { x: 3, y: 4 } });
  refresh();
  await until(() => $("commentList").querySelectorAll(".mentioned-note").length === 1);
  assert.equal($("commentCount").classList.contains("mentioned"), true);
});

test("a reader reacts with an emoji from the picker, and takes it back by pressing it again", async () => {
  const { $ } = await sharedDrawing({ signedIn: () => true, me: () => "alice" });
  const popover = $("commentPopover");
  popover.querySelector(".add").click();
  popover.querySelector(".picker").querySelectorAll(".chip")[0].click(); // 👍
  await until(() => popover.querySelector(".reactions").querySelectorAll(".chip").some((c) => c.textContent === "👍 1"));
  const chip = popover.querySelector(".reactions").querySelectorAll(".chip").find((c) => c.textContent === "👍 1");
  assert.equal(chip.getAttribute("aria-pressed"), "true");
  chip.click();
  await until(() => !popover.querySelector(".reactions").querySelectorAll(".chip").some((c) => /^👍 \d/.test(c.textContent)));
});

test("the side list shows a thread's reactions, since a card cannot hold buttons", async () => {
  const { $, mine, space, refresh } = await sharedDrawing({ signedIn: () => true, me: () => "alice" });
  await mine.add(space, { text: "Bonjour", at: { x: 1, y: 2 } });
  const [first] = await mine.list(space);
  await mine.react(space, first.id, first.id, "👍", true, "alice");
  refresh();
  await until(() => $("commentList").querySelectorAll(".reaction-summary").some((s) => /👍 1/.test(s.textContent)));
});

test("the reader's inbox holds what names them, marked unread until opened", async () => {
  const { $, mine, space, refresh } = await sharedDrawing({ signedIn: () => true, me: () => "Renard Calme" });
  await mine.add(space, { text: "Pas pour toi", at: { x: 1, y: 1 } });
  await mine.add(space, { text: "Ton avis @renard_calme ?", at: { x: 3, y: 4 } });
  refresh();
  await until(() => $("commentList").querySelectorAll(".card").length === 3); // one is there from the start
  assert.match($("commentsMine").textContent, /\(1\)/);
  $("commentsMine").click();
  const cards = $("commentList").querySelectorAll(".card");
  assert.equal(cards.length, 1);
  assert.match(cards[0].textContent, /Ton avis/);
  cards[0].click();
  assert.doesNotMatch($("commentsMine").textContent, /\(/);
});

test("a reply read as it arrives in the open thread is not left unread", async () => {
  const { $, mine, guest, space, refresh } = await sharedDrawing({ signedIn: () => true, me: () => "alice" });
  const [first] = await mine.list(space);
  await guest.add(space, { text: "Ton avis @alice ?", name: "Spam", parentId: first.id });
  refresh();
  await until(() => $("commentPopover").textContent.includes("Ton avis"));
  await until(() => !$("commentsMine").textContent.includes("("));
});

test("a reaction to the reader's message is unread until the thread is opened", async () => {
  const { $, mine, guest, space, refresh } = await sharedDrawing({ signedIn: () => true, me: () => "alice" });
  await mine.add(space, { text: "Bonjour", at: { x: 3, y: 4 } });
  const own = (await mine.list(space)).find((thread) => thread.text === "Bonjour");
  await guest.react(space, own.id, own.id, "👍", true, "Spam");
  refresh();
  await until(() => $("commentsMine").textContent.includes("(1)"));
  $("commentsMine").click();
  $("commentList").querySelector(".card").click();
  assert.doesNotMatch($("commentsMine").textContent, /\(/);
});
