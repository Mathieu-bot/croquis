// The relay over a WebSocket (implements src/ports/live.js, see live/worker.js). It reconnects by itself.

export const LIVE_URL = ""; // the deployed relay's address ("wss://…"); empty keeps live drawing hidden

const ID = 8;
const RETRIES = 6;

export function createSocketLive({ url = LIVE_URL, WebSocketClass = globalThis.WebSocket, later = (run, ms) => setTimeout(run, ms) } = {}) {
  return {
    available: Boolean(url),

    join(room, token, onEvent) {
      let socket;
      let done = false;
      let failures = 0;
      const end = (reason) => {
        done = true;
        onEvent({ type: "closed", reason });
      };

      function open() {
        if (done) return;
        socket = new WebSocketClass(`${url}/room/${room}`, ["skizz", token]); // the pass is not in the address
        socket.binaryType = "arraybuffer";
        socket.onmessage = ({ data }) => {
          if (typeof data === "string") {
            const event = JSON.parse(data);
            if (event.type === "welcome") failures = 0;
            return onEvent(event);
          }
          const bytes = new Uint8Array(data);
          onEvent({ type: "msg", from: new TextDecoder().decode(bytes.subarray(0, ID)), bytes: bytes.subarray(ID) });
        };
        socket.onclose = ({ code }) => {
          if (done) return;
          if (code === 4429) return end("full");
          if (code === 1008 || code === 1009) return end("limit");
          if (++failures > RETRIES) return end("unavailable"); // an expired pass is refused this way too
          onEvent({ type: "offline" });
          later(open, Math.min(30_000, 1000 * 2 ** (failures - 1)));
        };
      }
      open();

      return {
        send(to, bytes) {
          if (socket.readyState !== 1) return; // nothing is queued: the whole drawing is sent again on return
          const frame = new Uint8Array(ID + bytes.length);
          if (to) frame.set(new TextEncoder().encode(to));
          frame.set(bytes, ID);
          socket.send(frame);
        },
        close() {
          done = true;
          socket.close(1000);
        },
      };
    },
  };
}
