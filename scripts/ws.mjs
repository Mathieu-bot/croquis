// The server side of one WebSocket (RFC 6455), as much of it as the local server needs: Node has none, and
// the app takes no dependency for development. Production uses Cloudflare's own (rooms/worker.js).
import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX = 2 * 1024 * 1024;
const TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;

function frame(opcode, payload) {
  const size = payload.length;
  const head = size < 126 ? Buffer.from([0x80 | opcode, size])
    : size < 0x10000 ? Buffer.from([0x80 | opcode, 126, size >> 8, size & 255])
    : Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0, (size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255]);
  return Buffer.concat([head, payload]);
}

/** Completes the handshake on an HTTP "upgrade" and returns { send(data) }. */
export function acceptSocket(req, socket, { onMessage, onClose }) {
  const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + GUID).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let buffer = Buffer.alloc(0);
  let parts = [];
  let kind = 0;
  let open = true;

  const close = () => {
    if (!open) return;
    open = false;
    socket.destroy();
    onClose();
  };

  socket.on("data", (data) => {
    buffer = Buffer.concat([buffer, data]);
    while (open && buffer.length >= 2) {
      let size = buffer[1] & 127;
      let at = 2;
      if (size === 126) {
        if (buffer.length < 4) return;
        size = buffer.readUInt16BE(2);
        at = 4;
      } else if (size === 127) {
        if (buffer.length < 10) return;
        size = Number(buffer.readBigUInt64BE(2));
        at = 10;
      }
      // A client always masks what it sends.
      if (!(buffer[1] & 128) || size > MAX) return close();
      if (buffer.length < at + 4 + size) return;
      const mask = buffer.subarray(at, at + 4);
      const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + size));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      const final = buffer[0] & 128;
      const opcode = buffer[0] & 15;
      buffer = buffer.subarray(at + 4 + size);
      if (opcode === CLOSE) return close();
      if (opcode === PING) socket.write(frame(PONG, payload));
      if (opcode > BINARY) continue;
      if (opcode) kind = opcode;
      parts.push(payload);
      if (parts.reduce((n, p) => n + p.length, 0) > MAX) return close();
      if (!final) continue;
      const message = Buffer.concat(parts);
      parts = [];
      onMessage(kind === TEXT ? message.toString() : message);
    }
  });
  socket.on("error", close);
  socket.on("close", close);

  return {
    send: (data) => open && socket.write(typeof data === "string" ? frame(TEXT, Buffer.from(data)) : frame(BINARY, Buffer.from(data))),
  };
}
