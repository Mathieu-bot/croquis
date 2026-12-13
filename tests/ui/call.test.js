// The call bar: visible only during a live session; its buttons drive the call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";
import { initLanguage } from "../../src/ui/i18n.js";

installFakeDom();
const { createCallBar } = await import("../../src/ui/call.js");
initLanguage({ getItem: () => null }, ["en"]);

function setup(live = true, chime = () => {}, { store, inputs = [{ id: "mic1", label: "Built-in" }], outputs = [{ id: "spk1", label: "Headset" }], canChooseSpeaker = true, devices } = {}) {
  const { $ } = installFakeDom();
  const log = [];
  const call = {
    active: false, join: async (room) => log.push(["join", room.room]), leave: () => log.push("leave"), mute: (on) => log.push(["mute", on]),
    shareScreen: async () => log.push("share"), stopScreen: async () => log.push("stopShare"),
    chooseMic: async (id) => log.push(["mic", id]), chooseSpeaker: async (id) => log.push(["speaker", id]),
    devices: devices ?? (async () => ({ inputs, outputs, canChooseSpeaker })),
  };
  const session = { active: live, room: { room: "r", token: "t", key: "k" } };
  const bar = createCallBar({ call, session, chime, store });
  bar.sync();
  return { $, bar, call, log, session };
}

const activeView = (more = {}) => ({ active: true, muted: false, sharing: false, listening: false, peers: [], micId: null, speakerId: null, ...more });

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

test("holding V talks, and releasing it or leaving the window stops the microphone", () => {
  const { bar, log } = setup();
  bar.setView(activeView({ muted: true }));
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  assert.deepEqual(log.at(-1), ["mute", false]);
  document.fire("keyup", { key: "v", target: { tagName: "BODY" } });
  assert.deepEqual(log.at(-1), ["mute", true]);
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  window.fire("blur");
  assert.deepEqual(log.at(-1), ["mute", true]);
});

test("V writes instead of talking while typing, outside a call, and with a modifier held", () => {
  const { bar, log } = setup();
  bar.setView(activeView());
  const before = log.length;
  document.fire("keydown", { key: "v", target: { tagName: "TEXTAREA" } });
  document.fire("keydown", { key: "v", target: { tagName: "DIV", getAttribute: () => "true" } });
  document.fire("keydown", { key: "v", ctrlKey: true, target: { tagName: "BODY" } });
  document.fire("keydown", { key: "v", metaKey: true, target: { tagName: "BODY" } });
  document.fire("keydown", { key: "v", altKey: true, target: { tagName: "BODY" } });
  document.fire("keydown", { key: "v", repeat: true, target: { tagName: "BODY" } }); // a held key repeats
  bar.setView({ active: false, peers: [] });
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  assert.equal(log.length, before);
});

test("the microphones and speakers can be chosen, and the choice stays on this device", async () => {
  const kept = new Map([["skizz-call-devices", JSON.stringify({ mic: "mic1", speaker: "spk1" })]]);
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const { $, bar, log } = setup(true, () => {}, { store, inputs: [{ id: "mic1", label: "Built-in" }, { id: "mic2", label: "" }] });
  assert.deepEqual(log.slice(0, 2), [["mic", "mic1"], ["speaker", "spk1"]]); // kept from the last call on this device
  bar.setView(activeView({ micId: "mic1", speakerId: "spk1" }));
  await new Promise(setImmediate);
  assert.equal($("callMic").hidden, false);
  assert.equal($("callMic").value, "mic1");
  assert.equal($("callSpeaker").hidden, false);
  assert.equal($("callSpeaker").value, "spk1");
  assert.equal($("callMic").children[2].textContent, "Microphone 2"); // an unnamed device still has a name
  $("callMic").value = "mic2";
  $("callMic").fire("change");
  await new Promise(setImmediate);
  assert.deepEqual(log.at(-1), ["mic", "mic2"]);
  assert.equal(JSON.parse(kept.get("skizz-call-devices")).mic, "mic2"); // kept once the device answered
  $("callSpeaker").value = "";
  $("callSpeaker").fire("change");
  await new Promise(setImmediate);
  assert.deepEqual(log.at(-1), ["speaker", null]);
  assert.equal(JSON.parse(kept.get("skizz-call-devices")).speaker, null);
});

test("a microphone that cannot be opened is not kept, and the list goes back to the one in use", async () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const { $, bar, call } = setup(true, () => {}, { store });
  bar.setView(activeView());
  await new Promise(setImmediate);
  call.chooseMic = async () => {
    throw new Error("device busy");
  };
  $("callMic").value = "mic1";
  const quiet = console.error;
  console.error = () => {};
  try {
    $("callMic").fire("change");
    await new Promise(setImmediate);
    await new Promise(setImmediate);
  } finally {
    console.error = quiet;
  }
  assert.equal(kept.has("skizz-call-devices"), false);
  assert.equal($("callMic").value, ""); // back to the device the call still uses
});

test("the speaker list stays hidden where the browser cannot choose the output, and an empty list hides itself", async () => {
  const { $, bar } = setup(true, () => {}, { canChooseSpeaker: false, outputs: [] });
  bar.setView(activeView());
  await new Promise(setImmediate);
  assert.equal($("callSpeaker").hidden, true);
  assert.equal($("callMic").hidden, false);
  const none = setup(true, () => {}, { inputs: [] });
  none.bar.setView(activeView());
  await new Promise(setImmediate);
  assert.equal(none.$("callMic").hidden, true);
});

test("push to talk starts only on V, only while held, and ends with the call", () => {
  const { bar, log } = setup();
  bar.setView(activeView({ muted: true }));
  const start = log.length;
  window.fire("blur"); // V was never held
  document.fire("keyup", { key: "v", target: { tagName: "BODY" } });
  document.fire("keydown", { key: "x", target: { tagName: "BODY" } });
  assert.equal(log.length, start);
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  document.fire("keyup", { key: "v", target: { tagName: "BODY" } });
  const released = log.length;
  window.fire("blur");
  assert.equal(log.length, released); // already released: nothing to close
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  window.fire("blur");
  const blurred = log.length;
  window.fire("blur");
  assert.equal(log.length, blurred); // leaving again says nothing more
  document.fire("keydown", { key: "v", target: { tagName: "BODY" } });
  bar.setView({ active: false, peers: [] }); // the call ends while V is held
  const ended = log.length;
  window.fire("blur");
  document.fire("keyup", { key: "v", target: { tagName: "BODY" } });
  assert.equal(log.length, ended);
  assert.deepEqual(log.slice(-5), [["mute", false], ["mute", true], ["mute", false], ["mute", true], ["mute", false]]);
});

test("the device names are read again when the microphone's permission settles, and not once the call is over", async () => {
  let reads = 0;
  const devices = async () => ({ inputs: reads++ ? [{ id: "mic2", label: "Named" }] : [{ id: "mic1", label: "" }], outputs: [], canChooseSpeaker: false });
  const { $, bar } = setup(true, () => {}, { devices });
  bar.setView(activeView({ listening: true }));
  await new Promise(setImmediate);
  assert.equal($("callMic").children[1].textContent, "Microphone 1");
  bar.setView(activeView({ listening: false })); // the microphone was allowed: its name is known now
  await new Promise(setImmediate);
  assert.equal($("callMic").children.length, 2);
  assert.equal($("callMic").children[1].textContent, "Named");
  const asked = reads;
  bar.setView({ active: false, peers: [] });
  await new Promise(setImmediate);
  assert.equal(reads, asked); // a call that ends asks nothing
});

test("a browser that cannot choose the speaker still plays the voices", () => {
  const { bar } = setup();
  const peer = { id: "p1", speaking: false, stream: { getVideoTracks: () => [] } };
  assert.doesNotThrow(() => bar.setView(activeView({ peers: [peer] })));
});

test("the chosen speaker is applied to the players, and the default clears it", async () => {
  const { bar } = setup();
  const sunk = [];
  const create = document.createElement;
  document.createElement = (tag) => {
    const node = create(tag);
    if (tag === "video") node.setSinkId = async (id) => sunk.push(id);
    return node;
  };
  const peer = { id: "p1", speaking: false, stream: { getVideoTracks: () => [{}] } };
  bar.setView(activeView({ speakerId: "spk1", peers: [peer] }));
  await new Promise(setImmediate);
  assert.deepEqual(sunk, ["spk1"]);
  bar.setView(activeView({ speakerId: null, peers: [peer] }));
  await new Promise(setImmediate);
  assert.deepEqual(sunk, ["spk1", ""]);
});

test("the bar says when someone is speaking", () => {
  const { $, bar } = setup();
  bar.setView(activeView({ peers: [{ id: "p1", stream: null, speaking: true }] }));
  assert.equal($("callVoices").textContent, "Someone is speaking");
  bar.setView(activeView({ peers: [{ id: "p1", stream: null, speaking: true }, { id: "p2", stream: null, speaking: true }] }));
  assert.equal($("callVoices").textContent, "2 people are speaking");
  bar.setView(activeView({ peers: [{ id: "p1", stream: null, speaking: false }] }));
  assert.equal($("callVoices").textContent, "");
});
