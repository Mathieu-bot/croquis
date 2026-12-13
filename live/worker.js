// The relay of live rooms: one Durable Object a room, WebSocket hibernation, nothing stored (D12).
import { admit, relay, ROOM } from "./room.js";
import { verifyRoom } from "./token.js";

const ORIGIN = /^https:\/\/([a-z0-9-]+\.)?skizz\.pages\.dev$/;
const newId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(6)))).replaceAll("+", "-").replaceAll("/", "_").slice(0, ROOM.id);

export default {
  async fetch(request, env) {
    // The voice call meets in a room of its own, or it would be counted among those who draw.
    const [, room, call = ""] = new URL(request.url).pathname.match(/^\/room\/([A-Za-z0-9_-]{22})(\/call)?$/) ?? [];
    if (!room) return new Response(null, { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response(null, { status: 426 });
    // The pass travels as a subprotocol: an address is logged, a header is not.
    const [protocol, token] = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").map((part) => part.trim());
    if (protocol !== "skizz" || !ORIGIN.test(request.headers.get("Origin") ?? "") || !(await verifyRoom(env.LIVE_SECRET, room, token))) return new Response(null, { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(room + call)).fetch(request);
  },
};

const peerOf = (socket) => socket.deserializeAttachment();

export class Room {
  #times = new Map(); // peer id -> its latest message times; forgotten on hibernation, which means it was quiet

  constructor(ctx) {
    this.ctx = ctx;
    // The keepalive is answered without waking the room.
    if (typeof WebSocketRequestResponsePair !== "undefined") ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    const others = this.#sockets();
    if (admit(others.length)) {
      const id = newId();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ id, at: Date.now() });
      this.#push(server, JSON.stringify({ type: "welcome", you: id, peers: others.map((s) => peerOf(s).id) }));
      this.#tell(others, { type: "join", id });
    } else {
      server.accept(); // accepted only to say why: a browser cannot read a refused upgrade
      server.close(4429, "room_full");
    }
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "skizz" } });
  }

  // Oldest first: the first of them sends the drawing to a newcomer.
  #sockets(without) {
    return this.ctx.getWebSockets().filter((s) => s !== without && peerOf(s)).sort((a, b) => peerOf(a).at - peerOf(b).at);
  }

  // A socket on its way out refuses to send: it must not keep the others from their message.
  #push(socket, data) {
    try {
      socket.send(data);
    } catch {
      // closing: its close event says the rest
    }
  }

  #tell(sockets, event) {
    for (const socket of sockets) this.#push(socket, JSON.stringify(event));
  }

  webSocketMessage(socket, data) {
    const { id } = peerOf(socket);
    const sockets = this.#sockets();
    const result = relay({ from: id, data, peers: sockets.map((s) => peerOf(s).id), times: this.#times.get(id) ?? [], now: Date.now() });
    if (result.close) {
      socket.close(result.close, "limit");
      return this.webSocketClose(socket);
    }
    this.#times.set(id, result.times);
    for (const { to, bytes } of result.sends) {
      const target = sockets.find((s) => peerOf(s).id === to);
      if (target) this.#push(target, bytes);
    }
  }

  webSocketClose(socket) {
    const { id } = peerOf(socket);
    this.#times.delete(id);
    this.#tell(this.#sockets(socket), { type: "leave", id });
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
