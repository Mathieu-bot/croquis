// The WebSocket to /api/rooms (implements src/ports/room.js), reconnecting for as long as it is open.

const FIRST_RETRY = 1000;
const LAST_RETRY = 30_000; // also how often a server without live rooms is asked again

/**
 * @param {object} deps
 * @param {(spaceId: string, writeToken?: string) => Promise<string>} deps.getPass
 */
export function createRoomClient({ getPass, origin = () => location.origin, Socket = globalThis.WebSocket }) {
  return {
    open({ id, writeToken }, handlers) {
      let socket = null;
      let timer = null;
      let delay = FIRST_RETRY;
      let closed = false;

      function retry() {
        if (closed) return;
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, LAST_RETRY);
      }

      async function connect() {
        let pass;
        try {
          pass = await getPass(id, writeToken);
        } catch (err) {
          console.error(err); // offline or refused: saving still works, and says so itself
          return retry();
        }
        if (closed) return;
        socket = new Socket(`${origin().replace(/^http/, "ws")}/api/rooms/${id}?pass=${encodeURIComponent(pass)}`);
        socket.binaryType = "arraybuffer";
        socket.onmessage = ({ data }) => {
          if (closed) return;
          if (typeof data !== "string") return handlers.message(new Uint8Array(data));
          const event = JSON.parse(data);
          if (event.type === "welcome") {
            delay = FIRST_RETRY;
            handlers.welcome(event.id, event.peers);
          } else handlers[event.type]?.(event.id);
        };
        socket.onclose = () => {
          if (!closed) handlers.down?.();
          retry();
        };
      }

      connect();
      return {
        send: (bytes) => socket?.readyState === 1 && socket.send(bytes),
        close() {
          closed = true;
          clearTimeout(timer);
          socket?.close();
        },
      };
    },
  };
}
