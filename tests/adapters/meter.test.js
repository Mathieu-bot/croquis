// The meter says when a voice is loud enough to be speaking, and closes its audio when nobody is watched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMeter } from "../../src/adapters/meter.js";

function fakeContext() {
  const made = { sources: [], analysers: [] };
  return {
    state: "running", closed: false, made,
    createMediaStreamSource: (stream) => {
      const source = { stream, connected: [], connect(node) { this.connected.push(node); }, disconnect() { this.disconnected = true; } };
      made.sources.push(source);
      return source;
    },
    createAnalyser: () => {
      const analyser = { fftSize: 0, level: 0, getFloatTimeDomainData(samples) { samples.fill(analyser.level); } };
      made.analysers.push(analyser);
      return analyser;
    },
    close() { this.closed = true; return Promise.resolve(); },
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a loud voice is heard, a quiet one is not, and letting go closes the audio", async () => {
  const context = fakeContext();
  const meter = createMeter({ Context: class { constructor() { return context; } }, threshold: 0.1, hold: 30, poll: 10 });
  const heard = [];
  const stop = meter.watch({ getAudioTracks: () => [{}] }, (on) => heard.push(on));
  const analyser = context.made.analysers[0];
  assert.equal(analyser.fftSize, 512);
  analyser.level = 0.5;
  await wait(35);
  assert.deepEqual(heard, [true]); // a change is said once, not at every measure
  analyser.level = 0;
  await wait(60); // the hold keeps it on a moment, then it stops
  assert.deepEqual(heard, [true, false]);
  stop();
  assert.equal(context.made.sources[0].disconnected, true);
  assert.equal(context.closed, true);
});

test("a shared screen without a voice opens no audio", () => {
  let made = 0;
  const meter = createMeter({ Context: class { constructor() { made++; return fakeContext(); } } });
  const stop = meter.watch({ getAudioTracks: () => [] }, () => {});
  assert.equal(made, 0);
  stop();
});

test("a stream that cannot be read closes its audio when nothing else listens", () => {
  const context = fakeContext();
  context.createMediaStreamSource = () => {
    throw new Error("unreadable");
  };
  const meter = createMeter({ Context: class { constructor() { return context; } } });
  assert.throws(() => meter.watch({ getAudioTracks: () => [{}] }, () => {}), /unreadable/);
  assert.equal(context.closed, true);
});

test("a browser that holds its audio back is asked to start it", async () => {
  const context = fakeContext();
  context.state = "suspended";
  context.resumed = false;
  context.resume = async () => (context.resumed = true);
  const meter = createMeter({ Context: class { constructor() { return context; } }, poll: 10 });
  const stop = meter.watch({ getAudioTracks: () => [{}] }, () => {});
  assert.equal(context.resumed, true);
  stop();
});

test("a browser without audio analysis says so instead of pretending", () => {
  if (globalThis.AudioContext) return; // the platform provides one: the fallback cannot be shown here
  assert.throws(() => createMeter().watch({}, () => {}), /no audio analysis/);
});
