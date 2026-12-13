// The relay over a WebSocket (implements src/ports/live.js, see live/worker.js). It reconnects by itself.

export const LIVE_URL = "wss://skizz-live.hei-tafita-2.workers.dev"; // the relay of live/; empty hides live drawing

const ID = 8;
const RETRIES = 20; // about eight minutes without a network
const PING = 30_000; // an idle connection is cut, and each return sends the whole drawing again

export function createSocketLive({ url = LIVE_URL, WebSocketClass = globalThis.WebSocket, later = (run, ms) => setTimeout(run, ms), every = (run, ms) => {
  const timer = setInterval(run, ms);
  return () => clearInterval(timer);
} } = {}) {
  return {
    available: Boolean(url),

    join(room, token, onEvent, channel) {
      let socket;
      let done = false;
      let failures = 0;
      const stopPinging = every(() => socket.readyState === 1 && socket.send("ping"), PING);
      const end = (reason) => {
        done = true;
        stopPinging();
        onEvent({ type: "closed", reason });
      };

      function open() {
        if (done) return;
        socket = new WebSocketClass(`${url}/room/${room}${channel ? `/${channel}` : ""}`, ["skizz", token]); // the pass is not in the address
        socket.binaryType = "arraybuffer";
        socket.onmessage = ({ data }) => {
          if (data === "pong") return;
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
          if (code === 1009) return end("limit"); // 1008, too many at once after a stalled network, is retried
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
          stopPinging();
          socket.close(1000);
        },
      };
    },
  };
}
