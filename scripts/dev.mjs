// Local server for sharing: the app's files plus the real Pages Functions, on a SQLite stand-in for D1, and
// the live rooms. It prints an edit link to a demo drawing: open it in two windows to draw together.
//   node scripts/dev.mjs [port]     then http://127.0.0.1:8137
// /dev/ticket?login=name&id=1 hands out an identity ticket, since GitHub sign-in needs the app secret.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleSpaces } from "../functions/_lib/spaces.js";
import { signTicket } from "../functions/_lib/ticket.js";
import { refuseEntry, enter, forward, leave, MAX_PEERS } from "../functions/_lib/room.js";
import { createServerClient } from "../src/adapters/server-client.js";
import { createCipher } from "../src/adapters/crypto.js";
import { createSpaceStorage } from "../src/app/space-storage.js";
import { acceptSocket } from "./ws.mjs";
import { createD1 } from "../tests/fakes/d1.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
const env = { DB: createD1(), TICKET_SECRET: crypto.randomUUID() };

async function answer(req, url) {
  if (url.pathname.startsWith("/api/spaces")) {
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(await Array.fromAsync(req));
    return handleSpaces({ request: new Request(url, { method: req.method, headers: req.headers, body }), env });
  }
  if (url.pathname === "/dev/ticket") {
    return new Response(await signTicket(env.TICKET_SECRET, { id: Number(url.searchParams.get("id") ?? 1), login: url.searchParams.get("login") ?? "dev" }));
  }
  const path = decodeURIComponent(url.pathname);
  if (path.split("/").some((part) => part.startsWith("."))) return new Response(null, { status: 404 });
  try {
    const file = join(ROOT, path.endsWith("/") ? `${path}index.html` : path);
    return new Response(await readFile(file), { headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const port = Number(process.argv[2] ?? 8137);
const origin = `http://127.0.0.1:${port}`;

const server = createServer(async (req, res) => {
  const reply = await answer(req, new URL(req.url, `http://${req.headers.host}`));
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
});

const rooms = new Map(); // space id -> Set of peers

server.on("upgrade", async (req, socket) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (!url.pathname.startsWith("/api/rooms/") || (await refuseEntry(new Request(url, { headers: req.headers }), env))) return socket.destroy();
  const id = url.pathname.split("/")[3];
  const peers = rooms.get(id) ?? rooms.set(id, new Set()).get(id);
  if (peers.size >= MAX_PEERS) return socket.destroy();
  const peer = { id: crypto.randomUUID() };
  const others = () => [...peers].filter((other) => other !== peer);
  peer.send = acceptSocket(req, socket, {
    onMessage: (data) => forward(others(), data),
    onClose: () => {
      peers.delete(peer);
      leave([...peers], peer.id);
    },
  }).send;
  enter(others(), peer);
  peers.add(peer);
});

// A drawing shared with an edit link, made the way the app makes one, but without a GitHub account.
async function demoLink() {
  const ticket = await signTicket(env.TICKET_SECRET, { id: 1, login: "dev" });
  const spaces = createServerClient({
    getTicket: async () => ticket,
    fetchFn: (path, init) => handleSpaces({ request: new Request(origin + path, { ...init, headers: { ...init.headers, Origin: origin } }), env }),
  });
  const cipher = createCipher();
  const key = cipher.newKey();
  const writeToken = await cipher.tokenFor(key, "write");
  const id = await spaces.create({ kind: "share", mode: "edit", comments: "anyone", writeToken });
  const empty = { type: "excalidraw", version: 2, source: origin, elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} };
  await createSpaceStorage({ spaces, cipher, space: { id, key, writeToken } }).write("Live demo.excalidraw", JSON.stringify(empty, null, 2));
  return `${origin}/#view=${id}.${key}`;
}

server.listen(port, "127.0.0.1", async () => console.log(`${origin}\nDraw together: ${await demoLink()}`));
