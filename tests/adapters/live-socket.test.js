// The relay socket: frames in and out, reconnecting, giving up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSocketLive } from "../../src/adapters/live-socket.js";

test("frames carry the sender, drops are retried, a full room and endless failures end the session", () => {
  const sockets = [];
  const waits = [];
  class Socket {
    readyState = 1;
    sent = [];
    constructor(url, protocols) {
      Object.assign(this, { url, protocols });
      sockets.push(this);
    }
    send(frame) {
      this.sent.push(frame);
    }
    close() {}
  }
  const events = [];
  let ping;
  const live = createSocketLive({ url: "wss://relay", WebSocketClass: Socket, later: (run, ms) => (waits.push(ms), run()), every: (run) => ((ping = run), () => (ping = null)) });
  const connection = live.join("room", "pass", (e) => events.push(e));
  assert.deepEqual([sockets[0].url, sockets[0].protocols], ["wss://relay/room/room", ["skizz", "pass"]]);

  connection.send("AAAAAAAA", Uint8Array.of(7));
  assert.equal(new TextDecoder().decode(sockets[0].sent[0].subarray(0, 8)), "AAAAAAAA");
  sockets[0].onmessage({ data: new TextEncoder().encode("BBBBBBBBhi").buffer });
  assert.deepEqual([events[0].from, new TextDecoder().decode(events[0].bytes)], ["BBBBBBBB", "hi"]);

  ping();
  assert.equal(sockets[0].sent.at(-1), "ping");
  sockets[0].onmessage({ data: "pong" });
  assert.equal(events.length, 1);

  sockets.at(-1).onclose({ code: 1008 }); // too fast for the relay: back again
  for (let i = 0; i < 20; i++) sockets.at(-1).onclose({ code: 1006 });
  assert.deepEqual(waits.slice(0, 6), [1000, 2000, 4000, 8000, 16000, 30000]);
  assert.equal(waits.length, 20);
  assert.deepEqual(events.at(-1), { type: "closed", reason: "unavailable" });

  const full = [];
  live.join("room", "pass", (e) => full.push(e));
  sockets.at(-1).onclose({ code: 4429 });
  assert.deepEqual(full, [{ type: "closed", reason: "full" }]);
  assert.equal(createSocketLive({ url: "" }).available, false);
});

test("a channel is a room of its own beside the drawing's, on the same pass", () => {
  const urls = [];
  class Socket {
    constructor(url) {
      urls.push(url);
    }
    close() {}
  }
  const live = createSocketLive({ url: "wss://relay", WebSocketClass: Socket, every: () => () => {} });
  live.join("room", "pass", () => {}).close();
  live.join("room", "pass", () => {}, "call").close();
  assert.deepEqual(urls, ["wss://relay/room/room", "wss://relay/room/room/call"]);
});
