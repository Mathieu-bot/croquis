// The call bar: visible only during a live session; its buttons drive the call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createCallBar } = await import("../../src/ui/call.js");
initLanguage({ getItem: () => null }, ["en"]);

function setup(live = true) {
  const { $ } = installFakeDom();
  const log = [];
  const call = { active: false, join: async (room) => log.push(["join", room.room]), leave: () => log.push("leave"), mute: (on) => log.push(["mute", on]), shareScreen: async () => log.push("share"), stopScreen: async () => log.push("stopShare") };
  const session = { active: live, room: { room: "r", token: "t", key: "k" } };
  const bar = createCallBar({ call, session });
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
