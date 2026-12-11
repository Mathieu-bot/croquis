// The Durable Object behind /api/rooms, one per shared drawing. Pages cannot define one itself, so it is its
// own Worker, bound to the Pages project as ROOMS (see rooms/wrangler.toml). It is reached only through that
// binding: functions/api/rooms checks who may enter. Hibernation keeps an idle room free.
import { MAX_PEERS, enter, forward, leave } from "../functions/_lib/room.js";

export class Room {
  constructor(state) {
    this.state = state;
  }

  peers(except) {
    return this.state.getWebSockets()
      .filter((socket) => socket !== except && socket.readyState === WebSocket.OPEN)
      .map((socket) => ({ id: socket.deserializeAttachment().id, send: (data) => socket.send(data) }));
  }

  async fetch() {
    const others = this.peers();
    if (others.length >= MAX_PEERS) return new Response(null, { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    const id = crypto.randomUUID();
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ id });
    enter(others, { id, send: (data) => server.send(data) });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, data) {
    forward(this.peers(socket), data);
  }

  webSocketClose(socket) {
    leave(this.peers(socket), socket.deserializeAttachment().id);
    try {
      socket.close(); // answers the close frame
    } catch {
      // already closed
    }
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
