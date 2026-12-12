// The call bar: visible only during a live session; its buttons drive the call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createCallBar } = await import("../../src/ui/call.js");
initLanguage({ getItem: () => null }, ["en"]);

function setup(live = true, chime = () => {}) {
  const { $ } = installFakeDom();
  const log = [];
  const call = { active: false, join: async (room) => log.push(["join", room.room]), leave: () => log.push("leave"), mute: (on) => log.push(["mute", on]), shareScreen: async () => log.push("share"), stopScreen: async () => log.push("stopShare") };
  const session = { active: live, room: { room: "r", token: "t", key: "k" } };
  const bar = createCallBar({ call, session, chime });
  bar.sync();
  return { $, bar, call, log, session };
}

test("the bar shows only while the drawing is shared live", () => {
  const live = setup(true);
  assert.equal(live.$("callBar").hidden, false);
  const alone = setup(false);
  assert.equal(alone.$("callBar").hidden, true);
});

test("joining reveals the call's buttons, muting and sharing say what they did", async () => {
  const { $, bar, log } = setup();
  assert.equal($("callMute").hidden, true);
  $("callJoin").click();
  await new Promise(setImmediate);
  assert.deepEqual(log[0], ["join", "r"]);
  bar.setView({ active: true, muted: false, sharing: false, listening: false, peers: [] });
  assert.equal($("callJoin").hidden, true);
  assert.equal($("callMute").hidden, false);
  $("callMute").click();
  assert.deepEqual(log.at(-1), ["mute", true]);
  bar.setView({ active: true, muted: true, sharing: false, listening: false, peers: [] });
  assert.equal($("callMute").getAttribute("aria-pressed"), "true");
  $("callShare").click();
  await new Promise(setImmediate);
  assert.equal(log.at(-1), "share");
});

test("a session that ends takes the call with it, and a listener cannot mute", () => {
  const { $, bar, call, session } = setup();
  call.active = true;
  session.active = false;
  bar.sync();
  assert.equal($("callBar").hidden, true);
  bar.setView({ active: true, muted: false, sharing: false, listening: true, peers: [] });
  assert.equal($("callMute").disabled, true);
});

test("each event of the call has its own tone, and the bar counts the people in it", () => {
  const tones = [];
  const { $, bar } = setup(true, (kind) => tones.push(kind));
  const view = (peers, muted = false) => ({ active: true, muted, sharing: false, listening: false, peers: Array.from({ length: peers }, (_, i) => ({ id: `p${i}`, stream: null })) });
  bar.setView(view(0)); // we join
  bar.setView(view(1)); // someone joins
  assert.equal($("callCount").textContent, "2 in the call");
  bar.setView(view(1, true)); // we mute
  bar.setView(view(0, true)); // they leave
  bar.setView({ active: false, peers: [] }); // we leave
  assert.deepEqual(tones, ["join", "join", "mute", "leave", "leave"]);
});
