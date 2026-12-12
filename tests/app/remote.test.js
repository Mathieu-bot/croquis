// The phone remote: commands go sealed through the room; only a short list of them does anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRemote } from "../../src/app/remote.js";
import { createCipher } from "../../src/adapters/crypto.js";

const cipher = createCipher();

// A room in memory: what one sends reaches the others, as the relay does.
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

// Sealing takes a moment: wait until what is expected has happened, or a little while for what is not.
const wait = () => new Promise((resolve) => setTimeout(resolve, 400));
async function until(check) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(check(), "it happened");
}

function setup(key) {
  const live = room();
  const remote = createRemote({ live, cipher });
  const log = [];
  let slide = { active: false, number: 0, count: 3, name: "Intro", notes: "Say hello" };
  const control = Object.fromEntries(["next", "previous", "first", "last", "start", "stop"].map((name) => [name, () => log.push(name)]));
  const host = remote.host({ room: "r", token: "t", key, control, state: () => slide });
  const states = [];
  const phone = remote.phone({ room: "r", token: "t", key, onState: (state) => states.push(state), onClosed: () => {} });
  return { host, phone, log, states, setSlide: (next) => (slide = next), live, remote };
}

test("a phone moves the slides, and learns where the presentation is", async () => {
  const key = cipher.newKey();
  const s = setup(key);
  await until(() => s.states.length);
  assert.deepEqual(s.states.at(-1), { active: false, number: 0, count: 3, name: "Intro", notes: "Say hello" }); // told on arrival
  for (const to of ["next", "previous", "first", "last", "start", "stop"]) s.phone.go(to);
  await until(() => s.log.length === 6);
  assert.deepEqual(s.log, ["next", "previous", "first", "last", "start", "stop"]);
  s.setSlide({ active: true, number: 2, count: 3, name: "Second", notes: "" });
  s.host.changed();
  await until(() => s.states.at(-1).number === 2);
});

test("anything but the listed commands does nothing", async () => {
  const key = cipher.newKey();
  const s = setup(key);
  await wait();
  s.phone.go("delete everything");
  s.phone.go({ toString: () => "next" });
  await wait();
  assert.deepEqual(s.log, []);
});

test("a message sealed with another key or another room is ignored", async () => {
  const key = cipher.newKey();
  const s = setup(key);
  await wait();
  const other = createRemote({ live: s.live, cipher }).phone({ room: "r", token: "t", key: cipher.newKey(), onState: () => {}, onClosed: () => {} });
  other.go("next");
  const elsewhere = createRemote({ live: s.live, cipher }).phone({ room: "other", token: "t", key, onState: () => {}, onClosed: () => {} });
  elsewhere.go("next");
  await wait();
  assert.deepEqual(s.log, []);
});

test("a state with odd values is cut down or dropped", async () => {
  const key = cipher.newKey();
  const s = setup(key);
  s.setSlide({ active: true, number: 1, count: 2, name: "x".repeat(500), notes: "y".repeat(50_000) });
  s.host.changed();
  await until(() => s.states.at(-1)?.name.length === 100);
  const state = s.states.at(-1);
  assert.ok(state.name.length <= 100 && state.notes.length <= 5000);
  s.setSlide({ active: true, number: "1", count: NaN, name: 5, notes: null });
  s.host.changed();
  await wait();
  assert.equal(s.states.at(-1), state); // not taken: the screen keeps the last good one
});

test("the phone is told when the presenter leaves, and a changed state is sent once", async () => {
  const live = room();
  const remote = createRemote({ live, cipher });
  const key = cipher.newKey();
  let count = 1;
  const host = remote.host({ room: "r", token: "t", key, control: {}, state: () => ({ active: false, number: 0, count, name: "A", notes: "" }) });
  const states = [];
  let gone = 0;
  const phone = remote.phone({ room: "r", token: "t", key, onState: (s) => states.push(s.count), onClosed: () => {}, onGone: () => gone++ });
  await until(() => states.length === 1);
  host.changed(); // nothing differs
  count = 2;
  host.changed();
  await until(() => states.length === 2);
  assert.deepEqual(states, [1, 2]);
  const other = remote.phone({ room: "r", token: "t", key, onState: () => {}, onClosed: () => {} });
  other.close(); // another phone leaving is not the presenter leaving
  await wait();
  assert.equal(gone, 0);
  host.close();
  await until(() => gone === 1);
  phone.close();
});
