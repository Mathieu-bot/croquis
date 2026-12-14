// The live panel and the live link, without a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { liveLink } from "../../src/ui/address.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createLivePanel } = await import("../../src/ui/live.js");
initLanguage({ getItem: () => null }, ["en"]);

const ROOM = "r".repeat(22);
const TOKEN = `9999999999999.${"s".repeat(43)}`;
const KEY = "k".repeat(43);
const PUB = "p".repeat(87);
const PRIV = "q".repeat(184);
const PRESENT = "h".repeat(87);

test("a live link is read from the address, a broken one is not", () => {
  const read = (hash) => ((globalThis.location = { hash }), liveLink());
  assert.deepEqual(read(`#live=${ROOM},${TOKEN},${KEY}`), { room: ROOM, token: TOKEN, key: KEY });
  for (const hash of ["", "#live=a,b,c", `#live=${ROOM},${TOKEN}`, `#view=${ROOM}.${KEY}`]) assert.equal(read(hash), null);
  delete globalThis.location;
});

test("the owner starts a session on the open drawing only, in a new room every time", async () => {
  const { $ } = installFakeDom();
  globalThis.location = { origin: "https://skizz.pages.dev" };
  let rooms = 0;
  let started;
  const session = { active: false, start: (options) => { started = options; session.active = true; }, stop: () => (session.active = false), rename() {} };
  let open = "a.excalidraw";
  let signers = 0;
  const SHARE = "s".repeat(22);
  const NOTES = "n".repeat(22);
  const OFF = "o".repeat(22);
  const EDIT = "e".repeat(22);
  const panel = createLivePanel({ session, openRoom: async () => (rooms++, { room: ROOM, token: TOKEN }), newKey: () => KEY, newSigner: async () => (++signers % 2 ? { publicKey: PUB, privateKey: PRIV } : { publicKey: PRESENT, privateKey: "host-only" }), openPath: () => open, commentSpaces: () => [{ id: EDIT, key: KEY, comments: "anyone", mode: "edit", kind: "share" }, { id: SHARE, key: KEY, comments: "anyone", mode: "read", kind: "share" }, { id: NOTES, key: KEY, comments: "anyone", mode: "read", kind: "notes" }, { id: OFF, key: KEY, comments: "off", mode: "read", kind: "share" }], available: true, onChange() {} });
  const settle = () => new Promise(setImmediate);

  panel.show("b.excalidraw");
  assert.equal($("liveSection").hidden, true); // not the drawing in the editor
  panel.show("a.excalidraw");
  $("liveMode").value = "edit";
  $("liveComments").value = "anyone";
  $("liveStart").click();
  await settle();
  assert.equal($("liveLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY},${PUB},${PRIV}&present=${PRESENT}&comments=${SHARE}.${KEY}.anyone`); // may edit
  assert.equal($("liveViewLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY},${PUB}&present=${PRESENT}&comments=${SHARE}.${KEY}.anyone`); // may only look: no private key
  assert.equal($("liveEditField").hidden, false);
  assert.equal($("liveMode").disabled, true); // the room's rights are fixed while it runs
  assert.equal(started.mode, "edit");
  assert.deepEqual(started.comments, [{ id: SHARE, key: KEY, comments: "anyone" }]);
  assert.equal($("liveLink").value.includes(NOTES), false); // private notes never travel
  assert.equal($("liveLink").value.includes(EDIT), false); // no key to an editable share link, even with the same comments
  assert.equal($("liveLink").value.includes(OFF), false); // a link that takes no comments is not offered
  assert.equal(started.presentPriv, "host-only");
  assert.equal(started.presentPub, PRESENT);
  assert.equal($("liveLink").value.includes("host-only"), false);
  panel.leave();
  assert.equal(session.active, false);
  assert.equal($("liveMode").disabled, false);
  // Looking only, with no comments: the writing key never reaches the page, let alone the link.
  $("liveMode").value = "read";
  $("liveComments").value = "off";
  $("liveStart").click();
  await settle();
  assert.equal(rooms, 2);
  assert.equal(started.mode, "read");
  assert.deepEqual(started.comments, []);
  assert.equal($("liveEditField").hidden, true);
  assert.equal($("liveLink").value, "");
  assert.equal($("liveViewLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY},${PUB}&present=${PRESENT}`); // may only look: no private key
  $("liveStop").click();
  assert.equal(session.active, false);
  delete globalThis.location;
});

test("the room's comments are made with the host's choice when no link fits", async () => {
  const { $ } = installFakeDom();
  globalThis.location = { origin: "https://skizz.pages.dev" };
  let started;
  const session = { active: false, start: (options) => { started = options; session.active = true; }, stop: () => (session.active = false), rename() {} };
  const NEW = "x".repeat(22);
  let made = null;
  const panel = createLivePanel({
    session,
    openRoom: async () => ({ room: ROOM, token: TOKEN }),
    newKey: () => KEY,
    newSigner: async () => ({ publicKey: PUB, privateKey: PRIV }),
    openPath: () => "a.excalidraw",
    commentSpaces: () => [],
    newCommentSpace: async (path, rights) => {
      made = { path, rights };
      return { id: NEW, key: KEY, comments: rights.comments };
    },
    available: true,
    onChange() {},
  });
  $("liveMode").value = "edit";
  $("liveComments").value = "signed-in";
  panel.show("a.excalidraw");
  $("liveStart").click();
  await new Promise(setImmediate);
  assert.deepEqual(made, { path: "a.excalidraw", rights: { mode: "read", comments: "signed-in" } });
  assert.equal($("liveLink").value.includes(`comments=${NEW}.${KEY}.signed-in`), true);
  panel.leave();
  // No comments wanted: nothing is made, and nothing is sent.
  $("liveComments").value = "off";
  $("liveStart").click();
  await new Promise(setImmediate);
  assert.equal(made.path, "a.excalidraw"); // still the one made above
  assert.deepEqual(started.comments, []);
  delete globalThis.location;
});

test("a live link names its room, and the signing keys when there are any", async () => {
  const { liveLink } = await import("../../src/ui/address.js");
  const at = (hash) => { globalThis.location = { hash }; return liveLink(); };
  const base = `${ROOM},${TOKEN},${KEY}`;
  assert.deepEqual(at(`#live=${base}`), { room: ROOM, token: TOKEN, key: KEY });
  assert.deepEqual(at(`#live=${base},${PUB}`), { room: ROOM, token: TOKEN, key: KEY, pub: PUB });
  assert.deepEqual(at(`#live=${base},${PUB},${PRIV}`), { room: ROOM, token: TOKEN, key: KEY, pub: PUB, priv: PRIV });
  assert.equal(at(`#live=${base},short`), null);
  assert.equal(at(`#live=${base},${PUB},x`), null);
  assert.deepEqual(at(`#live=${base},${PUB}&present=${PRESENT}`), { room: ROOM, token: TOKEN, key: KEY, pub: PUB, presentPub: PRESENT });
  assert.equal(at(`#live=${base},${PUB}&present=bad`), null);
  assert.equal(at(`#live=${base}&present=${PRESENT}`), null);
  assert.deepEqual(at(`#live=${base}&comments=${"s".repeat(22)}.${KEY}.anyone`), { room: ROOM, token: TOKEN, key: KEY, comments: [{ id: "s".repeat(22), key: KEY, comments: "anyone" }] });
  assert.equal(at(`#live=${base}&comments=bad`).comments, undefined);
  delete globalThis.location;
});
