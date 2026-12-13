// The live relay: who gets a pass, who gets in, where a message goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { signRoom, verifyRoom, ROOM_LIFETIME } from "../../live/token.js";
import { relay, ROOM } from "../../live/room.js";
import worker, { Room } from "../../live/worker.js";
import { onRequestPost } from "../../functions/api/live.js";
import { signTicket } from "../../functions/_lib/ticket.js";
import { createD1 } from "../fakes/d1.js";

const SECRET = "live-secret";
const NOW = 1_800_000_000_000;
const ID = "a".repeat(22);

const frame = (to, text) => {
  const bytes = new Uint8Array(8 + text.length);
  if (to) bytes.set(new TextEncoder().encode(to));
  bytes.set(new TextEncoder().encode(text), 8);
  return bytes.buffer;
};
const text = (bytes) => new TextDecoder().decode(bytes);

test("a pass opens its own room for a day", async () => {
  const token = await signRoom(SECRET, ID, NOW);
  assert.equal(await verifyRoom(SECRET, ID, token, NOW + ROOM_LIFETIME - 1), true);
  assert.equal(await verifyRoom(SECRET, ID, token, NOW + ROOM_LIFETIME), false);
  assert.equal(await verifyRoom(SECRET, "b".repeat(22), token, NOW), false);
  assert.equal(await verifyRoom("other", ID, token, NOW), false);
  assert.equal(await verifyRoom(SECRET, ID, `${NOW + 10 ** 9}.${token.split(".")[1]}`, NOW), false);
});

test("a message goes to everyone else or to one, stamped with its sender, within the limits", () => {
  const send = (data, times = []) => relay({ from: "AAAAAAAA", data, peers: ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC"], times, now: NOW });
  const all = send(frame(null, "hi")).sends;
  assert.deepEqual(all.map((s) => [s.to, text(s.bytes)]), [["BBBBBBBB", "AAAAAAAAhi"], ["CCCCCCCC", "AAAAAAAAhi"]]);
  assert.deepEqual(send(frame("CCCCCCCC", "hi")).sends.map((s) => s.to), ["CCCCCCCC"]);
  assert.deepEqual(send(frame("ZZZZZZZZ", "hi")).sends, []);
  assert.deepEqual(send('{"type":"leave"}').sends, []);
  assert.equal(send(new ArrayBuffer(ROOM.bytes + 1)).close, 1009);
  assert.equal(send(frame(null, "hi"), Array(ROOM.perSecond).fill(NOW)).close, 1008);
  assert.equal(send(frame(null, "hi"), Array(ROOM.perSecond).fill(NOW - 1001)).close, undefined);
});

test("only our own pages with a valid pass reach a room", async () => {
  const reached = [];
  const env = { LIVE_SECRET: SECRET, ROOMS: { idFromName: (name) => name, get: (name) => ({ fetch: async () => (reached.push(name), new Response(null)) }) } };
  const token = await signRoom(SECRET, ID);
  const call = (origin, pass, path = `/room/${ID}`) => worker.fetch(new Request(`https://relay.example${path}`, { headers: { Upgrade: "websocket", Origin: origin, "Sec-WebSocket-Protocol": `skizz, ${pass}` } }), env);
  assert.equal((await call("https://evil.example", token)).status, 403);
  assert.equal((await call("https://skizz.pages.dev.evil.example", token)).status, 403);
  assert.equal((await call("https://skizz.pages.dev", "nope")).status, 403);
  assert.equal((await call("https://skizz.pages.dev", token, "/room/short")).status, 404);
  await call("https://abc123.skizz.pages.dev", token);
  assert.deepEqual(reached, [ID]);
});

test("a room relays between its sockets and says who left", () => {
  const socket = (id, at) => ({ got: [], deserializeAttachment: () => ({ id, at }), send(data) { this.got.push(data); }, close() {} });
  const [a, b] = [socket("AAAAAAAA", 1), socket("BBBBBBBB", 2)];
  const room = new Room({ getWebSockets: () => [b, a] });
  room.webSocketMessage(a, frame(null, "x"));
  assert.deepEqual([a.got.length, text(b.got[0])], [0, "AAAAAAAAx"]);
  room.webSocketClose(a);
  assert.deepEqual(JSON.parse(b.got[1]), { type: "leave", id: "AAAAAAAA" });
});

test("opening a room needs a signed-in account, thirty a day at most", async () => {
  const env = { DB: createD1(), LIVE_SECRET: SECRET, TICKET_SECRET: "t" };
  const ticket = await signTicket("t", { id: 1, login: "alice" }, NOW);
  const open = (headers) => onRequestPost({ request: new Request("https://skizz.pages.dev/api/live", { method: "POST", headers }), env }, NOW);
  const ours = { Origin: "https://skizz.pages.dev", "X-Skizz-Ticket": ticket };
  assert.equal((await open({ Origin: "https://skizz.pages.dev" })).status, 401);
  assert.equal((await open({ ...ours, Origin: "https://evil.example" })).status, 403);
  const { room, token } = await (await open(ours)).json();
  assert.equal(await verifyRoom(SECRET, room, token, NOW), true);
  for (let i = 1; i < 30; i++) assert.equal((await open(ours)).status, 201);
  assert.equal((await open(ours)).status, 429);
});

test("the voice call has a room of its own, opened with the same pass", async () => {
  const reached = [];
  const env = { LIVE_SECRET: SECRET, ROOMS: { idFromName: (name) => name, get: (name) => ({ fetch: async () => (reached.push(name), new Response(null)) }) } };
  const token = await signRoom(SECRET, ID);
  const call = (path) => worker.fetch(new Request(`https://relay.example${path}`, { headers: { Upgrade: "websocket", Origin: "https://skizz.pages.dev", "Sec-WebSocket-Protocol": `skizz, ${token}` } }), env);
  await call(`/room/${ID}`);
  await call(`/room/${ID}/call`);
  assert.equal((await call(`/room/${ID}/other`)).status, 404);
  assert.deepEqual(reached, [ID, `${ID}/call`]);
});
