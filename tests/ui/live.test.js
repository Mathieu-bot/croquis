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
  const panel = createLivePanel({ session, openRoom: async () => (rooms++, { room: ROOM, token: TOKEN }), newKey: () => KEY, newSigner: async () => (++signers % 2 ? { publicKey: PUB, privateKey: PRIV } : { publicKey: PRESENT, privateKey: "host-only" }), openPath: () => open, available: true, onChange() {} });
  const settle = () => new Promise(setImmediate);

  panel.show("b.excalidraw");
  assert.equal($("liveSection").hidden, true); // not the drawing in the editor
  panel.show("a.excalidraw");
  $("liveStart").click();
  await settle();
  assert.equal($("liveLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY},${PUB},${PRIV}&present=${PRESENT}`); // may edit
  assert.equal($("liveViewLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY},${PUB}&present=${PRESENT}`); // may only look: no private key
  assert.equal(started.presentPriv, "host-only");
  assert.equal(started.presentPub, PRESENT);
  assert.equal($("liveLink").value.includes("host-only"), false);
  panel.leave();
  assert.equal(session.active, false);
  $("liveStart").click();
  await settle();
  assert.equal(rooms, 2);
  $("liveStop").click();
  assert.equal(session.active, false);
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
  delete globalThis.location;
});
