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
function fakePeers(made) {
  return () => {
    const pc = {
      signalingState: "stable", closed: false, senders: [], remote: null,
      addTrack(t, s) { const sender = { track: t, stream: s }; this.senders.push(sender); queueMicrotask(() => this.signalingState === "stable" && this.onnegotiationneeded?.()); return sender; },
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

function person(relay, { mic = true } = {}) {
  const made = [];
  const views = [];
  const microphone = stream(track("audio"));
  const call = createCall({
    live: relay, cipher,
    media: { mic: async () => { if (!mic) throw new Error("denied"); return microphone; }, screen: async () => stream(track("video")) },
    newPeer: fakePeers(made), iceServers: async () => [], onChange: (v) => views.push(v),
  });
  return { call, made, views, microphone, last: () => views.at(-1) };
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
