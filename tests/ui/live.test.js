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

test("a live link is read from the address, a broken one is not", () => {
  const read = (hash) => ((globalThis.location = { hash }), liveLink());
  assert.deepEqual(read(`#live=${ROOM},${TOKEN},${KEY}`), { room: ROOM, token: TOKEN, key: KEY });
  for (const hash of ["", "#live=a,b,c", `#live=${ROOM},${TOKEN}`, `#view=${ROOM}.${KEY}`]) assert.equal(read(hash), null);
  delete globalThis.location;
});

test("the owner starts and stops a session on the open drawing, and finds its room again", async () => {
  const { $ } = installFakeDom();
  globalThis.location = { origin: "https://skizz.pages.dev" };
  let rooms = 0;
  const session = { active: false, start: () => (session.active = true), stop: () => (session.active = false), rename() {} };
  let open = "a.excalidraw";
  const panel = createLivePanel({ session, openRoom: async () => (rooms++, { room: ROOM, token: TOKEN }), newKey: () => KEY, openPath: () => open, available: true, onChange() {} });
  const settle = () => new Promise(setImmediate);

  panel.show("b.excalidraw");
  assert.equal($("liveSection").hidden, true); // not the drawing in the editor
  panel.show("a.excalidraw");
  $("liveStart").click();
  await settle();
  assert.equal($("liveLink").value, `https://skizz.pages.dev/#live=${ROOM},${TOKEN},${KEY}`);
  panel.leave();
  assert.equal(session.active, false);
  $("liveStart").click();
  await settle();
  assert.equal(rooms, 1); // the same room again
  $("liveStop").click();
  $("liveStart").click();
  await settle();
  assert.equal(rooms, 2);
  delete globalThis.location;
});
