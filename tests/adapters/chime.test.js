import { test } from "node:test";
import assert from "node:assert/strict";
import { createChime } from "../../src/adapters/chime.js";

function fakeAudio() {
  const log = [];
  class Audio {
    constructor() { this.currentTime = 1; this.state = "running"; this.destination = {}; }
    createOscillator() { const o = { frequency: {}, connect: (n) => n, start: (at) => log.push(["tone", o.frequency.value, at]), stop() {} }; return o; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n }; }
  }
  return { Audio, log };
}

test("joining rises and leaving falls", () => {
  const { Audio, log } = fakeAudio();
  const chime = createChime(Audio);
  chime("join");
  chime("leave");
  const [a, b, c, d] = log.map(([, hz]) => hz);
  assert.ok(b > a);
  assert.ok(d < c);
});

test("no audio output never breaks the call", () => {
  assert.doesNotThrow(() => createChime(class { constructor() { throw new Error("none"); } })("join"));
});
