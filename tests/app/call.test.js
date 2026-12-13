// A call: the people of a room negotiate sealed through the relay; the browser's own parts are played by fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCall, MAX_PEOPLE } from "../../src/app/call.js";
import { createCipher } from "../../src/adapters/crypto.js";

const cipher = createCipher();
const key = cipher.newKey();

function room() {
  const sockets = new Map();
  let next = 0;
  return {
    join(name, token, onEvent) {
      const id = `peer000${next++}`;
      onEvent({ type: "welcome", you: id, peers: [...sockets.keys()] });
      for (const other of sockets.values()) other({ type: "join", id });
      sockets.set(id, onEvent);
      return {
        send: (to, bytes) => sockets.forEach((other, peer) => peer !== id && (!to || to === peer) && other({ type: "msg", from: id, bytes })),
        close: () => {
          sockets.delete(id);
          for (const other of sockets.values()) other({ type: "leave", id });
        },
      };
    },
  };
}

const track = (kind) => ({ kind, enabled: true, stopped: false, stop() { this.stopped = true; }, addEventListener() {} });
const stream = (...tracks) => ({ getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === "audio"), getVideoTracks: () => tracks.filter((t) => t.kind === "video") });

// Enough of RTCPeerConnection for the negotiation to run: a description lists the tracks the sender holds.
function fakePeers(made, replaceFails = false) {
  return () => {
    const pc = {
      signalingState: "stable", closed: false, senders: [], remote: null,
      addTrack(t, s) { const sender = { track: t, stream: s, async replaceTrack(next) { await new Promise((resolve) => setTimeout(resolve, 5)); if (replaceFails) throw new Error("link closed"); this.track = next; } }; this.senders.push(sender); queueMicrotask(() => this.signalingState === "stable" && this.onnegotiationneeded?.()); return sender; },
      addTransceiver() { queueMicrotask(() => this.signalingState === "stable" && this.onnegotiationneeded?.()); },
      removeTrack(sender) { this.senders = this.senders.filter((s) => s !== sender); },
      async setLocalDescription() { this.localDescription = { type: this.signalingState === "have-remote-offer" ? "answer" : "offer", sdp: JSON.stringify(this.senders.map((s) => s.track.kind)) }; this.signalingState = this.localDescription.type === "offer" ? "have-local-offer" : "stable"; },
      async setRemoteDescription(d) { this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable"; this.remote = d; const kinds = JSON.parse(d.sdp); if (kinds.length) this.ontrack?.({ streams: [stream(...kinds.map(track))] }); },
      async addIceCandidate() {},
      close() { this.closed = true; },
    };
    made.push(pc);
    return pc;
  };
}

async function until(check) {
  for (let i = 0; i < 150 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(check(), "it happened");
}

function person(relay, { mic = true, devices = [], speaker = false, failDevices = false, meterThrows = false, deferMic = false, failLaterMic = false, staleMic = false, replaceFails = false } = {}) {
  const made = [];
  const views = [];
  const asked = [];
  const micStreams = [];
  const pending = []; // a microphone asked for later, resolved by the test
  const microphone = stream(track("audio"));
  let first = true;
  const meter = {
    watched: [],
    watch(target, on) {
      if (meterThrows) throw new Error("no audio analysis here");
      const entry = { stream: target, on, stopped: false };
      meter.watched.push(entry);
      return () => (entry.stopped = true);
    },
  };
  const call = createCall({
    live: relay, cipher,
    media: {
      mic: async (id) => {
        asked.push(id);
        if (!mic) throw new Error("denied");
        if (staleMic && id) throw new Error("device gone");
        if (first) { first = false; micStreams.push(microphone); return microphone; }
        if (failLaterMic) throw new Error("device busy");
        const later = stream(track("audio"));
        micStreams.push(later);
        if (deferMic) return new Promise((resolve) => pending.push({ stream: later, resolve: () => resolve(later) }));
        return later;
      },
      screen: async () => stream(track("video")),
      enumerate: async () => { if (failDevices) throw new Error("devices refused"); return devices; },
      canChooseSpeaker: () => speaker,
    },
    meter,
    newPeer: fakePeers(made, replaceFails), iceServers: async () => [], onChange: (v) => views.push(v),
  });
  return { call, made, views, microphone, meter, asked, micStreams, pending, last: () => views.at(-1) };
}

test("two people hear each other once the newcomer's offer is answered", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.last().peers.some((p) => p.stream) && bob.last().peers.some((p) => p.stream));
});

test("someone without a microphone still listens", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay, { mic: false });
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  assert.equal(bob.last().listening, true);
  await until(() => bob.last().peers.some((p) => p.stream));
});

test("muting stops the voice without leaving, and sharing the screen reaches the others", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.last().peers.some((p) => p.stream));
  ann.call.mute(true);
  assert.equal(ann.microphone.getAudioTracks()[0].enabled, false);
  await ann.call.shareScreen();
  assert.equal(ann.last().sharing, true);
  await until(() => bob.last().peers.some((p) => p.stream?.getTracks().some((t) => t.kind === "video")));
  await ann.call.stopScreen();
  assert.equal(ann.last().sharing, false);
});

test("leaving closes every link and the microphone; the others see the person go", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => bob.last().peers.length === 1);
  ann.call.leave();
  assert.equal(ann.microphone.getAudioTracks()[0].stopped, true);
  assert.equal(ann.made.every((pc) => pc.closed), true);
  await until(() => bob.last().peers.length === 0);
});

test("a fifth person is refused, and a message sealed with another key does nothing", async () => {
  const relay = room();
  const people = Array.from({ length: MAX_PEOPLE + 1 }, () => person(relay));
  for (const p of people.slice(0, MAX_PEOPLE)) await p.call.join({ room: "r", token: "t", key });
  const late = people.at(-1);
  await late.call.join({ room: "r", token: "t", key });
  await until(() => late.views.some((v) => v.error));
  assert.equal(late.call.active, false);
  const intruder = relay.join("r", "t", () => {});
  intruder.send(null, await cipher.seal(cipher.newKey(), "call/r", new TextEncoder().encode(JSON.stringify({ type: "sdp", description: { type: "offer", sdp: "[]" } }))));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(people[0].made.length, MAX_PEOPLE - 1);
});

test("the call meets in its own room, never in the drawing's", async () => {
  const channels = [];
  const live = { join: (name, token, onEvent, channel) => (channels.push(channel), { send() {}, close() {} }) };
  await person(live).call.join({ room: "r", token: "t", key });
  assert.deepEqual(channels, ["call"]);
});

test("after a reconnection, the death of the old link does not take the new one with it", async () => {
  let tell;
  const live = { join: (name, token, onEvent) => ((tell = onEvent), { send() {}, close() {} }) };
  const ann = person(live);
  await ann.call.join({ room: "r", token: "t", key });
  tell({ type: "welcome", you: "bbbbbbbb", peers: ["aaaaaaaa", "gone0000"] });
  await until(() => ann.made.length === 2);
  tell({ type: "welcome", you: "cccccccc", peers: ["aaaaaaaa"] }); // the socket came back
  await until(() => ann.made.length === 3);
  const [old, left, renewed] = ann.made;
  assert.deepEqual([old.closed, left.closed, renewed.closed], [true, true, false]);
  old.connectionState = "failed";
  old.onconnectionstatechange();
  assert.equal(renewed.closed, false);
});

test("the chosen microphone is used, and another one takes over without hanging up", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay);
  await ann.call.chooseMic("mic-1"); // chosen before joining: the next call starts with it
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.last().peers.some((p) => p.stream));
  assert.equal(ann.asked[0], "mic-1");
  const sender = ann.made[0].senders.find((s) => s.track.kind === "audio");
  const old = ann.microphone.getAudioTracks()[0];
  await ann.call.chooseMic("mic-2");
  assert.equal(ann.asked.at(-1), "mic-2");
  assert.notEqual(sender.track, old);
  assert.equal(old.stopped, true);
  assert.equal(ann.made.length, 1); // the same link: nobody was dropped
  assert.equal(ann.call.active, true);
  ann.call.mute(true);
  await ann.call.chooseMic("mic-3");
  assert.equal(sender.track.enabled, false); // still muted after the change
});

test("a microphone kept from a device that is gone falls back to the default instead of silence", async () => {
  const relay = room();
  const ann = person(relay, { staleMic: true });
  await ann.call.chooseMic("gone-device");
  await ann.call.join({ room: "r", token: "t", key });
  assert.deepEqual(ann.asked.slice(0, 2), ["gone-device", undefined]);
  assert.equal(ann.last().listening, false);
  assert.equal(ann.call.active, true);
});

test("a refused track replacement keeps the microphone that was working and stops the new one", async () => {
  const relay = room();
  const ann = person(relay, { replaceFails: true });
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.last().peers.some((p) => p.stream));
  const old = ann.microphone.getAudioTracks()[0];
  await assert.rejects(ann.call.chooseMic("mic-2"));
  assert.equal(ann.micStreams[1].getAudioTracks()[0].stopped, true);
  assert.equal(old.stopped, false);
  assert.equal(ann.call.active, true);
});

test("a microphone that cannot be opened keeps the previous one for the next call", async () => {
  const relay = room();
  const ann = person(relay, { failLaterMic: true });
  await ann.call.join({ room: "r", token: "t", key });
  await assert.rejects(ann.call.chooseMic("mic-busy"));
  assert.equal(ann.last().micId, null); // not kept: the next call starts on the one that worked
  assert.equal(ann.call.active, true);
});

test("a change of microphone that finishes after leaving leaves no microphone on", async () => {
  const relay = room();
  const ann = person(relay, { deferMic: true });
  await ann.call.join({ room: "r", token: "t", key });
  const changing = ann.call.chooseMic("mic-2");
  ann.call.leave(); // gone before the browser handed over the other microphone
  ann.pending[0].resolve();
  await changing;
  assert.equal(ann.pending[0].stream.getAudioTracks()[0].stopped, true);
});

test("the speaker of the device is kept in the view, and the default clears it", async () => {
  const relay = room();
  const ann = person(relay);
  ann.call.chooseSpeaker("spk-1");
  assert.equal(ann.last().speakerId, "spk-1");
  ann.call.chooseSpeaker("");
  assert.equal(ann.last().speakerId, null);
});

test("the call lists the microphones, and the speakers only where the browser can choose them", async () => {
  const relay = room();
  const all = [
    { kind: "audioinput", deviceId: "a", label: "Headset microphone" },
    { kind: "videoinput", deviceId: "cam", label: "Camera" },
    { kind: "audiooutput", deviceId: "s", label: "Headset" },
  ];
  const speakable = person(relay, { devices: all, speaker: true });
  assert.deepEqual(await speakable.call.devices(), { inputs: [{ id: "a", label: "Headset microphone" }], outputs: [{ id: "s", label: "Headset" }], canChooseSpeaker: true });
  const quiet = person(relay, { devices: all, speaker: false });
  assert.deepEqual((await quiet.call.devices()).outputs, []);
  const broken = person(relay, { devices: all, speaker: true, failDevices: true });
  assert.deepEqual(await broken.call.devices(), { inputs: [], outputs: [], canChooseSpeaker: true });
});

test("the view says who is speaking, and the meters stop with the link and the call", async () => {
  const relay = room();
  const ann = person(relay);
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.meter.watched.length === 1);
  const voice = ann.meter.watched[0];
  voice.on(true);
  assert.equal(ann.last().peers.find((p) => p.stream).speaking, true);
  voice.on(false);
  assert.equal(ann.last().peers.find((p) => p.stream).speaking, false);
  bob.call.leave();
  await until(() => voice.stopped);
  ann.call.leave();
  assert.equal(ann.meter.watched.every((w) => w.stopped), true);
});

test("a browser that cannot measure the voices still carries the call", async () => {
  const relay = room();
  const ann = person(relay, { meterThrows: true });
  const bob = person(relay);
  await ann.call.join({ room: "r", token: "t", key });
  await bob.call.join({ room: "r", token: "t", key });
  await until(() => ann.last().peers.some((p) => p.stream));
  assert.equal(ann.last().peers.find((p) => p.stream).speaking, false);
});
