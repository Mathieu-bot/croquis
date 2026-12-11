// A live room (D12): relays between the people drawing on one shared drawing. What they send is sealed in
// their browsers (F6); only the text frames written here are readable, and a participant cannot send one.
// A peer is { id, send(data) }. Used by the Durable Object (rooms/worker.js) and by scripts/dev.mjs.
import { reply, sameOrigin } from "./http.js";
import { readRoomPass } from "./ticket.js";

export const MAX_PEERS = 32;
export const MAX_MESSAGE = 1024 * 1024;

/** Null when `request` (/api/rooms/<space>?pass=…) may enter, else the refusal. */
export async function refuseEntry(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const room = url.pathname.split("/")[3] ?? "";
  if (!env.TICKET_SECRET) return reply(503, { error: "server_not_configured" });
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return reply(426, { error: "websocket_expected" });
  if (!sameOrigin(request)) return reply(403, { error: "forbidden_origin" });
  if (!(await readRoomPass(env.TICKET_SECRET, room, url.searchParams.get("pass"), now))) return reply(403, { error: "forbidden" });
  return null;
}

// One peer whose connection just broke must not stop the others from hearing.
function send(peers, data) {
  for (const peer of peers) {
    try {
      peer.send(data);
    } catch {
      // its own close event follows and removes it
    }
  }
}

export function enter(others, peer) {
  send([peer], JSON.stringify({ type: "welcome", id: peer.id, peers: others.map((other) => other.id) }));
  send(others, JSON.stringify({ type: "join", id: peer.id }));
}

export function forward(others, data) {
  if (typeof data !== "string" && data.byteLength <= MAX_MESSAGE) send(others, data);
}

export const leave = (others, id) => send(others, JSON.stringify({ type: "leave", id }));
